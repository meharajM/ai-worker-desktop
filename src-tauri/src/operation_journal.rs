use local_operation_journal::{Journal, Outcome, Page, State};
use serde::Deserialize;
use serde::Serialize;
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        mpsc::{self, Receiver, SyncSender},
        Mutex,
    },
    thread::{self, JoinHandle},
};

const QUEUE_CAPACITY: usize = 32;
const RUN_ID_BYTES: usize = 32;

type Work = Box<dyn FnOnce(&mut Journal) + Send + 'static>;

enum Message {
    Run(Work),
    Stop,
}

pub(crate) struct OperationJournal {
    sender: SyncSender<Message>,
    worker: Mutex<Option<JoinHandle<()>>>,
    pub(crate) run_id: String,
    staging_dir: PathBuf,
    unresolved_writes: Mutex<Vec<UncertainWrite>>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UncertainWrite {
    pub(crate) operation_id: String,
    pub(crate) relative_path: String,
}

impl OperationJournal {
    pub(crate) fn start(app_data_dir: PathBuf) -> Result<Self, String> {
        let staging_dir = app_data_dir
            .join("operations")
            .join("staging")
            .join("writes");
        let (sender, receiver) = mpsc::sync_channel(QUEUE_CAPACITY);
        let (ready_sender, ready_receiver) = mpsc::channel();
        let worker = thread::Builder::new()
            .name("operation-journal".into())
            .spawn(move || match initialize(&app_data_dir) {
                Ok((mut journal, _owner_lock, run_id)) => {
                    if ready_sender.send(Ok(run_id)).is_ok() {
                        run(receiver, &mut journal);
                    }
                }
                Err(error) => {
                    let _ = ready_sender.send(Err(error));
                }
            })
            .map_err(|error| format!("Could not start local operation journal: {error}"))?;

        let run_id = match ready_receiver.recv() {
            Ok(Ok(run_id)) => run_id,
            Ok(Err(error)) => {
                let _ = worker.join();
                return Err(error);
            }
            Err(_) => {
                let _ = worker.join();
                return Err("Local operation journal stopped during startup.".into());
            }
        };

        let host = Self {
            sender,
            worker: Mutex::new(Some(worker)),
            run_id,
            staging_dir,
            unresolved_writes: Mutex::new(Vec::new()),
        };
        let unresolved = host.with(load_unresolved_writes)?;
        *host
            .unresolved_writes
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = unresolved;
        Ok(host)
    }

    pub(crate) fn store_write_staging(
        &self,
        operation_id: &str,
        before: Option<&str>,
        proposed: &str,
    ) -> Result<String, String> {
        validate_operation_id(operation_id)?;
        let path = self.staging_dir.join(format!("{operation_id}.json"));
        let contents = serde_json::to_vec(&serde_json::json!({
            "before": before,
            "proposed": proposed,
        }))
        .map_err(|_| "Could not prepare private write staging.".to_owned())?;
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut created = false;
        let result = (|| {
            let mut file = options.open(&path)?;
            created = true;
            file.write_all(&contents)?;
            file.sync_all()?;
            sync_directory(&self.staging_dir)?;
            Ok::<(), std::io::Error>(())
        })();
        if let Err(error) = result {
            if created {
                let _ = fs::remove_file(&path);
            }
            return Err(format!("Could not persist private write staging: {error}"));
        }
        Ok(format!("staging/writes/{operation_id}.json"))
    }

    pub(crate) fn remove_write_staging(&self, operation_id: &str) {
        if validate_operation_id(operation_id).is_ok() {
            let _ = fs::remove_file(self.staging_dir.join(format!("{operation_id}.json")));
        }
    }

    pub(crate) fn unresolved_writes(&self) -> Vec<UncertainWrite> {
        self.unresolved_writes
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    pub(crate) fn with<T: Send + 'static>(
        &self,
        action: impl FnOnce(&mut Journal) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let (sender, receiver) = mpsc::channel();
        self.sender
            .send(Message::Run(Box::new(move |journal| {
                let _ = sender.send(action(journal));
            })))
            .map_err(|_| "Local operation journal is unavailable.".to_owned())?;
        receiver.recv().map_err(|_| {
            "Local operation journal stopped before completing the request.".to_owned()
        })?
    }

