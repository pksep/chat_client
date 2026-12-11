use std::{collections::HashMap, future::Future};

use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tokio::sync::{oneshot, Mutex};
use webkit2gtk::{
    gio::{self, prelude::*},
    glib::{self, ToVariant, Variant},
};

const SERVICE: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";
const TIMEOUT_MS: i32 = 3_000;

#[derive(Default)]
pub struct LinuxNotifications(Mutex<Notifications>);

#[derive(Default)]
struct Notifications {
    proxy: Option<gio::DBusProxy>,
    owner: Option<glib::GString>,
    active: HashMap<u32, Notification>,
}

struct Notification {
    payload: Value,
    action_taken: bool,
}

fn actions(payload: &Value) -> &'static [(&'static str, &'static str)] {
    match payload["type"].as_str() {
        Some("new_message" | "ai_message")
            if super::desktop_notifications::is_message_notification(payload) =>
        {
            super::desktop_notifications::message_actions(payload)
        }
        Some("incoming_call") if payload["roomId"].as_str().is_some_and(|id| !id.is_empty()) => {
            super::desktop_notifications::CALL_ACTIONS
        }
        _ => &[],
    }
}

impl Notifications {
    async fn proxy<R: Runtime>(&mut self, app: &AppHandle<R>) -> Result<gio::DBusProxy, String> {
        if self
            .proxy
            .as_ref()
            .is_none_or(|proxy| proxy.connection().is_closed())
        {
            let proxy = gio::DBusProxy::for_bus_future(
                gio::BusType::Session,
                gio::DBusProxyFlags::DO_NOT_LOAD_PROPERTIES,
                None,
                SERVICE,
                PATH,
                SERVICE,
            )
            .await
            .map_err(|error| error.to_string())?;
            let handle = app.clone();
            proxy.connection().signal_subscribe(
                Some(SERVICE),
                Some(SERVICE),
                None,
                Some(PATH),
                None,
                gio::DBusSignalFlags::NONE,
                move |_, sender, _, _, signal, parameters| {
                    if !matches!(signal, "ActionInvoked" | "NotificationClosed") {
                        return;
                    }
                    let (app, sender, signal, parameters) = (
                        handle.clone(),
                        sender.to_owned(),
                        signal.to_owned(),
                        parameters.clone(),
                    );
                    glib::MainContext::default().spawn_local(async move {
                        handle_signal(&app, &sender, &signal, &parameters).await;
                    });
                },
            );
            self.proxy = Some(proxy);
        }
        let proxy = self.proxy.as_ref().unwrap();
        let owner = proxy.g_name_owner();
        if self.owner != owner {
            self.active.clear();
            self.owner = owner;
        }
        Ok(proxy.clone())
    }
}

async fn handle_signal<R: Runtime>(app: &AppHandle<R>, sender: &str, signal: &str, data: &Variant) {
    let storage = app.state::<LinuxNotifications>();
    let payload = {
        let mut state = storage.0.lock().await;
        if state.owner.as_deref() != Some(sender) {
            return;
        }
        if signal == "NotificationClosed" {
            if let Some((id, _)) = data.get::<(u32, u32)>() {
                state.active.remove(&id);
            }
            return;
        }
        let Some((id, action)) = data.get::<(u32, String)>() else {
            return;
        };
        let Some(notification) = state.active.get_mut(&id) else {
            return;
        };
        if notification.action_taken
            || (action != "default"
                && !actions(&notification.payload)
                    .iter()
                    .any(|(key, _)| *key == action))
        {
            return;
        }
        notification.action_taken = true;
        let mut payload = notification.payload.clone();
        if action != "default" {
            payload["action"] = Value::String(action.clone());
            if action == "reply" {
                payload["replyInApp"] = Value::Bool(true);
            }
        }
        payload
    };
    super::handle_notification_activation(app, payload.to_string());
}

