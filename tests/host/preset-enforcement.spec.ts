/**
 * Preset enforcement, driven through the real capability controller. The
 * listener reads a preset's stored defaults at agent/created and seeds them
 * into the session's own capability state -- which is what makes a preset
 * default a starting point the session can override, rather than a wall.
 */
import { describe, expect, it, vi } from 'vitest';
import { createCapabilityController } from '../../src/host/capabilities.js';
import { registerPresetEnforcement } from '../../src/host/preset-enforcement.js';
import { createSessionOverrideStore } from '../../src/host/session-overrides.js';

interface FixtureOptions {
  defaults?: { tools: string[]; skills: string[] } | undefined;
  overrides?: import('../../src/host/types.js').SessionOverrideState | undefined;
  overridesThrow?: boolean;
  overridesBySession?: Record<string, import('../../src/host/types.js').SessionOverrideState>;
  presetId?: string | undefined;
  defaultsThrow?: boolean;
  agentId?: unknown;
  noAgent?: boolean;
  noScopedTools?: boolean;
  noScopedSkills?: boolean;
  noSystemPrompt?: boolean;
  skillGetThrows?: boolean;
  skillGetUndefined?: boolean;
  skillGet?: unknown;
  agentCwd?: boolean;
  deferSkillGet?: boolean;
  lateTools?: string[];
  presentTools?: string[];
  restrictEmitsChange?: boolean;
  agentsListThrows?: boolean;
  agentsGetThrows?: boolean;
  noAgentId?: boolean;
  noAgentPresets?: boolean;
  onRegisterSkill?: () => void;
  twoLiveAgents?: boolean;
  readSkill?: (name: string) => Promise<unknown>;
}

function fixture(options: FixtureOptions = {}) {
  const restrictDisposers: ReturnType<typeof vi.fn>[] = [];
  const restrict = vi.fn((filter: { deny: readonly string[] }) => {
    const dispose = vi.fn(() => {
      if (options.restrictEmitsChange === true) for (const listener of [...toolsChangeListeners]) void listener();
    });
    (dispose as unknown as { denied: readonly string[] }).denied = filter.deny;
    restrictDisposers.push(dispose);
    if (options.restrictEmitsChange === true) for (const listener of [...toolsChangeListeners]) void listener();
    return dispose;
  });
  const registeredSkills: Record<string, unknown>[] = [];
  const skillDisposers: ReturnType<typeof vi.fn>[] = [];
  const registerSkill = vi.fn((entry: Record<string, unknown>) => {
    registeredSkills.push(entry);
    const dispose = vi.fn();
    skillDisposers.push(dispose);
    options.onRegisterSkill?.();
    return dispose;
  });
  const promptNotes: { name: string; text: () => string }[] = [];
  const noteDispose = vi.fn();

  const agent = {
    id: options.agentId === undefined ? 'session-1' : options.agentId,
    ...(options.agentCwd === false ? {} : { session: { header: { cwd: '/workspace' } } }),
    ctx: {
      get: (name: string): unknown => {
        if (name === 'tools') return options.noScopedTools === true ? undefined : { restrict };
        if (name === 'skills') return options.noScopedSkills === true ? undefined : { register: registerSkill };
        if (name === 'systemPrompt') {
          return options.noSystemPrompt === true
            ? undefined
            : { context: (note: { name: string; text: () => string }) => { promptNotes.push(note); return noteDispose; } };
        }
        return undefined;
      },
    },
  };

  const agentsById = new Map<unknown, typeof agent>([[agent.id, agent]]);
  const listeners: ((payload: { agent: unknown }) => unknown)[] = [];
  const selectedListeners: ((sessionId: unknown, presetId: unknown) => unknown)[] = [];
  const disposedListeners: ((payload: unknown) => unknown)[] = [];
  const teardowns: (() => void)[] = [];
  // A gateable skill read models I/O still in flight when a preset switch
  // lands: the mutation queue must hold the reseed behind the pending seed.
  let skillGetGate: (() => void) | undefined;
  const skillGetGated = (): void => { skillGetGate?.(); };
  let lateArrived = false;
  const arriveLateTools = (): void => { lateArrived = true; };
  const toolsChangeListeners: (() => unknown)[] = [];
  let schemaReads = 0;
  const ctx = {
    get(name: string): unknown {
      if (name === 'agents' && options.agentsGetThrows === true) throw new Error('registry gone');
      if (name === 'agentPresets') return options.noAgentPresets === true ? undefined : { composedPreset: () => (options.presetId === undefined && !('presetId' in options) ? 'alpha' : options.presetId) };
      if (name === 'agents') {
        if (options.noAgent === true) return undefined;
        return {
          get: (sessionId: string) => agentsById.get(sessionId),
          list: () => {
            if (options.agentsListThrows === true) throw new Error('registry gone');
            return options.noAgentId === true ? [{ ctx: agent.ctx }] : options.twoLiveAgents === true ? [agent, { ...agent, id: 'session-2' }] : [agent];
          },
        };
      }
      if (name === 'tools') {
        return {
          getAll: (scope?: unknown) => {
            schemaReads += 1;
            return [
            { name: 'run_code', description: 'transport' },
            { name: 'bash', description: 'shell' },
            { name: 'fetch', description: 'network' },
            { name: 'mcp__search__web', description: 'lookup' },
            // Registry noise the seed must skip, and a tool only the global
            // catalog knows (a preset cannot scope to what an agent lacks).
            { name: 42 },
            // Late-arriving tools model an on-demand MCP server connecting
            // AFTER the session was created: absent from every schema list
            // until lateToolsArrived flips.
            ...(options.presentTools ?? []).map((name) => ({ name, description: 'extra' })),
            ...(lateArrived ? (options.lateTools ?? []).map((name) => ({ name, description: 'late' })) : []),
            ...(scope === undefined ? [{ name: 'global_only', description: 'no agent scope' }] : []),
            ];
          },
          guard: () => () => {},
        };
      }
      if (name === 'skills') {
        return {
          get: (name: string) => {
            if (options.readSkill !== undefined) return options.readSkill(name);
            const resolved = options.skillGetThrows === true
              ? Promise.reject(new Error('unreadable'))
              : options.skillGetUndefined === true
                ? Promise.resolve(undefined)
                : Promise.resolve(
                    options.skillGet === undefined
                      ? { name: 'writing', description: 'house style', content: 'body', resourceBase: '/r', path: '/skills/writing/SKILL.md' }
                      : options.skillGet,
                  );
            if (options.deferSkillGet !== true) return resolved;
            return new Promise((resolve, reject) => {
              skillGetGate = () => { resolved.then(resolve, reject); };
            });
          },
        };
      }
      return undefined;
    },
    on(event: string, listener: (...args: unknown[]) => unknown) {
      if (event === 'agent/created') listeners.push(listener);
      if (event === 'agent-preset/selected') selectedListeners.push(listener);
      if (event === 'tools/change') toolsChangeListeners.push(listener);
      if (event === 'agent/disposed') disposedListeners.push(listener);
    },
    effect(callback: () => (() => void) | void) {
      const dispose = callback();
      if (typeof dispose === 'function') teardowns.push(dispose);
      return () => {};
    },
  };

  const appendStats = vi.fn();
  const capabilities = createCapabilityController(ctx as never, appendStats);
  let currentDefaults = options.defaults;
  const presetTools = {
    defaultsFor: () => {
      if (options.defaultsThrow === true) throw new Error('settings gone');
      return currentDefaults;
    },
  };

  const sessionOverrides = {
    overridesFor: vi.fn((sessionId: string) => {
      if (options.overridesThrow === true) throw new Error('settings gone');
      return options.overridesBySession === undefined ? options.overrides : options.overridesBySession[sessionId];
    }),
  };

  registerPresetEnforcement(ctx as never, capabilities, presetTools as never, sessionOverrides as never);

  return {
    capabilities,
    appendStats,
    schemaReads: () => schemaReads,
    agent,
    setDefaults(next: { tools: string[]; skills: string[] } | undefined) {
      currentDefaults = next;
    },
    releaseSkillGet: skillGetGated,
    skillGetArmed: () => skillGetGate !== undefined,
    arriveLateTools,
    async emitToolsChange() {
      await Promise.all(toolsChangeListeners.map((listener) => listener()));
    },
    restrict,
    restrictDisposers,
    registerSkill,
    registeredSkills,
    listenerCount: () => listeners.length,
    skillDisposers,
    promptNotes,
    noteDispose,
    overridesFor: sessionOverrides.overridesFor,
    async emitCreated(createdAgent = agent) {
      agentsById.set(createdAgent.id, createdAgent);
      await Promise.all(listeners.map((listener) => listener({ agent: createdAgent })));
    },
    async emitSelected(sessionId: unknown, presetId: unknown) {
      await Promise.all(selectedListeners.map((listener) => listener(sessionId, presetId)));
    },
    emitCreatedSync() {
      return listeners.map((listener) => listener({ agent }));
    },
    async emitDisposed(payload: unknown) {
      await Promise.all(disposedListeners.map((listener) => listener(payload)));
    },
    disposeFiber() {
      for (const dispose of teardowns) dispose();
    },
  };
}

