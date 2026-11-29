use std::{
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::Duration,
};

use tauri::{
    utils::config::CapabilityEntry, AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_dialog::DialogExt;

use crate::external_mcp::{ActivitySnapshot, ExternalMcp};

const WINDOW: &str = "task-activity";
const IDLE_CLOSE_AFTER: Duration = Duration::from_secs(20);

#[derive(Default)]
pub struct ActivityWindowState {
    generation: AtomicU64,
}

impl ActivityWindowState {
    fn mark_shown(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::AcqRel) + 1
    }

    fn is_current(&self, generation: u64) -> bool {
        self.generation.load(Ordering::Acquire) == generation
    }
}

pub(crate) fn is_enabled<R: tauri::Runtime>(app: &AppHandle<R>) -> bool {
    let capabilities = &app.config().app.security.capabilities;
    capabilities.is_empty()
        || capabilities.iter().any(|entry| match entry {
            CapabilityEntry::Reference(id) => id == WINDOW,
            CapabilityEntry::Inlined(capability) => capability.identifier == WINDOW,
        })
}

#[tauri::command]
pub(crate) fn get_task_activity(
    window: WebviewWindow,
    external_mcp: State<'_, ExternalMcp>,
    journal: State<'_, crate::operation_journal::OperationJournal>,
) -> Result<ActivitySnapshot, String> {
    if !trusted_activity_window(&window) {
        return Err("Task activity is available only in the activity window.".into());
    }
    let mut snapshot = external_mcp.task_activity();
    snapshot.unresolved_writes = journal.unresolved_writes();
    Ok(snapshot)
}

#[tauri::command]
pub(crate) fn save_task_result(
    app: AppHandle,
    window: WebviewWindow,
    external_mcp: State<'_, ExternalMcp>,
    task_id: String,
) -> Result<(), String> {
    if !trusted_activity_window(&window) {
        return Err("Task results can be saved only from the activity window.".into());
    }
    let (prompt, result) = external_mcp
        .task_result(&task_id)
        .ok_or_else(|| "This completed task result is no longer available.".to_owned())?;
    let sources = if result.sources.is_empty() {
        String::new()
    } else {
        format!(
            "\n\n## Sources\n\n{}",
            result
                .sources
                .iter()
                .map(|source| format!("- {source}"))
                .collect::<Vec<_>>()
                .join("\n")
        )
    };
    let contents = format!(
        "# {}\n\n{}{}\n",
        prompt.chars().take(120).collect::<String>(),
        result.content,
        sources
    );
    let file_name = result_file_name(&prompt);
    app.dialog()
        .file()
        .set_file_name(file_name)
        .add_filter("Markdown", &["md"])
        .save_file(move |path| {
            if let Some(path) = path.and_then(|path| path.into_path().ok()) {
                if std::fs::write(path, contents).is_err() {
                    eprintln!("[Task activity] Could not save task result.");
                }
            }
        });
    Ok(())
}

fn result_file_name(prompt: &str) -> String {
    let stem = prompt
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
        .take(48)
        .collect::<String>()
        .trim_matches(|character| character == '-' || character == '_')
        .to_owned();
    format!(
        "{}.md",
        if stem.is_empty() {
            "task-result"
        } else {
            &stem
        }
    )
}

fn trusted_activity_window(window: &WebviewWindow) -> bool {
    window.label() == WINDOW && window.url().is_ok_and(|url| trusted_activity_url(&url))
}

fn trusted_activity_url(url: &Url) -> bool {
    #[cfg(any(target_os = "windows", target_os = "android"))]
    let (scheme, host) = ("http", "tauri.localhost");
    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    let (scheme, host) = ("tauri", "localhost");

    url.scheme() == scheme
        && url.host_str() == Some(host)
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

pub(crate) fn show<R: tauri::Runtime>(app: &AppHandle<R>, focus: bool) {
    app.state::<ActivityWindowState>().mark_shown();
    if !is_enabled(app) {
        return;
    }
    let main_thread_app = app.clone();
    let queued = app.run_on_main_thread(move || {
        let result = if let Some(window) = main_thread_app.get_webview_window(WINDOW) {
            window
                .unminimize()
                .and_then(|()| window.show())
                .and_then(|()| if focus { window.set_focus() } else { Ok(()) })
        } else {
            WebviewWindowBuilder::new(
                &main_thread_app,
                WINDOW,
                WebviewUrl::App("index.html?surface=task-activity".into()),
            )
            .title("Task activity · AI-Worker")
            .inner_size(420.0, 390.0)
            .min_inner_size(340.0, 280.0)
            .center()
            .focused(focus)
            .build()
            .map(|_| ())
        };
        if let Err(error) = result {
            eprintln!("[Task activity] Could not show window: {error}");
        }
    });
    if let Err(error) = queued {
        eprintln!("[Task activity] Could not schedule window: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(any(target_os = "windows", target_os = "android"))]
    const TRUSTED: &str = "http://tauri.localhost/";
    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    const TRUSTED: &str = "tauri://localhost/";

    #[test]
    fn activity_data_requires_the_bundled_local_origin() {
        assert!(trusted_activity_url(&Url::parse(TRUSTED).unwrap()));
        for untrusted in [
            "https://tauri.localhost/",
            "http://localhost/",
            "http://tauri.localhost:8080/",
            "http://user@tauri.localhost/",
            "https://example.com/",
        ] {
            assert!(!trusted_activity_url(&Url::parse(untrusted).unwrap()));
        }
    }

    #[test]
    fn result_file_names_are_bounded_and_safe() {
        assert_eq!(
            result_file_name("Summarize README.md!"),
            "SummarizeREADMEmd.md"
        );
        assert_eq!(result_file_name("../../"), "task-result.md");
        assert!(result_file_name(&"a".repeat(200)).len() <= 51);
    }
}

pub(crate) fn close_after_idle<R: tauri::Runtime>(
    app: &AppHandle<R>,
    is_idle: impl Fn() -> bool + Send + 'static,
) {
    let generation = app
        .state::<ActivityWindowState>()
        .generation
        .load(Ordering::Acquire);
    let app = app.clone();
    thread::spawn(move || {
        loop {
            thread::sleep(IDLE_CLOSE_AFTER);
            if !app.state::<ActivityWindowState>().is_current(generation) {
                return;
            }
            if is_idle() {
                break;
            }
        }
        let main_thread_app = app.clone();
        if let Err(error) = app.run_on_main_thread(move || {
            let state = main_thread_app.state::<ActivityWindowState>();
            if state.is_current(generation) && is_idle() {
                if let Some(window) = main_thread_app.get_webview_window(WINDOW) {
                    if let Err(error) = window.close() {
                        eprintln!("[Task activity] Could not close idle window: {error}");
                    }
                }
            }
        }) {
            eprintln!("[Task activity] Could not schedule idle close: {error}");
        }
    });
}