async fn on_main<R, F, Fut>(app: AppHandle<R>, work: F) -> Result<bool, String>
where
    R: Runtime,
    F: FnOnce(AppHandle<R>) -> Fut + Send + 'static,
    Fut: Future<Output = Result<bool, String>> + 'static,
{
    let (complete, reply) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        glib::MainContext::default().spawn_local(async move {
            let _ = complete.send(work(handle).await);
        });
    })
    .map_err(|error| error.to_string())?;
    reply.await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn show_linux_notification<R: Runtime>(
    window: WebviewWindow<R>,
    title: String,
    body: Option<String>,
    payload: Value,
) -> Result<bool, String> {
    if window.label() != "main" || actions(&payload).is_empty() {
        return Ok(false);
    }
    on_main(window.app_handle().clone(), move |app| async move {
        let storage = app.state::<LinuxNotifications>();
        let mut state = storage.0.lock().await;
        let proxy = state.proxy(&app).await?;
        let replacement = state
            .active
            .iter()
            .find(|(_, existing)| {
                existing.payload["type"] == payload["type"]
                    && existing.payload["topicId"] == payload["topicId"]
            })
            .map(|(id, _)| *id)
            .unwrap_or_default();
        let mut buttons = vec!["default", "Открыть"];
        buttons.extend(
            actions(&payload)
                .iter()
                .flat_map(|(key, label)| [*key, *label]),
        );
        let is_call = payload["type"] == "incoming_call";
        let group_call = is_call && payload["topicType"] == "GROUP";
        let mut hints = HashMap::from([
            ("desktop-entry", "sep-chat".to_variant()),
            ("urgency", (if is_call { 2u8 } else { 1u8 }).to_variant()),
            ("suppress-sound", (!group_call).to_variant()),
        ]);
        if group_call {
            hints.insert("sound-name", "message-new-instant".to_variant());
        }
        let parameters = (
            "СЭП Чат",
            replacement,
            "sep-chat",
            title,
            glib::markup_escape_text(body.as_deref().unwrap_or_default()).to_string(),
            buttons,
            hints,
            if is_call { 0i32 } else { -1 },
        )
            .to_variant();
        let result = proxy
            .call_future(
                "Notify",
                Some(&parameters),
                gio::DBusCallFlags::NONE,
                TIMEOUT_MS,
            )
            .await
            .map_err(|error| error.to_string())?;
        let (id,) = result.get::<(u32,)>().ok_or("Не получен ID уведомления")?;
        state.active.remove(&replacement);
        state.active.insert(
            id,
            Notification {
                payload,
                action_taken: false,
            },
        );
        Ok(true)
    })
    .await
}

#[tauri::command]
pub async fn clear_linux_notifications<R: Runtime>(
    window: WebviewWindow<R>,
    topic_id: Option<String>,
    kind: Option<String>,
    event_id: Option<String>,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Ok(false);
    }
    on_main(window.app_handle().clone(), move |app| async move {
        let storage = app.state::<LinuxNotifications>();
        let mut state = storage.0.lock().await;
        if state.active.is_empty() {
            return Ok(true);
        }
        let proxy = state.proxy(&app).await?;
        let ids: Vec<_> = state
            .active
            .iter()
            .filter(|(_, notification)| {
                let payload = &notification.payload;
                topic_id
                    .as_deref()
                    .is_none_or(|topic| payload["topicId"] == topic)
                    && kind.as_deref().is_none_or(|kind| payload["type"] == kind)
                    && event_id
                        .as_deref()
                        .is_none_or(|id| payload["messageId"] == id || payload["roomId"] == id)
            })
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            state.active.remove(&id);
            // Плашка могла закрыться в оболочке до вызова из WebView.
            let _ = proxy
                .call_future(
                    "CloseNotification",
                    Some(&(id,).to_variant()),
                    gio::DBusCallFlags::NONE,
                    TIMEOUT_MS,
                )
                .await;
        }
        Ok(true)
    })
    .await
}
