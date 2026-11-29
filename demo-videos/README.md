# AI-Worker install demos

The macOS clips use the public unsigned prerelease [tauri-v0.1.5](https://github.com/meharajM/ai-worker-desktop/releases/tag/tauri-v0.1.5).

## Clips

- `macos-developer-install.mp4` — public `curl` installer, checksum verification, then app and agent setup.
- `macos-dmg-install.mp4` — open the macOS DMG, copy AI-Worker to Applications, then review the agent list.
- Windows clips will be added after both macOS clips are complete.

Both files are silent 1080p walkthroughs assembled from captured installation screens and app screenshots.

## Install commands

macOS / Linux developer install:

```sh
curl -fsSL https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.sh | bash
```

Windows developer install:

```powershell
irm https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.ps1 | iex
```

GUI users can download the macOS DMG or Windows setup EXE from the same prerelease.

## Recording notes

- The `curl` install and app launch were verified earlier on this Mac. The DMG copy to `/Applications` completed. Reopening the copied app then crashed in macOS startup; the crash cause is unknown. The DMG clip uses the real Finder install frames and the previously captured v0.1.5 agent screen.
- Gemma 3 1B was detected locally, but the app reported less free memory than its 2 GB setup threshold during the recording. The clips do not claim a successful local chat.
- Windows is last by request. Its UTM guest was previously stuck in Windows OOBE and is not yet ready to record.