const defaults = (tools: string[] = [], skills: string[] = []): { defaults: { tools: string[]; skills: string[] } } => ({ defaults: { tools, skills } });

describe('preset enforcement', () => {
  it('does not record a failed toggle as intent when the default tool registers later', async () => {
    const fx = fixture({ ...defaults(['late']), lateTools: ['late'] });
    await expect(fx.capabilities.set('session-1', 'system-tool', 'late', false)).rejects.toThrow('not available');
    expect(fx.capabilities.state('session-1')).toBeUndefined();
    fx.arriveLateTools();
    await fx.emitToolsChange();
    expect(fx.capabilities.state('session-1')?.systemTools.has('late')).toBe(true);
  });

  it('lets a live server enable supersede stale tool positions, then honors a newer tool disable', async () => {
    const overrides = { skills: {}, mcpServers: {}, mcpTools: { mcp__search__web: false }, systemTools: {} };
    const fx = fixture({ ...defaults(['mcp__search__web']), overrides, restrictEmitsChange: true });
    await fx.emitCreated();
    await fx.capabilities.set('session-1', 'mcp-tool', 'mcp__search__web', false);
    await fx.capabilities.set('session-1', 'mcp-server', 'search', true);
    expect(fx.capabilities.state('session-1')?.userToggled.has('mcp-tool:mcp__search__web')).toBe(false);
    await fx.emitToolsChange();
    expect(fx.capabilities.state('session-1')?.mcpTools.size).toBe(0);
    expect(fx.capabilities.state('session-1')?.mcpServers.size).toBe(0);
    await fx.capabilities.set('session-1', 'mcp-tool', 'mcp__search__web', false);
    await fx.emitToolsChange();
    expect(fx.capabilities.state('session-1')?.mcpTools.has('mcp__search__web')).toBe(true);
    await fx.capabilities.set('session-1', 'mcp-tool', 'mcp__search__web', true);
    await fx.emitToolsChange();
    expect(fx.capabilities.state('session-1')?.mcpTools.size).toBe(0);
    expect(fx.capabilities.state('session-1')?.mcpServers.size).toBe(0);
  });

  it.each([false, true])('expands explicit server masks without a gap or registry loop (live=%s)', async (live) => {
    const overrides = { skills: {}, mcpServers: { search: false }, mcpTools: {}, systemTools: {} };
    // A live disable must work even before its record reaches disk.
    const fx = fixture({ overrides: live ? undefined : overrides, lateTools: ['mcp__search__image'], restrictEmitsChange: true });
    await fx.emitCreated();
    if (live) await fx.capabilities.set('session-1', 'mcp-server', 'search', false);
    const previous = fx.capabilities.state('session-1')!.mcpServers.get('search')!.dispose;
    fx.arriveLateTools();
    await fx.emitToolsChange();
    const mask = fx.capabilities.state('session-1')!.mcpServers.get('search')!;
    expect(mask.names).toContain('mcp__search__image');
    expect(previous).toHaveBeenCalledTimes(1);
    const previousMock = vi.mocked(previous);
    expect(fx.restrict.mock.invocationCallOrder.at(-1)).toBeLessThan(previousMock.mock.invocationCallOrder[0]!);
    const restrictCount = fx.restrict.mock.calls.length;
    await fx.emitToolsChange();
    expect(fx.restrict).toHaveBeenCalledTimes(restrictCount);
    expect(fx.restrictDisposers.at(-1)).not.toHaveBeenCalled();
  });

  it('restores the persisted server enable after restart without resurrecting older tool disables', async () => {
    let stored = { presets: {}, presetSkills: {}, sessions: {} } as import('../../src/host/types.js').ToolkitSettings;
    const store = createSessionOverrideStore({
      scope: () => ({ get: () => stored, replace: (next: object) => { stored = next as typeof stored; return Promise.resolve(); } }),
      serialize: (work) => work(),
    });
    await store.record('session-1', 'mcp-tool', 'mcp__search__web', false);
    await store.record('session-1', 'mcp-server', 'search', true);
    const fx = fixture({ ...defaults(['mcp__search__web']), overrides: store.overridesFor('session-1') });
    await fx.emitCreated();
    await fx.emitToolsChange();
    expect(fx.capabilities.state('session-1')).toBeUndefined();
    await store.record('session-1', 'mcp-tool', 'mcp__search__web', false);
    const restarted = fixture({ ...defaults(['mcp__search__web']), overrides: store.overridesFor('session-1') });
    await restarted.emitCreated();
    await restarted.emitToolsChange();
    expect(restarted.capabilities.state('session-1')?.mcpTools.has('mcp__search__web')).toBe(true);
  });
  it('seeds stored tool and skill defaults into the session state', async () => {
    const fx = fixture({ ...defaults(['bash', 'mcp__search__web', 'mcp__search__image'], ['writing']), presentTools: ['mcp__search__image'] });
    await fx.emitCreated();

    const state = fx.capabilities.state('session-1');
    expect([...state!.systemTools.keys()]).toEqual(['bash']);
    expect([...state!.mcpTools.keys()]).toEqual([]);
    expect([...state!.mcpServers.keys()]).toEqual(['search']);
    expect([...state!.skills.keys()]).toEqual(['writing']);
    expect(fx.registeredSkills[0]).toMatchObject({
      name: 'writing',
      invocation: { modelInvocable: false, userInvocable: true },
      resourceBase: '/r',
      // Inherited for the same reason as resourceBase: a skill the preset
      // switches off still needs its instruction file reachable from the row.
      path: '/skills/writing/SKILL.md',
    });
  });

  it('skips re-seeding a server mask that already stands', async () => {
    const fx = fixture({ ...defaults(['mcp__search__web', 'mcp__search__image'], []), presentTools: ['mcp__search__image'] });
    await fx.emitCreated();
    await fx.emitCreated();
    const state = fx.capabilities.state('session-1')!;
    expect([...state.mcpServers.keys()]).toEqual(['search']);
    // One restrict call per server, not per seed pass.
    expect(fx.restrictDisposers).toHaveLength(1);
  });

  it('keeps a partial server default at per-tool granularity', async () => {
    // Only one of the server's two tools is stored off: the mask must land in
    // mcpTools, not mcpServers — a server-level mask would deny the tool the
    // user never touched.
    const fx = fixture({ ...defaults(['mcp__search__web'], []), presentTools: ['mcp__search__image'] });
    await fx.emitCreated();
    const state = fx.capabilities.state('session-1')!;
    expect([...state.mcpTools.keys()]).toEqual(['mcp__search__web']);
    expect([...state.mcpServers.keys()]).toEqual([]);
    // A second sweep with the same partial default re-uses the standing mask.
    await fx.emitToolsChange();
    expect(fx.restrictDisposers).toHaveLength(1);
    expect([...fx.capabilities.state('session-1')!.mcpTools.keys()]).toEqual(['mcp__search__web']);
  });

  // The user's rule: a preset default is the starting point, and the session
  // may override it. Seeding into the session state is what makes the panel's
  // enable switch dispose a mask the preset layer applied.
  it('lets the session switch a preset default back on', async () => {
    const fx = fixture(defaults(['bash'], ['writing']));
    await fx.emitCreated();

    await fx.capabilities.set('session-1', 'system-tool', 'bash', true);
    await fx.capabilities.set('session-1', 'skill', 'writing', true);

    expect(fx.restrictDisposers[0]).toHaveBeenCalled();
    expect(fx.skillDisposers[0]).toHaveBeenCalled();
    expect(fx.capabilities.state('session-1')!.systemTools.size).toBe(0);
    expect(fx.capabilities.state('session-1')!.skills.size).toBe(0);
  });

  it('tells the model about seeded defaults through the prompt note', async () => {
    const fx = fixture(defaults(['bash'], ['writing']));
    await fx.emitCreated();

    expect(fx.promptNotes).toHaveLength(1);
    const text = fx.promptNotes[0]!.text();
    expect(text).toContain('bash');
    expect(text).toContain('writing');
  });

  it('registers the note once even when several defaults land', async () => {
    const fx = fixture(defaults(['bash', 'mcp__search__web'], ['writing']));
    await fx.emitCreated();
    expect(fx.promptNotes).toHaveLength(1);
  });

  it('never throws synchronously, even when the settings read explodes', () => {
    const fx = fixture({ defaultsThrow: true });
    expect(() => fx.emitCreatedSync()).not.toThrow();
  });

  it('does nothing without a preset identity, defaults, or an agent id', async () => {
    for (const fx of [
      fixture({ defaults: { tools: ['bash'], skills: [] }, presetId: undefined }),
      fixture({ defaults: undefined }),
      fixture({ defaults: { tools: [], skills: [] } }),
      fixture({ defaults: { tools: ['bash'], skills: [] }, agentId: 42 }),
    ]) {
      await fx.emitCreated();
      expect(fx.restrict).not.toHaveBeenCalled();
      expect(fx.registerSkill).not.toHaveBeenCalled();
    }
  });

  it('does nothing when the agent cannot be resolved for seeding', async () => {
    const fx = fixture({ ...defaults(['bash'], ['writing']), noAgent: true });
    await fx.emitCreated();
    expect(fx.restrict).not.toHaveBeenCalled();
    expect(fx.registerSkill).not.toHaveBeenCalled();
    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });

  // A stored name can outlive the thing it named; dropping it is the correct
  // behaviour, failing the session over it is not.
  it('drops defaults for names the agent cannot see', async () => {
    const fx = fixture(defaults(['bash', 'removed_tool', 'run_code'], ['writing']));
    await fx.emitCreated();

    const state = fx.capabilities.state('session-1')!;
    expect([...state.systemTools.keys()]).toEqual(['bash']);
    expect(state.systemTools.has('run_code')).toBe(false);
    expect(state.systemTools.has('removed_tool')).toBe(false);
  });

  it('skips the reserved transport even if a stored entry names it', async () => {
    const fx = fixture(defaults(['run_code']));
    await fx.emitCreated();
    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });

  it('leaves a skill alone when it cannot be read or is gone', async () => {
    for (const fx of [fixture({ ...defaults([], ['writing']), skillGetThrows: true }), fixture({ ...defaults([], ['writing']), skillGetUndefined: true })]) {
      await fx.emitCreated();
      expect(fx.registerSkill).not.toHaveBeenCalled();
    }
  });

  it('is idempotent across a session resume firing agent/created again', async () => {
    const fx = fixture(defaults(['bash', 'mcp__search__web'], ['writing']));
    await fx.emitCreated();
    await fx.emitCreated();

    expect(fx.restrictDisposers).toHaveLength(2);
    expect(fx.registeredSkills).toHaveLength(1);
  });

  it('still seeds tools when skills cannot be scoped, and vice versa', async () => {
    const noSkills = fixture({ ...defaults(['bash'], ['writing']), noScopedSkills: true });
    await noSkills.emitCreated();
    expect([...noSkills.capabilities.state('session-1')!.systemTools.keys()]).toEqual(['bash']);
    expect(noSkills.registerSkill).not.toHaveBeenCalled();

    const noTools = fixture({ ...defaults(['bash'], ['writing']), noScopedTools: true });
    await noTools.emitCreated();
    expect([...noTools.capabilities.state('session-1')!.skills.keys()]).toEqual(['writing']);
    expect(noTools.restrict).not.toHaveBeenCalled();
  });

  it('seeds without a prompt note when the agent has no system prompt service', async () => {
    const fx = fixture({ ...defaults(['bash']), noSystemPrompt: true });
    await fx.emitCreated();
    expect(fx.capabilities.state('session-1')!.systemTools.has('bash')).toBe(true);
    expect(fx.promptNotes).toHaveLength(0);
  });

  it('skips registry noise and tools outside the agent scope', async () => {
    const fx = fixture(defaults(['bash', 'global_only']));
    await fx.emitCreated();

    const state = fx.capabilities.state('session-1')!;
    expect([...state.systemTools.keys()]).toEqual(['bash']);
  });

  // A malformed stored record is data rot, not a reason to fail a session.
  it.each([
    ['no name', { description: 'd', content: 'c' }],
    ['no description', { name: 'writing', content: 'c' }],
    ['no content', { name: 'writing', description: 'd' }],
    ['no resourceBase', { name: 'writing', description: 'd', content: 'c' }],
  ])('handles a skill record with %s', async (_label, skillGet) => {
    const fx = fixture({ ...defaults([], ['writing']), skillGet });
    await fx.emitCreated();
    if (_label === 'no resourceBase') {
      expect(fx.registeredSkills[0]).toMatchObject({ name: 'writing' });
      expect(fx.registeredSkills[0]).not.toHaveProperty('resourceBase');
    } else {
      expect(fx.registerSkill).not.toHaveBeenCalled();
    }
  });

  it('inherits the original skill source and provider on the seeded shadow', async () => {
    const fx = fixture({
      ...defaults([], ['writing']),
      skillGet: { name: 'writing', description: 'house style', content: 'body', source: 'user-agents', provider: 'filesystem' },
    });
    await fx.emitCreated();
    expect(fx.registeredSkills[0]).toMatchObject({ source: 'user-agents', provider: 'filesystem' });
  });

  it('seeds skills for an agent that reports no cwd', async () => {
    const fx = fixture({ ...defaults([], ['writing']), agentCwd: false });
    await fx.emitCreated();
    expect(fx.registeredSkills).toHaveLength(1);
  });

  it('releases seeded masks when the fiber goes away', async () => {
    const fx = fixture(defaults(['bash'], ['writing']));
    await fx.emitCreated();
    fx.disposeFiber();

    expect(fx.restrictDisposers[0]).toHaveBeenCalled();
    expect(fx.skillDisposers[0]).toHaveBeenCalled();
    expect(fx.noteDispose).toHaveBeenCalled();
  });

  // One listener covers tools and skills: two subscriptions drifted apart in
  // their failure containment, which is how the synchronous-throw veto got in.
  it('subscribes exactly one agent/created listener', async () => {
    const fx = fixture(defaults(['bash'], ['writing']));
    expect(fx.listenerCount()).toBe(1);
    await fx.emitCreated();
    expect([...fx.capabilities.state('session-1')!.systemTools.keys()]).toEqual(['bash']);
    expect([...fx.capabilities.state('session-1')!.skills.keys()]).toEqual(['writing']);
  });
});

