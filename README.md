# AI-Worker

[![CI](https://github.com/meharajM/ai-worker-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/meharajM/ai-worker-desktop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Stars](https://img.shields.io/github/stars/meharajM/ai-worker-desktop?style=social)](https://github.com/meharajM/ai-worker-desktop/stargazers)

**A local-first desktop subagent for MCP-compatible AI agents.** Hand off a bounded project task to an on-device model, get back a concise result with source paths, and review every proposed file write before it happens.

```mermaid
flowchart LR
  H[Host agent] -->|Task + selected workspace| W[AI-Worker background service]
  W -->|On-device inference| L[Local Ollama model]
  W -->|Bounded list, read, search| F[Selected project files]
  W -->|Proposed write| A[User reviews exact change]
  A -->|Approve| F
  W -->|Result + source paths| H
```

## What it does

- **Local inference:** MCP task inference uses an on-device Ollama model and never falls back to a cloud model. Apple Silicon development builds also expose an experimental pinned llama.cpp candidate; release installers currently rely on Ollama.
- **Scoped workspace access:** The host passes the active project path and explicitly grants workspace access. Reads are bounded; whole-file reads are limited to 16 KB. For text files up to 256 KiB, tasks can also request up to 64 lines at a time.
- **Useful handoffs:** Start a task, poll progress, answer a question, cancel work, and receive the result with source paths. Multiple host sessions can use the worker independently.
- **Approved writes:** A proposed file change pauses while AI-Worker shows the target, current contents, and exact proposed contents. No write happens before approval.
- **Optional public research:** Requires both the AI-Worker Settings opt-in and the host's `web` capability. Search terms and requested URLs leave the device; fetched results return to the host.
- **Two interfaces:** Open AI-Worker for the full desktop app. MCP hosts can start or reuse its background service; the compact task window appears during host activity and can sleep when idle.

## Privacy boundary

In **local-only** mode, AI-Worker inference stays on this device, cloud fallback is disabled, and Tauri public research is off. The MCP host still receives the task prompt and completed result; a remote host may process or transmit that text. Use a local host agent too when workspace data must remain on-device end to end.

Model downloads are network activity when you request them. Public research is a separate opt-in. MCP communicates with the app over loopback. AI-Worker's Tauri worker does not provide shell access, browser automation, or connected account services.

## Install

The Tauri installer scripts install the latest stable Tauri release and verify its checksum. No stable Tauri release is published yet, so use an exact reviewed tag to install the current prerelease. The current prerelease installers are unsigned and not notarized; on macOS, follow Apple's [Open Anyway steps](https://support.apple.com/en-us/102445) if Gatekeeper blocks the first launch.

macOS or Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.sh | bash
```

To install the currently published prerelease, explicitly pin its tag:

```sh
curl -fsSL https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.sh | bash -s -- --tag tauri-v0.1.5
```

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.ps1 | iex
```

To install that prerelease from PowerShell, pin its tag:

```powershell
$installer = irm https://raw.githubusercontent.com/meharajM/ai-worker-desktop/main/scripts/install.ps1
& ([scriptblock]::Create($installer)) -ReleaseTag tauri-v0.1.5
```

Installers include the MCP adapter and its Node runtime.

On first launch, install or start Ollama and choose **Set up a local model** if needed, then choose **Connect an AI agent**. Release builds currently use Ollama for local inference. The **Settings → AI Agents** page detects and can add AI-Worker to Codex, Claude Desktop, Claude Code, Cursor, VS Code editor MCP, GitHub Copilot CLI, OpenCode, Gemini CLI, Windsurf, or Cline (CLI or VS Code). Restart the host agent after connecting it. See [Install AI-Worker](./docs/INSTALLATION.md) for platform details.

ChatGPT web requires a remote HTTPS MCP endpoint. The local installer does not create or expose a tunnel.

## Run from source

Requires Node.js 22.12+, Rust, and the platform prerequisites for [Tauri](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/meharajM/ai-worker-desktop.git
cd ai-worker-desktop
npm install
npm run tauri:dev
```

Install Ollama and a local completion model if you want to use Ollama. To select a specific installed model for this run:

```sh
AI_WORKER_OLLAMA_MODEL=qwen3-vl:4b npm run tauri:dev
```

`ollama pull qwen3-vl:4b` is an optional model download. AI-Worker does not download Ollama models automatically. If no compatible local runtime is ready, inference reports a recoverable setup error and does not switch to a cloud provider.

## Use an AI agent

After connecting, ask the host agent to call `start_agent_task` with the active project root as `workspaceRoot`, `capabilities:["workspace"]`, and your full request. Ask it to poll `get_agent_task`, relay questions, wait for AI-Worker approval when needed, and return the result with source paths.

The host sends task prompts and results through MCP. AI-Worker runs task inference on-device and pauses proposed writes for desktop approval. If the host itself uses a remote model, it may process the handoff text remotely. The [MCP and host guide](./docs/AI_WORKER_READINESS_MCP.md) covers task behavior and other MCP clients.

Tauri also has a loopback A2A JSON-RPC endpoint. MCP is the documented, tested connection path; see the guide for A2A setup and its current limitations.

## Handoff savings and cost benchmark

```mermaid
flowchart LR
  H[Host agent] -->|task + selected context| W[AI-Worker local model]
  W -->|short answer + source paths| H
  W -. optional public research .-> N[Public web]
```

The repeatable benchmark reads one file, checks the returned package name and version against it, and counts the host-facing context before and after handoff:

```sh
ollama pull gemma3:1b # only if the model is not already installed
AI_WORKER_OLLAMA_MODEL=gemma3:1b npm run tauri:dev
# In another terminal, after the app reports the model ready:
npm run benchmark:handoff
```

### Measured file task

| Run | Model and token counter | Full-file context | Handoff context | Fewer input tokens |
| --- | --- | ---: | ---: | ---: |
| AI-Worker direct MCP task | Gemma 3 1B; Ollama `prompt_eval_count` | 521 tokens | 183 tokens | **338 (64.9%)** |
| Codex CLI replay | GPT-6 Luna; Codex `input_tokens` | 19,984 tokens | 19,677 tokens | **307 (1.5%)** |

Measured on 2026-11-28 for one read-only task against `src-tauri/Cargo.toml`; AI-Worker asked and received one clarification. Both paths returned the exact package name, version, and source. The Codex replay included its shared system/tool context, used no tools, and replayed the verified AI-Worker result instead of calling a live MCP server. It is one task, not an average across repositories.

### Approximate hosted-model cost

The Codex replay measured **307 fewer host input tokens**. Applying public uncached input rates gives this estimate for the same token reduction:

| Price reference | Input rate | Approx. saved per task | Per 1,000 matching tasks |
| --- | ---: | ---: | ---: |
| Codex replay model, GPT-6 Luna | $0.05 / MTok | $0.000015 | $0.015 |
| OpenAI GPT-6.2 Astra | $8 / MTok | $0.00246 | $2.46 |
| Claude Opus 5.5 | $4 / MTok | $0.00123 | $1.23 |
| Claude Fable 5.2 | $8 / MTok | $0.00246 | $2.46 |
| Kimi K3.1 Pro | $2 / MTok | $0.00061 | $0.61 |

These are **API-price equivalents, not measured charges**: the cross-provider rows assume the same 307-token reduction even though tokenizers differ. The figures cover uncached input only; they exclude output, cache behavior, subscriptions, local electricity, and any host/tool charges. Current rate cards: [OpenAI](https://developers.openai.com/api/docs/pricing), [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing), [GitHub Copilot](https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing), and [Moonshot Kimi](https://platform.kimi.ai/). Copilot converts usage to AI Credits and may cover it from a plan allowance before any overage. Antigravity uses plan quotas and optional credits, so there is no comparable fixed per-task price.

**For this small one-file task, the observed host reduction is modest:** about a quarter of a cent per task at an $8/MTok input rate. Do not read this as a broad savings guarantee. The direct AI-Worker count uses the local Ollama tokenizer and is not a provider-billing count; the host-side replay is the only billed-token-style measurement. No local inference cost is subtracted.

### Browser and computer-use operations

| Operation | Current Tauri worker | Measurement / cost status |
| --- | --- | --- |
| Workspace read/search | Supported within bounded workspace scope | Only the one-file read above has measured savings. |
| Public web research | Optional; requires the setting and host `web` capability | Search terms and requested URLs leave the device. No end-to-end web-task token result has been measured. OpenAI API web search, for comparison, charges $10 per 1,000 searches plus search-content tokens. |
| Browser clicks, screenshots, general computer use, or shell | Not provided by the Tauri worker | **No savings claimed.** These operations need a separate implementation and benchmark. |
| File writes | Supported only after desktop approval | No write task was benchmarked. |

For scale only, Anthropic documents about **6,610 input tokens** for its browser tool definitions and **4,520** for its computer toolset, before page data, screenshots, or answers. At Claude Fable 5.2's $8/MTok input rate, those definitions alone are about **5.3¢** and **3.6¢** per request. OpenAI's image guide counts a 1024 × 1024 high-detail screenshot as **1,229 input tokens** on GPT-6 Astra (about **1.23¢** at its $10/MTok input rate); real screenshots vary by size and detail. This is host-tool overhead, not an AI-Worker saving; the worker currently cannot run those browser/computer tools. See [Anthropic tool pricing](https://platform.claude.com/docs/en/about-claude/pricing), [OpenAI image token guide](https://developers.openai.com/api/docs/guides/images-vision), and [OpenAI web-search pricing](https://developers.openai.com/api/docs/pricing).

This is not a multi-host comparison: Codex GPT-6 Luna produced the only usable host replay. An attempted GPT-6.2 Astra run was rejected because that model is not available to the current Codex ChatGPT account. No valid Copilot, Antigravity, Claude, or Kimi host benchmark is included. The repeatable MCP benchmark sends token-count requests only to Ollama at `127.0.0.1`.

## Development

```sh
npm run web:typecheck
npm run web:build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

See [MCP readiness and host setup](./docs/AI_WORKER_READINESS_MCP.md) and the [docs index](./docs/README.md). Tauri is the active desktop target. Use `npm run dev` for development and `npm run build` for a native build. The legacy Electron app remains available for migration and rollback through `npm run electron:dev` and `npm run electron:build`.

---

If AI-Worker is useful to your workflow, [give the repository a star](https://github.com/meharajM/ai-worker-desktop/stargazers) and share the host/model combination you tested.
