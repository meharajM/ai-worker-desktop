# Installer and build scripts

## User installers

- `install.sh` downloads the latest stable Tauri installer for macOS or Linux, verifies its SHA-256 sidecar, installs it, and launches AI-Worker. Debian-based Linux uses the `.deb` package so `apt-get` can install required system libraries; other Linux distributions use AppImage. Pin a reviewed prerelease with `--tag tauri-v<version>`.
- `install.ps1` does the same for the per-user Windows installer. Pin a reviewed prerelease with `-ReleaseTag tauri-v<version>`.
- `install-mac.sh`, `install-linux.sh`, and `install-windows.ps1` are platform-specific aliases for those two scripts.
- `prepare-tauri-runtime.mjs` downloads the matching official Node.js archive for every target, verifies its published SHA-256, and bundles the executable and license. This avoids shipping package-manager launchers that depend on libraries installed only on the build machine.

Developer install commands:

```sh
curl -fsSL https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.sh | bash -s -- --tag tauri-v0.1.5
```

```powershell
$installer = irm https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.ps1
& ([scriptblock]::Create($installer)) -ReleaseTag tauri-v0.1.5
```

The default channel is stable-only and currently reports that no stable Tauri release is published. Neither installer requires Node.js, Python, or `uv` on the end user's machine.

## Package locally

Install Node.js 22.12+ and Rust 1.90+, then:

```sh
npm ci
npm run tauri:dev
npm run tauri:build
```

Tauri's build hooks prepare the bundled MCP runtime and build the frontend. Release builds run in [release-tauri.yml](../.github/workflows/release-tauri.yml) on macOS, Windows, Linux x64, and Linux ARM64 runners. Create and push `tauri-v<package-version>` for a stable draft or append a prerelease suffix such as `-rc.1` for a prerelease draft. The workflow checks the tag against the package version and requires a maintainer to review and publish the draft.

The older Electron build and Cloudflare publication scripts remain for the in-progress migration; they are not the Tauri user installer path.
