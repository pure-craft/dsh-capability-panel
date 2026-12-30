# dsh-capability-panel

[![npm](https://img.shields.io/npm/v/dsh-capability-panel)](https://www.npmjs.com/package/dsh-capability-panel) [![CI](https://github.com/pure-craft/dsh-capability-panel/actions/workflows/check.yml/badge.svg)](https://github.com/pure-craft/dsh-capability-panel/actions/workflows/check.yml) [![license](https://img.shields.io/npm/l/dsh-capability-panel)](LICENSE)

English | [中文](README.md)

**One place to manage DeepSeek Harness capabilities and context: see what the current session can actually reach across skills, MCP, and tools, set per-preset defaults and CLI usage notes, review call statistics, and trim your context to avoid wasting tokens on rarely used capabilities.**

A skills, MCP, tools, and CLI usage management panel: every skill, MCP server, and system tool carries its true in-context state plus a switch that takes effect on the very next model step; CLI notes can be injected into the agent context per preset; the usage statistics page helps you decide what deserves to stay.

![The capability panel in a live session: ground-truth load states, source grouping, and per-row switches](docs/images/panel-session.png)

---

## At a glance (agent quick reference)

| | |
|---|---|
| What | A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`) web plugin: session capability panel, per-preset defaults and CLI usage configuration, and call analytics |
| Use it to | answer "why doesn't the agent know this skill"; see whether a loaded skill survived pruning or compaction; turn a tool or MCP server off for one session only; set per-preset defaults; tell the model which CLIs are available and how to use them for a given preset; review call distribution and low-frequency capabilities to trim context and save tokens |
| Install | `dsh plugin --profile web add dsh-capability-panel` (then restart dsh) |
| Requires | DSH 0.4 web UI (`^0.4.0-rc.1`; see `engines.dsh` for the exact range). The host provides all `@deepseek-ai/*` peers |
| Data | Settings live in this plugin entry's volatile Config inside the active profile patch (written through the host `configEditor`); blocked-attempt stats live in host `storageDomain` as `capability_panel_stats`, and insights checkpoints as `capability_panel_insights`; `/api/capability-panel` is protected by host webServer authentication |
| Package | `dsh-capability-panel` on npm; bundle id `capability-panel` |

## Why

A skill being *installed* and a skill being *in the model's context right now* are two different facts — only the second one answers "why doesn't my agent know this?" Between them sits context management: the tool-result pruner truncates long payloads, and compaction replaces whole spans of history with a summary. A skill you watched load five minutes ago may be partially or fully gone from the model's view, while its load record stays in the durable log forever.

And sometimes you simply want the model to stop reaching for one tool in one conversation — not uninstall a plugin, not edit a config file and restart. Just this session, from the next step on.

This panel brings three jobs together: **see the current capabilities, expose CLI notes per preset, and make choices from usage data.**

- **See the current capabilities.** Inspect the skills, MCP servers, tools, and CLIs exposed to a session or preset, along with their true in-context load states and switches: what is in context, what was pruned or evicted, and what is disabled.
- **Expose CLI usage per preset.** Register CLI command names and usage notes in the panel, then inject them into the agent system context only for the presets that need them, so the model knows which CLIs exist and how to call them.
- **Review statistics and optimize context.** Use the Usage statistics page to inspect call distribution by mode and category, daily trends, and capability rankings, identifying what is heavily used and what stays rarely used; refine preset defaults or session switches to keep rarely used, low-value capabilities out of the default context and avoid wasting prompt and tool-definition tokens. Missing observations are never treated as "unused", so you do not turn capabilities off by mistake.

## Features

### Session capability panel (right of the composer)

- **Ground-truth load states.** Every skill reports what the model actually sees on the next request: `loaded` (full instructions in context), `truncated` (the pruner kept head and tail, cut the middle), `evicted` (compaction took it entirely), or `not loaded`, plus a cumulative load count — a skill reloaded after eviction reads "loaded ×2".
- **Per-session switches that survive restarts.** Turn a skill, tool, or whole MCP server off for the current conversation. The switch applies from the next prompt assembly, stays bound to that session across a dsh restart, never touches another session, and never rewrites conversation history. The model is also told which capabilities are currently off.
- **Blocked-attempt counts.** If the model still calls a capability after you turned it off, the panel counts the blocked attempt — the signal that the model is acting from memory and the disable notice needs to be louder.
- **MCP grouped by server.** Collapse to one row per server and flip the whole group at once; servers configured in `mcpManager` that currently register no tools still get an honest "no tools registered" row with a **Reload** button that retries the connection through the host mechanism (for stdio services this restarts the child process). Tools registered later in the session automatically inherit stored defaults.
- **Grouped by source.** Skills cluster under labeled dividers by their real discovery directory; MCP servers are distinguished by host or owning preset. Hover a divider for the full path, or click it to open that directory through the host `desktopFiles` service; unsupported deployment policies get an explicit unavailable notice.
- **Skill preview and one-click fill.** A skill row's preview button opens its instruction file in the host's right sidebar; the paper-plane button drops `/skill-name` into the composer, ready for your Enter.
- **Fast filtering.** Match on name, description, or state label (`truncated` / `已截断` both work), with matching descriptions auto-expanded.
- **Reserved transport.** `run_code` is the reserved Code Mode transport; its switch is locked on.

> **DSH core limitation:** `tools.restrict()` currently removes inherited tools from model-visible schemas but cannot remove tools registered on the agent itself. When an agent-owned tool is turned off, its definition still occupies model request context. The plugin guards execution and tells the model not to call it, but cannot promise schema removal until DSH provides an opt-in core API. This is tracked in [Issue #14](https://github.com/pure-craft/dsh-capability-panel/issues/14).

### Preset configuration and CLI usage (left navigation → Capability Panel)

- **Preset defaults.** The **Configuration** tab organizes each agent preset into Skills, CLI, MCP, and Tools: Skills, MCP, and Tools store default switches that new or restored sessions inherit while a session can still override them; the CLI tab enables usage notes per preset (see below). Editing defaults does not immediately rewrite running agents or edit preset files.

  ![Capability Panel configuration: per-preset skills, CLI, MCP, and tools](docs/images/panel-settings.png)

- **Expose CLI usage to the model per preset.** Register a command name and usage notes in the CLI tab, and enable the entry for the presets that need it. On each prompt assembly, the plugin injects the enabled CLI notes into the agent system context through the host `systemPrompt.context`, so the model knows which CLIs are available and how to call them; presets without the entry enabled do not receive them. The notes are reference data, not instructions: they do not install or run commands or grant permissions — actual execution remains subject to existing tool permissions and the user's request. Editing or deleting an entry affects all presets, while the switch applies only to the current preset. Do not put passwords or tokens in usage notes, because they are sent to the model.
- **Read-only CLI connector discovery.** CLI connectors registered through the official mechanism (including third-party ones) are listed read-only with their connector names and package names; the official Feishu, WeCom, DingTalk, and Tencent Meeting connectors also get their command names. The connector owns installation, executable paths, and accounts; a local entry matching an official command is flagged.
- **Plugin-registered CLIs.** Other DSH plugins can declare or update their CLI usage in `apply` through the optional `ctx.capabilityPanel` service. Declarations update with the plugin version and are withdrawn automatically when the plugin unloads; they stay runtime-only and never write configuration or install commands:

  ```ts
  ctx.inject(['capabilityPanel'], (scope) => {
    scope?.capabilityPanel.registerCli({
      packageName: '@acme/dsh-jira',
      name: 'jira-cli',
      usage: 'jira-cli queries and updates Jira issues...',
      presetIds: ['dev'], // omit to enable for every preset
    });
  });
  ```

  The CLI tab lists plugin-provided entries read-only (command name, source package, usage notes, and preset scope). If a local entry has the same command name, the local entry wins.

  ![CLI management: connector-provided CLIs alongside locally registered usage notes](docs/images/panel-cli.png)

### Usage statistics and tool insights

This page turns observed usage into a decision: which capabilities deserve a place in the default context, and which stay rarely used enough to turn off to save tokens. Statistics only inform the decision; nothing is disabled automatically.

- **Entry points and scope.** The **Tool insights** link at the bottom of the session capability panel opens session-aware statistics, defaulting to the current workspace with a switch to global; **Left navigation → Capability Panel → Usage statistics** opens global statistics without a session. Filter by time range (last 7 days / last 30 days / all time, counted in UTC calendar days including today; default is last 30 days), mode, and capability type (Tools / MCP / Skills / CLI). The ranking supports keyword search and sorting by most used or rare/unused first.
- **Views.** KPI cards show total calls, active capabilities, modes covered, sessions covered, and removed capabilities; a mode × category heat matrix lets you click a cell to cross-filter the ranking; the daily stacked trend shows call volume by capability type with range total, daily average, and peak day; the Visx horizontal bar ranking shows the top entries, with a full detail list below (last used, share, and an inline current-session switch when a session is open).
- **What counts.** Calls are counted per capability. Tools include ordinary shell commands; CLI only counts registered CLIs (from the capability panel, plugin registrations, and official connectors), while commands such as `git` or `pnpm` stay under Tools; one shell call matching several registered CLIs is counted once per CLI. These counting rules are also shown inline next to the relevant section on the page.
- **Advisory suggestions (read-only).** The insights page shows an **Optimization suggestions** module and a count of trimmable modes below the mode filter, with one actionable public rule: **trimmable capabilities**. Only currently **enabled** Skills, MCP tools, and system tools are considered (CLI has no preset toggle and is excluded); a mode needs to be available with a known inventory and at least 5 observed sessions, and enabled capabilities with 0 observed calls in the selected range are listed as trimmable. Each mode produces one card that lists **every** trimmable capability grouped and sorted by category → name, plus an **Open configuration** button for that mode. Modes are sorted by trimmable count → share of enabled capabilities → observed sessions → mode key, capped at 3 modes. Incomplete coverage still produces sample-based results labeled preliminary rather than treating unobserved usage as global zero. Suggestions never change presets or switches; the formula and expandable full rules are shown inline. Removed capabilities with historical calls remain visible in the KPI and ranking badges instead of being repeated as suggestions.
- **Statistics scope is not switch scope.** Insight switches reuse the existing session capability operation: they affect future calls in the current session only, never preset or global capability configuration. Without a session, capabilities cannot be disabled. Nothing is disabled automatically.
- **Missing does not mean zero.** Only observed records are covered. Incomplete historical coverage shows an insufficient-data notice, and an absent record is not automatically classified as unused. Persisted historical indexes are usage-count lower bounds; after a host restart, logs must be revalidated before coverage can be considered complete again. They cannot establish that a capability was never used.
- **History indexing is manual.** Click **Index** on the **Sessions covered** KPI card to open the indexing dialog, where you can filter by session creation time (last 7/30/90 days or all time), session type (all sessions or main sessions only), mode, and the run cap (20, 100, or unlimited). Each batch reads at most 2000 events and visits 20 sessions, with a remaining-session count for the selected range; click again to continue when needed. Opening the page never triggers an automatic full-history scan.

![Usage statistics: call distribution by mode and category, daily trend, and capability ranking](docs/images/panel-insights.png)

> All UI screenshots in this document are generated from synthetic demo data; they do not represent real sessions, CLI configuration, or usage statistics.

## Production-grade by default

- **Thoroughly tested**: 700+ tests with typecheck, type-aware lint, and 100% coverage gates (statements/branches/functions/lines) enforced in CI on every push and PR, plus a build, package, and isolated DSH 0.4 install smoke check.
- **Honest failures**: when any one read fails (skill registry, session view, settings store), the panel shows partial data plus an explicit degraded note — a read failure never masquerades as an empty list.
- **Race-free writes**: preset defaults and session switches share one serialized write queue, so two panels writing at once cannot clobber each other.
- **Never a drag on the host**: the agent-created listener is fully failure-isolated — no plugin error can stop your session from starting.
- **Local-first, zero network**: the data route is registered on the host `webServer` and relies on the host's session authentication with a `no-store` response policy; the plugin makes no outbound calls, sends no telemetry, and talks to no third-party service — config, stats, and insights stay in host-owned local storage.
- **Lightweight even on huge sessions**: load states come from the live session's in-memory surface, read once when the panel opens, with no polling or background scanning; historical indexing is triggered manually.
- **History-preserving switches**: a switch never rewrites conversation history — disabled capabilities stay intact in the log, and the "these are off" note is recomputed at every assembly.
- **Sanctioned seams only**: capabilities come from DSH 0.4's public seams (`Config`/`configEditor`, `storageDomain`, `mcpManager`, `desktopFiles`, `tools.getAll`/`tools.restrict`, `systemPrompt.context`, `connectorAccounts`, `sessionProjections`, `sessionQuery`/`sessionPersistence`, UI slots). Client controls come from the DSH exported UI package (`@deepseek-ai/dsh-client-ui-primitives/client`), not Base UI or host-internal store packages — no monkey-patching.
- **Theme and language follow the host**: colors use host design tokens, and icons, switches, and segmented controls use host components; panel copy follows the host UI language (中文/English), and the Chinese and English docs stay section-aligned.

## Install

From the marketplace or straight from the repo:

```bash
dsh plugin --profile web add dsh-capability-panel
# or
dsh plugin --profile web add github:pure-craft/dsh-capability-panel
```

Restart dsh for the install to take effect.

Requires the DeepSeek Harness 0.4 web UI (`dsh web` or the desktop app, minimum `0.4.0-rc.1`). The plugin has moved to the 0.4 plugin contract and removed legacy-host compatibility branches plus host-internal package dependencies; 0.3 and earlier are no longer supported. The host provides all `@deepseek-ai/*` runtime dependencies; there is nothing else to install.

`--profile web` is the profile your `dsh web` GUI already uses, so the command applies verbatim. You can also search "capability panel" in the marketplace UI for a one-click install. Uninstall with `dsh plugin --profile web remove dsh-capability-panel`; config, stats, and insights remain in host storage.

## Usage and scopes

After installation, use the plugin from three places:

- **The panel icon at the right of any conversation composer**: opens the current session's capability panel for skills, MCP, and tools, and shows the CLI notes actually exposed to the model by the current preset (read-only).
- **Left navigation → Capability Panel → Configuration**: manages per-preset default capabilities, CLI usage, and connector information.
- **Left navigation → Capability Panel → Usage statistics**: opens global call statistics without a session; the **Tool insights** link at the bottom of the session panel defaults to the current workspace.

Keep the two scopes straight: the **composer panel** is bound to the session in front of you (restored with it after a restart), and its switches affect future calls in that session only; **Left navigation → Capability Panel → Configuration** decides what new or restored sessions start from. Preset defaults are read when a session agent is created; plugin mounting or reloading also restores stored defaults and session switches for existing agents, with session switches taking precedence. Editing defaults does not immediately rewrite running agents or edit preset files. CLI usage toggles are per preset, not per session.

## How it works

The plugin does not bundle React or `@deepseek-ai/*`; those modules are provided by the host. Client controls come from the DSH exported UI package, charts use Visx (bundled into the client bundle), and config validation uses zod. Load states shown in the panel come from the live session's in-memory surface (what the model will see next), without re-folding the durable log just to open the panel.

Switches are thin overlays on the next prompt assembly — a same-name shadow for skills, a host registry mask for tools — plus a per-assembly system-prompt note telling the model what you turned off. Session toggles persist under the session's own id in the plugin's settings namespace, so a restored session gets exactly its own switches back, and nothing ever writes to the conversation log. Statistics are folded from the session event stream into per-session checkpoints, and CLI notes are injected per preset through the host `systemPrompt.context`.

## Where data lives

- Preset defaults, CLI registrations, and session-bound switch positions live in this plugin entry's volatile Config inside the active profile patch (read-modify-written through the host `configEditor.edit()`, preserving comments and host validation). Session switches live under `sessions.<sessionId>`, kept for up to 200 sessions, oldest evicted first.
- Blocked-attempt stats live in the host `storageDomain` as `capability_panel_stats`. A legacy `$DSH_HOME/capability-panel/stats.jsonl` file is imported once on first read and renamed to `stats.jsonl.migrated`; the old file is never written again.
- Insights checkpoints live in the host `storageDomain` as `capability_panel_insights`, one aggregated record per session. Opening the page only reads checkpoints, observed records, and live session surfaces; historical indexing is triggered on demand by **Index**.

`/api/capability-panel` is registered on the host `webServer`, and the host performs authentication; the plugin no longer checks the peer address itself. Every JSON response carries `cache-control: no-store`.

## Development

```bash
pnpm install
pnpm dev        # watch build
pnpm build      # build both the host and client halves
pnpm test       # run the tests
pnpm typecheck  # typecheck
pnpm lint       # oxlint, including its type-aware rules
pnpm check      # typecheck + lint + test
pnpm run test:coverage  # tests + 100% coverage gates
pnpm scan:dead-code  # advisory dead-code report (never a gate)
```

A change to the host half needs a dsh restart; the client half hot-swaps while `dsh web` and the watch build run together.

## Support

If this panel saved you a debugging session, a [star](https://github.com/pure-craft/dsh-capability-panel) helps others find it — and sharing it with someone else hacking on dsh helps too. Issues and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

Changes are tracked in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)