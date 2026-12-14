/**
 * The preset defaults payload, shared verbatim between the host that produces
 * it and the client that renders it. This module is types-only; the runtime
 * guards live in `preset-wire.ts`, mirroring how `contract.ts` and `wire.ts`
 * split the session payload. Types defined twice -- once per half -- were the
 * state of the world before this module, and the two copies had to be kept in
 * sync by hand.
 */

/** One switchable tool, shaped like the session panel's `ToolEntry`. */
export interface PresetToolRow {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly enabled: boolean;
  readonly reserved?: boolean;
}

/** MCP tools grouped by server, mirroring the session panel's `McpServerEntry`. */
export interface PresetMcpServer {
  readonly server: string;
  readonly tools: readonly PresetToolRow[];
  /** False only when every tool this server exposes is disabled. */
  readonly enabled: boolean;
  /**
   * Where this MCP server is configured: `"host"` for the host composition,
   * or the preset's own name for a preset-scoped server.
   */
  readonly source?: string;
  /**
   * The configuration location, abbreviated for display (`~/.dsh` for host,
   * the preset's directory otherwise). Shown in the group divider's tooltip.
   */
  readonly path?: string;
  /**
   * True when the host composition declares this server but it currently
   * registers no tools, so the row would otherwise vanish with its stored
   * default. This is a PROVEN fact (declared + zero registered names), NOT a
   * connection verdict: the panel cannot observe whether the service is down,
   * mid-reconnect, or simply tool-less — dsh's MCP client keeps that in a
   * closure. `tools` lists the names already stored off for it.
   */
  readonly unavailable?: boolean;
  /** True when a host loader entry backs this server, so the panel can reload its plugin instance on demand. */
  readonly reconnectable?: boolean;
}

/**
 * One switchable skill. Unlike a tool, a skill can enter the catalog from a
 * project root, so its visibility depends on where a session opens.
 */
export interface PresetSkillRow {
  readonly name: string;
  readonly description?: string;
  readonly enabled: boolean;
  /**
   * True when this skill was discovered under the reading workspace's project
   * root. Such a row is real but conditional -- a session opened elsewhere will
   * not see it -- so the UI marks it instead of hiding it.
   */
  readonly project?: boolean;
  /** The runtime SkillSource (e.g. `user-dsh`, `custom`), same as the session payload. */
  readonly source?: string;
  /**
   * The discovery root directory, abbreviated for display (`~`, cwd-relative).
   * Drives the group label and the open-folder affordance.
   */
  readonly path?: string;
  /**
   * Display grouping key, present only when it differs from `source`:
   * `preset:<name>` for skills a preset bundles through customSkillDirs.
   */
  readonly group?: string;
}

export interface PresetToolEntry {
  readonly id: string;
  readonly name: string;
  /** True when the host declaration supplied no display name. */
  readonly unnamed?: boolean;
  /**
   * Present only when the host's preset roster still reports it (dsh ≤ 0.1.6).
   * The 0.1.7 registry split dropped `trust` from `list()` rows, so a newer
   * host omits it entirely — consumers must not branch on its absence.
   */
  readonly trust?: 'system' | 'user';
  readonly description?: string;
  readonly broken?: string;
  /**
   * Skills this preset can see from the reading process's workspace. Ordered
   * before the tool groups because a skill is the coarser capability.
   */
  readonly skills: readonly PresetSkillRow[];
  /**
   * Split the same way the session panel splits its own tools, so one filter
   * and one row renderer serve both scopes: a preset carrying 200 MCP tools
   * collapses to a handful of server rows instead of one flat list.
   */
  readonly mcp: readonly PresetMcpServer[];
  readonly systemTools: readonly PresetToolRow[];
}

export interface PresetToolPayload {
  readonly presets: readonly PresetToolEntry[];
  readonly writable: boolean;
}
