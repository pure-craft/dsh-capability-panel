# Capability Panel

Capability Panel adds a side panel for inspecting and toggling the capabilities available to a session:

- **Skills**: view loaded skills and disable or re-enable them per session.
- **MCP**: inspect configured MCP servers and their tools; restart a declared server or toggle individual tools.
- **System tools**: inspect the tools exposed to the session and toggle them without restarting the agent.
- **Presets**: manage preset-level tool and skill defaults, and inspect each preset's current roster.
- **CLI**: view CLI connectors registered through DSH's `connectorAccounts`/`cliAccounts`, including third-party connectors, and register local CLI channels for prompts.
- **Insights**: show aggregated tool-call counts per preset/scene and session-based usage summaries.

## Data and storage

- Plugin configuration is stored in DSH's profile Config entry (`Config` schema): CLI registrations, preset tool/skill defaults, per-session overrides, and the insights-entry visibility flag.
- Tool usage statistics are stored in the `capability_panel_stats` DSH storage domain; a legacy `$DSH_HOME/capability-panel/stats.jsonl` file is imported once and renamed to `stats.jsonl.migrated`.
- Aggregated insights checkpoints are stored in the `capability_panel_insights` DSH storage domain.
- The plugin reads session event logs (when the host exposes `sessionQuery`/`sessionPersistence`) to aggregate tool-call statistics, and reads tool command names from the same session event stream. It does not send session content anywhere.
- All HTTP endpoints live under `/api/capability-panel` and are protected by DSH's own web server authentication; no additional loopback-only guard is applied.
