import type { IncomingLike as BaseIncomingLike } from '../loopback.js';

export type CapabilityKind = 'skill' | 'mcp-server' | 'mcp-tool' | 'system-tool';

/**
 * A server-level MCP mask and the exact tool names its deny list carries.
 * The roster matters on re-mask: a server whose tool list GROWS while masked
 * (a reconnect registering a new generation) needs its mask re-created with
 * the fresh roster — the old deny list cannot cover names that did not exist.
 */
export interface ServerMask {
  readonly dispose: () => void;
  readonly names: readonly string[];
}

/**
 * Structural view of one cordis loader entry: enough to read an MCP client's
 * declared configuration and to restart its plugin instance. `_dispose` +
 * `refresh` are the loader's own public hot-swap pair — the same two calls an
 * HMR reload makes — so a restart reproduces exactly a reload: teardown,
 * re-init, fresh connection.
 */
export interface LoaderEntryLike {
  readonly disabled?: unknown;
  /** The loader keeps the plugin package name and its config on `options`. */
  readonly options?: { readonly id?: unknown; readonly name?: unknown; readonly config?: unknown };
  _dispose(): Promise<void>;
  refresh(): Promise<void>;
}

export interface LoaderLike {
  entries(): Iterable<LoaderEntryLike>;
  /**
   * Resolves once the initial load of every entry has settled. Optional: it is
   * how dsh-settings defers its own legacy import, and the temporary recovery
   * in `legacy-import.ts` probes it the same way; hosts whose loader predates
   * it simply run the recovery immediately.
   */
  await?(): Promise<unknown>;
}

export interface SessionCapabilityState {
  readonly skills: Map<string, () => void>;
  readonly mcpServers: Map<string, ServerMask>;
  readonly mcpTools: Map<string, () => void>;
  readonly systemTools: Map<string, () => void>;
  /**
   * `${kind}:${name}` keys the user flipped through the panel while this
   * state exists. A restore replaying persisted positions must skip these:
   * the user's live action is newer than anything on disk, and re-applying
   * the stored position would silently diverge memory from the record.
   */
  readonly userToggled: Set<string>;
  noteDispose?: () => void;
}

export interface AgentsService {
  get(sessionId: string): AgentLike | undefined;
  /** All live agents, in registration order. */
  list(): AgentLike[];
}

export interface AgentPresetLike {
  readonly id: string;
  /**
   * Present on dsh ≤ 0.1.6 (`dsh-agent-preset`); the 0.1.7 registry split
   * dropped it from `list()` rows, so consumers must treat its absence as
   * "unknown" rather than a shape violation.
   */
  readonly trust?: 'system' | 'user';
  /** Same story as {@link trust}: the 0.1.7 roster no longer carries paths. */
  readonly path?: string;
  readonly name?: string;
  readonly description?: string;
  readonly broken?: string;
}

/**
 * The revision lease `acquireScope` hands back: the scope key to read with,
 * plus async disposal that releases the mount's user count. Disposal is part
 * of the contract — skipping it pins a generation against collection forever.
 */
export interface ScopeLeaseLike {
  readonly key: unknown;
  [Symbol.asyncDispose](): Promise<void>;
}

export interface AgentPresetsService {
  list(): Promise<AgentPresetLike[]>;
  /**
   * Read one preset's standing scope without starting an agent (dsh ≤ 0.1.6).
   * Removed in 0.1.7 in favour of {@link acquireScope}; declared optional so
   * the call site probes whichever the live service offers.
   */
  standingKeyFor?(id?: string): Promise<unknown>;
  /**
   * 0.1.7 replacement: retain the preset's current generation and hand back
   * its scope key behind a lease. The caller MUST dispose the lease when the
   * scoped read completes.
   */
  acquireScope?(id?: string): Promise<ScopeLeaseLike>;
  composedPreset(agentCtx: unknown): string | undefined;
}

/**
 * One session's persisted switch positions, keyed by capability kind. A name
 * maps to the user's final toggle: false = masked for this session, true =
 * explicitly re-enabled (which is what lets a session override a preset
 * default across a restart). Session-bound: restored only into the session
 * whose id keys the entry, never applied to another session.
 */
export interface SessionOverrideState {
  readonly skills: Readonly<Record<string, boolean>>;
  readonly mcpServers: Readonly<Record<string, boolean>>;
  readonly mcpTools: Readonly<Record<string, boolean>>;
  readonly systemTools: Readonly<Record<string, boolean>>;
}

export interface ToolkitSettings {
  readonly cli?: import('../cli-contract.js').CliDocument;
  /** Visibility only; usage collection continues when the entry is hidden. */
  readonly insightsEntry?: boolean;
  readonly presets: Readonly<Record<string, readonly string[]>>;
  /**
   * Disabled skills, keyed by preset id. Kept in its own map rather than mixed
   * into `presets`: skill names and tool names are separate namespaces, and a
   * single list could not say which registry a stored name belonged to.
   */
  readonly presetSkills: Readonly<Record<string, readonly string[]>>;
  /** Session-bound switch positions, keyed by session id. */
  readonly sessions: Readonly<Record<string, SessionOverrideState>>;
}