    pub(crate) fn shutdown(&self) {
        let _ = self.sender.send(Message::Stop);
        if let Some(worker) = self
            .worker
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take()
        {
            if worker.join().is_err() {
                eprintln!("[Operation journal] Worker stopped unexpectedly.");
            }
        }
    }
}

fn run(receiver: Receiver<Message>, journal: &mut Journal) {
    while let Ok(message) = receiver.recv() {
        match message {
            Message::Run(work) => work(journal),
            Message::Stop => break,
        }
    }
}

fn initialize(app_data_dir: &Path) -> Result<(Journal, File, String), String> {
    let directory = app_data_dir.join("operations");
    prepare_private_directory(&directory)?;
    prepare_private_directory(&directory.join("staging"))?;
    prepare_private_directory(&directory.join("staging").join("writes"))?;

    let owner_lock = acquire_owner_lock(&directory)?;
    let mut journal = Journal::open(directory.join("operations.sqlite3"))
        .map_err(|error| format!("Could not open local operation journal: {error}"))?;
    let previous_run = read_run_id(&directory.join("current-run"))?;
    let run_id = new_run_id()?;

    if let Some(previous_run) = previous_run {
        if previous_run == run_id {
            return Err("Local operation journal generated a duplicate run identity.".into());
        }
        let recovered = journal
            .recover_run(&previous_run)
            .map_err(|error| format!("Could not recover the previous task run: {error}"))?;
        if recovered.uncertain_operations > 0 || recovered.invalidated_approvals > 0 {
            eprintln!(
                "[Operation journal] Recovered {} uncertain operations and invalidated {} unused approvals.",
                recovered.uncertain_operations, recovered.invalidated_approvals
            );
        }
    }
    let reconciled = reconcile_uncertain_writes(&mut journal)?;
    if reconciled > 0 {
        eprintln!("[Operation journal] Reconciled {reconciled} interrupted workspace writes from verified file contents.");
    }

    write_run_id(&directory, &run_id)?;
    Ok((journal, owner_lock, run_id))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FileWriteIntent {
    workspace_root: String,
    relative_path: String,
    base_sha256: Option<String>,
    proposed_sha256: String,
    staging_ref: String,
}

fn reconcile_uncertain_writes(journal: &mut Journal) -> Result<usize, String> {
    let mut operations = Vec::new();
    let mut offset = 0u32;
    while operations.len() < 1_000 {
        let page = journal
            .operations_with_state(State::Uncertain, Page { limit: 100, offset })
            .map_err(|error| format!("Could not inspect interrupted operations: {error}"))?;
        if page.is_empty() {
            break;
        }
        let count = page.len() as u32;
        operations.extend(page);
        offset = offset.saturating_add(count);
        if count < 100 {
            break;
        }
    }

    let mut reconciled = 0;
    for operation in operations {
        if operation.intent.kind != "workspace-file-write" {
            continue;
        }
        let Ok(intent) =
            serde_json::from_value::<FileWriteIntent>(operation.intent.payload.clone())
        else {
            continue;
        };
        if !valid_sha256(&intent.proposed_sha256)
            || intent
                .base_sha256
                .as_deref()
                .is_some_and(|hash| !valid_sha256(hash))
            || intent.staging_ref != format!("staging/writes/{}.json", operation.intent.id)
        {
            continue;
        }
        let Ok(workspace) =
            crate::workspace::Workspace::new(Path::new(&intent.workspace_root), &[])
        else {
            continue;
        };
        let Ok(current) = workspace.read_if_exists(&intent.relative_path) else {
            continue;
        };
        let current_hash = current.as_deref().map(sha256_text);
        let outcome = if current_hash.as_deref() == Some(intent.proposed_sha256.as_str()) {
            Some(Outcome::Succeeded(serde_json::json!({
                "relativePath": intent.relative_path,
                "proposedSha256": intent.proposed_sha256,
                "recoveredBy": "current file matches proposed content"
            })))
        } else if current_hash == intent.base_sha256 {
            Some(Outcome::Failed(serde_json::json!({
                "relativePath": intent.relative_path,
                "verifiedUnchanged": true,
                "recoveredBy": "current file matches base content"
            })))
        } else {
            None
        };
        if let Some(outcome) = outcome {
            journal
                .resolve(&operation.intent.id, outcome)
                .map_err(|error| format!("Could not record recovered workspace write: {error}"))?;
            reconciled += 1;
        }
    }
    Ok(reconciled)
}

fn valid_sha256(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn load_unresolved_writes(journal: &mut Journal) -> Result<Vec<UncertainWrite>, String> {
    let operations = journal
        .operations_with_state(
            State::Uncertain,
            Page {
                limit: 100,
                offset: 0,
            },
        )
        .map_err(|error| format!("Could not inspect unresolved operations: {error}"))?;
    Ok(operations
        .into_iter()
        .filter(|operation| operation.intent.kind == "workspace-file-write")
        .filter_map(|operation| {
            serde_json::from_value::<FileWriteIntent>(operation.intent.payload)
                .ok()
                .filter(|intent| {
                    valid_sha256(&intent.proposed_sha256)
                        && intent.staging_ref
                            == format!("staging/writes/{}.json", operation.intent.id)
                })
                .map(|intent| UncertainWrite {
                    operation_id: operation.intent.id,
                    relative_path: intent.relative_path,
                })
        })
        .collect())
}

fn sha256_text(value: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(value.as_bytes()))
}

fn validate_operation_id(operation_id: &str) -> Result<(), String> {
    if operation_id.len() != RUN_ID_BYTES * 2
        || !operation_id.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("Local write operation identifier is invalid.".into());
    }
    Ok(())
}

fn prepare_private_directory(directory: &Path) -> Result<(), String> {
    match fs::symlink_metadata(directory) {
        Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
            return Err("Local operation journal directory is not a real directory.".into());
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir_all(directory).map_err(|error| {
                format!("Could not create local operation journal directory: {error}")
            })?;
        }
        Err(error) => {
            return Err(format!(
                "Could not inspect local operation journal directory: {error}"
            ));
        }
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(directory, fs::Permissions::from_mode(0o700)).map_err(|error| {
            format!("Could not secure local operation journal directory: {error}")
        })?;
    }
    Ok(())
}

