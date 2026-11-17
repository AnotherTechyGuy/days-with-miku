# Development instructions

Read 开发实施指南.md and the relevant section of Days with Miku 产品设计文档.md before changing behavior.

- Keep one small TypeScript application. Add modules only for existing responsibilities; no speculative plugin or workflow framework.
- Only src/harness/ imports Pi execution packages. Only src/terminal/ imports pi-tui for presentation; do not embed Pi InteractiveMode or expose execution SDK objects to the frontend. Product modules use the actual execution contract, not SDK internals.
- Work state belongs to src/work/. Frontends and companion tools use its public entry point.
- The companion defaults to delegating execution tasks, including short ones, and continues existing workers for follow-up work. Keep this role guidance in src/companion/ alongside the editable persona; retain full harness tools and nonblocking delegation without a task classifier or mandatory workflow.
- The companion has an automatic private cwd and no project selection. Creating a user session or worker requires an explicit directory; never fall back to a global workspace or the backend cwd. Resolve user-entered relative paths in the client before sending absolute paths. Personal data has a stable user-level location registration; preserve existing configuration and history in place and retain MIKU_HOME as an explicit absolute override.
- Sessions and workers use the selected project directory directly and may run concurrently in the same directory. Do not automatically create copies/worktrees, lock a directory for an agent run, or snapshot/apply every turn. Models coordinate shared edits and preserve others' changes. Only create a worktree when explicitly requested. Keep existing copies and file history; legacy file operations remain in src/workspace/ behind its public entry and open only on explicit history access. Do not include legacy file state in ordinary conversation snapshots/events or restore copy-creation code.
- Route ordinary input, steering, follow-up messages and continuation through work's single message entry. One execution per session; next-turn messages are persisted and do not replay automatically after stop or restart. Do not add requirement versions or semantic stale-result states.
- User input queues by default while busy; explicit steering may promote a queued message without resending it later. The main agent chooses the delivery mode for workers. Pi resources install once under the shared data directory; keep SDK resource loading and lifecycle in harness.
- Terminal clients use HTTP/SSE through src/client.ts and the transport types in src/protocol.ts. Display caches and drafts are frontend state; task/session facts remain in the backend. No frontend imports of backend implementation or database access.
- Workers and user sessions have ordinary Pi history, without the main persona, global memory or delegation tools.
- Keep the local backend independent of CLI/window lifetime. Persist important state before notifying clients.
- Preserve user changes. Do not silently reset repositories, replay interrupted side effects, or claim a returned result is verified.
- Never commit API keys, .miku state, transcripts or user workspaces. Do not print credentials in diagnostics.
- Validate meaningful behavior and module boundaries. Report scripted protocol checks separately from real-model task quality.
- Keep README commands and 开发实施指南.md progress accurate. Do not mark unrun verification complete.
