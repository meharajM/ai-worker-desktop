# Security Policy

## Current Tauri application

The supported desktop app uses a React WebView, a Rust task manager, and a bundled MCP adapter that communicates with the app over authenticated loopback. The WebView receives only the commands listed in the Tauri capability configuration. Keep native commands narrow, validate their inputs at the Rust boundary, and avoid exposing filesystem or process access directly to the UI.

Workspace access is granted explicitly by the MCP host and bounded to the selected root. File reads are limited in size. Proposed writes stop for desktop review of the target, current contents, and proposed contents. The app does not run shell commands or browser automation. Task inference uses a local Ollama model and has no cloud fallback. Public research is off by default and requires both the user's Settings opt-in and the host's `web` capability; search terms and requested URLs leave the device.

`src/` also contains the legacy Electron application and integrations. Electron-specific security controls in that code apply only to that runtime; they do not describe the Tauri app or substitute for its capabilities and Rust validation.

## Reporting a vulnerability

Please do not open a public GitHub issue for an unpatched security vulnerability. Email **security@aiworker.app** or **team@aiworker.app** with a description, steps to reproduce, and a proof of concept when available. Avoid accessing other people's data, disrupting service, or publicly disclosing an unpatched issue before coordinating a fix.
