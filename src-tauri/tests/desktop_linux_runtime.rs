#[cfg(target_os = "linux")]
#[path = "../src/desktop_linux_runtime.rs"]
mod desktop_linux_runtime;

#[cfg(target_os = "linux")]
#[test]
fn packaged_runtime_provides_appdir_to_apprun() {
    use std::{fs, os::unix::fs::PermissionsExt, process::Command};

    if std::env::var_os("SEP_CHAT_RUNTIME_TEST_CHILD").is_some() {
        desktop_linux_runtime::enter_packaged_runtime().unwrap();
        panic!("Не выполнен AppRun установленного пакета");
    }

    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root =
        std::env::temp_dir().join(format!("sep-chat-runtime-{}-{unique}", std::process::id()));
    let bin = root.join("usr/bin");
    let runtime = root.join("usr/lib/sep-chat/runtime");
    let report = root.join("apprun-report");
    fs::create_dir_all(&bin).unwrap();
    fs::create_dir_all(&runtime).unwrap();
    fs::write(runtime.join(".sep-chat-call-runtime"), b"test").unwrap();
    let apprun = runtime.join("AppRun");
    fs::write(
        &apprun,
        concat!(
            "#!/bin/sh\nset -eu\n",
            "test \"${APPDIR:-}\" = \"$SEP_CHAT_RUNTIME_TEST_EXPECTED\" || exit 81\n",
            "test \"$SEP_CHAT_PACKAGED_RUNTIME\" = \"$APPDIR\" || exit 82\n",
            "printf '%s\\n' \"$APPDIR\" \"$*\" > \"$SEP_CHAT_RUNTIME_TEST_REPORT\"\n"
        ),
    )
    .unwrap();
    fs::set_permissions(&apprun, fs::Permissions::from_mode(0o755)).unwrap();
    let executable = bin.join("sep-chat");
    fs::copy(std::env::current_exe().unwrap(), &executable).unwrap();
    let output = Command::new(executable)
        .args([
            "--exact",
            "packaged_runtime_provides_appdir_to_apprun",
            "--nocapture",
        ])
        .env("SEP_CHAT_RUNTIME_TEST_CHILD", "1")
        .env("SEP_CHAT_RUNTIME_TEST_EXPECTED", &runtime)
        .env("SEP_CHAT_RUNTIME_TEST_REPORT", &report)
        .env_remove("APPDIR")
        .env_remove("SEP_CHAT_PACKAGED_RUNTIME")
        .output()
        .unwrap();
    let result = fs::read_to_string(&report).ok();
    fs::remove_dir_all(root).unwrap();
    assert!(
        output.status.success(),
        "AppRun: {:?}\n{}",
        output.status.code(),
        String::from_utf8_lossy(&output.stderr)
    );
    let result = result.unwrap();
    let mut lines = result.lines();
    assert_eq!(lines.next(), runtime.to_str());
    assert!(lines
        .next()
        .unwrap()
        .contains("packaged_runtime_provides_appdir_to_apprun"));
}