fn acquire_owner_lock(directory: &Path) -> Result<File, String> {
    let path = directory.join(".owner.lock");
    let mut options = OpenOptions::new();
    options.create(true).read(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(path).map_err(|error| {
        format!("Could not open local operation journal ownership lock: {error}")
    })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(fs::Permissions::from_mode(0o600))
            .map_err(|error| {
                format!("Could not secure local operation journal ownership lock: {error}")
            })?;
    }
    file.try_lock().map_err(|error| match error {
        std::fs::TryLockError::WouldBlock => {
            "Another live AI-Worker process owns the local operation journal.".to_owned()
        }
        std::fs::TryLockError::Error(error) => {
            format!("Could not acquire local operation journal ownership: {error}")
        }
    })?;
    Ok(file)
}

fn read_run_id(path: &Path) -> Result<Option<String>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(format!(
                "Could not inspect local operation run identity: {error}"
            ))
        }
    };
    if metadata.file_type().is_symlink() || metadata.len() > (RUN_ID_BYTES * 2 + 1) as u64 {
        return Err("Local operation run identity is invalid.".into());
    }
    let mut bytes = Vec::with_capacity(RUN_ID_BYTES * 2 + 1);
    File::open(path)
        .and_then(|file| {
            file.take((RUN_ID_BYTES * 2 + 2) as u64)
                .read_to_end(&mut bytes)
        })
        .map_err(|error| format!("Could not read local operation run identity: {error}"))?;
    let run_id = std::str::from_utf8(&bytes)
        .map_err(|_| "Local operation run identity is invalid.")?
        .trim_end_matches('\n');
    if run_id.len() != RUN_ID_BYTES * 2 || !run_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Local operation run identity is invalid.".into());
    }
    Ok(Some(run_id.to_owned()))
}

