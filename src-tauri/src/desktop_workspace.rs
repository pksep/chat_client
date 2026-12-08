use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const MAX_TEXT: usize = 64 * 1024;
const MAX_ENTRIES: usize = 150;
const MAX_ATTACHMENT: u64 = 48 * 1024 * 1024;
const FILE_ERROR: &str = "Файл недоступен в выбранной папке.";

#[derive(Default)]
pub struct DesktopWorkspaceState(Arc<Mutex<HashMap<String, Workspace>>>);

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    owner_id: String,
    directory: PathBuf,
}

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum WorkspaceOperation {
    List {
        path: String,
    },
    Read {
        path: String,
    },
    Share {
        path: String,
    },
    Create {
        path: String,
        text: String,
    },
    Edit {
        path: String,
        before: String,
        after: String,
    },
}

fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, byte)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

fn grant_path(window: &WebviewWindow, workspace_id: &str) -> Result<PathBuf, String> {
    if !valid_id(workspace_id) {
        return Err("Не удалось проверить папку проекта.".into());
    }

    let grants = window
        .path()
        .app_local_data_dir()
        .map_err(|_| FILE_ERROR)?
        .join("workspaces");
    fs::create_dir_all(&grants).map_err(|_| FILE_ERROR)?;
    Ok(grants.join(format!("{workspace_id}.json")))
}

#[tauri::command]
pub async fn desktop_workspace_pick(
    window: WebviewWindow,
    state: State<'_, DesktopWorkspaceState>,
    workspace_id: String,
    owner_id: String,
    previous_directory: Option<String>,
) -> Result<Option<String>, String> {
    let grant = grant_path(&window, &workspace_id)?;
    let directory = tauri::async_runtime::spawn_blocking(move || -> Result<_, String> {
        let mut dialog = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Выберите папку проекта");
        if let Some(path) = previous_directory {
            dialog = dialog.set_directory(path);
        }
        let Some(folder) = dialog.blocking_pick_folder() else {
            return Ok(None);
        };
        let directory = folder
            .into_path()
            .map_err(|_| FILE_ERROR)?
            .canonicalize()
            .map_err(|_| FILE_ERROR)?;
        if !directory.is_dir() {
            return Err(FILE_ERROR.into());
        }
        Ok(Some(directory))
    })
    .await
    .map_err(|_| FILE_ERROR)??;
    let Some(directory) = directory else {
        return Ok(None);
    };
    let selected = directory.to_str().ok_or(FILE_ERROR)?.to_owned();
    let workspace = Workspace {
        owner_id,
        directory,
    };
    let mut open = state.0.lock().map_err(|_| FILE_ERROR)?;
    let bytes = serde_json::to_vec(&workspace).map_err(|_| FILE_ERROR)?;
    fs::write(grant, bytes).map_err(|_| FILE_ERROR)?;
    open.insert(workspace_id, workspace);
    Ok(Some(selected))
}

#[tauri::command]
pub fn desktop_workspace_restore(
    window: WebviewWindow,
    state: State<'_, DesktopWorkspaceState>,
    workspace_id: String,
    owner_id: String,
) -> Result<(), String> {
    let path = grant_path(&window, &workspace_id)?;
    let bytes = fs::read(path).map_err(|_| "Выберите папку проекта ещё раз.")?;
    let grant: Workspace = serde_json::from_slice(&bytes).map_err(|_| FILE_ERROR)?;
    if grant.owner_id != owner_id
        || !grant.directory.is_dir()
        || grant.directory.canonicalize().map_err(|_| FILE_ERROR)? != grant.directory
    {
        return Err("Выберите папку проекта ещё раз.".into());
    }

    state
        .0
        .lock()
        .map_err(|_| FILE_ERROR)?
        .insert(workspace_id, grant);
    Ok(())
}

#[tauri::command]
pub fn desktop_workspace_close(
    state: State<'_, DesktopWorkspaceState>,
    workspace_id: String,
) -> Result<(), String> {
    state
        .0
        .lock()
        .map_err(|_| FILE_ERROR)?
        .remove(&workspace_id);
    Ok(())
}

