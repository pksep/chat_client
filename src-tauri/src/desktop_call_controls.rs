use serde::Deserialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    OnceLock,
};
use tauri::{
    image::Image,
    menu::{IconMenuItem, IsMenuItem, Menu, PredefinedMenuItem},
    App, AppHandle, Emitter, Manager, Runtime,
};

const IDS: [&str; 3] = [
    "tray-call-microphone",
    "tray-call-camera",
    "tray-call-screen",
];
const DEVICES: [&str; 3] = ["microphone", "camera", "screen"];
const ICONS: [[&[u8]; 2]; 3] = [
    [
        include_bytes!("../icons/call-controls/microphone-off.png"),
        include_bytes!("../icons/call-controls/microphone-on.png"),
    ],
    [
        include_bytes!("../icons/call-controls/camera-off.png"),
        include_bytes!("../icons/call-controls/camera-on.png"),
    ],
    [
        include_bytes!("../icons/call-controls/screen-off.png"),
        include_bytes!("../icons/call-controls/screen-on.png"),
    ],
];

struct DesktopCallControls<R: Runtime> {
    items: [IconMenuItem<R>; 3],
    enabled: AtomicBool,
    separator: PredefinedMenuItem<R>,
    menu: OnceLock<Menu<R>>,
}

#[derive(Deserialize)]
pub struct CallControlsSnapshot {
    active: bool,
    enabled: bool,
    microphone: bool,
    camera: bool,
    screen: bool,
}

fn text(index: usize, active: bool) -> String {
    let (label, status) = match index {
        0 => (
            "Микрофон",
            if active {
                "включён"
            } else {
                "выключен"
            },
        ),
        1 => (
            "Камера",
            if active {
                "включена"
            } else {
                "выключена"
            },
        ),
        _ => (
            "Демонстрация экрана",
            if active {
                "включена"
            } else {
                "выключена"
            },
        ),
    };
    format!("{label}: {status}")
}

pub fn setup<R: Runtime>(app: &App<R>) -> tauri::Result<()> {
    let create = |index: usize| {
        IconMenuItem::with_id(
            app,
            IDS[index],
            text(index, false),
            false,
            Some(Image::from_bytes(ICONS[index][0])?),
            None::<&str>,
        )
    };
    let items = [create(0)?, create(1)?, create(2)?];
    app.manage(DesktopCallControls {
        items,
        enabled: AtomicBool::new(false),
        separator: PredefinedMenuItem::separator(app)?,
        menu: OnceLock::new(),
    });
    Ok(())
}

pub fn bind_menu<R: Runtime>(app: &App<R>, menu: &Menu<R>) {
    let _ = app.state::<DesktopCallControls<R>>().menu.set(menu.clone());
}

fn set_visible<R: Runtime>(controls: &DesktopCallControls<R>, active: bool) -> Result<(), String> {
    let Some(menu) = controls.menu.get() else {
        return Ok(());
    };
    // Меню изменяется на главном потоке Tauri. На Linux нельзя заменить
    // уже назначенное трею меню целиком.
    let items: [&dyn IsMenuItem<R>; 4] = [
        &controls.items[0],
        &controls.items[1],
        &controls.items[2],
        &controls.separator,
    ];
    let existing = menu.items().map_err(|error| error.to_string())?;
    for (index, item) in items.into_iter().enumerate() {
        let present = existing.iter().any(|entry| entry.id() == item.id());
        if active && !present {
            menu.insert(item, 3 + index)
                .map_err(|error| error.to_string())?;
        } else if !active && present {
            menu.remove(item).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

pub fn reset<R: Runtime>(app: &AppHandle<R>) {
    if let Some(controls) = app.try_state::<DesktopCallControls<R>>() {
        controls.enabled.store(false, Ordering::SeqCst);
        let _ = set_visible(&controls, false);
    }
}

pub fn handle_action<R: Runtime>(app: &AppHandle<R>, id: &str) -> bool {
    let Some(index) = IDS.iter().position(|candidate| *candidate == id) else {
        return false;
    };
    if app
        .state::<DesktopCallControls<R>>()
        .enabled
        .load(Ordering::SeqCst)
    {
        let _ = app.emit_to("main", "sep-chat://call-device-action", DEVICES[index]);
    }
    true
}

#[tauri::command]
pub fn desktop_sync_call_controls<R: Runtime>(
    window: tauri::WebviewWindow<R>,
    snapshot: CallControlsSnapshot,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Устройства звонка управляются основным окном".into());
    }
    let controls = window.state::<DesktopCallControls<R>>();
    controls.enabled.store(false, Ordering::SeqCst);
    if !snapshot.active {
        return set_visible(&controls, false);
    }
    for (index, active) in [snapshot.microphone, snapshot.camera, snapshot.screen]
        .into_iter()
        .enumerate()
    {
        let item = &controls.items[index];
        item.set_text(text(index, active))
            .map_err(|error| error.to_string())?;
        item.set_icon(Some(
            Image::from_bytes(ICONS[index][usize::from(active)])
                .map_err(|error| error.to_string())?,
        ))
        .map_err(|error| error.to_string())?;
        item.set_enabled(snapshot.enabled)
            .map_err(|error| error.to_string())?;
    }
    set_visible(&controls, true)?;
    controls.enabled.store(snapshot.enabled, Ordering::SeqCst);
    Ok(())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use tauri::menu::MenuBuilder;

    #[test]
    fn tray_contains_devices_only_during_call() {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        setup(&app).unwrap();
        let menu = MenuBuilder::new(&app)
            .text("show", "Открыть")
            .text("minimize", "Свернуть")
            .separator()
            .text("inspect", "Открыть инспектор")
            .separator()
            .text("quit", "Выйти")
            .build()
            .unwrap();
        bind_menu(&app, &menu);
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let sync = |active, enabled, microphone| {
            desktop_sync_call_controls(
                window.clone(),
                CallControlsSnapshot {
                    active,
                    enabled,
                    microphone,
                    camera: false,
                    screen: false,
                },
            )
            .unwrap();
        };
        let ids = || {
            menu.items()
                .unwrap()
                .into_iter()
                .map(|item| item.id().0.clone())
                .collect::<Vec<_>>()
        };
        let idle = ids();
        sync(false, false, false);
        assert_eq!(ids(), idle);
        sync(true, true, true);
        assert_eq!(&ids()[3..6], &IDS);
        let active = ids();
        assert_eq!(active.len(), idle.len() + 4);
        sync(true, false, true);
        assert_eq!(ids(), active);
        let controls = app.state::<DesktopCallControls<tauri::test::MockRuntime>>();
        assert!(!controls.items[0].is_enabled().unwrap());
        assert!(controls.items[0].text().unwrap().contains("включён"));
        sync(false, false, false);
        assert_eq!(ids(), idle);
        sync(true, true, false);
        assert!(controls.items[0].is_enabled().unwrap());
        reset(app.handle());
        assert_eq!(ids(), idle);
    }
}
