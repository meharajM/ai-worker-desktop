# Developer setup

End users can use the installer channels described in [Install AI-Worker](./INSTALLATION.md). This page covers running AI-Worker from source.

## Prerequisites

- Node.js 22.12 or newer and npm
- Rust 1.90 or newer
- The platform-specific Tauri prerequisites for [macOS, Windows, or Linux](https://v2.tauri.app/start/prerequisites/)

Python, `uv`, and a separate Node install are not needed by an installed user. A source build includes the local MCP adapter and prepares a matching Node runtime under `.build/tauri-runtime/`.

## Run locally

```sh
git clone https://github.com/meharajM/ai-worker-desktop.git
cd ai-worker-desktop
npm ci
npm run tauri:dev
```

Tauri's dev hook prepares the MCP runtime and builds the frontend. Install or start Ollama and use Settings to install a compatible model when requested. Model downloads are network activity. Apple Silicon development builds also expose an experimental pinned llama.cpp candidate; release builds currently use Ollama.

## Build a local installer

```sh
npm run tauri:build
```

The platform installer is written under `src-tauri/target/release/bundle/`. Tauri release builds run from `tauri-v<package-version>` tags using [.github/workflows/release-tauri.yml](../.github/workflows/release-tauri.yml); a `-beta.1` or `-rc.1` suffix creates a prerelease draft, while a plain version creates a stable draft. The workflow checks the tag against `package.json`. The separate `v<version>` tags produced by the legacy auto-tag workflow do not start this Tauri release workflow. Each draft contains `.dmg` files for both Mac architectures, a Windows x64 `.exe`, and Linux x64/ARM64 `.AppImage` packages. Linux builds also create `.deb` files. A maintainer must review and explicitly publish the completed draft.

Release builds require GitHub Actions secrets for signing: macOS needs a base64 Developer ID `.p12` (`APPLE_CERTIFICATE`), its password (`APPLE_CERTIFICATE_PASSWORD`), the exact identity name (`APPLE_SIGNING_IDENTITY`), an ephemeral keychain password (`KEYCHAIN_PASSWORD`), Apple ID (`APPLE_ID`), app-specific password (`APPLE_PASSWORD`), and team ID (`APPLE_TEAM_ID`). Windows needs a base64 Authenticode PFX (`WINDOWS_CERTIFICATE`) and its password (`WINDOWS_CERTIFICATE_PASSWORD`). The workflow signs and notarizes the macOS app, separately notarizes and staples the DMG, and verifies the Windows installer signature. It only assembles verified files into the GitHub draft after every platform job passes. Linux artifacts include SHA-256 checksums. A maintainer must explicitly review and publish the completed draft.

## Connect local agents

Open **Settings → AI Agents** in the app to add or remove AI-Worker from Codex, Claude Desktop, Claude Code, Cursor, VS Code editor MCP, GitHub Copilot CLI, OpenCode, Gemini CLI, Windsurf, or Cline (CLI or VS Code). Restart a host after changing its configuration. The app modifies only its own MCP entry and leaves other entries alone.
