export type CapabilityKind = 'skill' | 'mcp-server' | 'mcp-tool' | 'system-tool';

/** Minimal readable HTTP request shape used by the route handler. */
export interface IncomingLike {
  readonly url?: string;
  readonly method?: string;
  readonly headers: Record<string, string | string[] | undefined>;
}

/** DSH's volatile Config field reference. */
export interface VolatileRef<T = unknown> {
  get(): T;
}

/** The five volatile fields this plugin declares on its Config schema. */
export interface ToolkitConfigRefs {
  readonly cli: VolatileRef;
  readonly insightsEntry: VolatileRef;
  readonly presets: VolatileRef;
  readonly presetSkills: VolatileRef;
  readonly sessions: VolatileRef;
}

/** Public config-editor write surface used after apply(). */
export interface ConfigEditorLike {
  edit(
    entry: unknown,
    change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<void>;
}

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
  /** Retain the preset's current generation and hand back its scope key. */
  acquireScope(id?: string): Promise<ScopeLeaseLike>;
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
  /** Wholesale replacement of the plugin's user config section. */
  replace(section: object): Promise<void>;
}

/** DSH settings service, used only to turn off the auto-generated form. */
export interface SettingsService {
  configure(presentation: { auto?: boolean }, owner?: unknown): () => void;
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
  getAll?(scope?: unknown): readonly ToolSummaryLike[];
  getRegistration?(name: string, scope?: unknown): ToolSummaryLike | undefined;
  get?(name: string, scope?: unknown): ToolSummaryLike | undefined;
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
 * DSH 0.2.3+ (including 0.3 and 0.4) exposes verified native desktop opening
 * as this host service: it verifies the path through the composed filesystem,
 * folds the deployment's native-opening policy into `canOpen()`, and handles
 * each platform's file-manager handoff.
 */
export interface DesktopFilesLike {
  canOpen(): boolean;
  open(request: { readonly path: string }, signal: AbortSignal): Promise<unknown>;
}

export interface McpManagerLike {
  list(): readonly { name: string; configured: boolean; status: { state: string } }[];
  restart(name: string): Promise<void>;
}

/** Localized text carried by connector account copy (at least English). */
export type ConnectorLocalizedText = string | { readonly en: string; readonly zh?: string; readonly 'zh-CN'?: string };

/** The account fields this plugin reads from connectorAccounts.watch(). */
export interface ConnectorAccountEntryLike {
  readonly key: string;
  readonly packageName?: string;
  readonly copy?: { readonly title?: ConnectorLocalizedText };
}

export interface ConnectorAccountsLike {
  watch(signal: AbortSignal): AsyncIterable<{ readonly accounts: readonly ConnectorAccountEntryLike[] }>;
}

export interface HostServices {
  /** This plugin's own fiber; `entry` is the Host's config-editor write target. */
  readonly fiber?: {
    readonly entry?: { readonly options?: { readonly id?: unknown } };
  };
  /** Injected service property available on an injected child scope. */
  readonly settings?: SettingsService;
  readonly webServer?: {
    register(spec: {
      kind: 'prefix';
      path: string;
      handler: (req: IncomingLike, res: ServerResponseLike) => Promise<void> | void;
    }): () => void;
  };
  /**
   * The cordis reflect channel. `strict` defaults to true; lazy root-level
   * reads pass strict=false so a provider mid-transition still resolves.
   */
  get(name: 'configEditor', strict?: boolean): ConfigEditorLike | undefined;
  get(name: 'storageDomain', strict?: boolean): unknown;
  get(name: 'mcpManager', strict?: boolean): McpManagerLike | undefined;
  get(name: 'agents', strict?: boolean): AgentsService | undefined;
  get(name: 'agentPresets', strict?: boolean): AgentPresetsService | undefined;
  get(name: 'connectorAccounts', strict?: boolean): ConnectorAccountsLike | undefined;
  get(name: 'settings', strict?: boolean): SettingsService | undefined;
  get(name: 'desktopFiles', strict?: boolean): DesktopFilesLike | undefined;
  get(name: 'skills', strict?: boolean): SkillsService | undefined;
  get(name: 'tools', strict?: boolean): ToolsService | undefined;
  get(name: 'systemPrompt', strict?: boolean): ScopedSystemPrompt | undefined;
  get(name: 'sessionProjections', strict?: boolean): unknown;
  get(name: 'sessionQuery', strict?: boolean): unknown;
  get(name: 'sessionPersistence', strict?: boolean): unknown;
  on(
    event: 'agent/created',
    listener: (payload: AgentCreatedPayload) => void | Promise<void>,
  ): void;
  /** Fired when an Agent is destroyed; its session id may be reused on reopen. */
  on(
    event: 'agent/disposed',
    listener: (payload: { readonly agent?: { readonly id?: unknown } }) => void | Promise<void>,
  ): void;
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
  inject?(dependencies: string[], callback: (scope?: HostServices) => void): unknown;
}

export interface ScopedSkillsRegistry {
  register(skill: {
    name: string;
    description: string;
    content: string;
    source: string;
    provider?: string;
    resourceBase?: unknown;
    path?: string;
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

export interface IncomingLike {
  readonly url?: string;
  readonly method?: string;
  readonly headers: Record<string, string | string[] | undefined>;
  on?(event: 'data', listener: (chunk: unknown) => void): void;
  on?(event: 'end', listener: () => void): void;
  on?(event: 'error', listener: (error: unknown) => void): void;
}

export interface ServerResponseLike {
  writeHead(status: number, headers: Record<string, string>): void;
  end(body?: string): void;
}