describe('preset switch re-seeds the session', () => {
  it('applies the new preset defaults after a switch', async () => {
    const fx = fixture(defaults(['bash'], ['writing']));
    await fx.emitCreated();
    await fx.emitSelected('session-1', 'cordis');

    const state = fx.capabilities.state('session-1')!;
    expect([...state.systemTools.keys()]).toEqual(['bash']);
    expect([...state.skills.keys()]).toEqual(['writing']);
  });

  it('disposes the masks the old composition seeded before re-seeding', async () => {
    const fx = fixture({
      ...defaults(['bash', 'mcp__search__web', 'mcp__search__image', 'mcp__late__run'], ['writing']),
      presentTools: ['mcp__search__image', 'mcp__late__run', 'mcp__late__sync'],
    });
    await fx.emitCreated();
    const firstTool = fx.restrictDisposers[0]!;
    const firstLate = fx.restrictDisposers[1]!;
    const firstServer = fx.restrictDisposers[2]!;
    const firstSkill = fx.skillDisposers[0]!;

    await fx.emitSelected('session-1', 'cordis');

    // The original masks are gone (disposed), replaced by fresh ones.
    expect(firstTool).toHaveBeenCalledOnce();
    expect(firstLate).toHaveBeenCalledOnce();
    expect(firstServer).toHaveBeenCalledOnce();
    expect(firstSkill).toHaveBeenCalledOnce();
    expect(fx.restrictDisposers).toHaveLength(6);
    expect(fx.skillDisposers).toHaveLength(2);
    for (const fresh of fx.restrictDisposers.slice(3)) expect(fresh).not.toHaveBeenCalled();
    expect(fx.skillDisposers[1]).not.toHaveBeenCalled();
  });

  it('clears the state entirely when the new preset carries no defaults', async () => {
    const fx = fixture(defaults(['bash'], ['writing']));
    await fx.emitCreated();
    fx.setDefaults(undefined);
    await fx.emitSelected('session-1', 'minimal');

    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });

  it('seeds cleanly on a switch when the session has no prior state', async () => {
    const fx = fixture();
    await fx.emitCreated();
    expect(fx.capabilities.state('session-1')).toBeUndefined();
    fx.setDefaults({ tools: ['bash'], skills: [] });
    await fx.emitSelected('session-1', 'cordis');
    expect([...fx.capabilities.state('session-1')!.systemTools.keys()]).toEqual(['bash']);
  });

  it('replays the session overrides after the reseed', async () => {
    const fx = fixture({
      ...defaults([], []),
      overrides: { skills: { writing: false }, mcpServers: {}, mcpTools: {}, systemTools: {} },
    });
    await fx.emitCreated();
    await fx.emitSelected('session-1', 'cordis');

    expect([...fx.capabilities.state('session-1')!.skills.keys()]).toEqual(['writing']);
  });

  it('keeps a session re-enable winning over the new preset defaults', async () => {
    // The ordering pin: seed-before-restore inside reseed is what lets the
    // session's recorded re-enable outrank the switched-to preset's default.
    const fx = fixture({
      ...defaults([], ['writing']),
      overrides: { skills: { writing: true }, mcpServers: {}, mcpTools: {}, systemTools: {} },
    });
    await fx.emitCreated();
    // The creation path already proves it: seed masks, restore's re-enable
    // disposes it, and the emptied state is dropped.
    expect(fx.capabilities.state('session-1')).toBeUndefined();
    await fx.emitSelected('session-1', 'cordis');
    // Restore replays writing=true: the seeded default mask is disposed.
    expect(fx.capabilities.state('session-1')).toBeUndefined();
    expect(fx.skillDisposers.at(-1)).toHaveBeenCalled();
  });

  it('replaces the old preset masks wholesale when the two presets differ', async () => {
    // The pile-up regression pin: bash was seeded for the original preset;
    // after the switch only fetch may be masked, and bash's mask is disposed.
    const fx = fixture(defaults(['bash'], []));
    await fx.emitCreated();
    const bashDisposer = fx.restrictDisposers[0]!;
    fx.setDefaults({ tools: ['fetch'], skills: [] });
    await fx.emitSelected('session-1', 'cordis');
    expect(bashDisposer).toHaveBeenCalled();
    expect([...fx.capabilities.state('session-1')!.systemTools.keys()]).toEqual(['fetch']);
  });

  it('is idempotent when the same preset is re-selected', async () => {
    const fx = fixture(defaults(['bash'], ['writing']));
    await fx.emitCreated();
    await fx.emitSelected('session-1', 'alpha');
    expect(fx.restrictDisposers[0]).toHaveBeenCalledOnce();
    expect(fx.skillDisposers[0]).toHaveBeenCalledOnce();
    expect(fx.restrictDisposers).toHaveLength(2);
    expect(fx.skillDisposers).toHaveLength(2);
    expect(fx.restrictDisposers[1]).not.toHaveBeenCalled();
    expect(fx.skillDisposers[1]).not.toHaveBeenCalled();
    const state = fx.capabilities.state('session-1')!;
    expect([...state.systemTools.keys()]).toEqual(['bash']);
    expect([...state.skills.keys()]).toEqual(['writing']);
  });

  it('serializes a switch behind a seed whose skill reads are still in flight', async () => {
    // The review's race window: created-seed awaits skill I/O while the user
    // switches preset. The queue must hold the reseed behind the pending
    // seed; afterwards only the new preset's defaults may stand.
    const fx = fixture({ ...defaults([], ['writing']), deferSkillGet: true });
    const created = fx.emitCreated();
    fx.setDefaults({ tools: ['bash'], skills: [] });
    const selected = fx.emitSelected('session-1', 'cordis');
    // The enqueue chain runs in microtasks: wait until the pending seed has
    // actually issued its skill read before releasing the gate.
    while (!fx.skillGetArmed()) await Promise.resolve();
    expect(fx.capabilities.state('session-1')).toBeUndefined();
    fx.releaseSkillGet();
    await created;
    await selected;
    expect([...fx.capabilities.state('session-1')!.systemTools.keys()]).toEqual(['bash']);
    expect(fx.capabilities.state('session-1')!.skills.size).toBe(0);
    // The in-flight shadow registered before the teardown: it landed, then
    // the reseed disposed it — no orphan survives the switch.
    expect(fx.skillDisposers).toHaveLength(1);
    expect(fx.skillDisposers[0]).toHaveBeenCalledOnce();
  });

  it('ignores malformed event args and contains a settings failure', async () => {
    const fx = fixture({ defaultsThrow: true });
    await fx.emitCreated();
    await expect(fx.emitSelected(42, null)).resolves.toBeUndefined();
    // A settings read that explodes mid-switch leaves the session as composed.
    await expect(fx.emitSelected('session-1', 'cordis')).resolves.toBeUndefined();
    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });
});

