# dsh-capability-panel

[![npm](https://img.shields.io/npm/v/dsh-capability-panel)](https://www.npmjs.com/package/dsh-capability-panel) [![CI](https://github.com/pure-craft/dsh-capability-panel/actions/workflows/check.yml/badge.svg)](https://github.com/pure-craft/dsh-capability-panel/actions/workflows/check.yml) [![license](https://img.shields.io/npm/l/dsh-capability-panel)](LICENSE)


English | [中文](README.md) | [日本語](README.ja.md) | [한국어](README.ko.md)

**One panel to manage MCP servers, skills, and tools for your DeepSeek Harness agent — see what it can actually reach right now, and switch any of them per session or per preset.**

A skills & MCP management panel: every skill, every MCP server, and every system tool carries its true in-context state, plus a switch that takes effect on the very next model step.

![The capability panel in a live session: skills with load-state pills, MCP servers grouped, per-row switches](docs/images/panel-session.png)

---

## At a glance (agent quick reference)

| | |
|---|---|
| What | A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`) web plugin: a skill and MCP management panel that lists the live session's skills, MCP servers, and system tools with their true in-context state, plus switches to toggle them |
| Use it to | answer "why doesn't the agent know this skill"; see whether a loaded skill survived pruning/compaction; turn a tool or MCP server off for one session only; set per-preset default capabilities; count blocked tool calls after a disable |
| Install | `dsh plugin --profile web add dsh-capability-panel` (then restart dsh) |
| Requires | DSH 0.4 web UI (`^0.4.0-rc.1`; see `engines.dsh` for the exact range). The host provides all `@deepseek-ai/*` peers |
| Data | Settings live in this plugin entry's volatile Config inside the active profile patch (written through the host `configEditor`); blocked-attempt stats live in the host `storageDomain` as `capability_panel_stats`, and global insights checkpoints as `capability_panel_insights`; `/api/capability-panel` is protected by the host webServer authentication |
| Package | `dsh-capability-panel` on npm; bundle id `capability-panel` |

## Why

A skill being *installed* and a skill being *in the model's context right now* are two different facts — and only the second one answers "why doesn't my agent know this?" Between them sits context management: the tool-result pruner truncates long payloads, and compaction replaces whole spans of history with a summary. A skill you watched load five minutes ago may be partially or fully gone from the model's view, while its load record sits in the durable log forever, pretending otherwise.

And sometimes you simply want the model to stop reaching for one tool in one conversation — not uninstall a plugin, not edit a config file and restart. Just this session, from the next step on.

This plugin turns both into one panel at the right of the composer.

## Features: skill, MCP, and tool management

- **Ground-truth load states.** Every skill reports what the model actually sees on the next request: `loaded` (full instructions in context), `truncated` (the pruner kept head & tail, cut the middle), `evicted` (compaction took it entirely), or `not loaded` — plus a cumulative load count, so a skill reloaded after eviction reads `loaded ×2`.
- **Per-session switches that survive restarts.** Turn a skill, tool, or whole MCP server off for the current conversation. The switch applies from the next prompt assembly, stays bound to that session across a dsh restart, and never touches another session or the conversation history.

> **DSH core limitation:** `tools.restrict()` currently removes inherited tools from model-visible schemas but cannot remove tools registered on the agent itself. When an agent-owned tool is turned off, its definition still occupies model request context. The plugin guards execution and tells the model not to call it, but cannot promise schema removal until DSH provides an opt-in core API. This is tracked separately in [Issue #14](https://github.com/pure-craft/dsh-capability-panel/issues/14).

- **Preset defaults.** Left navigation → Capability Panel stores defaults per agent preset. Sessions can override these defaults. Shell and terminal tools are under Tools.
- **CLI usage registry.** In the CLI tab, enter a command name and usage notes, then save. Enable the entry for each preset that should receive the notes as agent context. Registration does not check whether commands are installed, install or run them, or grant tool permissions. Do not put passwords or tokens in usage notes: the notes are sent to the model. CLI connectors registered through the official mechanism (including third-party ones) are listed read-only with their connector names and package names; the official Feishu, WeCom, DingTalk, and Tencent Meeting connectors also get their command names. The connector still owns installation, executable paths, and accounts, and matching local entries are flagged.
- **MCP grouped by server.** Two hundred tools behind two servers stay scannable: collapse to one row per server, flip the whole server in one write.
- **Offline servers stay listed.** An MCP server configured in `mcpManager` but currently registering no tools (a local on-demand service that isn't running) still gets a row — marked honestly as "no tools registered", showing the positions already stored off for it, with a **Reload** button that retries the connection through `mcpManager.restart()`. Late-registered tools also pick up the session's stored defaults automatically.
- **Grouped by source.** Skills cluster under labeled divider rules by their raw discovery directory (`~/.dsh/skills`, project-relative paths, middle-ellipsized when long); MCP servers are distinguished by host or owning preset — "where did this skill come from" is answered at a glance.
- **One click to the source folder.** Hover a group divider and a folder icon appears; clicking it opens that source directory through the host `desktopFiles` service. A deployment policy that forbids local opening, or a host without the desktop-files service, gets an explicit unavailable response instead of a private shell fallback.
- **Blocked-attempt counts.** If the model still calls a capability after you turned it off, the panel counts it — the signal that the model is acting from memory and the switch needs a louder story.
- **One-click command fill.** A skill row's paper-plane button drops `/skill-name` into the composer, ready for your Enter.
- **Fast filtering.** Match on name, description, or the visible state pill ("truncated" / "已截断" both work), with matching descriptions auto-expanded.

## Tool insights (MVP)

- **On-demand usage statistics.** The conversation shortcut defaults to the current workspace; **Left navigation → Capability Panel → Usage statistics** opens the global view without a session. Filter by preset, Tools/Skills category, keyword, and time range. Horizontal bars rank usage by count by default; you can switch to unused first. The 7- and 30-day ranges count UTC calendar days, including today.
- **Statistics scope is not switch scope.** Insight switches reuse the existing session capability operation: they affect future calls in the current session only, never preset or global capability configuration. A specific preset filter displays recorded usage read-only rather than treating another preset's statistics as the current session's inventory. Without a session, capabilities cannot be disabled. Nothing is disabled automatically.
- **Missing does not mean zero.** Only observed records are covered. Incomplete historical coverage shows an insufficient-data notice, and an absent record is not automatically classified as unused. Persisted historical indexes are usage-count lower bounds; after a host restart, logs must be revalidated before coverage can be considered complete again. They cannot establish that a capability was never used.
- **History indexing is manual.** Click **Index historical sessions** to process at most 2000 events and visit 20 sessions per batch, with a remaining-session count. Click again to continue when needed; opening the page never triggers an automatic full-history scan.

## Production-grade by default

- **Thoroughly tested**: 700+ tests with typecheck, type-aware lint, and 100% coverage gates (statements/branches/functions/lines) enforced in CI on every push and PR, plus a build, package, and isolated DSH 0.4 install smoke check.
- **Honest failures**: when any one read fails (skill registry, session view, settings store), the panel shows partial data plus an explicit degraded note — a read failure never masquerades as an empty list.
- **Race-free writes**: preset defaults and session switches share one serialized write queue, so two panels writing at once cannot clobber each other.
- **Never a drag on the host**: the agent-created listener is fully failure-isolated — no plugin error can stop your session from starting.
- **Local-first, zero network**: the data route is registered on the host `webServer` and relies on the host's session authentication with a `no-store` response policy; the plugin makes no outbound calls, sends no telemetry, and talks to no third-party service — config, stats, and insights stay in host-owned local storage (see "Where data lives").
- **Instant even on huge sessions**: on a 60k-event, tens-of-MB session log the panel still opens instantly — zero-copy surface reads, one read per open, no polling, no background work.
- **History-preserving switches**: a switch never rewrites conversation history — disabled capabilities stay intact in the log, and the "these are off" note is recomputed at every assembly. Every switch is a reversible decision, not irreversible surgery.
- **Sanctioned seams only**: every capability comes from DSH 0.4's public seams (`Config`/`configEditor`, `storageDomain`, `mcpManager`, `desktopFiles`, `tools.getAll`/`tools.restrict`, `connectorAccounts`, `sessionProjections`, UI slots), and the client's controls come from the DSH exported UI package (`@deepseek-ai/dsh-client-ui-primitives/client`) rather than Base UI or host-internal store packages — no monkey-patching, so host upgrades are far less likely to break it.
- **Theme comes free**: all colors are host design tokens, and the icons, switches, and segmented controls are the host's own components — light/dark and language switches follow the host automatically, no theme code to maintain.
- **i18n-friendly**: panel copy follows the host's UI language (中文/English), and the docs are kept section-aligned across four languages.

## Install

From the marketplace or straight from the repo:

```bash
dsh plugin --profile web add dsh-capability-panel
# or
dsh plugin --profile web add github:pure-craft/dsh-capability-panel
```

Restart dsh for the install to take effect.

Requires the DeepSeek Harness 0.4 web UI (`dsh web` or the desktop app, minimum `0.4.0-rc.1`). The plugin has moved to the 0.4 plugin contract and removed legacy-host compatibility branches plus host-internal package dependencies; 0.3 and earlier are no longer supported. The host provides all `@deepseek-ai/*` runtime dependencies; there is nothing else to install.

**No setup required.** After the restart, access the plugin from:

- the **panel icon** at the right of any conversation's composer — that opens the session panel
- **Left navigation → Capability Panel** — per-preset defaults and global usage statistics

`--profile web` is the profile your `dsh web` GUI already uses, so the command applies verbatim. You can also search "capability panel" in the marketplace UI for a one-click install. Uninstall with `dsh plugin --profile web remove dsh-capability-panel`; config, stats, and insights remain in host storage (see "Where data lives").

## Usage

Open any conversation and click the panel icon at the right of the composer; the panel opens upward.

- Three tabs across the top: **Skills N** / **MCP N** / **Tools N**, each with its live count
- The switch at the right of each row takes effect immediately — no refresh, no restart
- Click the row itself to expand its description
- The filter box at the top matches name, description, or state label, with an `X / Y` matched count
- Divider rules group skills by their raw discovery directory (MCP by host or owning preset) — hover a divider for the full path, click it to open that folder through the host `desktopFiles` service (disabled with an explanation when unsupported)
- A disabled row renders dimmed, and the model is told in its system prompt that you turned the capability off
- A pinned footer bar holds "Report an issue": one click to the issue tracker

`run_code` is the reserved Code Mode transport — the registry forbids masking it, so its switch is locked on.

Two scopes, same switches: **the composer panel** is bound to the session in front of you (and restored with it after a restart); **Left navigation → Capability Panel** decides what every later session starts from. Preset defaults are read when a session agent is created; plugin mounting or reloading also restores defaults and saved session switches for existing agents, with session switches taking precedence. Editing defaults does not immediately change running agents or rewrite preset files.

## How it works

**Lightweight by construction.** The plugin ships zero runtime dependencies — React, the UI primitives, and every `@deepseek-ai/*` piece are provided by the host — and its reads are zero-copy: load states come from the live session's in-memory surface (what the model will see next), never re-folded from the durable log, so opening the panel costs a scan of references, not a parse of history.

Switches are thin overlays on the next prompt assembly — a same-name shadow for skills, a registry mask for tools — plus a per-assembly note telling the model what you turned off. Session toggles persist under the session's own id in the plugin's settings namespace, so a restored session gets exactly its own switches back, and nothing ever writes to the conversation log.

## Where data lives

- Preset defaults, CLI registrations, the insights-entry flag, and session-bound switch positions live in this plugin entry's volatile Config inside the active profile patch (read-modify-written through the host `configEditor.edit()`, preserving comments and host validation). Session switches live under `sessions.<sessionId>`, kept for up to 200 sessions, oldest evicted first.
- Blocked-attempt stats live in the host `storageDomain` as `capability_panel_stats`. A legacy `$DSH_HOME/capability-panel/stats.jsonl` file is imported once on first read and renamed to `stats.jsonl.migrated`; the old file is never written again.
- Insights checkpoints live in the host `storageDomain` as `capability_panel_insights`, one aggregated record per session. Opening the page only reads checkpoints and live session surfaces; historical indexing is triggered on demand by **Index historical sessions**.

`/api/capability-panel` is registered on the host `webServer`, and the host performs authentication; the plugin no longer checks the peer address itself. Every JSON response carries `cache-control: no-store`.

## Development

```bash
pnpm install
pnpm dev        # watch build
pnpm build      # build both the host and client halves
pnpm test       # run the tests
pnpm typecheck  # typecheck
pnpm lint       # oxlint, including its type-aware rules
pnpm check      # typecheck + lint + test (100% coverage gates)
pnpm scan:dead-code  # advisory dead-code report (never a gate)
```

A change to the host half needs a dsh restart; the client half hot-swaps while `dsh web` and the watch build run together.

## Support

If this panel saved you a debugging session, a [star](https://github.com/pure-craft/dsh-capability-panel) helps others find it — and sharing it with someone else hacking on dsh helps too. Issues and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

Changes are tracked in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
