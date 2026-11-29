# User Guide

## First launch

1. Open AI-Worker and install or start Ollama if it is not already running.
2. Use **Settings → Set up a local model** to choose or install a compatible model. Downloads begin only when requested.
3. Open **Settings → AI Agents** and connect your local MCP host.
4. Restart the host so it loads the AI-Worker tools.

## Run a task

Ask your host agent to call `start_agent_task` with your request, the active project path as `workspaceRoot`, and `capabilities:["workspace"]` when it needs to read project files. The host polls for completion and returns the result with source paths. The task runs on your local Ollama model; it does not fall back to a cloud model.

When the task proposes a file change, AI-Worker opens a review window with the target path, current contents, and proposed contents. Approve the proposal to write it or decline to leave the file unchanged.

## Public research

Public research is off by default. To allow a task to search the public web, enable the setting in AI-Worker and have the host pass `capabilities:["web"]`. Search terms and requested public URLs leave your device. Fetched results return to the host.

## Current app limits

The current Tauri app does not include voice input, browser automation, shell commands, WhatsApp, Firebase account services, or cloud model providers. These features may appear in legacy Electron source or older screenshots and documents, but they are not included in the supported Tauri installer.

For host behavior and task boundaries, see the [MCP guide](./MCP_GUIDE.md). For install and troubleshooting steps, see [Install AI-Worker](./INSTALLATION.md).