describe('server-row enable sweeps per-tool masks', () => {
  it('clears only that server and needs no server-level mask to exist', async () => {
    const fx = fixture({
      ...defaults(['mcp__search__web', 'mcp__late__run'], []),
      presentTools: ['mcp__search__image', 'mcp__late__run', 'mcp__late__sync'],
    });
    await fx.emitCreated();
    expect([...fx.capabilities.state('session-1')!.mcpTools.keys()]).toEqual(['mcp__late__run', 'mcp__search__web']);

    // Enabling 'search' (no server-level mask) sweeps its own per-tool mask
    // and leaves the other server's standing.
    await fx.capabilities.set('session-1', 'mcp-server', 'search', true);
    expect([...fx.capabilities.state('session-1')!.mcpTools.keys()]).toEqual(['mcp__late__run']);
  });
});

describe('tools/change remask for late-registering tools', () => {
  it('does not scan tool schemas for skill-only defaults', async () => {
    const fx = fixture(defaults([], ['writing']));
    await fx.emitCreated();
    expect(fx.schemaReads()).toBe(0);
    expect(fx.registeredSkills).toHaveLength(1);
  });

  it('does not transiently mask persisted re-enables on an echoing registry', async () => {
    const options = {
      ...defaults(['bash', 'mcp__search__web', 'mcp__late__run']),
      presentTools: ['mcp__late__run', 'mcp__late__sync'],
      overrides: { skills: {}, mcpServers: { search: true }, mcpTools: { mcp__late__run: true }, systemTools: { bash: true } },
      restrictEmitsChange: false,
    };
    const fx = fixture(options);
    await fx.emitCreated();
    const before = fx.restrictDisposers.length;
    options.restrictEmitsChange = true;
    await fx.emitToolsChange();
    expect(fx.restrictDisposers).toHaveLength(before);
    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });

  it('keeps a per-tool disable under a persisted server enable without mask churn', async () => {
    const options = {
      ...defaults(['mcp__search__web']),
      overrides: { skills: {}, mcpServers: { search: true }, mcpTools: { mcp__search__web: false }, systemTools: {} },
      restrictEmitsChange: false,
    };
    const fx = fixture(options);
    await fx.emitCreated();
    const before = fx.restrictDisposers.length;
    options.restrictEmitsChange = true;
    await fx.emitToolsChange();
    expect(fx.restrictDisposers).toHaveLength(before);
    expect(fx.capabilities.state('session-1')!.mcpTools.has('mcp__search__web')).toBe(true);
  });

  it('keeps live re-enables above stale stored tool positions', async () => {
    const fx = fixture({
      ...defaults(['bash', 'mcp__search__web', 'mcp__late__run']),
      presentTools: ['mcp__late__run', 'mcp__late__sync'],
      overrides: { skills: {}, mcpServers: {}, mcpTools: {}, systemTools: { bash: false } },
    });
    await fx.emitCreated();
    await fx.capabilities.set('session-1', 'system-tool', 'bash', true);
    await fx.capabilities.set('session-1', 'mcp-server', 'search', true);
    await fx.capabilities.set('session-1', 'mcp-tool', 'mcp__late__run', true);
    const before = fx.restrictDisposers.length;
    await fx.emitToolsChange();
    expect(fx.restrictDisposers).toHaveLength(before);
    const state = fx.capabilities.state('session-1')!;
    expect(state.systemTools.size + state.mcpServers.size + state.mcpTools.size).toBe(0);
  });

  it('retains live tool disables while remasking defaults', async () => {
    const fx = fixture({
      ...defaults(['bash', 'mcp__search__web', 'mcp__late__run']),
      presentTools: ['mcp__late__run', 'mcp__late__sync'],
    });
    await fx.emitCreated();
    await fx.capabilities.set('session-1', 'system-tool', 'bash', false);
    await fx.capabilities.set('session-1', 'mcp-server', 'search', false);
    await fx.capabilities.set('session-1', 'mcp-tool', 'mcp__late__run', false);
    const before = fx.restrictDisposers.length;
    await fx.emitToolsChange();
    expect(fx.restrictDisposers).toHaveLength(before);
    const state = fx.capabilities.state('session-1')!;
    expect(state.systemTools.has('bash')).toBe(true);
    expect(state.mcpServers.has('search')).toBe(true);
    expect(state.mcpTools.has('mcp__late__run')).toBe(true);
  });

  it('masks a default whose names only registered after the session started', async () => {
    const fx = fixture({ ...defaults(['mcp__late__run'], []), lateTools: ['mcp__late__run'] });
    await fx.emitCreated();
    // Offline at seed: nothing masked yet.
    expect(fx.capabilities.state('session-1')).toBeUndefined();

    fx.arriveLateTools();
    await fx.emitToolsChange();

    expect([...fx.capabilities.state('session-1')!.mcpServers.keys()]).toEqual(['late']);
  });

  it('is a no-op when every name is already masked', async () => {
    const fx = fixture(defaults(['mcp__search__web'], []));
    await fx.emitCreated();
    expect([...fx.capabilities.state('session-1')!.mcpServers.keys()]).toEqual(['search']);
    expect(fx.restrict).toHaveBeenCalledWith({ deny: ['mcp__search__web'] });
    const callsBefore = fx.restrictDisposers.length;
    await fx.emitToolsChange();
    await fx.emitToolsChange();
    expect(fx.restrictDisposers).toHaveLength(callsBefore);
    expect([...fx.capabilities.state('session-1')!.mcpServers.keys()]).toEqual(['search']);
    expect(fx.restrictDisposers[0]).not.toHaveBeenCalled();
  });

  it('skips sessions with no tool positions stored', async () => {
    const fx = fixture({ lateTools: ['mcp__late__run'] });
    await fx.emitCreated();
    fx.arriveLateTools();
    await fx.emitToolsChange();
    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });

  it('runs a trailing sweep for a change that landed mid-sweep', async () => {
    // With restrictEmitsChange, the sweep's own restrict re-fires tools/change
    // mid-sweep; the pending flag must schedule one more pass instead of
    // dropping the event. The second pass re-runs remask even though nothing
    // new needs masking.
    const fx = fixture({ ...defaults(['mcp__late__run'], []), lateTools: ['mcp__late__run'], restrictEmitsChange: true });
    await fx.emitCreated();
    fx.arriveLateTools();
    let remaskCalls = 0;
    const original = fx.capabilities.remask.bind(fx.capabilities);
    fx.capabilities.remask = async (sessionId: string, defaults: { tools: string[]; skills: string[] }, overrides: never) => {
      remaskCalls += 1;
      return original(sessionId, defaults, overrides);
    };
    await fx.emitToolsChange();
    expect(remaskCalls).toBeGreaterThanOrEqual(2);
    expect([...fx.capabilities.state('session-1')!.mcpServers.keys()]).toEqual(['late']);
    // Idempotent: no duplicate masks from the extra sweep.
    expect(fx.restrictDisposers).toHaveLength(1);
  });

  it('contains the echo loop its own mask writes cause', async () => {
    const fx = fixture({ ...defaults(['mcp__late__run'], []), lateTools: ['mcp__late__run'], restrictEmitsChange: true });
    await fx.emitCreated();
    fx.arriveLateTools();
    // The remask's own restrict re-fires tools/change synchronously; without
    // the guard this recurses until the stack blows. With it, one mask lands.
    await fx.emitToolsChange();
    expect([...fx.capabilities.state('session-1')!.mcpServers.keys()]).toEqual(['late']);
    expect(fx.restrictDisposers).toHaveLength(1);
  });

  it('rebuilds a server mask when a reconnect registers a bigger roster', async () => {
    // The deny list is fixed at registration: a server coming back with MORE
    // tools than its mask names needs the mask re-created, or the new tools
    // arrive uncovered.
    const fx = fixture({ ...defaults(['mcp__search__web', 'mcp__search__image'], []), lateTools: ['mcp__search__image'] });
    await fx.emitCreated();
    // Only web is registered: the full-coverage default lands a server mask
    // over just that name.
    expect([...fx.capabilities.state('session-1')!.mcpServers.keys()]).toEqual(['search']);
    const first = fx.restrictDisposers[0]!;

    fx.arriveLateTools();
    await fx.emitToolsChange();

    expect(first).toHaveBeenCalledOnce();
    expect(fx.restrictDisposers).toHaveLength(2);
    expect(fx.restrictDisposers[1]).not.toHaveBeenCalled();
    expect([...fx.capabilities.state('session-1')!.mcpServers.keys()]).toEqual(['search']);
  });

  it('promotes per-tool masks to a server-level mask when the default grows to full coverage', async () => {
    // The server has two tools registered; the stored default covers only
    // one, so the seed lands per-tool. The default then grows to the full
    // roster (the user disabled the whole server in settings), and the next
    // registry change must promote the mask: one server entry, no per-tool
    // leftovers.
    const fx = fixture({
      ...defaults(['mcp__search__web', 'mcp__late__run'], []),
      presentTools: ['mcp__search__image', 'mcp__late__run', 'mcp__late__sync'],
    });
    await fx.emitCreated();
    expect([...fx.capabilities.state('session-1')!.mcpTools.keys()]).toEqual(['mcp__late__run', 'mcp__search__web']);

    fx.setDefaults({ tools: ['mcp__search__web', 'mcp__search__image'], skills: [] });
    await fx.emitToolsChange();

    const state = fx.capabilities.state('session-1')!;
    expect([...state.mcpServers.keys()]).toEqual(['search']);
    // The OTHER server's per-tool mask is untouched by the promotion sweep.
    expect([...state.mcpTools.keys()]).toEqual(['mcp__late__run']);
  });
});

