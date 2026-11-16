# Development instructions

Read 开发实施指南.md and the relevant section of Days with Miku 产品设计文档.md before changing behavior.

- Keep one small TypeScript application. Add modules only for existing responsibilities; no speculative plugin or workflow framework.
- Only src/harness/ imports Pi packages. Product modules use the actual execution contract, not SDK internals.
- Work state belongs to src/work/. Frontends and companion tools use its public entry point.
- Workers and user sessions have ordinary Pi history, without the main persona, global memory or delegation tools.
- Keep the local backend independent of CLI/window lifetime. Persist important state before notifying clients.
- Preserve user changes. Do not silently reset repositories, replay interrupted side effects, or claim a returned result is verified.
- Never commit API keys, .miku state, transcripts or user workspaces. Do not print credentials in diagnostics.
- Validate meaningful behavior and module boundaries. Report scripted protocol checks separately from real-model task quality.
- Keep README commands and 开发实施指南.md progress accurate. Do not mark unrun verification complete.