fn scoped_path(root: &Path, input: &str, allow_missing: bool) -> Result<PathBuf, String> {
    if input.is_empty()
        || input.len() > 1024
        || input.contains(':')
        || input.chars().any(char::is_control)
    {
        return Err(FILE_ERROR.into());
    }
    let normalized = input.replace('\\', "/");
    let relative = Path::new(&normalized);
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_) | Component::CurDir))
    {
        return Err(FILE_ERROR.into());
    }
    let path = root.join(relative);
    let real = match path.canonicalize() {
        Ok(real) => real,
        Err(error) if allow_missing && error.kind() == std::io::ErrorKind::NotFound => {
            let parent = path
                .parent()
                .ok_or(FILE_ERROR)?
                .canonicalize()
                .map_err(|_| FILE_ERROR)?;
            parent.join(path.file_name().ok_or(FILE_ERROR)?)
        }
        Err(_) => return Err(FILE_ERROR.into()),
    };
    if !real.starts_with(root) {
        return Err(FILE_ERROR.into());
    }
    Ok(real)
}

fn read_text(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|_| FILE_ERROR)?;
    if !file.metadata().map_err(|_| FILE_ERROR)?.is_file() {
        return Err(FILE_ERROR.into());
    }
    let mut text = String::new();
    file.take((MAX_TEXT + 1) as u64)
        .read_to_string(&mut text)
        .map_err(|_| "Не удалось прочитать файл как текст UTF-8.")?;
    if text.len() > MAX_TEXT {
        return Err("Текстовый файл слишком большой.".into());
    }
    Ok(text)
}

fn replace_text(path: &Path, before: &str, after: &str, operation_id: &str) -> Result<(), String> {
    if before.is_empty() || before.len() > MAX_TEXT || after.len() > MAX_TEXT {
        return Err(FILE_ERROR.into());
    }
    let previous = read_text(path)?;
    if previous.match_indices(before).count() != 1 {
        return Err(
            "Совпадение в файле изменилось или встречается несколько раз. Прочитайте файл ещё раз."
                .into(),
        );
    }
    let next = previous.replacen(before, after, 1);
    if next.len() > MAX_TEXT {
        return Err("Текстовый файл слишком большой.".into());
    }
    let temporary = path
        .parent()
        .ok_or(FILE_ERROR)?
        .join(format!(".sep-{operation_id}.tmp"));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|_| FILE_ERROR)?;
    let result = (|| -> Result<(), String> {
        file.write_all(next.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|_| FILE_ERROR)?;
        drop(file);
        if read_text(path)? != previous {
            return Err("Файл изменился. Прочитайте его ещё раз.".into());
        }
        fs::rename(&temporary, path).map_err(|_| FILE_ERROR.into())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

fn output(root: &Path, path: &Path) -> Result<Value, String> {
    let metadata = fs::metadata(path).map_err(|_| FILE_ERROR)?;
    if !metadata.is_file() || metadata.len() > MAX_ATTACHMENT {
        return Err(FILE_ERROR.into());
    }
    let relative = path
        .strip_prefix(root)
        .map_err(|_| FILE_ERROR)?
        .to_str()
        .ok_or(FILE_ERROR)?;
    Ok(json!({ "file": relative, "localFile": {"path": path, "relativePath": relative} }))
}

#[tauri::command]
pub async fn desktop_workspace_execute(
    state: State<'_, DesktopWorkspaceState>,
    workspace_id: String,
    owner_id: String,
    operation_id: String,
    input: WorkspaceOperation,
) -> Result<Value, String> {
    if !valid_id(&operation_id) {
        return Err(FILE_ERROR.into());
    }
    let workspaces = Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || {
        let open = workspaces.lock().map_err(|_| FILE_ERROR)?;
        let root = &open
            .get(&workspace_id)
            .filter(|grant| grant.owner_id == owner_id)
            .ok_or(FILE_ERROR)?
            .directory;
        if root.canonicalize().map_err(|_| FILE_ERROR)? != *root {
            return Err(FILE_ERROR.into());
        }

        execute(root, input, &operation_id)
    })
    .await
    .map_err(|_| FILE_ERROR)?
}

fn execute(root: &Path, input: WorkspaceOperation, operation_id: &str) -> Result<Value, String> {
    match input {
        WorkspaceOperation::List { path } => {
            let target = scoped_path(root, &path, false)?;
            let entries = fs::read_dir(target).map_err(|_| FILE_ERROR)?.take(MAX_ENTRIES).map(|entry| {
                let entry = entry.map_err(|_| FILE_ERROR)?;
                let kind = entry.file_type().map_err(|_| FILE_ERROR)?;
                Ok(json!({ "name": entry.file_name().to_string_lossy(), "directory": kind.is_dir() }))
            }).collect::<Result<Vec<_>, &str>>()?;
            Ok(json!({ "entries": entries }))
        }
        WorkspaceOperation::Read { path } => {
            Ok(json!({ "text": read_text(&scoped_path(root, &path, false)?)? }))
        }
        WorkspaceOperation::Share { path } => output(root, &scoped_path(root, &path, false)?),
        WorkspaceOperation::Create { path, text } => {
            if text.len() > MAX_TEXT {
                return Err("Текстовый файл слишком большой.".into());
            }
            let target = scoped_path(root, &path, true)?;
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)
                .map_err(|_| "Не удалось создать файл. Проверьте, не существует ли он уже.")?;
            file.write_all(text.as_bytes())
                .and_then(|_| file.sync_all())
                .map_err(|_| FILE_ERROR)?;
            output(root, &target)
        }
        WorkspaceOperation::Edit {
            path,
            before,
            after,
        } => {
            let target = scoped_path(root, &path, false)?;
            replace_text(&target, &before, &after, operation_id)?;
            output(root, &target)
        }
    }
}

