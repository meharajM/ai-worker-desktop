//! Local chat IPC for the trusted Tauri main window.
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, Manager, State, WebviewWindow};

use crate::{
    bridge::{BridgeError, BridgeState, StatusRequest},
    model_runtime::ModelRuntime,
};

const MAX_PROMPT_LENGTH: usize = 8_000;

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LocalChatEvent {
    Ready,
    Token { content: String },
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum ChatError {
    Bridge(BridgeError),
    Runtime(&'static str),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalChatCancelReply {
    protocol_version: u8,
    owner_id: String,
    session_id: String,
    request_id: String,
    started: bool,
}

#[derive(Default)]
pub struct ChatState {
    active: Mutex<HashMap<(String, String), Arc<AtomicBool>>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalChatReply {
    protocol_version: u8,
    owner_id: String,
    session_id: String,
    request_id: String,
    content: String,
    provider: &'static str,
    model: String,
}

#[tauri::command]
pub fn chat_local(
    request: StatusRequest,
    prompt: String,
    window: WebviewWindow,
    app: AppHandle,
    bridge: State<'_, BridgeState>,
    runtime: State<'_, ModelRuntime>,
) -> Result<LocalChatReply, String> {
    bridge
        .authorize_model_request(&window, &request)
        .map_err(|_| "local chat request rejected".to_owned())?;
    validate_prompt(&prompt).map_err(str::to_owned)?;

    let inference = runtime.infer(&app, &prompt).map_err(str::to_owned)?;
    Ok(LocalChatReply {
        protocol_version: request.protocol_version,
        owner_id: request.owner_id,
        session_id: request.session_id,
        request_id: request.request_id,
        content: inference.content,
        provider: inference.provider,
        model: inference.model,
    })
}

#[tauri::command]
pub async fn chat_local_stream(
    request: StatusRequest,
    prompt: String,
    chat_request_id: String,
    on_event: Channel<LocalChatEvent>,
    window: WebviewWindow,
    app: AppHandle,
    bridge: State<'_, BridgeState>,
    chat: State<'_, ChatState>,
) -> Result<LocalChatReply, ChatError> {
    bridge
        .authorize_model_request(&window, &request)
        .map_err(ChatError::Bridge)?;
    validate_prompt(&prompt).map_err(ChatError::Runtime)?;
    validate_chat_request_id(&chat_request_id).map_err(ChatError::Runtime)?;
    let key = (request.session_id.clone(), chat_request_id);
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = chat
            .active
            .lock()
            .map_err(|_| ChatError::Runtime("local chat unavailable"))?;
        match active.entry(key.clone()) {
            std::collections::hash_map::Entry::Vacant(entry) => {
                entry.insert(Arc::clone(&cancel));
            }
            std::collections::hash_map::Entry::Occupied(_) => {
                return Err(ChatError::Runtime("local chat request already active"))
            }
        }
    }

    let result = tauri::async_runtime::spawn_blocking(move || {
        on_event
            .send(LocalChatEvent::Ready)
            .map_err(|_| "local chat channel closed")?;
        app.state::<ModelRuntime>().infer_cancellable_streaming(
            &app,
            &prompt,
            &cancel,
            &mut |content| {
                if on_event
                    .send(LocalChatEvent::Token {
                        content: content.to_owned(),
                    })
                    .is_err()
                {
                    cancel.store(true, Ordering::Release);
                }
            },
        )
    })
    .await;
    chat.active
        .lock()
        .map_err(|_| ChatError::Runtime("local chat unavailable"))?
        .remove(&key);
    let inference = result
        .map_err(|_| ChatError::Runtime("local chat unavailable"))?
        .map_err(ChatError::Runtime)?;
    Ok(LocalChatReply {
        protocol_version: request.protocol_version,
        owner_id: request.owner_id,
        session_id: request.session_id,
        request_id: request.request_id,
        content: inference.content,
        provider: inference.provider,
        model: inference.model,
    })
}

#[tauri::command]
pub fn chat_local_cancel(
    request: StatusRequest,
    chat_request_id: String,
    window: WebviewWindow,
    bridge: State<'_, BridgeState>,
    chat: State<'_, ChatState>,
) -> Result<LocalChatCancelReply, ChatError> {
    bridge
        .authorize_model_request(&window, &request)
        .map_err(ChatError::Bridge)?;
    validate_chat_request_id(&chat_request_id).map_err(ChatError::Runtime)?;
    let started = {
        let active = chat
            .active
            .lock()
            .map_err(|_| ChatError::Runtime("local chat unavailable"))?;
        active
            .get(&(request.session_id.clone(), chat_request_id))
            .map(|cancel| cancel.store(true, Ordering::Release))
            .is_some()
    };
    Ok(LocalChatCancelReply {
        protocol_version: request.protocol_version,
        owner_id: request.owner_id,
        session_id: request.session_id,
        request_id: request.request_id,
        started,
    })
}

fn validate_prompt(prompt: &str) -> Result<(), &'static str> {
    if prompt.trim().is_empty() {
        return Err("Enter a prompt for the local model.");
    }
    if prompt.encode_utf16().count() > MAX_PROMPT_LENGTH {
        return Err("Local prompt exceeds 8000 characters. Shorten it and retry.");
    }
    Ok(())
}

fn validate_chat_request_id(id: &str) -> Result<(), &'static str> {
    if id.is_empty()
        || id.len() > 64
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:".contains(&byte))
    {
        return Err("Invalid local chat request id.");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{validate_chat_request_id, validate_prompt};

    #[test]
    fn chat_request_id_accepts_uuids_and_rejects_unbounded_values() {
        assert!(validate_chat_request_id("123e4567-e89b-12d3-a456-426614174000").is_ok());
        assert!(validate_chat_request_id(&"a".repeat(64)).is_ok());
        assert!(validate_chat_request_id(&"a".repeat(65)).is_err());
        assert!(validate_chat_request_id("not valid").is_err());
        assert!(validate_chat_request_id("").is_err());
    }

    #[test]
    fn local_chat_prompt_is_nonempty_and_bounded_by_utf16_length() {
        assert_eq!(
            validate_prompt("  "),
            Err("Enter a prompt for the local model.")
        );
        assert!(validate_prompt(&"x".repeat(8_000)).is_ok());
        assert_eq!(
            validate_prompt(&"🧪".repeat(4_001)),
            Err("Local prompt exceeds 8000 characters. Shorten it and retry.")
        );
    }
}
