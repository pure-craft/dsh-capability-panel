import { classifyBlockedCall, GUARD_DENIAL_PREFIX } from '../stats.js';
import type { StatsRecord } from '../stats.js';
import { groupMcpTools } from '../load-state.js';
import { HttpError } from './errors.js';
import { RESERVED_TOOL } from './reserved.js';
import { visibleToolInventory } from './tool-inventory.js';
import type {
  AgentLike,
  CapabilityKind,
  HostServices,
  ScopedSkillsRegistry,
  ScopedSystemPrompt,
  ScopedToolsRegistry,
  SessionCapabilityState,
  SessionOverrideState,
} from './types.js';

export interface PresetDefaults {
  /** Disabled tool names: `mcp__`-prefixed land on the MCP map, the rest are system tools. */
  readonly tools: readonly string[];
  readonly skills: readonly string[];
}

export interface CapabilityController {
  readonly states: ReadonlyMap<string, SessionCapabilityState>;
  state(sessionId: string): SessionCapabilityState | undefined;
  set(sessionId: string, kind: CapabilityKind, name: string, enabled: boolean): Promise<void>;
  /**
   * Apply a preset's stored defaults to a freshly created session. Seeded
   * masks live in the SAME session state the panel's own switches use, which
   * is what lets a session switch a preset default back on: the enable path
   * disposes the entry whichever layer put it there. Seeding never throws --
   * a default that can no longer apply is dropped, not escalated -- and never
   * overwrites a mask already in place. Calls after teardown reject with 503.
   */
  seed(sessionId: string, defaults: PresetDefaults): Promise<void>;
  /**
   * Re-apply one session's persisted switch positions onto a freshly created
   * agent (e.g. a restored session after a restart). Runs AFTER seeding:
   * preset defaults first, the session's own recorded toggles second, so the
   * user's last word wins — including an explicit re-enable of a preset
   * default. Never throws and never writes stats: a position that can no
   * longer apply (skill uninstalled, MCP server gone) is dropped, and no
   * toggle actually happened here. Calls after teardown reject with 503.
   */
  restore(sessionId: string, overrides: SessionOverrideState): Promise<void>;
  /**
   * Re-derive a session's masks after its preset changed mid-life (the user
   * switched the agent preset before the first turn). Seeded masks live in
   * the agent's own scope layer and survive the rebind, so the state is torn
   * down wholesale before the new preset's defaults and the session's stored
   * overrides land again.
   */
  reseed(sessionId: string, defaults: PresetDefaults, overrides: SessionOverrideState | undefined): Promise<void>;
  /**
   * Re-apply the tool masks a session should hold, for names that exist NOW
   * but did not at seed time (an on-demand MCP server whose local process
   * just connected). Idempotent: seed and restore skip names already masked.
   * Tool-only — skills do not late-register the way reconnecting tools do.
   */
  remask(sessionId: string, defaults: PresetDefaults, overrides: SessionOverrideState | undefined): Promise<void>;
}

function renderDisabledNote(state: SessionCapabilityState): string {
  const lines: string[] = [];
  if (state.skills.size > 0) lines.push(`- Skills: ${[...state.skills.keys()].join(', ')}`);
  if (state.mcpServers.size > 0) lines.push(`- MCP servers: ${[...state.mcpServers.keys()].join(', ')}`);
  if (state.mcpTools.size > 0) lines.push(`- MCP tools: ${[...state.mcpTools.keys()].join(', ')}`);
  if (state.systemTools.size > 0) lines.push(`- System tools: ${[...state.systemTools.keys()].join(', ')}`);
  if (lines.length === 0) return '';
  return [
    'The user has turned off the following capabilities for this session:',
    ...lines,
    'Do not attempt to call them. If the user\'s request depends on one, say it is disabled and can be re-enabled from the Capability Panel.',
  ].join('\n');
}