#[tauri::command]
pub async fn desktop_workspace_read_output(
    state: State<'_, DesktopWorkspaceState>,
    workspace_id: String,
    owner_id: String,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    let workspaces = Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || {
        let open = workspaces.lock().map_err(|_| FILE_ERROR)?;
        let root = &open
            .get(&workspace_id)
            .filter(|grant| grant.owner_id == owner_id)
            .ok_or(FILE_ERROR)?
            .directory;
        let target = scoped_path(root, &path, false)?;
        let file = File::open(target).map_err(|_| FILE_ERROR)?;
        let metadata = file.metadata().map_err(|_| FILE_ERROR)?;
        if !metadata.is_file() || metadata.len() > MAX_ATTACHMENT {
            return Err(FILE_ERROR.into());
        }
        let mut bytes = Vec::new();
        file.take(MAX_ATTACHMENT + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| FILE_ERROR)?;
        if bytes.len() as u64 > MAX_ATTACHMENT {
            return Err(FILE_ERROR.into());
        }
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|_| FILE_ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_and_text_edits_stay_in_the_selected_directory() -> Result<(), String> {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("sep-workspace-{stamp}"));
        fs::create_dir(&directory).map_err(|error| error.to_string())?;
        let root = directory
            .canonicalize()
            .map_err(|error| error.to_string())?;
        let result = (|| -> Result<(), String> {
            for outside in [
                "../outside.txt",
                "C:/outside.txt",
                "/tmp/outside.txt",
                "report.txt:alternate",
            ] {
                assert!(scoped_path(&root, outside, true).is_err());
            }

            let path = scoped_path(&root, "report.txt", true)?;
            fs::write(&path, "first report").map_err(|error| error.to_string())?;
            assert_eq!(read_text(&path)?, "first report");
            replace_text(&path, "first", "second", "test-run")?;
            assert_eq!(read_text(&path)?, "second report");
            assert!(replace_text(&path, "first", "third", "test-run").is_err());
            assert_eq!(read_text(&path)?, "second report");
            Ok(())
        })();
        let _ = fs::remove_file(root.join("report.txt"));
        let _ = fs::remove_dir(root);
        result
    }
}
