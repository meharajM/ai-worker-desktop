# Tauri branch review

The desktop repository is the integration target. The review used `origin/main` at `423d22a` and compared committed history and local changes. Original worktrees remain available for recovery.

| Branch | Decision |
| --- | --- |
| `codex/tauri-consolidation` | Select the MCP startup fix, bounded reads and citation handling, model settings, import guidance, activity wording, and build commands. Leave generated assets and local reports out. |
| `codex/local-chat-e2e` | Keep current chat streaming, history and resource controls. Defer the separate llama runtime, model storage picker and associated packaging. These require their own supported runtime and migration design. The branch also carries older documentation and CI. |
| `codex/openduet-adoptions` | Main already has operation journaling, activity events and origin checks. The external worktree is merged by ancestry. The home worktree has additional uncommitted journal and activity changes. Preserve those for comparison if a concrete missing behavior is found. |
| `codex/installer-mcp-20261129` | Commit is already in main. The worktree path is missing. Keep the branch reference until any remaining local state is checked. |
| `codex/operation-journal` | Commits are already in main. No separate merge needed. |
| `codex/tauri-web-migration` | Commits are already in main. No separate merge needed. |
| `codex/tauri-web-plan` | Commits are already in main. Preserve as planning history. |
| `codex/full-app-redesign` | Commits are already in main. Preserve as history. |

The legacy Electron repository and website have separate histories. Review the local agent security tests for gaps in the Tauri boundary. The website SEO commits belong in the website repository. Default installer telemetry, old Electron stashes, benchmark output and generated Graphify files are outside the desktop merge. Preserve them locally for review.

The desktop main worktree has a pending host session limit increase. The MCP adapter still validates a limit of 16. Defer the increase until both sides and concurrency behavior are reviewed. Retain the original worktree changes.

The integration includes local checks for MCP, chat, imports, activity and native code. Platform installers and live model downloads still need separate release verification.