describe('tools/change remask sweep edge cases', () => {
  it('replays tool overrides for a session that has no preset defaults', async () => {
    const fx = fixture({
      lateTools: ['mcp__late__run'],
      overrides: { skills: {}, mcpServers: {}, mcpTools: { 'mcp__late__run': false }, systemTools: {} },
    });
    await fx.emitCreated();
    fx.arriveLateTools();
    await fx.emitToolsChange();
    expect([...fx.capabilities.state('session-1')!.mcpTools.keys()]).toEqual(['mcp__late__run']);
  });

  it('ignores a change while the agents service or list is unavailable', async () => {
    const fx = fixture({ noAgent: true, lateTools: ['mcp__late__run'] });
    await expect(fx.emitToolsChange()).resolves.toBeUndefined();
    const failing = fixture({ agentsListThrows: true, lateTools: ['mcp__late__run'] });
    await expect(failing.emitToolsChange()).resolves.toBeUndefined();
    expect(fx.restrictDisposers).toHaveLength(0);
    expect(failing.restrictDisposers).toHaveLength(0);
  });

  it('skips an agent without a string id and a session with no positions', async () => {
    const fx = fixture({ noAgentId: true, lateTools: ['mcp__late__run'] });
    await fx.emitToolsChange();
    expect(fx.restrictDisposers).toHaveLength(0);
  });

  it('skips a session whose preset cannot be resolved and contains a settings failure', async () => {
    const fx = fixture({ noAgentPresets: true, lateTools: ['mcp__late__run'] });
    await fx.emitToolsChange();
    expect(fx.restrictDisposers).toHaveLength(0);

    const failing = fixture({ defaultsThrow: true, lateTools: ['mcp__late__run'] });
    await failing.emitToolsChange();
    expect(failing.restrictDisposers).toHaveLength(0);
  });

  it('evaluates a system-tool-only override through the sweep', async () => {
    const fx = fixture({
      overrides: { skills: {}, mcpServers: {}, mcpTools: {}, systemTools: { bash: false } },
    });
    await fx.emitCreated();
    await fx.emitToolsChange();
    expect([...fx.capabilities.state('session-1')!.systemTools.keys()]).toEqual(['bash']);
  });

  it('contains a synchronous registry failure in the sweep prelude', async () => {
    const fx = fixture({ agentsGetThrows: true });
    await expect(fx.emitToolsChange()).resolves.toBeUndefined();
  });
});

