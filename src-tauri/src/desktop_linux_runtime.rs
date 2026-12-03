use std::io;
use std::os::unix::process::CommandExt;
use std::process::Command;

pub fn enter_packaged_runtime() -> io::Result<()> {
    let executable = std::env::current_exe()?;
    let Some(prefix) = executable.parent().and_then(|directory| directory.parent()) else {
        return Ok(());
    };
    let mut candidates = vec![prefix.join("lib/sep-chat/runtime")];
    if let Some(directory) = prefix.parent() {
        candidates.push(directory.to_path_buf());
    }
    for runtime in candidates {
        if !runtime.join(".sep-chat-call-runtime").is_file() || !runtime.join("AppRun").is_file() {
            continue;
        }
        if std::env::var_os("SEP_CHAT_PACKAGED_RUNTIME").as_deref() == Some(runtime.as_os_str()) {
            return Ok(());
        }
        // DEB/RPM и автозапуск получают те же WebKit и плагины, что AppImage.
        return Err(Command::new(runtime.join("AppRun"))
            .args(std::env::args_os().skip(1))
            .env("APPDIR", &runtime)
            .env("SEP_CHAT_PACKAGED_RUNTIME", &runtime)
            .exec());
    }
    Ok(())
}
