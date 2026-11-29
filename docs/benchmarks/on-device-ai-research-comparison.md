# On-device AI research comparison

**Status:** host-only baseline captured; AI-Worker public-read flow completed in isolation, but its answer quality was insufficient for a paired score.

## Shared prompt

> Research current on-device AI for personal assistants in 2026. In about 600 words, define it, summarize current phone and PC approaches, benefits and limits, hybrid patterns, and give a practical recommendation. Use five primary sources; state dates; no unsupported performance claims.

## Host-only run

**Run date:** 2026-11-29 (Asia/Kolkata)

**Method:** Codex host agent searched official platform documentation and one primary research paper, then synthesized this brief. Two search batches took about 12 seconds wall time in total; synthesis time was not independently timed.
**Sources:** five primary sources, listed below.

**Elapsed time:** 82 seconds from starting the host run through recording its text-token count (01:31:33–01:32:55 IST). This includes search, synthesis, and measurement.
**Visible text-token proxy:** 55 prompt tokens + 775 answer tokens = 830, using `o200k_base` via `js-tiktoken`. This excludes web-search result text delivered to the host, system/developer instructions, and internal reasoning, so it is not total Codex usage or billable cost. Word count: 521.

### Research brief

On-device AI means running a model or other inference workload on a phone or computer instead of sending each prompt to a remote model. It can work offline, lower per-request cloud costs, and keep prompt content on the device. It does not make a whole assistant automatically private: app telemetry, downloads, optional web search, sync, and cloud fallback can still use the network.

Phones increasingly expose managed system models. Android’s Gemini Nano runs through AICore, which handles model availability and hardware acceleration. Google describes local prompts as requiring no server call; its documentation also calls out limits in context size, supported hardware, and model capability, and documents hybrid routing for requests that need more capacity. This makes short summaries, classification, rewriting, and extraction natural local tasks; open-ended research is a poor fit without a separate retrieval path. [Android Gemini Nano documentation](https://developer.android.com/ai/gemini-nano), accessed 2026-11-29.

Apple’s Foundation Models framework gives apps a common API for on-device models, guided output, tool calling, and image understanding. Apple’s current developer documentation also exposes Private Cloud Compute and third-party server models through the same model interface. That supports a tiered design: handle bounded, routine actions locally, then route a user-approved complex task to a larger service. “Same API” does not mean “same data path”; the chosen model determines where inference happens. [Apple Foundation Models documentation](https://developer.apple.com/documentation/foundationmodels), accessed 2026-11-29.

On Windows, Phi Silica runs locally on Copilot+ PC NPUs and, under documented hardware and software requirements, on supported GPUs. Microsoft says the NPU path supports speculative decoding and prompt compression; its GPU path has higher latency and power use and lacks those features. Aion Instruct began a staged Windows Insider rollout in November 2026, while Microsoft’s documentation says retail rollout is planned for January 2027. Treat those availability statements as device and rollout dependent, not universal. [Microsoft Phi Silica documentation](https://learn.microsoft.com/en-us/windows/ai/apis/phi-silica), accessed 2026-11-29.

Open models offer another route when system APIs do not fit. Google’s May 20, 2025 Gemma 3n announcement describes text, image, video, and audio input for mobile-oriented models. Such vendor performance and memory claims describe Google’s tested setup; they are not a guarantee for a user’s device. [Google Gemma 3n announcement](https://developers.googleblog.com/en/introducing-gemma-3n/), published 2025-05-20.

The trade-off is model capability, hardware, and latency. A 2025 mobile measurement study found that, on its tested devices and workloads, sub-4B models could run locally but had quality limits relative to larger models; meaningful mobile output took over 30 seconds while the cloud services tested took under 10 seconds. Those are study-specific results, not a current universal benchmark. [“Are We There Yet? A Measurement Study of Efficiency for LLM Applications on Mobile Devices”](https://arxiv.org/abs/2504.00002), published 2025-03-10.

**Recommendation:** keep private, short, repetitive tasks local; use a local retrieval index for personal documents; and offer an explicit, visible opt-in before sending public search queries or content to any remote service. Route harder reasoning to a larger model only when the user accepts its data path. Benchmark on the target hardware with the actual task: measure answer quality, wall time, memory and battery use, model-download size, local tokens, and any host/cloud tokens. Do not claim “zero data leakage” unless every network path and fallback has been audited.

## Measurement notes

- No per-task Codex billing/token telemetry is available from this run. Count visible prompt/output and retrieved text with one tokenizer for the paired comparison; label it a text-token proxy, not a billable token total.
- AI-Worker now reports version `0.1.5`, `privacyMode=connected`, and a ready local model (`Ollama (local)`, `gemma3:1b`). The standalone local JSON smoke prompt succeeded.
- The saved public-research setting is on: the task passed the app's setting gate and entered `queued`/`running` with `capabilities:["web"]`. New and older preference files that omit this option now default on; an explicit saved `false` remains off.
- The exact shared task failed: DuckDuckGo returned an anti-bot challenge (`202`), which the app correctly rejected. A second attempt using the five baseline URLs directly failed because the local model returned an invalid task action. A single official-page retry reached the fetch stage but failed while reading the response; a minimal direct-page task also failed with an invalid local-model action. No answer to the exact shared prompt or comparison metrics were produced.
- Follow-up E2E used a separate temporary home and Tauri identifier so the stale user app stayed untouched. The app fetched the explicit Apple Foundation Models URL and completed a task with that source attached. The 1B model first returned malformed web actions; the installed 4B model completed after two parent clarification round trips. Its short answer included an App Store review claim not supported by the cited page. This confirms the fetch/task path, but does not meet the requested evidence quality or length, so it is not scored as a paired benchmark.
- HTML responses are now parsed to bounded visible page text, scripts/navigation are removed, and observations shrink to fit the serialized context cap. Those changes address the raw-HTML and context-limit failures seen in the E2E attempts.
- Score both answers blind after the AI-Worker run using the same 0–5 rubric: factual accuracy, source quality/recency, coverage of prompt, balance/limits, and clarity. Record separate median/total and quote disagreements.

## AI-Worker readiness check

**Latest check:** 2026-11-29 (Asia/Kolkata), after the user enabled the setting and the local model was warmed.

| Check | Observed result |
|---|---|
| App | Running; version 0.1.5 |
| Privacy mode | `connected` |
| Local model | Ready (`modelReady=true`, fresh status); local provider `Ollama (local)`, model `gemma3:1b` |
| `ask_local` smoke prompt | Returned `READY` via `Ollama (local)`, model `gemma3:1b` |
| Public web task | Explicit Apple page fetch and task completed in an isolated profile; 4B answer was under-length and included one unsupported claim |
| Saved web opt-in | Confirmed enabled because the web-capability task started; user enabled it in Settings |
| Ollama | Binary installed at `/opt/homebrew/bin/ollama`; loopback service running. Existing local models included `gemma3:1b` |
| Settings UI | User enabled **Let agent handoffs search public websites**; fresh and missing-field defaults are now enabled in source |

### Remaining blocker

The paired benchmark still needs a reliable answer to the shared 600-word task. DuckDuckGo returned an anti-bot challenge, and the tested direct-page answer was too short and not fully grounded. Do not score or compare outputs until AI-Worker completes the same prompt with evidence-backed content.

Enabling web research sends public search terms to DuckDuckGo and lets AI-Worker fetch requested public HTTPS pages. Returned findings enter the Codex host context. The benchmark uses only a public topic and no workspace or personal content.