describe('session overrides restored onto a fresh agent', () => {
  it('re-applies a session-bound off for every kind', async () => {
    const fx = fixture({
      overrides: {
        skills: { writing: false },
        mcpServers: { search: false },
        mcpTools: { 'mcp__search__web': false },
        systemTools: { bash: false },
      },
    });
    await fx.emitCreated();

    const state = fx.capabilities.state('session-1');
    expect([...state!.skills.keys()]).toEqual(['writing']);
    expect([...state!.mcpServers.keys()]).toEqual(['search']);
    expect([...state!.mcpTools.keys()]).toEqual(['mcp__search__web']);
    expect([...state!.systemTools.keys()]).toEqual(['bash']);
    // The disabled-capabilities prompt note must cover restored masks too.
    expect(fx.promptNotes.length).toBeGreaterThan(0);
  });

  it('lets a session re-enable (true) what its preset default turns off', async () => {
    const fx = fixture({
      ...defaults([], ['writing']),
      overrides: { skills: { writing: true }, mcpServers: {}, mcpTools: {}, systemTools: {} },
    });
    await fx.emitCreated();

    // The preset seeded the mask; the session's recorded re-enable disposed it.
    expect(fx.skillDisposers.length).toBe(1);
    expect(fx.skillDisposers[0]).toHaveBeenCalled();
    expect(fx.capabilities.state('session-1')?.skills.size ?? 0).toBe(0);
  });

  it('restores overrides even when the agent has no preset defaults', async () => {
    const fx = fixture({
      presetId: undefined,
      overrides: { skills: {}, mcpServers: {}, mcpTools: {}, systemTools: { bash: false } },
    });
    await fx.emitCreated();

    expect([...fx.capabilities.state('session-1')!.systemTools.keys()]).toEqual(['bash']);
  });

  it('drops a stored position that no longer applies instead of failing the agent', async () => {
    const fx = fixture({
      skillGetUndefined: true,
      overrides: { skills: { gone: false }, mcpServers: {}, mcpTools: {}, systemTools: {} },
    });
    await fx.emitCreated();

    expect(fx.registeredSkills).toEqual([]);
    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });

  it('skips a stored position the user already flipped in the live session', async () => {
    const fx = fixture({
      overrides: { skills: { writing: false }, mcpServers: {}, mcpTools: {}, systemTools: {} },
    });
    // The user re-enabled the skill in the live session BEFORE the restore
    // replayed the stored "off". The live action is newer than the record,
    // and restore must not silently diverge memory from what the panel shows.
    await fx.capabilities.set('session-1', 'skill', 'writing', true);
    const registeredBefore = fx.registeredSkills.length;
    await fx.emitCreated();

    // Mount already applied the stored "off" to this live agent; creation must
    // not re-register it over the user's newer live enable.
    expect(fx.registeredSkills.length).toBe(registeredBefore);
    expect(fx.capabilities.state('session-1')?.skills.size ?? 0).toBe(0);
  });

  it('swallows an unreadable overrides store and leaves the agent as composed', async () => {
    const fx = fixture({ overridesThrow: true });
    await fx.emitCreated();

    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });

  it('inherits the original skill source and provider on the panel switch shadow', async () => {
    const fx = fixture({
      skillGet: { name: 'writing', description: 'house style', content: 'body', source: 'user-agents', provider: 'filesystem' },
    });
    await fx.capabilities.set('session-1', 'skill', 'writing', false);
    expect(fx.registeredSkills[0]).toMatchObject({ source: 'user-agents', provider: 'filesystem' });
  });

  it('does not leak one session’s overrides into another session', async () => {
    const fx = fixture({
      overridesBySession: {
        'session-1': { skills: { writing: false }, mcpServers: {}, mcpTools: {}, systemTools: {} },
        'session-2': { skills: {}, mcpServers: {}, mcpTools: {}, systemTools: { bash: false } },
      },
    });
    await fx.emitCreated();
    await fx.emitCreated({ ...fx.agent, id: 'session-2' });
    // The mount pass reads the live agent's record first; the restores that
    // follow stay keyed by their own session id.
    const readSessions = fx.overridesFor.mock.calls.map(([id]) => id);
    expect(readSessions).toContain('session-1');
    expect(readSessions.at(-1)).toBe('session-2');
    expect([...fx.capabilities.state('session-1')!.skills.keys()]).toEqual(['writing']);
    expect(fx.capabilities.state('session-1')!.systemTools.size).toBe(0);
    expect([...fx.capabilities.state('session-2')!.systemTools.keys()]).toEqual(['bash']);
    expect(fx.capabilities.state('session-2')!.skills.size).toBe(0);
  });
});

