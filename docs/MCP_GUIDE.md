# MCP Guide

The current Tauri app exposes itself as a local stdio MCP server through a bundled adapter. **Settings → AI Agents** installs or updates a connection in supported local MCP hosts. The adapter starts or reuses the desktop worker over authenticated loopback.

| Tool | Purpose |
| --- | --- |
| `get_runtime_status` | Check worker availability, privacy mode, and local model readiness. |
| `ask_local` | Send a bounded prompt to the local model without chat history, files, or tools. |
| `run_agent_task` | Run a synchronous, read-only handoff with optional bounded workspace access. |
| `start_agent_task` | Start a background task and return its task ID. Supports workspace access, optional public research, and approval-gated proposed writes. |
| `get_agent_task` | Poll task state, retrieve a pending question, or read the completed result and sources. |
| `answer_agent_question` | Reply to the question currently pending for a task. |
| `cancel_agent_task` | Request cooperative cancellation. |

The host must explicitly grant the workspace root with `capabilities:["workspace"]`. Reads are bounded to that root. A proposed write waits until the user reviews the destination and exact contents in AI-Worker. The task and its results remain in process memory and are lost when the app exits.

Public research requires both the user's Settings opt-in and `capabilities:["web"]` from the host. It sends search terms or requested public HTTPS URLs to external services. Keep secrets out of prompts and URLs. The fetched results are returned to the MCP host, which may be remote.

The current Tauri app does not connect to arbitrary third-party MCP servers and does not provide browser automation, shell execution, voice, or connected account services. For detailed host setup, task boundaries, and troubleshooting, see the [AI-Worker MCP readiness guide](./AI_WORKER_READINESS_MCP.md). Historical Electron behavior is documented separately in the legacy architecture notes.
