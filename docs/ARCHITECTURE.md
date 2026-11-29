# AI-Worker Architecture

## Current desktop app

The current end-user app is the Tauri application in `src-tauri/` with a React UI in `src/renderer/`. The Electron application remains as a separate legacy runtime during migration; Tauri installers do not package the Electron application.

```mermaid
flowchart LR
  H[Local MCP host] -->|stdio| A[Bundled Node MCP adapter]
  A -->|authenticated loopback| R[Rust Tauri task manager]
  U[React WebView] -->|narrow native commands| R
  R -->|local inference| O[Ollama on this device]
  R -->|bounded workspace reads| W[Host-selected workspace]
  R -->|staged write| P[Desktop approval]
  P -->|approve| W
```

The adapter starts or reuses the Tauri worker and exposes the MCP task tools. It uses the bundled Node runtime and local loopback transport. Task inference uses a local Ollama model and does not fall back to a cloud model. Public research is a separate opt-in capability; it sends search terms or requested public URLs to external services.

The MCP host explicitly grants a workspace root. Reads are bounded to that root. Proposed writes pause for review of the target, current contents, and proposed contents. Approved writes are journaled and checked during restart recovery. Task state and task results remain in process memory and are lost when the app exits.

## Data and migration boundary

Tauri stores its own setup preferences, chat history, and imported memory under its app data directory. Legacy Electron data and connected-service state remain in the Electron profile. Migration is explicit and incomplete: credentials, workspace grants, approvals, attachments, browser profiles, and some preferences are not transferred automatically. Keep the Electron app and its data until the documented migration, update, and rollback gates pass.

The Tauri app is still a reduced product compared with Electron. Memory search is not yet part of task planning, and feature parity, target-hardware certification, and migration/rollback gates remain open. See the [desktop product plan](../plans/local-desktop-product-plan.md) and the [release gates](../plans/luna-implementation-cards.md#phase-6--macos-then-windows).

## Other repository projects

The current workspace also contains `home-mini-ai-bridge-prod/`, a separate experimental LAN service. It accepts typed or externally recognized transcripts; it does not capture audio from a Home Mini microphone. It is not part of the Tauri desktop app or its release workflow, and it is currently untracked in this checkout.

## Legacy Electron design

[`architecture.md`](../architecture.md) contains historical Electron diagrams and migration notes. Use this page for the current Tauri release architecture; consult the legacy document only for Electron behavior and migration context.