export function createCapabilityController(
  ctx: HostServices,
  appendStats: (record: StatsRecord) => void,
): CapabilityController {
  // Every queued mutation and suspended read belongs to this mount only.
  const lifetime = new AbortController();
  const assertLive = (): void => {
    if (lifetime.signal.aborted) throw new HttpError(503, 'capability controller is disposed');
  };
  const own = (dispose: () => void): (() => void) => {
    if (lifetime.signal.aborted) {
      dispose();
      assertLive();
    }
    return dispose;
  };
  const states = new Map<string, SessionCapabilityState>();
  const stateFor = (sessionId: string): SessionCapabilityState => {
    let state = states.get(sessionId);
    if (state === undefined) {
      state = { skills: new Map(), mcpServers: new Map(), mcpTools: new Map(), systemTools: new Map(), userToggled: new Set() };
      states.set(sessionId, state);
    }
    return state;
  };
  const disabledToolNames = (state: SessionCapabilityState): Set<string> => {
    const names = new Set([...state.mcpTools.keys(), ...state.systemTools.keys()]);
    for (const mask of state.mcpServers.values()) for (const name of mask.names) names.add(name);
    return names;
  };

  let guardRegistered = false;
  const ensureGuard = (): void => {
    if (guardRegistered) return;
    const registry = ctx.get('tools', false);
    const guardDispose = registry?.guard?.((execution) => {
      const sessionId = typeof execution.agent?.id === 'string' ? execution.agent.id : null;
      const state = sessionId === null ? undefined : states.get(sessionId);
      const name = typeof execution.name === 'string' ? execution.name : null;
      if (state === undefined || name === null) return undefined;
      if (!disabledToolNames(state).has(name)) return undefined;
      return `${GUARD_DENIAL_PREFIX} "${name}" (re-enable from the Capability Panel)`;
    });
    if (guardDispose === undefined) return;
    guardRegistered = true;
    ctx.effect(() => guardDispose, 'capability-panel: tool guard');
  };
  ensureGuard();

  ctx.on('tools/result', (exec, result) => {
    const agent = exec.agent;
    if (agent === undefined || typeof agent.id !== 'string') return;
    const state = states.get(agent.id);
    if (state === undefined) return;
    const hit = classifyBlockedCall(
      {
        name: exec.name,
        arguments: exec.arguments,
        agent,
        ...(result.isError && result.error !== undefined ? { error: result.error } : {}),
      },
      new Set(state.skills.keys()),
      disabledToolNames(state),
    );
    if (hit === null) return;
    appendStats({ ts: new Date().toISOString(), sessionId: agent.id, kind: hit.kind, name: hit.name });
  });

  const ensurePromptNote = (agent: AgentLike, state: SessionCapabilityState): void => {
    if (state.noteDispose !== undefined) return;
    const systemPrompt = agent.ctx?.get('systemPrompt') as ScopedSystemPrompt | undefined;
    if (systemPrompt === undefined) return;
    state.noteDispose = own(systemPrompt.context({
      name: 'capability-panel:disabled-capabilities',
      order: 900,
      text: () => renderDisabledNote(state),
    }));
  };

  const getAgentTools = (sessionId: string): { agent: AgentLike; tools: ScopedToolsRegistry } => {
    const agent = ctx.get('agents', false)?.get(sessionId);
    const tools = agent?.ctx?.get('tools') as ScopedToolsRegistry | undefined;
    if (agent === undefined) throw new HttpError(404, 'session agent is not available');
    if (tools === undefined) throw new HttpError(503, 'session tools service is not available');
    return { agent, tools };
  };

  const setSkill = async (sessionId: string, name: string, enabled: boolean): Promise<boolean> => {
    const existing = states.get(sessionId)?.skills.get(name);
    if (enabled) {
      if (existing === undefined) return false;
      existing();
      states.get(sessionId)!.skills.delete(name);
      return true;
    }
    const agent = ctx.get('agents', false)?.get(sessionId);
    const scopedSkills = agent?.ctx?.get('skills') as ScopedSkillsRegistry | undefined;
    if (agent === undefined || scopedSkills === undefined) {
      throw new HttpError(agent === undefined ? 404 : 503, agent === undefined ? 'session agent is not available' : 'session skills service is not available');
    }
    if (existing !== undefined) return false;
    const skills = ctx.get('skills', false);
    if (skills === undefined) throw new HttpError(503, 'skills service unavailable');
    const cwd = agent.session?.header?.cwd;
    const original = await skills.get(name, { ...(cwd === undefined ? {} : { cwd }), scope: agent });
    assertLive();
    if (original === undefined || typeof original.name !== 'string' || typeof original.description !== 'string' || typeof original.content !== 'string') {
      throw new HttpError(404, `skill "${name}" is not available in this session`);
    }
    const state = stateFor(sessionId);
    state.skills.set(name, own(scopedSkills.register({
      name: original.name,
      description: original.description,
      content: original.content,
      // The shadow wins the listing outright (nearest layer), so it must
      // carry the original's provenance — hardcoding 'custom' would mislabel
      // every panel-disabled skill's source in the catalogue.
      source: typeof original.source === 'string' ? original.source : 'custom',
      provider: typeof original.provider === 'string' ? original.provider : 'capability-panel',
      ...(original.resourceBase === undefined ? {} : { resourceBase: original.resourceBase }),
      // The instruction file, for the same reason: the shadow IS the row the
      // panel shows, and the row's right-sidebar entry is built from this path.
      // A skill switched off here must stay readable — switching it back on is
      // the point of keeping it in the list at all.
      ...(typeof original.path === 'string' ? { path: original.path } : {}),
      invocation: { modelInvocable: false, userInvocable: true },
    })));
    ensurePromptNote(agent, state);
    return true;
  };

  const setServer = (sessionId: string, server: string, enabled: boolean): boolean => {
    const current = states.get(sessionId);
    const existing = current?.mcpServers.get(server);
    if (enabled) {
      // Enabling from the server row must clear EVERY mask under this server:
      // the server-level entry AND any per-tool entries a partial preset
      // default (or per-tool switch) left behind — otherwise the row reads on
      // while those tools stay denied.
      const prefix = `mcp__${server}__`;
      let changed = false;
      const state = stateFor(sessionId);
      for (const [name, dispose] of [...state.mcpTools]) {
        if (name.startsWith(prefix)) {
          dispose();
          state.mcpTools.delete(name);
          changed = true;
        }
      }
      if (existing !== undefined) {
        existing.dispose();
        state.mcpServers.delete(server);
        changed = true;
      }
      return changed;
    }
    const { agent, tools } = getAgentTools(sessionId);
    const toolService = ctx.get('tools', false);
    if (toolService === undefined) throw new HttpError(503, 'tools service unavailable');
    const prefix = `mcp__${server}__`;
    const roster = new Set(visibleToolInventory(toolService).keys());
    for (const name of visibleToolInventory(toolService, agent).keys()) roster.add(name);
    for (const name of existing?.names ?? []) roster.add(name);
    const names = [...roster].filter((name) => name.startsWith(prefix));
    if (existing !== undefined && names.every((name) => existing.names.includes(name))) return false;
    if (names.length === 0) throw new HttpError(404, `MCP server "${server}" exposes no tools`);
    // Install the expanded mask before retiring the old one: no permission gap,
    // and an unchanged roster emits no registry events on the trailing sweep.
    const dispose = own(tools.restrict({ deny: names }));
    const state = stateFor(sessionId);
    state.mcpServers.set(server, { dispose, names });
    ensureGuard();
    existing?.dispose();
    ensurePromptNote(agent, state);
    return true;
  };

  const setTool = (sessionId: string, name: string, enabled: boolean, system: boolean): boolean => {
    const current = states.get(sessionId);
    const map = system ? current?.systemTools : current?.mcpTools;
    const existing = map?.get(name);
    if (enabled) {
      // Enabling is a pure state cleanup: an unmasked tool needs no services
      // (a server-row enable may already have swept this tool's mask).
      if (existing === undefined) return false;
      existing();
      map!.delete(name);
      return true;
    }
    if (existing !== undefined) return false;
    if (system && name === RESERVED_TOOL) {
      throw new HttpError(409, 'run_code is the reserved Code Mode transport and cannot be restricted');
    }
    const { agent, tools } = getAgentTools(sessionId);
    const toolService = ctx.get('tools', false);
    if (toolService === undefined) throw new HttpError(503, 'tools service unavailable');
    const globalNames = visibleToolInventory(toolService);
    const scopedNames = visibleToolInventory(toolService, agent);
    const serverMask = !system
      ? current?.mcpServers.get(name.slice('mcp__'.length, name.indexOf('__', 'mcp__'.length)))
      : undefined;
    const exists = system
      ? scopedNames.has(name)
      : name.startsWith('mcp__') && (globalNames.has(name) || scopedNames.has(name) || serverMask?.names.includes(name) === true);
    if (!exists) {
      throw new HttpError(404, `${system ? 'system tool' : 'MCP tool'} "${name}" is not available in this session`);
    }
    // Restrictions exempt Agent-owned contributions; the guard covers them.
    ensureGuard();
    stateFor(sessionId);
    (system ? states.get(sessionId)!.systemTools : states.get(sessionId)!.mcpTools)
      .set(name, own(tools.restrict({ deny: [name] })));
    ensurePromptNote(agent, states.get(sessionId)!);
    return true;
  };

  const releaseState = (sessionId: string): void => {
    const state = states.get(sessionId);
    if (state === undefined) return;
    for (const dispose of state.skills.values()) dispose();
    for (const mask of state.mcpServers.values()) mask.dispose();
    for (const dispose of state.mcpTools.values()) dispose();
    for (const dispose of state.systemTools.values()) dispose();
    state.noteDispose?.();
    state.skills.clear();
    state.mcpServers.clear();
    state.mcpTools.clear();
    state.systemTools.clear();
    state.userToggled.clear();
    delete state.noteDispose;
    states.delete(sessionId);
  };

  ctx.effect(() => () => {
    lifetime.abort();
    mutationQueues.clear();
    for (const sessionId of [...states.keys()]) releaseState(sessionId);
    states.clear();
  }, 'capability-panel: capability masks');

  const seed = async (sessionId: string, defaults: PresetDefaults, includeSkills = true): Promise<void> => {
    const agent = ctx.get('agents', false)?.get(sessionId);
    if (agent === undefined) return;
    // The state is created on the first mask that actually lands: a session
    // whose stored defaults all name things it cannot see keeps no state at
    // all, rather than an empty entry that reads as "nothing is off".
    let state = states.get(sessionId);
    const ensureState = (): SessionCapabilityState => {
      if (state === undefined) state = stateFor(sessionId);
      return state;
    };
    let maskedAny = false;

    const scopedTools = agent.ctx?.get('tools') as ScopedToolsRegistry | undefined;
    const toolsService = ctx.get('tools', false);
    if (defaults.tools.length > 0 && scopedTools !== undefined && toolsService !== undefined) {
      const globalNames = new Set(visibleToolInventory(toolsService).keys());
      const scopedNames = visibleToolInventory(toolsService, agent);
      for (const name of defaults.tools) {
        if (!globalNames.has(name) && !scopedNames.has(name)) continue;
        // MCP defaults are grouped and applied below, one level per server.
        if (name.startsWith('mcp__')) continue;
        // The reserved transport stays reachable no matter what was stored.
        if (name === RESERVED_TOOL || state?.systemTools.has(name) === true) continue;
        // A default for a tool this agent cannot see is simply not applied.
        if (!scopedNames.has(name)) continue;
        ensureState().systemTools.set(name, own(scopedTools.restrict({ deny: [name] })));
        ensureGuard();
        maskedAny = true;
      }
      // MCP defaults restore at the granularity they were recorded with: a
      // default covering every tool a server exposes is a SERVER-level mask
      // (one restrict, and the panel's server row reads `mcpServers`, so a
      // full default must land there to display as off); a partial default
      // keeps per-tool entries.
      const roster = new Set(globalNames);
      for (const name of scopedNames.keys()) roster.add(name);
      // Preserve previously visible/masked tools so a roster refresh can
      // re-create masks without needing a private registry name list.
      for (const name of state?.mcpTools.keys() ?? []) roster.add(name);
      for (const { names } of state?.mcpServers.values() ?? []) {
        for (const name of names) roster.add(name);
      }
      const mcpDefaults = defaults.tools.filter((name) => roster.has(name));
      const fullByServer = new Map(groupMcpTools([...roster]).map((group) => [group.server, group.tools]));
      for (const group of groupMcpTools(mcpDefaults)) {
        // mcpDefaults ⊆ roster, so the full server roster always exists.
        const full = fullByServer.get(group.server)!;
        const coversAll = full.every((tool) => group.tools.includes(tool));
        if (coversAll) {
          const st = ensureState();
          const prefix = `mcp__${group.server}__`;
          const fullNames = full.map((tool) => `${prefix}${tool}`);
          const existingMask = st.mcpServers.get(group.server);
          // A standing mask whose deny list predates a roster growth (the
          // server reconnected with MORE tools) cannot cover the new names:
          // replace it with the fresh roster.
          if (existingMask !== undefined && fullNames.every((name) => existingMask.names.includes(name))) continue;
          // Promote any per-tool masks an earlier partial application left
          // (e.g. the server was mid-startup at seed time) into the
          // server-level entry — one owner per server, no double bookkeeping.
          const dispose = own(scopedTools.restrict({ deny: fullNames }));
          st.mcpServers.set(group.server, { dispose, names: fullNames });
          ensureGuard();
          for (const [name, disposeTool] of [...st.mcpTools]) {
            if (name.startsWith(prefix)) {
              disposeTool();
              st.mcpTools.delete(name);
            }
          }
          existingMask?.dispose();
          maskedAny = true;
          continue;
        }
        for (const tool of group.tools) {
          const name = `mcp__${group.server}__${tool}`;
          if (state?.mcpTools.has(name) === true) continue;
          ensureState().mcpTools.set(name, own(scopedTools.restrict({ deny: [name] })));
          ensureGuard();
          maskedAny = true;
        }
      }
    }

    const scopedSkills = agent.ctx?.get('skills') as ScopedSkillsRegistry | undefined;
    const skillsService = ctx.get('skills', false);
    if (includeSkills && scopedSkills !== undefined && skillsService !== undefined) {
      const cwd = agent.session?.header?.cwd;
      const lookup = { ...(cwd === undefined ? {} : { cwd }), scope: agent };
      // Read every original concurrently: each get is an I/O read, and the
      // session is already live while its masks go in, so serial reads would
      // widen a window that serves nobody.
      await Promise.all(defaults.skills.map(async (name) => {
        if (state?.skills.has(name) === true) return undefined;
        try {
          const original = await skillsService.get(name, lookup);
          assertLive();
          // Duplicate defaults can finish concurrently; only the first read
          // owns a shadow, and no registration may be silently overwritten.
          if (state?.skills.has(name) === true) return undefined;
          if (original === undefined) return undefined;
          if (typeof original.name !== 'string' || typeof original.description !== 'string') return undefined;
          if (typeof original.content !== 'string') return undefined;
          const dispose = own(scopedSkills.register({
            name: original.name,
            description: original.description,
            content: original.content,
            // Same provenance rule as the panel's own switch: the shadow
            // replaces the original in the listing, so it must inherit the
            // original's source/provider.
            source: typeof original.source === 'string' ? original.source : 'custom',
            provider: typeof original.provider === 'string' ? original.provider : 'capability-panel',
            ...(original.resourceBase === undefined ? {} : { resourceBase: original.resourceBase }),
            ...(typeof original.path === 'string' ? { path: original.path } : {}),
            invocation: { modelInvocable: false, userInvocable: true },
          }));
          // Own each registration immediately: a sibling read may still be
          // pending when teardown runs. Never leave its disposer in Promise.all.
          ensureState().skills.set(name, dispose);
          maskedAny = true;
        } catch {
          // Unreadable or already shadowed; the skill stays as composed.
          return undefined;
        }
      }));
      assertLive();
    }

    // The model should KNOW these are off rather than discover it call by
    // call; the note covers seeded defaults exactly like panel switches.
    if (maskedAny) ensurePromptNote(agent, ensureState());
  };

  // Per-session mutation queue. seed/restore/reseed/set all interleave await
  // points (skill I/O) with each other, and reseed's synchronous teardown
  // would otherwise land mid-seed: a pending created-time seed would write
  // old-preset masks into the fresh post-reseed state, and a panel toggle
  // mid-switch would write into a detached state object. Serializing per
  // session makes every mutation see a coherent state; cross-session work
  // stays parallel.
  const mutationQueues = new Map<string, Promise<unknown>>();
  const enqueue = <T>(sessionId: string, op: () => Promise<T>): Promise<T> => {
    const run = (): Promise<T> => {
      assertLive();
      return op();
    };
    const next = (mutationQueues.get(sessionId) ?? Promise.resolve()).then(run);
    // The stored link never rejects: a failed mutation must not jam the queue.
    mutationQueues.set(sessionId, next.then(() => undefined, () => undefined));
    return next;
  };

  // DSH destroys an Agent when its session closes (and again on re-open with
  // the same id). Release every mask/disposer and drop the queue so a new
  // Agent with the same id starts from a clean state instead of skipping seed
  // because a stale map still claims its tools are masked.
  ctx.on('agent/disposed', (payload) => {
    const id = payload?.agent?.id;
    if (typeof id !== 'string' || id === '') return;
    const cleanup = enqueue(id, () => {
      releaseState(id);
      return Promise.resolve();
    });
    const tail = mutationQueues.get(id);
    void cleanup.then(() => {
      if (mutationQueues.get(id) === tail) mutationQueues.delete(id);
    });
  });

  const restoreImpl = async (sessionId: string, overrides: SessionOverrideState): Promise<void> => {
    const groups: readonly (readonly [CapabilityKind, Readonly<Record<string, boolean>>])[] = [
      ['skill', overrides.skills],
      ['mcp-server', overrides.mcpServers],
      ['mcp-tool', overrides.mcpTools],
      ['system-tool', overrides.systemTools],
    ];
    for (const [kind, positions] of groups) {
      for (const [name, enabled] of Object.entries(positions)) {
        assertLive();
        // A panel toggle landing mid-restore (restore awaits skill I/O per
        // entry) is newer than the record on disk; re-applying the stored
        // position would silently diverge memory from it.
        const toggled = states.get(sessionId)?.userToggled;
        if (toggled?.has(`${kind}:${name}`) === true) continue;
        // A successful server toggle supersedes older per-tool disk records.
        // A subsequent live tool toggle has its own marker and current mask.
        if (kind === 'mcp-tool') {
          const server = name.slice('mcp__'.length, name.indexOf('__', 'mcp__'.length));
          if (toggled?.has(`mcp-server:${server}`) === true) continue;
        }
        try {
          if (kind === 'skill') await setSkill(sessionId, name, enabled);
          else if (kind === 'mcp-server') setServer(sessionId, name, enabled);
          else setTool(sessionId, name, enabled, kind === 'system-tool');
        } catch {
          // A stored position that can no longer apply is dropped, not
          // escalated -- same rule as seeding a stale preset default.
        }
      }
    }
    assertLive();
    // Positions that all dropped (or all re-enabled neutral) must not leave
    // an empty state entry behind: "no state" is the panel's "nothing is
    // off" signal, and stale entries would only ever accumulate.
    const st = states.get(sessionId);
    if (st !== undefined && st.userToggled.size === 0 && st.skills.size === 0 && st.mcpServers.size === 0 && st.mcpTools.size === 0 && st.systemTools.size === 0) {
      st.noteDispose?.();
      delete st.noteDispose;
      states.delete(sessionId);
    }
  };

  const controller: CapabilityController = {
    states,
    state: (sessionId) => states.get(sessionId),
    seed: (sessionId, defaults) => enqueue(sessionId, () => seed(sessionId, defaults)),
    restore: (sessionId, overrides) => enqueue(sessionId, () => restoreImpl(sessionId, overrides)),
    /**
     * Re-derive a session's masks after its preset changed: every existing
     * mask was seeded for the OLD composition and survives the scope rebind
     * (scoped masks live in the agent's own layer), so the session state is
     * torn down wholesale before the new preset's defaults and the session's
     * own stored overrides land again. `userToggled` clears with the masks —
     * its entries guarded in-flight restore races against masks that no
     * longer exist, and the durable override record is what restore replays.
     */
    reseed: (sessionId, defaults, overrides) => enqueue(sessionId, async () => {
      const st = states.get(sessionId);
      if (st !== undefined) {
        for (const dispose of st.systemTools.values()) dispose();
        for (const mask of st.mcpServers.values()) mask.dispose();
        for (const dispose of st.mcpTools.values()) dispose();
        for (const dispose of st.skills.values()) dispose();
        for (const map of [st.systemTools, st.mcpServers, st.mcpTools, st.skills]) {
          map.clear();
        }
        st.noteDispose?.();
        delete st.noteDispose;
        st.userToggled.clear();
        states.delete(sessionId);
      }
      // Inside the queue: call the impls directly — enqueuing here would
      // deadlock the session's own queue.
      if (defaults.tools.length > 0 || defaults.skills.length > 0) await seed(sessionId, defaults);
      assertLive();
      if (overrides !== undefined) await restoreImpl(sessionId, overrides);
    }),
    /**
     * Re-apply the masks a session SHOULD hold, for names that exist NOW but
     * did not at seed time — an on-demand MCP server whose local process just
     * connected. Tool-only by design: seed and restore skip every name
     * already masked, so this is a no-op when nothing new registered, and
     * skills are excluded (they do not late-register the way a reconnecting
     * server's tools do, and re-reading every default skill per registry
     * change would be I/O for nobody).
     */
    remask: (sessionId, defaults, overrides) => enqueue(sessionId, async () => {
      // Resolve explicit session enables BEFORE seeding. Registering a default
      // mask only to dispose it during restore emits tools/change twice; the
      // enforcement listener's trailing sweep would repeat that forever. Live
      // toggles outrank the persisted snapshot just as they do in restoreImpl.
      const state = states.get(sessionId);
      // Explicit live server disables must follow roster growth even before
      // their persistence write completes (the disk snapshot may still say on).
      for (const server of state?.mcpServers.keys() ?? []) {
        if (state?.userToggled.has(`mcp-server:${server}`) === true) setServer(sessionId, server, false);
      }
      const tools = defaults.tools.filter((name) => {
        if (!name.startsWith('mcp__')) {
          if (state?.userToggled.has(`system-tool:${name}`) === true) return state.systemTools.has(name);
          return overrides?.systemTools[name] !== true;
        }
        const server = name.slice('mcp__'.length, name.indexOf('__', 'mcp__'.length));
        // Live tool masks are already applied by set(); do not promote them
        // back into a default server mask, which would undo a later enable.
        if (state?.userToggled.has(`mcp-tool:${name}`) === true) return false;
        if (state?.userToggled.has(`mcp-server:${server}`) === true) return false;
        return overrides?.mcpServers[server] !== true && overrides?.mcpTools[name] !== true;
      });
      if (tools.length > 0) await seed(sessionId, { tools, skills: [] }, false);
      assertLive();
      if (overrides !== undefined) {
        // Enables were applied on creation/reseed (or by set). Replaying a
        // server enable here would remove a standing per-tool override before
        // restoring it, causing the same registry-change echo on every sweep.
        const disabledOnly = (positions: Readonly<Record<string, boolean>>): Record<string, boolean> =>
          Object.fromEntries(Object.entries(positions).filter(([, enabled]) => !enabled));
        await restoreImpl(sessionId, {
          skills: {},
          mcpServers: disabledOnly(overrides.mcpServers),
          mcpTools: disabledOnly(overrides.mcpTools),
          systemTools: disabledOnly(overrides.systemTools),
        });
      }
    }),
    set: (sessionId, kind, name, enabled) => enqueue(sessionId, async () => {
      const changed = kind === 'skill' ? await setSkill(sessionId, name, enabled)
        : kind === 'mcp-server' ? setServer(sessionId, name, enabled)
        : setTool(sessionId, name, enabled, kind === 'system-tool');
      assertLive();
      // A no-op toggle must not create an empty session state entry.
      if (!changed) return;
      // Every setter that reports a change has already created the state.
      const state = states.get(sessionId)!;
      if (kind === 'mcp-server') {
        const prefix = `mcp-tool:mcp__${name}__`;
        for (const marker of state.userToggled) {
          if (marker.startsWith(prefix)) state.userToggled.delete(marker);
        }
      }
      state.userToggled.add(`${kind}:${name}`);
      appendStats({ ts: new Date().toISOString(), sessionId, kind: enabled ? 'enable' : 'disable', name: `${kind}:${name}` });
    }),
  };
  return controller;
}
