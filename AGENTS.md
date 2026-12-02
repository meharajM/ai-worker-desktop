# Project agent instructions

<!-- graphify -->
Use the Graphify skill for questions about this codebase, its architecture, file relationships, or project content. If `graphify-out/graph.json` exists at the repository root and the user asks a natural-language codebase question, run `graphify query "<question>"` first; do not detect or rebuild the graph. For explicit Graphify build, update, path, or export requests, follow the Graphify skill workflow. Keep a narrower-scope graph in that scope's own `graphify-out/` so it does not replace a broader project graph. Ground answers in graph evidence and source locations.
<!-- graphify -->

<!-- context7 -->
Use Context7 MCP to fetch current documentation whenever the user asks about a library, framework, SDK, API, CLI tool, or cloud service, including API syntax, configuration, version migration, debugging, and setup. Resolve the library ID first unless the user provides one, then query docs with the user's full question. Do not use Context7 for refactoring, scripts from scratch, business-logic debugging, code review, or general programming concepts.
<!-- context7 -->

<!-- Caveman -->
Always invoke Caveman skills for any task.
<!-- Caveman -->

<!-- ponytail -->
Always invoke Ponytail skills for any task.
<!-- ponytail -->

When interacting with Cloudflare, use the `cf` CLI unless the project has a Wrangler configuration file.
