use std::{collections::VecDeque, sync::Mutex};
use tauri::{
    AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
#[cfg(not(windows))]
use tauri::{PhysicalPosition, PhysicalSize};

pub const LABEL: &str = "call-activity";
const PAGE: &str = "desktop-call-activity.html";
const WIDTH: f64 = 336.0;
const MAX_CARDS: usize = 3;

#[derive(Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    key: String,
    room_id: String,
    title: String,
    description: String,
    r#type: String,
    dark: bool,
}

#[derive(Default)]
pub struct DesktopCallToasts(Mutex<Toasts>);

#[derive(Default)]
struct Toasts {
    revision: u32,
    ready: bool,
    cards: VecDeque<(u32, Card)>,
}

fn is_wayland() -> bool {
    cfg!(target_os = "linux")
        && std::env::var("GDK_BACKEND").as_deref() != Ok("x11")
        && std::env::var_os("WAYLAND_DISPLAY").is_some()
}

fn render<R: Runtime>(app: &AppHandle<R>, state: &Toasts) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    if state.ready {
        let data = serde_json::json!({"revision": state.revision, "cards": state.cards});
        window.eval(format!("void window.renderCallActivity({data})"))?;
    }
    if state.cards.is_empty() {
        #[cfg(windows)]
        if let Ok(handle) = window.hwnd() {
            use windows::Win32::{
                Foundation::HWND,
                UI::WindowsAndMessaging::{ShowWindow, SW_HIDE},
            };
            unsafe {
                let _ = ShowWindow(HWND(handle.0), SW_HIDE);
            }
            return Ok(());
        }
        return window.hide();
    }
    Ok(())
}

fn remove_card<R: Runtime>(app: &AppHandle<R>, id: u32) -> Option<Card> {
    let storage = app.state::<DesktopCallToasts>();
    let mut state = storage.0.lock().unwrap();
    let index = state
        .cards
        .iter()
        .position(|(existing, _)| *existing == id)?;
    let (_, card) = state.cards.remove(index)?;
    state.revision = state.revision.wrapping_add(1);
    let _ = render(app, &state);
    Some(card)
}

fn ensure_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if app.get_webview_window(LABEL).is_some() {
        return Ok(());
    }
    app.state::<DesktopCallToasts>().0.lock().unwrap().ready = false;
    let path = format!("/{PAGE}");
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App(path.clone().into()))
        .title("События звонка — СЭП Чат")
        .visible(false)
        .focused(false)
        .focusable(false)
        .accept_first_mouse(true)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .inner_size(WIDTH, 72.0)
        .on_navigation(move |url| url.path() == path);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.transparent(true);
    #[cfg(windows)]
    let builder = builder.shadow(false);
    #[cfg(target_os = "macos")]
    let builder = builder.background_color(tauri::window::Color(0, 0, 0, 0));
    let window = builder.build()?;
    #[cfg(target_os = "macos")]
    if let Ok(pointer) = window.ns_window() {
        use objc2_app_kit::{NSColor, NSWindow, NSWindowCollectionBehavior as Behavior};
        // Окно должно оставаться поверх активного Space, включая полноэкранный.
        let window = unsafe { &*pointer.cast::<NSWindow>() };
        window.setOpaque(false);
        window.setBackgroundColor(Some(&NSColor::clearColor()));
        window.setCollectionBehavior(
            Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary | Behavior::IgnoresCycle,
        );
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Ok(())
}

