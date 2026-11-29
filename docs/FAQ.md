# Frequently Asked Questions

## What is AI-Worker?

AI-Worker is a local-first desktop subagent for MCP-compatible AI agents. It can inspect a host-selected workspace, run a task with a local model, and return a result with source paths. Each proposed file write waits for desktop approval.

## Does task data stay on my computer?

Task inference runs through Ollama on your device and does not fall back to a cloud model. The MCP host receives the task prompt and result, so a host agent using a remote model may process that text remotely. Workspace file contents are not saved to AI-Worker chat or memory. Optional public research is disabled by default; enabling it sends search terms or requested URLs to public services and returns fetched results to the host.

Model downloads and application updates use the network when requested. Use a local MCP host as well if the entire workflow must remain on-device.

## Which models are supported?

Release installers use local Ollama models. Follow **Settings → Set up a local model** to install or select one. AI-Worker does not download a model without an explicit request. An experimental llama.cpp candidate exists for development builds and is not enabled in release installers.

## Does the current app support voice, browser automation, shell commands, or cloud model providers?

No. Those integrations belong to the legacy Electron code or are not implemented in the current Tauri app. The Tauri worker provides bounded workspace tools, optional public web research, and approval-gated file writes.

## How do I connect an agent?

Use **Settings → AI Agents** to configure a supported local MCP host, then restart that host. See the [quick start](./QUICK_START.md) and [MCP guide](./MCP_GUIDE.md).

## Can I use AI-Worker offline?

The app's task inference can run offline when Ollama and a compatible model are already installed and public research is off. The MCP host may still use a remote model, and downloading models, updates, or installers requires network access.
