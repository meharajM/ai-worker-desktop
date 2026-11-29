# AI-Worker Workflows

These workflows describe the current Tauri desktop app.

## Read a project file

1. Connect your local MCP host through **Settings → AI Agents**, then restart the host.
2. Ask it to call `start_agent_task` with the active project path as `workspaceRoot` and `capabilities:["workspace"]`.
3. Have it poll `get_agent_task` and return the answer with the source paths.

Workspace reads are bounded to the granted root. Task prompts and file contents are not saved to AI-Worker chat or memory.

## Research public pages

1. Enable public research in AI-Worker Settings.
2. Ask the host to pass `capabilities:["web"]` and request public research in the task.
3. Review the sources in the returned result.

Search terms and requested URLs leave the device. The host receives the fetched results and may use a remote model.

## Propose a file change

1. Ask the host to request a specific file change inside the selected workspace.
2. Review the destination, current contents, and proposed contents in the AI-Worker task window.
3. Approve or decline the write.

No write is applied before approval. A declined, expired, cancelled, or stale proposal is not written.

The current Tauri app does not run browser automation, shell commands, voice workflows, or WhatsApp approvals. Those older workflows are not available in the supported installer.