export interface SettingsScopeLike<T> {
  get(): T;
  /**
   * Wholesale replacement of this namespace's user section. The merge behind
   * `update` recurses, so it cannot remove a key; removal is why this is the
   * write path used here.
   */
  replace(section: object): Promise<void>;
}

/** One row of the 0.1.7 settings form inventory, as far as this plugin reads it. */
export interface SettingsDescriptor {
  readonly ns?: unknown;
  readonly value?: unknown;
}

/**
 * The settings service across BOTH host generations.
 *
 * `register` is the ≤0.1.6 contract and is still optional here so the type spans
 * both: 0.1.7 deleted it, and a plugin that hard-required it would fail to
 * compile against the new host while shipping one bundle that must serve both.
 * The 0.1.7 trio is likewise optional, since a ≤0.1.6 host has none of it.
 * Every member is therefore probed at runtime in `bindSection` rather than
 * assumed, which is also why this stays a structural type with no static import
 * from `@deepseek-ai/dsh-settings`.
 */
export interface SettingsService {
  /**
   * Whether the surface accepts writes. A getter on 0.1.7 (unconditionally
   * true); read only through the lazy non-strict path, never cached.
   */
  readonly writable?: boolean;
  register?<T>(namespace: string, schema: unknown, options?: { applies?: 'live' | 'restart' }): SettingsScopeLike<T>;
  /**
   * The live form inventory. Only entries whose Config declares a volatile
   * field appear here, which is precisely why this plugin declares one.
   */
  describe?(options?: { redactSecrets?: boolean }): readonly SettingsDescriptor[];
  /** Reset every live field of the namespace, then apply `section`. */
  replace?(namespace: string, section: object, expectedRevision?: number): Promise<void>;
  /** Recursive merge into the current section; cannot remove a key. */
  update?(namespace: string, section: object, expectedRevision?: number): Promise<void>;
  /** Ordered write operations against one namespace. */
  mutate?(namespace: string, operations: readonly object[], expectedRevision?: number): Promise<void>;
}

export type {
  PresetMcpServer,
  PresetSkillRow,
  PresetToolEntry,
  PresetToolPayload,
  PresetToolRow,
} from '../preset-contract.js';

export interface SkillsService {
  list(lookup: { cwd?: string; scope?: unknown }): Promise<readonly SkillSummary[]>;
  get(name: string, lookup: { cwd?: string; scope?: unknown }): Promise<SkillDefinitionLike | undefined>;
}

export interface ToolSummaryLike {
  readonly name?: unknown;
  readonly description?: unknown;
}

export interface ToolsService {
  schemas?(scope?: unknown): Iterable<ToolSummaryLike>;
  getAll?(scope?: unknown): readonly ToolSummaryLike[];
  // Runtime feature probes. The public getAll() lists model declarations,
  // not the scope's contributions (in PTC those are program bindings).
  visible?(scope?: unknown): ReadonlyMap<string, unknown>;
  registered?(name: string, scope?: unknown): ToolSummaryLike | undefined;
  names?(scope?: unknown): { readonly known: ReadonlySet<string>; readonly restrictable: ReadonlySet<string> };
  guard?(guard: (execution: { name?: unknown; agent?: { id?: unknown } }) => string | undefined): () => void;
}

/** The `agent/created` payload, named so a listener wrapper can restate it. */
export interface AgentCreatedPayload {
  readonly agent: AgentLike & {
    readonly id?: unknown;
    readonly ctx: { get(name: 'tools'): ScopedToolsRegistry | undefined };
  };
}

/**
 * The Host's Session controller, as far as this plugin uses it: the two
 * members that open one path on the user's own desktop. Structural like every
 * other service here, so nothing static is imported from
 * `@deepseek-ai/dsh-api-session-controller` — and it spans this plugin's whole
 * supported range, because both members exist in every generation from
 * 0.1.2-rc.1 through 0.2.x. The richer members (`workspaceDesktop`,
 * `workspacePathApplications`) only appear from 0.1.7-rc.2, so they stay unused
 * rather than optional-by-extra-probing.
 */
export interface SessionControllerLike {
  /**
   * Whether this deployment can hand one path to a native desktop. `false` is
   * an answer rather than a failure: either the deployment turned native
   * opening off, or the platform announces no desktop at all.
   */
  canOpenWorkspacePath(): boolean;
  /**
   * Verify the path through the composed filesystem, then open it natively.
   * Rejects with the Host's own error when no verified mapping exists, which is
   * how a sandboxed deployment refuses a path outside its roots.
   */
  openWorkspacePath(request: { readonly path: string }, signal: AbortSignal): Promise<unknown>;
}

export interface McpManagerLike {
  list(): readonly { name: string; configured: boolean; status: { state: string } }[];
  restart(name: string): Promise<void>;
}

