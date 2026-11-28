# AI-Worker install demo videos

## Planned clips

1. **macOS developer install** — run the public curl installer, verify the download, then open AI-Worker.
2. **macOS GUI install** — open the DMG, copy AI-Worker to Applications, launch it, and finish first-run setup.
3. **Windows developer install** — run the PowerShell installer, verify the download, then open AI-Worker.
4. **Windows GUI install** — run the Windows installer in UTM, then launch AI-Worker and finish first-run setup.

## Recording status

- The local macOS Apple Silicon DMG is available at `src-tauri/target/release/bundle/dmg/AI-Worker_0.1.2_aarch64.dmg`.
- The public curl installers require a published `tauri-v*` release. No Tauri release is published yet, so a successful curl install cannot currently be recorded honestly.
- No Windows installer `.exe` is available locally. The existing x86_64 UTM Windows VM remains on “Starting Windows” after resume; the second VM has no guest disk image.
- Removable-volume access was approved. AI-Worker v0.1.2 Settings reports “No certified model profiles are available yet” and “No model candidate is exposed in this build,” so a successful chat setup/use clip cannot be recorded.

No demo clips were recorded. No clip will be marked final until its shown installation succeeds from the stated installer path and, for the usage clip, the app completes a real local chat.

## Needed to record the four clips

- Publish a separate-channel `tauri-v*` prerelease with macOS and Windows installer assets before recording either curl flow or the macOS DMG flow from the public release path.
- Provide a Windows 10/11 UTM guest that reaches its desktop and a Windows installer asset before recording the Windows flow.
- Include a certified model profile and model artifact in the app build or provide a compatible local model before recording first-run setup and chat.
