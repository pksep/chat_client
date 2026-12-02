use serde::{Deserialize, Serialize};
use std::{fs, io, sync::Mutex};
use tauri::{Manager, Runtime, WebviewWindow};

static JOURNAL_LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAttempt {
    trace_id: String,
    current_version: String,
    target_version: String,
    stage: HandoffStage,
    handed_off_at: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum HandoffStage {
    Install,
    Restart,
}

#[derive(Deserialize)]
#[serde(
    tag = "operation",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum JournalRequest {
    Read,
    Save { attempt: UpdateAttempt },
    Clear { trace_id: String },
}

fn valid_identifier(value: &str, max_length: usize) -> bool {
    !value.is_empty()
        && value.len() <= max_length
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'+'))
}

fn io_error(error: io::Error) -> String {
    match error.raw_os_error() {
        Some(code) => format!("update journal: {:?} (os error {code})", error.kind()),
        None => format!("update journal: {:?}", error.kind()),
    }
}

#[tauri::command]
pub async fn desktop_update_journal<R: Runtime>(
    window: WebviewWindow<R>,
    request: JournalRequest,
) -> Result<Option<UpdateAttempt>, String> {
    if window.label() != "main" {
        return Err("update journal: main window required".into());
    }
    let path = window
        .path()
        .app_config_dir()
        .map_err(|_| "update journal: config directory unavailable")?
        .join("desktop-update-attempt.json");
    let _guard = JOURNAL_LOCK.lock().map_err(|_| "update journal: lock")?;
    if let JournalRequest::Save { attempt } = request {
        if !valid_identifier(&attempt.trace_id, 120)
            || !valid_identifier(&attempt.current_version, 64)
            || !valid_identifier(&attempt.target_version, 64)
        {
            return Err("update journal: invalid attempt".into());
        }
        fs::create_dir_all(path.parent().ok_or("update journal: missing directory")?)
            .map_err(io_error)?;
        let contents = serde_json::to_vec(&attempt).map_err(|_| "update journal: encode")?;
        let temporary = path.with_extension("tmp");
        fs::write(&temporary, contents).map_err(io_error)?;
        fs::rename(temporary, path).map_err(io_error)?;
        return Ok(None);
    }
    let bytes = match fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(io_error(error)),
    };
    let attempt: UpdateAttempt =
        serde_json::from_slice(&bytes).map_err(|_| "update journal: decode")?;
    if let JournalRequest::Clear { trace_id } = request {
        if attempt.trace_id == trace_id {
            fs::remove_file(path).map_err(io_error)?;
        }
        return Ok(None);
    }
    Ok(Some(attempt))
}
