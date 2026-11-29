# Install AI-Worker

The [Tauri releases page](https://github.com/meharajM/ai-worker-desktop/releases?q=tauri-v&expanded=true) currently contains prereleases, but no stable Tauri release is published yet. Review release notes and checksums before installing. The scripts select stable releases only; use an exact tag to install a prerelease. The release bundle includes the MCP adapter and Node runtime, so end users do not need Git, Node.js, Rust, Python, or `uv`.

## Install from a terminal

macOS or Linux users can install the latest stable Tauri release with:

```sh
curl -fsSL https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.sh | bash
```

Windows users can install the latest stable Tauri release from PowerShell:

```powershell
irm https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.ps1 | iex
```

The script detects your operating system and CPU, downloads the matching current Tauri installer, checks its SHA-256 file, and installs it. macOS installs to `/Applications` when writable or `~/Applications`; Debian-based Linux installs the `.deb` with `apt-get` so required system libraries are resolved automatically (using `sudo` when needed); other Linux distributions install the AppImage under `~/.local/bin`; Windows starts the per-user installer and silently installs WebView2 when it is missing.

To install the currently published prerelease, pin the tag after reviewing it:

```sh
curl -fsSL https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.sh | bash -s -- --tag tauri-v0.1.5
```

```powershell
$installer = irm https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.ps1
& ([scriptblock]::Create($installer)) -ReleaseTag tauri-v0.1.5
```

## Download an installer

Use the [AI-Worker Tauri releases](https://github.com/meharajM/ai-worker-desktop/releases?q=tauri-v&expanded=true) to download an installer directly:

| Platform | Installer |
| --- | --- |
| macOS Apple silicon | `.dmg` |
| macOS Intel | `.dmg` |
| Windows x64 | per-user `.exe` setup |
| Debian/Ubuntu x64 or ARM64 | `.deb` |
| Other Linux x64 or ARM64 | `.AppImage` |

The currently published prerelease installers are unsigned and not notarized. macOS may require **Open Anyway** on first launch. The `tauri-v<version>` workflow requires signing secrets before it builds signed installers. Tags with a prerelease suffix create prerelease drafts; plain version tags create stable drafts. A maintainer must review and publish a draft. Tauri releases remain separate from legacy Electron releases.

## First launch

1. Open AI-Worker.
2. Install or start Ollama, then choose **Set up a local model** if needed. Current release builds use Ollama for local inference and do not fall back to a cloud model.
3. Choose **Connect an AI agent** on the welcome screen, or open **Settings → AI Agents**.
4. Connect one or more installed agents, then restart each agent.
5. In the agent, ask it to use AI-Worker for a bounded task in the active project. For workspace access, the host must grant the project root. A proposed file write pauses for your review in AI-Worker.

The one-click setup detects supported clients and lets you add AI-Worker to Codex, Claude Desktop, Claude Code, Cursor, VS Code editor MCP, GitHub Copilot CLI, OpenCode, Gemini CLI, Windsurf, and Cline (CLI or VS Code). It adds only an AI-Worker MCP entry to the selected host's user configuration. ChatGPT web needs a remote HTTPS MCP endpoint; this installer does not create or expose a tunnel.

## Troubleshooting

- **The agent does not show AI-Worker tools:** restart the agent after connecting it; check that its config path is writable.
- **The app reports that no local model is ready:** install or start Ollama, then use Settings to install a compatible Ollama model. AI-Worker starts model downloads only after you request them.
- **Linux reports a FUSE error:** install your distribution's AppImage/FUSE support or run the installer on Debian/Ubuntu to use its `.deb` package.
- **The first launch is blocked by macOS or Windows:** the release needs platform signing and notarization credentials to remove operating-system publisher warnings. If a build is unsigned, use the OS's explicit open/run confirmation; do not disable its security checks globally.

Developers building from source should follow [Development](./DEVELOPMENT.md). The separate [MCP guide](./AI_WORKER_READINESS_MCP.md) covers host behavior and manual setup.
