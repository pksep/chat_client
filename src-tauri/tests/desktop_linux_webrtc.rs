#[cfg(target_os = "linux")]
#[path = "../src/desktop_call_window.rs"]
#[allow(dead_code)]
mod desktop_call_window;

#[cfg(target_os = "linux")]
#[path = "../src/desktop_linux_runtime.rs"]
mod desktop_linux_runtime;

#[cfg(target_os = "linux")]
mod linux {
    use super::desktop_call_window;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tauri::Manager;

    #[derive(Default)]
    struct Outcome(Mutex<Option<serde_json::Value>>);

    #[tauri::command]
    fn finish(app: tauri::AppHandle, result: serde_json::Value) {
        println!("Linux WebRTC: {result}");
        let success = result["passed"] == true;
        *app.state::<Arc<Outcome>>().0.lock().unwrap() = Some(result);
        app.exit(if success { 0 } else { 1 });
    }

    #[tauri::command]
    fn progress(step: String) {
        println!("Linux WebRTC: {step}");
    }

    #[tauri::command]
    async fn show_call(app: tauri::AppHandle) -> Result<(), String> {
        let window = app
            .get_webview_window(desktop_call_window::CALL_WINDOW_LABEL)
            .ok_or_else(|| "Не создано отдельное окно звонка".to_string())?;
        window.show().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())
    }

    #[tauri::command]
    async fn call_visible(app: tauri::AppHandle) -> Result<bool, String> {
        let window = app
            .get_webview_window(desktop_call_window::CALL_WINDOW_LABEL)
            .ok_or_else(|| "Не создано отдельное окно звонка".to_string())?;
        window.is_visible().map_err(|error| error.to_string())
    }

    pub fn run() {
        let server = TcpListener::bind("127.0.0.1:0").expect("Локальный HTTP-сервер");
        let origin = format!("http://{}", server.local_addr().unwrap());
        let sfu = std::env::var("LINUX_CALL_QA_SFU").ok();
        assert!(
            sfu.as_deref()
                .is_none_or(|url| url == "ws://127.0.0.1:17880"),
            "Разрешён только локальный тестовый SFU"
        );
        let page = format!(
            "<!doctype html><meta charset=utf-8><title>Linux WebRTC QA</title><script>window.LINUX_CALL_QA_SFU={};</script><script>{}</script>",
            serde_json::to_string(&sfu).unwrap(), include_str!("fixtures/linux-webrtc.js")
        );
        let sdk_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../node_modules/livekit-client/dist/livekit-client.umd.js");
        std::thread::spawn(move || {
            for connection in server.incoming() {
                let Ok(mut connection) = connection else {
                    break;
                };
                connection
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut request = [0; 4096];
                if connection.read(&mut request).is_err() {
                    continue;
                }
                let (body, content_type, status) = if request.starts_with(b"GET /livekit.js ") {
                    match std::fs::read(&sdk_path) {
                        Ok(body) => (body, "application/javascript", "200 OK"),
                        Err(_) => (
                            b"SDK fixture missing".to_vec(),
                            "text/plain",
                            "404 Not Found",
                        ),
                    }
                } else {
                    (
                        page.as_bytes().to_vec(),
                        "text/html; charset=utf-8",
                        "200 OK",
                    )
                };
                let _ = write!(connection, "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = connection.write_all(&body);
            }
        });
        let mut context = tauri::generate_context!();
        context.config_mut().identifier = "ru.pksep.chat.linuxwebrtcqa".into();
        context.config_mut().build.dev_url = Some(origin.parse().unwrap());
        context.config_mut().app.windows = vec![tauri::utils::config::WindowConfig {
            label: "main".into(),
            create: false,
            ..Default::default()
        }];
        let outcome = Arc::new(Outcome::default());
        let app = tauri::Builder::default()
            .manage(outcome.clone())
            .manage(desktop_call_window::DesktopCallWindow::default())
            .invoke_handler(tauri::generate_handler![
                finish,
                progress,
                show_call,
                call_visible
            ])
            .setup(|app| {
                desktop_call_window::create_main_window(app)?;
                app.get_webview_window("main")
                    .unwrap()
                    .with_webview(|view| {
                        use webkit2gtk::{SettingsExt, WebViewExt};
                        let settings = view.inner().settings().unwrap();
                        // Синтетический поток запускается без физического клика.
                        settings.set_media_playback_requires_user_gesture(false);
                        println!(
                            "Linux WebRTC: settings webrtc={}, media_stream={}",
                            settings.enables_webrtc(),
                            settings.enables_media_stream()
                        );
                    })?;
                Ok(())
            })
            .build(context)
            .expect("Нативное окно Linux");
        let handle = app.handle().clone();
        let timeout_outcome = outcome.clone();
        let timeout_seconds = if sfu.is_some() { 90 } else { 40 };
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(timeout_seconds));
            if timeout_outcome.0.lock().unwrap().is_none() {
                eprintln!("Linux WebRTC: проверка не завершилась за {timeout_seconds} секунд");
                handle.exit(1);
            }
        });
        app.run(|_, _| {});
        assert_eq!(
            outcome
                .0
                .lock()
                .unwrap()
                .as_ref()
                .map(|value| &value["passed"]),
            Some(&serde_json::Value::Bool(true)),
            "WebRTC не установил соединение"
        );
    }
}

#[cfg(target_os = "linux")]
fn main() {
    desktop_linux_runtime::enter_packaged_runtime().expect("Запуск упакованного Linux runtime");
    if std::env::var_os("LINUX_CALL_QA_EXPECT_RUNTIME").is_some() {
        assert!(
            std::env::var_os("SEP_CHAT_PACKAGED_RUNTIME").is_some(),
            "Не использован runtime установленного пакета"
        );
    }
    linux::run();
}

#[cfg(not(target_os = "linux"))]
fn main() {}