describe('stored positions on a live agent at mount', () => {
  // A plugin reload empties the in-memory state while sessions stay live, so
  // `agent/created` never fires for them again. Without a mount pass their
  // skills came back only after a full restart.
  it('re-applies the live session record when the plugin mounts', async () => {
    const fx = fixture({
      overrides: { skills: { writing: false }, mcpServers: {}, mcpTools: {}, systemTools: { bash: false } },
    });
    // The mount pass runs through the per-session mutation queue, so its
    // masks land after the queued restore settles.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...fx.capabilities.state('session-1')!.skills.keys()]).toEqual(['writing']);
    expect([...fx.capabilities.state('session-1')!.systemTools.keys()]).toEqual(['bash']);
  });

  it('skips agents whose session has no stored record', () => {
    const fx = fixture();
    expect(fx.capabilities.state('session-1')).toBeUndefined();
  });
});

describe('controller mount lifetime', () => {
  const overrides = { skills: { writing: false, second: false }, mcpServers: {}, mcpTools: {}, systemTools: { bash: false } };

  it('cancels detached mount restoration during a pending skill read and consumes its rejection', async () => {
    const fx = fixture({ overrides, deferSkillGet: true });
    await vi.waitFor(() => { expect(fx.skillGetArmed()).toBe(true); });
    fx.disposeFiber();
    fx.releaseSkillGet();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fx.registerSkill).not.toHaveBeenCalled();
    expect(fx.restrict).not.toHaveBeenCalled();
    expect(fx.capabilities.states.size).toBe(0);
    await expect(fx.capabilities.set('session-1', 'system-tool', 'bash', false)).rejects.toThrow('controller is disposed');
    await fx.emitCreated();
    await fx.emitSelected('session-1', 'alpha');
    await fx.emitToolsChange();
    expect(fx.capabilities.states.size).toBe(0);
  });

  it('skips queued writes and live intent/stats after an in-flight toggle is disposed', async () => {
    const fx = fixture({ deferSkillGet: true });
    const pending = fx.capabilities.set('session-1', 'skill', 'writing', false);
    const queued = fx.capabilities.set('session-1', 'system-tool', 'bash', false);
    const failures = Promise.all([
      expect(pending).rejects.toThrow('controller is disposed'),
      expect(queued).rejects.toThrow('controller is disposed'),
    ]);
    await vi.waitFor(() => { expect(fx.skillGetArmed()).toBe(true); });
    fx.disposeFiber();
    fx.releaseSkillGet();
    await failures;
    expect(fx.registerSkill).not.toHaveBeenCalled();
    expect(fx.restrict).not.toHaveBeenCalled();
    expect(fx.appendStats).not.toHaveBeenCalled();
    expect(fx.capabilities.states.size).toBe(0);
  });

  it('retires a disposer returned by a registry which tears down the controller reentrantly', async () => {
    let teardown = (): void => {};
    const fx = fixture({ onRegisterSkill: () => { teardown(); } });
    teardown = () => { fx.disposeFiber(); };
    await expect(fx.capabilities.set('session-1', 'skill', 'writing', false)).rejects.toThrow('controller is disposed');
    expect(fx.skillDisposers[0]).toHaveBeenCalledOnce();
    expect(fx.promptNotes).toEqual([]);
    expect(fx.capabilities.states.size).toBe(0);
  });

  it('stops enforcement between seeding and restoring when the mount is disposed', async () => {
    const fx = fixture({ ...defaults([], ['writing']), overrides, deferSkillGet: true });
    const restore = vi.spyOn(fx.capabilities, 'restore');
    await vi.waitFor(() => { expect(fx.skillGetArmed()).toBe(true); });
    fx.disposeFiber();
    fx.releaseSkillGet();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(restore).not.toHaveBeenCalled();
    expect(fx.registerSkill).not.toHaveBeenCalled();
  });
});