export interface HostServices {
  /**
   * This plugin's own cordis fiber, read for the profile entry id that 0.1.7
   * keys settings by. Optional because a plugin mounted without the Loader (a
   * bare `ctx.plugin`) has no entry, and because the field is a Loader
   * decoration rather than part of cordis's own Context type — so it is probed,
   * never assumed.
   */
  readonly fiber?: {
    /** Validated live Config; volatile settings edits update it without remounting. */
    readonly effectiveConfig?: unknown;
    readonly entry?: { readonly options?: { readonly id?: unknown } };
  };
  readonly webServer?: {
    register(spec: {
      kind: 'prefix';
      path: string;
      handler: (req: IncomingLike, res: ServerResponseLike) => Promise<void> | void;
    }): () => void;
  };
  /** The cordis loader service (entry inventory + hot-swap), read via get(). */
  /**
   * The cordis reflect channel. `strict` defaults to true, which only returns
   * an implementation whose providing fiber is CURRENTLY active: during
   * startup and HMR windows that reads as absent even though the service
   * exists. Every lazy root-level read in this plugin passes strict=false so
   * a provider mid-transition still resolves; a genuinely unmounted service
   * stays undefined either way.
   */
  get(name: 'loader', strict?: boolean): LoaderLike | undefined;
  get(name: 'mcpManager', strict?: boolean): McpManagerLike | undefined;
  get(name: 'agents', strict?: boolean): AgentsService | undefined;
  get(name: 'agentPresets', strict?: boolean): AgentPresetsService | undefined;
  get(name: 'settings', strict?: boolean): SettingsService | undefined;
  get(name: 'sessionController', strict?: boolean): SessionControllerLike | undefined;
  get(name: 'skills', strict?: boolean): SkillsService | undefined;
  get(name: 'tools', strict?: boolean): ToolsService | undefined;
  get(name: 'systemPrompt', strict?: boolean): ScopedSystemPrompt | undefined;
  on(
    event: 'agent/created',
    listener: (payload: AgentCreatedPayload) => void | Promise<void>,
  ): void;
  /** Fired when a blank session's preset switch commits (never at creation). */
  on(
    event: 'agent-preset/selected',
    listener: (sessionId: unknown, presetId: unknown) => void | Promise<void>,
  ): void;
  /** Fired when the tool registry changes (registration, restriction, teardown). */
  on(
    event: 'tools/change',
    listener: () => void | Promise<void>,
  ): void;
  on(
    event: 'tools/result',
    listener: (
      exec: { name?: unknown; arguments?: unknown; agent?: { id?: unknown } },
      result: { isError: boolean; error?: { message?: unknown; info?: { code?: unknown } } },
    ) => void,
  ): void;
  effect(factory: () => (() => void) | void, label?: string): void;
  inject?(dependencies: string[], callback: () => void): unknown;
}

export interface ScopedSkillsRegistry {
  register(skill: {
    name: string;
    description: string;
    content: string;
    source: string;
    provider?: string;
    resourceBase?: unknown;
    invocation?: { modelInvocable: boolean; userInvocable: boolean };
  }): () => void;
}

export interface ScopedSystemPrompt {
  context(context: {
    name: string;
    order: number;
    interpolate?: boolean;
    text: (assembly: PromptAssemblyInput) => string;
  }): () => void;
}

export interface PromptAssemblyInput {
  readonly scope?: object;
  readonly session?: { readonly id?: string };
}

export interface ScopedToolsRegistry {
  restrict(filter: { deny: readonly string[] }): () => void;
}

export interface AgentLike {
  /** The shared agent/session id. */
  readonly id?: string;
  readonly session?: {
    readonly id?: string;
    readonly header?: { readonly cwd?: string };
    /**
     * Live in-memory log view, present on every real Session. Borrowed
     * references, zero-copy — the panel scans this instead of asking a query
     * service to clone and replay-validate the whole log.
     */
    readonly snapshotEvents?: () => readonly unknown[];
    /** Incrementally maintained current surface: seqs the model sees now. */
    readonly surface?: { readonly nodes?: readonly unknown[] };
  };
  readonly ctx?: { get(name: string): unknown };
}

export interface SkillSummary {
  readonly name?: unknown;
  readonly description?: unknown;
  readonly source?: unknown;
  readonly provider?: unknown;
  readonly invocation?: { readonly modelInvocable?: unknown };
  readonly resourceBase?: unknown;
  /**
   * The absolute instruction file path, when the provider supplies one —
   * `SKILL.md` for a directory bundle, the file itself for a flat Markdown
   * skill, absent for a virtual skill registered in memory.
   */
  readonly path?: unknown;
}

export interface SkillDefinitionLike {
  readonly name?: unknown;
  readonly description?: unknown;
  readonly content?: unknown;
  readonly source?: unknown;
  readonly provider?: unknown;
  readonly resourceBase?: unknown;
  /** The provider's instruction-file path, inherited by the panel's shadow. */
  readonly path?: unknown;
}

export interface IncomingLike extends BaseIncomingLike {
  on?(event: 'data', listener: (chunk: unknown) => void): void;
  on?(event: 'end', listener: () => void): void;
  on?(event: 'error', listener: (error: unknown) => void): void;
}

export interface ServerResponseLike {
  writeHead(status: number, headers: Record<string, string>): void;
  end(body?: string): void;
}
