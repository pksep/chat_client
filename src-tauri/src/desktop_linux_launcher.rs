use std::{env, fs, io, path::Path};
use tauri::{AppHandle, Manager, Runtime};

const LAUNCHER: &str = "sep-chat.desktop";
const APPIMAGE_MARKER: &str = "X-SEP-Chat-AppImage=true";
const ICON: &[u8] = include_bytes!("../icons/icon.png");

fn desktop_path(path: &Path) -> io::Result<&str> {
    path.to_str()
        .filter(|value| !value.contains(['\n', '\r', '\t']))
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "invalid desktop entry path"))
}

fn exec_path(path: &str) -> String {
    let mut quoted = String::new();
    for character in path.chars() {
        match character {
            '%' => quoted.push_str("%%"),
            '\\' | '"' | '$' | '`' => {
                quoted.push('\\');
                quoted.push(character);
            }
            _ => quoted.push(character),
        }
    }
    // У поля Exec два уровня: экранирование desktop-файла и разбор аргумента.
    quoted.replace('\\', "\\\\")
}

pub fn ensure_appimage_launcher<R: Runtime>(app: &AppHandle<R>) -> io::Result<()> {
    let native_env = app.env();
    let (Some(image), Some(app_dir)) = (native_env.appimage, native_env.appdir) else {
        return Ok(());
    };
    let image = Path::new(&image);
    if !image.is_absolute() || !image.is_file() || !env::current_exe()?.starts_with(&app_dir) {
        return Ok(());
    }

    let system_dirs = env::var_os("XDG_DATA_DIRS")
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    // AppRun добавляет собственный каталог данных, доступный только пока образ смонтирован.
    if env::split_paths(&system_dirs)
        .filter(|dir| !dir.starts_with(&app_dir))
        .any(|dir| dir.join("applications").join(LAUNCHER).is_file())
    {
        return Ok(());
    }

    let applications = app
        .path()
        .data_dir()
        .map_err(io::Error::other)?
        .join("applications");
    let launcher = applications.join(LAUNCHER);
    let existing = match fs::read_to_string(&launcher) {
        Ok(value) if value.lines().any(|line| line == APPIMAGE_MARKER) => value,
        Ok(_) => return Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(error),
    };
    let data = app.path().app_data_dir().map_err(io::Error::other)?;
    let icon = data.join("appimage-launcher.png");
    let image = desktop_path(image)?;
    let entry = format!(
        "[Desktop Entry]\nType=Application\nName=СЭП Чат\nExec=\"{}\"\nTryExec={}\nIcon={}\nStartupWMClass=sep-chat\nTerminal=false\nCategories=Network;InstantMessaging;\n{APPIMAGE_MARKER}\n",
        exec_path(image),
        image.replace('\\', "\\\\"),
        desktop_path(&icon)?.replace('\\', "\\\\"),
    );
    if fs::read(&icon).is_ok_and(|bytes| bytes == ICON) && entry == existing {
        return Ok(());
    }
    fs::create_dir_all(&data)?;
    fs::write(icon, ICON)?;
    fs::create_dir_all(&applications)?;
    let temporary = launcher.with_extension("desktop.tmp");
    fs::write(&temporary, entry)?;
    fs::rename(temporary, launcher)
}
