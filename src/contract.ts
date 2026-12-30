/**
 * Skill load state, read off the LIVE session's in-memory surface rather than
 * a registry read or a persisted-log fold.
 *
 * A skill being *available* and a skill being *in the context right now* are
 * different facts, and only the second one answers "why doesn't the agent know
 * this". The live `Session` maintains its surface incrementally (each event
 * carries its own `surfaceOp` marker), so membership in `session.surface.nodes`
 * is exactly "the model sees this on the next request" — an O(1) read with no
 * cloning, no replay validation, and no cross-read race retry.
 *
 * Two mechanisms separate *loaded once* from *visible now*:
 *
 *   tool-result pruning   an over-long result is replaced by a head+marker+tail
 *                         stub ON the surface — the model sees the skill
 *                         partially (`pruned`)
 *   compaction            a span of surface nodes is replaced by one summary —
 *                         the skill's content is gone from the model's view
 *                         while its load record stays in the log (`evicted`)
 *
 * The original events always remain in the durable log; these states describe
 * the model's CURRENT view, not the archive.
 */
export type SkillLoadState =
  /** No load record anywhere in the log. */
  | 'unloaded'
  /** Load record present and its full content is on the surface. */
  | 'loaded'
  /** On the surface, but middle-truncated by the tool-result pruner. */
  | 'pruned'
  /** Load record present but compaction shadowed it entirely. */
  | 'evicted';

export interface SkillEntry {
  readonly name: string;
  readonly description?: string;
  readonly state: SkillLoadState;
  /**
   * Whether this skill is exposed to the model on the next step. The panel can
   * turn one skill off for the current session; doing so changes future prompt
   * assembly only — durable conversation events and already-loaded instructions
   * are kept (see the panel's toggle contract).
   */
  readonly enabled: boolean;
  /**
   * How many times this skill was loaded, counting shadowed records. A skill
   * reloaded after an eviction reads `loaded` with `loadCount > 1`.
   */
  readonly loadCount: number;
  /**
   * Where this skill was discovered: the SkillSource value from the skills
   * service (e.g. `project-dsh`, `user-dsh`, `bundled`, `runtime`).
   */
  readonly source: string;
  /** The provider that registered this skill (e.g. `builtin`, `plugin`). */
  readonly provider: string;
  /**
   * The on-disk directory this skill was discovered under, when the skills
   * service reports a directory resourceBase. The panel uses it to label
   * `custom` groups and to open the folder — never sent back verbatim.
   */
  readonly path?: string;
  /**
   * The Host right-sidebar address of this skill's instruction file, ready for
   * the client's `openResource` call — the panel's "open the skill file" entry.
   * The Host builds it from the skills service's absolute instruction file path
   * (which directory-bundle and flat-Markdown skills both report, and virtual
   * skills do not). A provider-registered skill that reports no `path` but
   * keeps the canonical `<resourceBase>/SKILL.md` on disk gets that probed
   * location instead — the Host's bundled Office provider surfaces its file
   * only as a private `locator`. The entry is absent whenever no file can be
   * named, or when the Host predates the addressing grammar: the panel renders
   * no entry at all rather than one that cannot work.
   */
  readonly fileAddress?: string;
  /**
   * Display grouping key, present only when it differs from `source`:
   * `preset:<name>` for skills a preset bundles through customSkillDirs
   * (the runtime reports those as `custom`), or `path:<root>` for every
   * other directory-backed skill, keyed by the RAW (un-abbreviated)
   * discovery root. `source` alone is too coarse — a plugin's packaged
   * skill and the Host's bundled Office skills both report `bundled` —
   * so same-source skills from different directories would merge into one
   * group labeled with whichever directory came first. Grouping is
   * display-only — `source` keeps the raw runtime value for folder
   * resolution, and the open-folder route re-validates a `path:` key
   * against a fresh listing before opening anything.
   */
  readonly group?: string;
}

/** One tool in a listing: full wire name, short display label, description. */
export interface ToolEntry {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  /**
   * Whether this tool is visible on the next step. System tools carry a switch
   * with the same future-only, history-preserving semantics as skills — except
   * `run_code`, which the restriction protocol reserves and never can mask.
   */
  readonly enabled: boolean;
  /** True only for names the tools registry forbids in restrictions. */
  readonly reserved?: boolean;
}

export interface McpToolEntry extends ToolEntry {
  /** False when this exact tool OR its whole server is disabled. */
  readonly enabled: boolean;
}

export interface McpServerEntry {
  readonly server: string;
  readonly tools: readonly McpToolEntry[];
  /**
   * Whether this server's tools are visible on the next step. Same
   * future-only, history-preserving semantics as SkillEntry.enabled.
   */
  readonly enabled: boolean;
  /**
   * Where this MCP server is configured: `"host"` for the host composition,
   * or the preset name for a preset-scoped server.
   */
  readonly source?: string;
  /**
   * The configuration location, abbreviated for display (`~/.dsh` for host,
   * the preset's directory for a preset source). Used as the group label and
   * to open the folder.
   */
  readonly path?: string;
  /**
   * True when the host composition declares this server but it currently
   * registers no tools. A PROVEN fact (declared + zero registered names), not
   * a connection verdict: the panel cannot observe down vs mid-reconnect vs
   * tool-less — dsh's MCP client keeps that state in a closure, and a dropped
   * server even keeps its tools listed until it gives up. The row exists so
   * stored positions stay visible and the reload affordance stays reachable.
   */
  readonly unavailable?: boolean;
  /** True when a host loader entry backs this server, so the panel can reload its plugin instance on demand. */
  readonly reconnectable?: boolean;
}

/** One CLI usage entry actually exposed to the current preset's agent prompt. */
export interface CliExposureEntry {
  readonly name: string;
  readonly usage: string;
  /** Local registry entry, or a runtime declaration from another plugin. */
  readonly source: 'local' | 'plugin';
  /** Registering plugin package, set for source="plugin". */
  readonly packageName?: string;
}

export interface InspectorPayload {
  readonly sessionId: string | null;
  /**
   * The session's composed Agent preset id, when the host can resolve it.
   * Optional for compatibility with older hosts; lets the panel align
   * session-scoped capability usage with the matching preset in insights.
   */
  readonly presetId?: string;
  readonly skills: readonly SkillEntry[];
  readonly mcp: readonly McpServerEntry[];
  /**
   * Non-MCP global tools (the harness's own built-ins), each with its own
   * session-scoped switch.
   */
  readonly systemTools: readonly ToolEntry[];
  /**
   * CLI documentation exposed to this session's preset (local registry entries
   * enabled for the preset plus matching plugin declarations). Read-only in
   * the session panel: CLI exposure is configured per preset.
   */
  readonly cli?: readonly CliExposureEntry[];
  /**
   * Post-disable blocked-attempt counts keyed by capability name (skill name
   * or full MCP tool name), aggregated from the plugin's JSONL stats log. A
   * nonzero count means the agent still tried the capability after the user
   * turned it off — the signal for whether the toggle needs a stronger
   * context story.
   */
  readonly blocked: Record<string, number>;
  /**
   * Present only when a read failed. The panel shows partial data plus this
   * note instead of an empty list, because "no skills" and "could not read
   * skills" must not look the same.
   */
  readonly degraded?: readonly string[];
}