fn write_run_id(directory: &Path, run_id: &str) -> Result<(), String> {
    let temporary = directory.join(format!(".current-run-{run_id}.tmp"));
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let result = (|| {
        let mut file = options.open(&temporary)?;
        file.write_all(run_id.as_bytes())?;
        file.write_all(b"\n")?;
        file.sync_all()?;
        fs::rename(&temporary, directory.join("current-run"))?;
        sync_directory(directory)?;
        Ok::<(), std::io::Error>(())
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(temporary);
        return Err(format!(
            "Could not persist local operation run identity: {error}"
        ));
    }
    Ok(())
}

#[cfg(unix)]
fn sync_directory(directory: &Path) -> std::io::Result<()> {
    File::open(directory)?.sync_all()
}

#[cfg(not(unix))]
fn sync_directory(_: &Path) -> std::io::Result<()> {
    Ok(())
}

fn new_run_id() -> Result<String, String> {
    let mut bytes = [0; RUN_ID_BYTES];
    getrandom::fill(&mut bytes)
        .map_err(|_| "Could not generate local operation run identity.".to_owned())?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

#[cfg(test)]
fn journal_error<T>(result: local_operation_journal::Result<T>) -> Result<T, String> {
    result.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use local_operation_journal::{Intent, NewTask, State};
    use serde_json::json;
    use std::{
        fs,
        time::{SystemTime, UNIX_EPOCH},
    };

    fn directory(label: &str) -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("ai-worker-journal-{label}-{nonce}"));
        fs::create_dir_all(&directory).unwrap();
        directory
    }

    #[test]
    fn journal_worker_owns_private_storage_and_recovers_only_the_dead_run() {
        let root = directory("restart");
        let first = OperationJournal::start(root.clone()).unwrap();
        let first_run = first.run_id.clone();
        let journal_run = first_run.clone();
        let staging_id = "b".repeat(64);
        assert_eq!(
            first
                .store_write_staging(&staging_id, Some("before"), "after")
                .unwrap(),
            format!("staging/writes/{staging_id}.json")
        );
        let staged = fs::read(first.staging_dir.join(format!("{staging_id}.json"))).unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&staged).unwrap(),
            json!({"before":"before","proposed":"after"})
        );
        assert!(first
            .store_write_staging(&staging_id, Some("changed"), "after")
            .is_err());
        assert_eq!(
            fs::read(first.staging_dir.join(format!("{staging_id}.json"))).unwrap(),
            staged
        );
        let second_live_host = match OperationJournal::start(root.clone()) {
            Ok(host) => {
                host.shutdown();
                panic!("second live host unexpectedly acquired journal ownership")
            }
            Err(error) => error,
        };
        assert!(second_live_host.contains("Another live AI-Worker process"));

        first
            .with(move |journal| {
                journal_error(journal.create_task(NewTask {
                    id: "task-restart".into(),
                    title: "Restart recovery".into(),
                }))?;
                journal_error(journal.propose(Intent {
                    id: "unused-approval".into(),
                    task_id: "task-restart".into(),
                    kind: "file-write".into(),
                    payload: json!({"target":"a.txt"}),
                }))?;
                journal_error(journal.approve(
                    "unused-approval",
                    &journal_run,
                    std::time::Duration::from_secs(300),
                ))?;
                journal_error(journal.create_task(NewTask {
                    id: "task-running".into(),
                    title: "Interrupted effect".into(),
                }))?;
                journal_error(journal.propose(Intent {
                    id: "running-effect".into(),
                    task_id: "task-running".into(),
                    kind: "file-write".into(),
                    payload: json!({"target":"b.txt"}),
                }))?;
                journal_error(journal.approve(
                    "running-effect",
                    &journal_run,
                    std::time::Duration::from_secs(300),
                ))?;
                journal_error(journal.begin("running-effect", &journal_run))?;
                journal_error(journal.create_task(NewTask {
                    id: "task-other-run".into(),
                    title: "Unrelated run".into(),
                }))?;
                journal_error(journal.propose(Intent {
                    id: "other-run-approval".into(),
                    task_id: "task-other-run".into(),
                    kind: "file-write".into(),
                    payload: json!({"target":"c.txt"}),
                }))?;
                journal_error(journal.approve(
                    "other-run-approval",
                    "another-live-run",
                    std::time::Duration::from_secs(300),
                ))?;
                Ok(())
            })
            .unwrap();
        first.shutdown();

        let second = OperationJournal::start(root.clone()).unwrap();
        assert_ne!(second.run_id, first_run);
        let states = second
            .with(|journal| {
                Ok((
                    journal_error(journal.operation("unused-approval"))?
                        .unwrap()
                        .state,
                    journal_error(journal.operation("running-effect"))?
                        .unwrap()
                        .state,
                    journal_error(journal.operation("other-run-approval"))?
                        .unwrap()
                        .state,
                ))
            })
            .unwrap();
        assert_eq!(states, (State::Pending, State::Uncertain, State::Approved));
        second.shutdown();

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(root.join("operations"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
            assert_eq!(
                fs::metadata(root.join("operations/.owner.lock"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn incompatible_journal_storage_fails_startup_closed() {
        let root = directory("incompatible");
        let operations = root.join("operations");
        fs::create_dir_all(&operations).unwrap();
        fs::write(operations.join("operations.sqlite3"), b"not sqlite").unwrap();
        let error = match OperationJournal::start(root.clone()) {
            Ok(host) => {
                host.shutdown();
                panic!("incompatible storage unexpectedly started")
            }
            Err(error) => error,
        };
        assert!(error.contains("Could not open local operation journal"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn restart_reconciles_only_files_matching_the_recorded_before_or_proposed_hash() {
        let root = directory("reconcile");
        let workspace_root = root.join("workspace");
        fs::create_dir_all(&workspace_root).unwrap();
        fs::write(workspace_root.join("applied.md"), "proposed").unwrap();
        fs::write(workspace_root.join("unchanged.md"), "base").unwrap();
        fs::write(workspace_root.join("edited.md"), "user edit").unwrap();

        let first = OperationJournal::start(root.clone()).unwrap();
        let run_id = first.run_id.clone();
        let path = workspace_root.display().to_string();
        first
            .with(move |journal| {
                for (name, relative_path) in [
                    ("applied", "applied.md"),
                    ("unchanged", "unchanged.md"),
                    ("edited", "edited.md"),
                ] {
                    let operation_id = match name {
                        "applied" => "a".repeat(64),
                        "unchanged" => "c".repeat(64),
                        _ => "d".repeat(64),
                    };
                    let staging_ref = format!("staging/writes/{operation_id}.json");
                    journal
                        .create_task(NewTask {
                            id: format!("task-{name}"),
                            title: "Workspace file change".into(),
                        })
                        .unwrap();
                    journal
                        .propose(Intent {
                            id: operation_id.clone(),
                            task_id: format!("task-{name}"),
                            kind: "workspace-file-write".into(),
                            payload: json!({
                                "workspaceRoot": path,
                                "relativePath": relative_path,
                                "baseSha256": sha256_text("base"),
                                "proposedSha256": sha256_text("proposed"),
                                "stagingRef": staging_ref,
                            }),
                        })
                        .unwrap();
                    journal
                        .approve(&operation_id, &run_id, std::time::Duration::from_secs(300))
                        .unwrap();
                    journal.begin(&operation_id, &run_id).unwrap();
                }
                Ok(())
            })
            .unwrap();
        first.shutdown();

        let second = OperationJournal::start(root.clone()).unwrap();
        let states = second
            .with(|journal| {
                Ok((
                    journal.operation(&"a".repeat(64)).unwrap().unwrap().state,
                    journal.operation(&"c".repeat(64)).unwrap().unwrap().state,
                    journal.operation(&"d".repeat(64)).unwrap().unwrap().state,
                ))
            })
            .unwrap();
        assert_eq!(states, (State::Succeeded, State::Failed, State::Uncertain));
        assert_eq!(second.unresolved_writes().len(), 1);
        assert_eq!(second.unresolved_writes()[0].relative_path, "edited.md");
        second.shutdown();
        let _ = fs::remove_dir_all(root);
    }
}