describe('enforcement lifetime independently of controller completion', () => {
  it('does not start restore when a successful seed finishes after teardown', async () => {
    const fx = fixture({ overrides: { skills: {}, mcpServers: {}, mcpTools: {}, systemTools: {} } });
    fx.setDefaults({ tools: ['bash'], skills: [] });
    let finish = (): void => {};
    vi.spyOn(fx.capabilities, 'seed').mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    const restored = vi.spyOn(fx.capabilities, 'restore');
    const applied = fx.emitCreated();
    fx.disposeFiber();
    finish();
    await applied;
    expect(restored).not.toHaveBeenCalled();
  });

  it('does not visit the next live agent or run a queued trailing sweep after teardown', async () => {
    const fx = fixture({ twoLiveAgents: true });
    fx.setDefaults({ tools: ['bash'], skills: [] });
    const remask = vi.spyOn(fx.capabilities, 'remask').mockImplementation(async () => {
      await fx.emitToolsChange();
      fx.disposeFiber();
    });
    await fx.emitToolsChange();
    expect(remask).toHaveBeenCalledOnce();
  });

  it('does not run the trailing sweep if the last live agent finishes after teardown', async () => {
    const fx = fixture();
    fx.setDefaults({ tools: ['bash'], skills: [] });
    const remask = vi.spyOn(fx.capabilities, 'remask').mockImplementation(async () => {
      await fx.emitToolsChange();
      fx.disposeFiber();
    });
    await fx.emitToolsChange();
    expect(remask).toHaveBeenCalledOnce();
  });
});

describe('concurrent seed reads', () => {
  it('owns a completed shadow while its sibling read is pending, then cancels the sibling', async () => {
    let finish = (_value: unknown): void => {};
    const fx = fixture({ readSkill: (name) => name === 'slow'
      ? new Promise((resolve) => { finish = resolve; })
      : Promise.resolve({ name, description: 'd', content: 'c' }) });
    const pending = fx.capabilities.seed('session-1', { tools: [], skills: ['fast', 'slow'] });
    const failure = expect(pending).rejects.toThrow('controller is disposed');
    await vi.waitFor(() => { expect(fx.registerSkill).toHaveBeenCalledOnce(); });
    expect(fx.capabilities.state('session-1')?.skills.has('fast')).toBe(true);
    fx.disposeFiber();
    expect(fx.skillDisposers[0]).toHaveBeenCalledOnce();
    finish({ name: 'slow', description: 'd', content: 'c' });
    await failure;
    expect(fx.registerSkill).toHaveBeenCalledOnce();
    expect(fx.capabilities.states.size).toBe(0);
  });

  it('registers duplicate skill defaults only once and retains their disposer', async () => {
    const fx = fixture();
    await fx.capabilities.seed('session-1', { tools: [], skills: ['writing', 'writing'] });
    expect(fx.registerSkill).toHaveBeenCalledOnce();
    fx.disposeFiber();
    expect(fx.skillDisposers[0]).toHaveBeenCalledOnce();
  });
});


describe('agent disposal cleanup', () => {
  it('drops session masks, note and queued mutations when the agent is disposed', async () => {
    const fx = fixture({ ...defaults(['bash']) });
    await fx.emitCreated();
    expect(fx.capabilities.state('session-1')).toBeDefined();
    await fx.emitDisposed({ agent: { id: 42 } });
    await fx.emitDisposed({ agent: { id: '' } });
    await fx.emitDisposed({});
    expect(fx.capabilities.state('session-1')).toBeDefined();
    // Two disposals for the same id race their queue cleanup: the first tail
    // is no longer the map head when it settles, the second removes it.
    await Promise.all([
      fx.emitDisposed({ agent: { id: 'session-1' } }),
      fx.emitDisposed({ agent: { id: 'session-1' } }),
    ]);
    expect(fx.capabilities.state('session-1')).toBeUndefined();
    expect(fx.noteDispose).toHaveBeenCalledOnce();
  });

  it('contains a failing seed while applying stored positions', async () => {
    const fx = fixture({ ...defaults(['bash']) });
    vi.spyOn(fx.capabilities, 'seed').mockRejectedValueOnce(new Error('no registry'));
    await expect(fx.emitCreated()).resolves.toBeUndefined();
  });

  it('contains a failing reseed on preset switch', async () => {
    const fx = fixture({ ...defaults(['bash']) });
    vi.spyOn(fx.capabilities, 'reseed').mockRejectedValueOnce(new Error('reseed failed'));
    await expect(fx.emitSelected('session-1', 'alpha')).resolves.toBeUndefined();
  });
});