#[tauri::command]
pub async fn desktop_call_toast_show<R: Runtime>(
    window: WebviewWindow<R>,
    card: Card,
) -> Result<bool, String> {
    if window.label() != "main"
        || card.room_id.is_empty()
        || card.key.is_empty()
        || card.description.is_empty()
    {
        return Ok(false);
    }
    // У обычного окна Wayland нет API для позиции и порядка поверх чужих окон.
    if is_wayland() {
        return Ok(false);
    }
    let app = window.app_handle().clone();
    let ui = app.clone();
    let (complete, reply) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let result = ensure_window(&ui).and_then(|_| {
            let storage = ui.state::<DesktopCallToasts>();
            let mut state = storage.0.lock().unwrap();
            state.revision = state.revision.wrapping_add(1);
            state.cards.retain(|(_, existing)| {
                existing.room_id == card.room_id && existing.key != card.key
            });
            let id = state.revision;
            state.cards.push_back((id, card));
            if state.cards.len() > MAX_CARDS {
                state.cards.pop_front();
            }
            render(&ui, &state)?;
            Ok(true)
        });
        let _ = complete.send(result);
    })
    .map_err(|error| error.to_string())?;
    reply
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn desktop_call_toast_clear<R: Runtime>(window: WebviewWindow<R>, room_id: String) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    let storage = app.state::<DesktopCallToasts>();
    let mut state = storage.0.lock().unwrap();
    let count = state.cards.len();
    state.cards.retain(|(_, card)| card.room_id != room_id);
    if state.cards.len() != count {
        state.revision = state.revision.wrapping_add(1);
        let _ = render(app, &state);
    }
}

#[tauri::command]
pub fn desktop_call_toast_ready<R: Runtime>(window: WebviewWindow<R>) -> Result<(), String> {
    if window.label() != LABEL {
        return Ok(());
    }
    let app = window.app_handle();
    let storage = app.state::<DesktopCallToasts>();
    let mut state = storage.0.lock().unwrap();
    state.ready = true;
    render(app, &state).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn desktop_call_toast_rendered<R: Runtime>(
    window: WebviewWindow<R>,
    revision: u32,
    height: u32,
) -> Result<bool, String> {
    if window.label() != LABEL {
        return Ok(false);
    }
    let app = window.app_handle();
    let storage = app.state::<DesktopCallToasts>();
    let state = storage.0.lock().unwrap();
    if state.revision != revision || state.cards.is_empty() || !(40..=400).contains(&height) {
        return Ok(false);
    }
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|point| app.monitor_from_point(point.x, point.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
        .ok_or("Не найден монитор для уведомления звонка")?;
    let ratio = monitor.scale_factor();
    let work = monitor.work_area();
    // В WebView уже есть 8 px для тени. Отступ края самой карточки — 16 px.
    let margin = (8.0 * ratio).round() as u32;
    let width = ((WIDTH * ratio).round() as u32).min(work.size.width.saturating_sub(margin * 2));
    let height = ((f64::from(height) * ratio).ceil() as u32)
        .min(work.size.height.saturating_sub(margin * 2));
    if width == 0 || height == 0 {
        return Err("Рабочая область монитора слишком мала".into());
    }
    let x = work.position.x + work.size.width.saturating_sub(width + margin) as i32;
    let y = work.position.y + margin as i32;
    #[cfg(windows)]
    {
        use windows::Win32::{
            Foundation::HWND,
            UI::WindowsAndMessaging::{SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW},
        };
        let handle = window.hwnd().map_err(|error| error.to_string())?;
        // ShowWindow(SW_SHOW) после создания WebView может активировать окно.
        return unsafe {
            SetWindowPos(
                HWND(handle.0),
                Some(HWND_TOPMOST),
                x,
                y,
                width as i32,
                height as i32,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
        }
        .map(|_| true)
        .map_err(|error| error.to_string());
    }
    #[cfg(not(windows))]
    {
        window
            .set_position(PhysicalPosition::new(x, y))
            .and_then(|_| window.set_size(PhysicalSize::new(width, height)))
            .map_err(|error| error.to_string())?;
        #[cfg(target_os = "macos")]
        if let Ok(pointer) = window.ns_window() {
            let native = unsafe { &*pointer.cast::<objc2_app_kit::NSWindow>() };
            native.orderFrontRegardless();
            return Ok(true);
        }
        window
            .show()
            .map(|_| true)
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub fn desktop_call_toast_action<R: Runtime>(window: WebviewWindow<R>, id: u32, activate: bool) {
    if window.label() != LABEL {
        return;
    }
    let app = window.app_handle();
    if let Some(card) = remove_card(app, id).filter(|_| activate) {
        let payload =
            serde_json::json!({"type": "call_activity", "roomId": card.room_id}).to_string();
        let _ = app.emit_to("main", super::NOTIFICATION_CLICK_EVENT, payload);
    }
}
