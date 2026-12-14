import { describe, expect, it, vi } from 'vitest';
import { createPresetToolController } from '../../src/host/preset-tools.js';
import { TOOLKIT_SETTINGS_NAMESPACE } from '../../src/host/settings-scope.js';
import { createToolkitSettingsAccess } from '../../src/host/settings-scope.js';
import { HttpError } from '../../src/host/errors.js';

interface FixtureOptions {
  settings?: boolean;
  /** 'forms' models the dsh 0.1.7 settings rewrite: describe/replace, no register. */
  settingsShape?: 'legacy' | 'forms';
  agentPresets?: boolean;
  tools?: boolean;
  toolSchemasThrow?: boolean;
  broken?: boolean;
  standingError?: unknown;
  /** 'lease' models the dsh 0.1.7 shape: acquireScope only, no standingKeyFor. */
  agentPresetsShape?: 'legacy' | 'lease';
  presetMetadata?: boolean;
  skills?: boolean;
  disabledSkills?: string[];
  projectSkill?: boolean;
  skillsListThrows?: boolean;
  settingsRegisterThrows?: boolean;
  storedGetThrows?: boolean;
  presetPath?: string;
  presetMcpTool?: boolean;
  richSkills?: boolean;
  loaderEntries?: unknown[];
}

function fixture(options: FixtureOptions = {}) {
  // Both keys carry a schema default, so the settings service always resolves
  // both. Omitting one here would model a section no provider can produce.
  const values: { presets: Record<string, string[]>; presetSkills: Record<string, string[]>; sessions: Record<string, unknown> } = {
    presets: { alpha: ['bash'] },
    presetSkills: options.disabledSkills === undefined ? {} : { alpha: options.disabledSkills },
    sessions: {},
  };
  const update = vi.fn((section: { presets?: Record<string, string[]>; presetSkills?: Record<string, string[]>; sessions?: Record<string, unknown> }) => {
    values.presets = section.presets ?? {};
    values.presetSkills = section.presetSkills ?? {};
    values.sessions = section.sessions ?? {};
    return Promise.resolve();
  });
  const registrations: unknown[][] = [];
  // One settings INSTANCE per shape; the access caches its binding against it,
  // and an HMR swap (a new instance) must rebind rather than reuse.
  const legacySettings = {
    writable: true,
    register(...args: unknown[]) {
      registrations.push(args);
      return {
        get: () => {
          if (options.storedGetThrows === true) throw new Error('stored section is corrupt');
          return values;
        },
        replace: update,
      };
    },
  };
  const formsReplace = vi.fn((_namespace: string, section: Parameters<typeof update>[0]) => update(section));
  const formsSettings = {
    writable: true,
    describe: () => [{
      ns: TOOLKIT_SETTINGS_NAMESPACE,
      value: options.storedGetThrows === true
        ? (() => { throw new Error('stored section is corrupt'); })()
        : values,
    }, { ns: 'other-entry', value: {} }],
    replace: formsReplace,
  };
  const services: Record<string, unknown> = {};
  if (options.settingsRegisterThrows === true) {
    services['settings'] = {
      writable: true,
      register: () => {
        throw new Error('settings namespace "capability-panel" is already registered');
      },
    };
  } else if (options.settings !== false) {
    services.settings = options.settingsShape === 'forms' ? formsSettings : legacySettings;
  }
  if (options.agentPresets !== false) {
    const standing = () => options.standingError === undefined
      ? Promise.resolve({ preset: 'alpha' })
      : Promise.reject(options.standingError instanceof Error ? options.standingError : new Error('offline'));
    // The lease shape records disposal so tests can prove the controller
    // releases every acquired scope — a leaked lease pins a generation.
    const leases: { disposeCount: number }[] = [];
    services.agentPresets = options.agentPresetsShape === 'lease'
      ? {
          list: () => Promise.resolve([{ id: 'alpha', ...(options.presetMetadata === false ? {} : { name: 'Alpha', description: 'primary' }), ...(options.broken ? { broken: 'bad yaml' } : {}), ...(options.presetPath === undefined ? {} : { path: options.presetPath }) }]),
          acquireScope: () => standing().then((key) => {
            const lease = { key, disposeCount: 0 };
            leases.push(lease);
            return {
              key,
              [Symbol.asyncDispose]: () => {
                lease.disposeCount += 1;
                return Promise.resolve();
              },
            };
          }),
        }
      : {
          list: () => Promise.resolve([{ id: 'alpha', trust: 'system', ...(options.presetMetadata === false ? {} : { name: 'Alpha', description: 'primary' }), ...(options.broken ? { broken: 'bad yaml' } : {}), ...(options.presetPath === undefined ? {} : { path: options.presetPath }) }]),
          standingKeyFor: standing,
        };
    (services.agentPresets as Record<string, unknown>)['leases'] = leases;
  }
  if (options.tools !== false) {
    services.tools = {
      schemas: (scope?: unknown) => {
        if (scope !== undefined && options.toolSchemasThrow === true) throw new Error('schema reader failed');
        return [
        { name: 'run_code' },
        { name: 'bash', description: 'shell' },
        { name: 'bash', description: 'duplicate ignored' },
        { name: 'mcp__search__web', description: 'lookup' },
        { name: 'mcp__search__image' },
        { name: '' },
        { name: 42 },
        // A tool only the preset scope knows: marks its server preset-scoped.
        ...(scope !== undefined && options.presetMcpTool === true ? [{ name: 'mcp__local__x', description: 'preset only' }] : []),
        ];
      },
    };
  }
  if (options.skills !== false) {
    services.skills = {
      list: (lookup: { cwd?: string }) => options.skillsListThrows === true
        ? Promise.reject(new Error('no reader'))
        : Promise.resolve(
        lookup.cwd !== undefined && options.projectSkill === true
          ? [{ name: 'writing', description: 'house style' }, { name: 'local-only' }]
          : options.richSkills === true
            ? [
                { name: 'writing', description: 'house style', source: 'user-agents', resourceBase: { kind: 'directory', path: '/agents/skills/writing' } },
                { name: 'preset-skill', source: 'custom', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/presets/alpha/skills/preset-skill' } },
                { name: 'plugin-skill', source: 'custom', provider: 'dsh-actions', resourceBase: { kind: 'directory', path: '/presets/alpha/node_modules/dsh-actions/skills/dsh-actions-authoring' } },
                { name: 'plain-custom', source: 'custom', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/elsewhere/plain-custom' } },
                { name: 'url-skill', source: 'runtime', resourceBase: { kind: 'url', url: 'https://x' } },
                { name: 'empty-path', source: 'custom', resourceBase: { kind: 'directory', path: '' } },
              ]
            : [{ name: 'writing', description: 'house style' }],
      ),
    };
  }
  const ctx = {
    get: (name: string) => (name === 'loader' && options.loaderEntries !== undefined
      ? { entries: () => options.loaderEntries as never }
      : services[name]),
  };
  const access = createToolkitSettingsAccess(ctx as never);
  return {
    controller: createPresetToolController(ctx as never, access),
    values,
    update,
    formsReplace,
    registrations,
    access,
    settingsService: services['settings'] as object | undefined,
    replaceService(next: object) {
      services['settings'] = next;
    },
    agentPresets: services['agentPresets'] as { leases?: { disposeCount: number }[] } | undefined,
  };
}

function expectHttp(error: unknown, status: number, message: string): void {
  expect(error).toBeInstanceOf(HttpError);
  expect(error).toMatchObject({ status, message });
}

describe('preset tool settings', () => {
  // dsh 0.1.7 rewrote the settings service around plugin-entry forms: no
  // register(), values off describe(), writes through replace(ns, section).
  // The access layer probes both shapes; this pins the new one end to end.
  describe('forms host shape (dsh 0.1.7)', () => {
    it('reads stored defaults through describe and persists through replace', async () => {
      const host = fixture({ settingsShape: 'forms', disabledSkills: ['writing'] });
      host.values.sessions = { 'session-sentinel': { systemTools: { fetch: false } } };
      const payload = await host.controller.list();
      expect(payload.presets[0]?.systemTools.find((tool) => tool.name === 'bash')?.enabled).toBe(false);
      await host.controller.set('alpha', 'mcp__search__web', false);
      // The forms replace carries the entry id as its first argument; the
      // section itself is the shared read-modify-write payload.
      expect(host.formsReplace).toHaveBeenLastCalledWith(TOOLKIT_SETTINGS_NAMESPACE, {
        presets: { alpha: ['bash', 'mcp__search__web'] },
        presetSkills: { alpha: ['writing'] },
        sessions: { 'session-sentinel': { systemTools: { fetch: false } } },
      });
      const persisted = await host.controller.list();
      expect(persisted.presets[0]?.systemTools.find((tool) => tool.name === 'bash')?.enabled).toBe(false);
      expect(persisted.presets[0]?.mcp[0]?.tools.find((tool) => tool.name === 'mcp__search__web')?.enabled).toBe(false);
    });

    it('degrades when the namespace has no descriptor to read', () => {
      const services: Record<string, unknown> = {
        settings: { writable: true, describe: () => [], replace: () => Promise.resolve() },
      };
      const ctx = { get: (name: string) => services[name] };
      const access = createToolkitSettingsAccess(ctx as never);
      expect(access.scope()).toBeDefined();
      expect(() => access.scope()!.get()).toThrow('settings entry "capability-panel" is not configurable');
    });

    // The cached binding keys on the service INSTANCE: an HMR reload publishes
    // a new one, and reads must flow through the fresh service — reusing the
    // old closure would serve stale values forever.
    it('rebinds when the settings service instance is replaced', async () => {
      const host = fixture({ settingsShape: 'forms' });
      await host.controller.list();
      const swapped = {
        writable: true,
        describe: () => [{ ns: TOOLKIT_SETTINGS_NAMESPACE, value: { presets: {}, presetSkills: {}, sessions: {} } }],
        replace: () => Promise.resolve(),
      };
      host.replaceService(swapped);
      const payload = await host.controller.list();
      // The old instance stored alpha:["bash"]; the swap stores nothing, so
      // every tool now lists enabled — proof the read came from `swapped`.
      expect(payload.presets[0]?.systemTools.every((tool) => tool.enabled)).toBe(true);
    });
  });

  it('registers a live settings namespace and lists complete preset tools', async () => {
    const host = fixture();
    // Registration is deferred to first use, so nothing is registered yet.
    expect(host.registrations).toHaveLength(0);
    const listed = host.controller.list();
    expect(host.registrations[0]?.[0]).toBe(TOOLKIT_SETTINGS_NAMESPACE);
    expect(host.registrations[0]?.[2]).toEqual({ applies: 'live' });
    await expect(listed).resolves.toEqual({
      writable: true,
      presets: [{
        id: 'alpha',
        name: 'Alpha',
        description: 'primary',
        trust: 'system',
        skills: [{ name: 'writing', description: 'house style', enabled: true }],
        mcp: [{
          server: 'search',
          enabled: true,
          source: 'host',
          path: process.env['DSH_HOME']!,
          tools: [
            { name: 'mcp__search__image', label: 'image', enabled: true },
            { name: 'mcp__search__web', label: 'web', description: 'lookup', enabled: true },
          ],
        }],
        systemTools: [
          { name: 'bash', label: 'bash', description: 'shell', enabled: false },
          { name: 'run_code', label: 'run_code', enabled: true, reserved: true },
        ],
      }],
    });
  });

  it('persists disable and enable changes without touching running agents', async () => {
    const host = fixture();
    await host.controller.set('alpha', 'run_code', true);
    expect(host.update).toHaveBeenLastCalledWith({ presets: { alpha: ['bash'] }, presetSkills: {}, sessions: {} });
    await host.controller.set('alpha', 'bash', true);
    // Re-enabling the last disabled tool must REMOVE the preset key, which a
    // merge patch cannot express: the section is written wholesale.
    expect(host.update).toHaveBeenLastCalledWith({ presets: {}, presetSkills: {}, sessions: {} });
    expect(host.values.presets).toEqual({});
    await host.controller.set('alpha', 'bash', false);
    expect(host.values.presets).toEqual({ alpha: ['bash'] });
  });

  it('toggles a whole MCP server in one write', async () => {
    const host = fixture();
    // 200 MCP tools behind two servers is the case this exists for: one write,
    // not one request per tool.
    await host.controller.setServer('alpha', 'search', false);
    expect(host.update).toHaveBeenLastCalledWith({
      presets: { alpha: ['bash', 'mcp__search__image', 'mcp__search__web'] },
      presetSkills: {},
      sessions: {},
    });
    // Starting from an empty stored set exercises the other side of `?? []`.
    const fresh = fixture();
    fresh.values.presets = {};
    await fresh.controller.setServer('alpha', 'search', false);
    expect(fresh.update).toHaveBeenLastCalledWith({
      presets: { alpha: ['mcp__search__image', 'mcp__search__web'] },
      presetSkills: {},
      sessions: {},
    });
    const payload = await host.controller.setServer('alpha', 'search', true);
    expect(host.update).toHaveBeenLastCalledWith({ presets: { alpha: ['bash'] }, presetSkills: {}, sessions: {} });
    expect(payload.presets[0]?.mcp[0]).toMatchObject({ server: 'search', enabled: true });
  });

  it('reports a server the preset does not expose', async () => {
    const host = fixture();
    await expect(host.controller.setServer('alpha', 'ghost', false)).rejects.toMatchObject({
      status: 404,
      message: 'MCP server "ghost" is not available in preset "alpha"',
    });
  });

  it('marks a server disabled only when every one of its tools is off', async () => {
    const host = fixture();
    await host.controller.set('alpha', 'mcp__search__web', false);
    const partly = await host.controller.list();
    expect(partly.presets[0]?.mcp[0]?.enabled).toBe(true);
    const all = await host.controller.setServer('alpha', 'search', false);
    expect(all.presets[0]?.mcp[0]?.enabled).toBe(false);
  });

  it('registers the namespace only once across repeated reads and writes', async () => {
    const host = fixture();
    await host.controller.list();
    await host.controller.set('alpha', 'bash', true);
    expect(host.registrations).toHaveLength(1);
  });

  it('marks an unnamed declaration and falls back to its id', async () => {
    await expect(fixture({ presetMetadata: false }).controller.list()).resolves.toEqual({
      writable: true,
      presets: [{
        id: 'alpha',
        name: 'alpha',
        unnamed: true,
        trust: 'system',
        skills: [{ name: 'writing', description: 'house style', enabled: true }],
        mcp: [{
          server: 'search',
          enabled: true,
          source: 'host',
          path: process.env['DSH_HOME']!,
          tools: [
            { name: 'mcp__search__image', label: 'image', enabled: true },
            { name: 'mcp__search__web', label: 'web', description: 'lookup', enabled: true },
          ],
        }],
        systemTools: [
          { name: 'bash', label: 'bash', description: 'shell', enabled: false },
          { name: 'run_code', label: 'run_code', enabled: true, reserved: true },
        ],
      }],
    });
  });

  it('lists broken presets without trying to mount them', async () => {
    const host = fixture({ broken: true, standingError: new Error('must not mount') });
    await expect(host.controller.list()).resolves.toEqual({
      writable: true,
      presets: [{ id: 'alpha', name: 'Alpha', description: 'primary', trust: 'system', broken: 'bad yaml', skills: [], mcp: [], systemTools: [] }],
    });
  });

  it('classifies missing services, invalid ids/tools, reserved tools and mount failures', async () => {
    const cases: [Promise<unknown>, number, string][] = [
      [fixture({ settings: false }).controller.list(), 503, 'settings service unavailable'],
      [fixture({ agentPresets: false }).controller.list(), 503, 'agentPresets service unavailable'],
      [fixture({ tools: false }).controller.list(), 503, 'tools service unavailable'],
      [fixture().controller.set('missing', 'bash', false), 404, 'preset "missing" is not available'],
      [fixture().controller.set('alpha', 'missing', false), 404, 'tool "missing" is not available in preset "alpha"'],
      [fixture().controller.set('alpha', 'run_code', false), 409, 'run_code is the reserved Code Mode transport and cannot be restricted'],
      [fixture({ broken: true }).controller.set('alpha', 'bash', false), 409, 'preset "alpha" is broken: bad yaml'],
      [fixture({ standingError: new Error('offline') }).controller.set('alpha', 'bash', false), 503, 'preset "alpha" tools are unavailable: offline'],
    ];
    for (const [pending, status, message] of cases) {
      try {
        await pending;
        throw new Error('expected rejection');
      } catch (error: unknown) {
        expectHttp(error, status, message);
      }
    }
  });
  it('lists project skills marked, and reflects the stored disabled set', async () => {
    const host = fixture({ projectSkill: true, disabledSkills: ['writing'] });
    const payload = await host.controller.list();
    // The cwd-only entry is marked, not hidden: it is real for this workspace
    // and absent elsewhere, and a short list could not say that.
    expect(payload.presets[0]?.skills).toEqual([
      { name: 'local-only', enabled: true, project: true },
      { name: 'writing', description: 'house style', enabled: false },
    ]);
  });

  it('persists a skill toggle in its own map, leaving tool names untouched', async () => {
    const host = fixture();
    await host.controller.setSkill('alpha', 'writing', false);
    expect(host.update).toHaveBeenLastCalledWith({
      presets: { alpha: ['bash'] },
      presetSkills: { alpha: ['writing'] },
      sessions: {},
    });
    await host.controller.setSkill('alpha', 'writing', true);
    expect(host.update).toHaveBeenLastCalledWith({ presets: { alpha: ['bash'] }, presetSkills: {}, sessions: {} });
  });

  it('refuses a skill toggle the preset cannot see, and one it cannot mount', async () => {
    await expect(fixture().controller.setSkill('alpha', 'ghost', false))
      .rejects.toSatisfy((error) => { expectHttp(error, 404, 'skill "ghost" is not available in preset "alpha"'); return true; });
    await expect(fixture({ broken: true }).controller.setSkill('alpha', 'writing', false))
      .rejects.toSatisfy((error) => { expectHttp(error, 409, 'preset "alpha" is broken: bad yaml'); return true; });
    await expect(fixture().controller.setSkill('ghost', 'writing', false))
      .rejects.toSatisfy((error) => { expectHttp(error, 404, 'preset "ghost" is not available'); return true; });
    await expect(fixture({ skills: false }).controller.setSkill('alpha', 'writing', false))
      .rejects.toSatisfy((error) => { expectHttp(error, 503, 'skills service unavailable'); return true; });
    await expect(fixture({ standingError: true }).controller.setSkill('alpha', 'writing', false))
      .rejects.toSatisfy((error) => { expectHttp(error, 503, 'preset "alpha" skills are unavailable: offline'); return true; });
  });

  it('marks a preset that fails to mount as broken instead of failing the listing', async () => {
    // A valid-yaml preset can still fail to mount at runtime (e.g. a host
    // upgrade tightened a row's config schema). The listing must survive.
    await expect(fixture({ standingError: new Error('offline') }).controller.list()).resolves.toEqual({
      writable: true,
      presets: [{ id: 'alpha', name: 'Alpha', description: 'primary', trust: 'system', broken: 'failed to mount: offline', skills: [], mcp: [], systemTools: [] }],
    });
  });

  it('marks a preset whose skills cannot be read as broken instead of listing it as empty', async () => {
    const listed = await fixture({ skillsListThrows: true }).controller.list();
    expect(listed.presets[0]).toMatchObject({ id: 'alpha', broken: 'failed to mount: no reader', skills: [] });
    // The tool read succeeded before the skill read failed — tools still list.
    expect(listed.presets[0]!.systemTools.length).toBeGreaterThan(0);
  });

  it('omits skills entirely when the service is absent', async () => {
    const payload = await fixture({ skills: false }).controller.list();
    expect(payload.presets[0]?.skills).toEqual([]);
  });

  describe('defaultsFor', () => {
    it('returns the stored defaults for a preset, reserved transport filtered', () => {
      const host = fixture();
      host.values.presets = { alpha: ['bash', 'run_code'] };
      host.values.presetSkills = { alpha: ['writing'] };

      expect(host.controller.defaultsFor('alpha')).toEqual({ tools: ['bash'], skills: ['writing'] });
    });

    it('reads a preset with nothing stored as empty lists', () => {
      const host = fixture();
      expect(host.controller.defaultsFor('nobody')).toEqual({ tools: [], skills: [] });
      // The fixture stores one tool default for alpha; skills are empty.
      expect(host.controller.defaultsFor('alpha')).toEqual({ tools: ['bash'], skills: [] });
    });

    // Enforcement runs at agent/created, where a throw can veto the session:
    // a settings service that is absent, refuses registration, or holds a
    // corrupt section must read as "no defaults", never as an exception.
    it.each([
      ['absent', { settings: false }],
      ['refusing registration', { settingsRegisterThrows: true }],
      ['holding a corrupt section', { storedGetThrows: true }],
    ])('returns undefined when settings are %s', (_label, options) => {
      expect(fixture(options).controller.defaultsFor('alpha')).toBeUndefined();
    });
  });

  // Read-modify-write over one namespace: two toggles that interleave must not
  // each persist a section computed from the same pre-read snapshot.
  it('does not lose a toggle when two writes overlap', async () => {
    const host = fixture();
    // One write per registry, started together: each reads the stored section
    // before either has written it, so an unserialized pair would persist two
    // sections computed from the same snapshot and the later would drop the
    // other's registry wholesale.
    await Promise.all([
      host.controller.setSkill('alpha', 'writing', false),
      host.controller.set('alpha', 'mcp__search__web', false),
    ]);
    expect(host.values.presets['alpha']).toEqual(['bash', 'mcp__search__web']);
    expect(host.values.presetSkills?.['alpha']).toEqual(['writing']);
  });

  // A rejected write must not wedge the queue: the next toggle still has to run.
  it('keeps serializing writes after one of them fails', async () => {
    const host = fixture();
    host.update.mockRejectedValueOnce(new Error('settings file is read-only'));
    await expect(host.controller.setSkill('alpha', 'writing', false)).rejects.toThrow('read-only');
    await host.controller.set('alpha', 'mcp__search__web', false);
    expect(host.values.presets['alpha']).toEqual(['bash', 'mcp__search__web']);
  });

  // The enforcement listener drops the reserved transport from the deny list
  // unconditionally, so a stale entry naming it must not render a switch that
  // claims it is off -- that switch is locked, so the user could never clear it.
  it('reports the reserved transport as enabled even when a stale entry disables it', async () => {
    const host = fixture();
    host.values.presets = { alpha: ['run_code'] };
    const payload = await host.controller.list();
    const row = payload.presets[0]?.systemTools.find((tool) => tool.name === 'run_code');
    expect(row).toMatchObject({ reserved: true, enabled: true });
  });

  it('reports skill provenance and groups preset-bundled skills', async () => {
    const host = fixture({ presetPath: '/presets/alpha', richSkills: true });
    const listed = await host.controller.list();
    const skills = listed.presets[0]!.skills;
    const byName = new Map(skills.map((skill) => [skill.name, skill]));
    // A directory resourceBase yields the abbreviated discovery root.
    expect(byName.get('writing')).toMatchObject({ source: 'path:/agents/skills', path: '/agents/skills', group: 'path:/agents/skills' });
    // A custom dir inside the preset's own directory groups under the preset.
    expect(byName.get('preset-skill')).toMatchObject({ source: 'custom', group: 'preset:Alpha', path: '/presets/alpha/skills' });
    // A runtime plugin directory beneath the profile is only a preview base;
    // it does not make the plugin's skill part of this preset group/count.
    expect(byName.get('plugin-skill')).toMatchObject({ source: 'path:/presets/alpha/node_modules/dsh-actions/skills', path: '/presets/alpha/node_modules/dsh-actions/skills', group: 'path:/presets/alpha/node_modules/dsh-actions/skills' });
    // A custom dir outside every preset keeps its own filesystem-root grouping.
    expect(byName.get('plain-custom')).toMatchObject({ source: 'path:/elsewhere', path: '/elsewhere', group: 'path:/elsewhere' });
    // Non-directory resourceBase and empty paths carry no path at all.
    expect(byName.get('url-skill')).not.toHaveProperty('path');
    expect(byName.get('empty-path')).not.toHaveProperty('path');
    expect(byName.get('empty-path')).not.toHaveProperty('group');
  });

  it('marks preset-scoped MCP servers with the preset name and path', async () => {
    const host = fixture({ presetPath: '/presets/alpha', presetMcpTool: true });
    const listed = await host.controller.list();
    const mcp = listed.presets[0]!.mcp;
    const byServer = new Map(mcp.map((server) => [server.server, server]));
    expect(byServer.get('search')).toMatchObject({ source: 'host', path: process.env['DSH_HOME']! });
    expect(byServer.get('local')).toMatchObject({ source: 'Alpha', path: '/presets/alpha' });
  });

  it('groups a preset-dir skill under the preset id when the preset has no name', async () => {
    const host = fixture({ presetMetadata: false, presetPath: '/presets/alpha', richSkills: true });
    const listed = await host.controller.list();
    expect(listed.presets[0]!.skills.find((skill) => skill.name === 'preset-skill')?.group).toBe('preset:alpha');
  });

  it('marks a preset-scoped server by id and omits the path when the preset has none', async () => {
    const host = fixture({ presetMetadata: false, presetMcpTool: true });
    const listed = await host.controller.list();
    const local = listed.presets[0]!.mcp.find((server) => server.server === 'local');
    expect(local).toMatchObject({ source: 'alpha' });
    expect(local).not.toHaveProperty('path');
  });
});

describe('declared-but-offline servers in the preset listing', () => {
  const mcpClientEntry = (serverName: string) => ({
    options: { name: '@deepseek-ai/dsh-mcp-client', config: { serverName } },
  });

  it('keeps an offline declared server visible with its stored default', async () => {
    const fx = fixture({ loaderEntries: [mcpClientEntry('mock-late')] });
    fx.values.presets['alpha'] = ['bash', 'mcp__mock-late__ping', 'mcp__mock-late__echo'];
    const payload = await fx.controller.list();
    const offline = payload.presets[0]?.mcp.find((s) => s.server === 'mock-late');
    expect(offline).toMatchObject({
      enabled: false,
      unavailable: true,
      reconnectable: true,
      source: 'host',
    });
    expect(offline?.tools.map((t) => t.label)).toEqual(['echo', 'ping']);
    expect(offline?.tools.every((t) => t.enabled === false)).toBe(true);
  });

  it('shows an empty roster for an offline server with nothing stored', async () => {
    const fx = fixture({ loaderEntries: [mcpClientEntry('bare')] });
    const payload = await fx.controller.list();
    expect(payload.presets[0]?.mcp.find((s) => s.server === 'bare'))
      .toMatchObject({ unavailable: true, tools: [] });
  });

  it('omits the offline row path when no home is known', async () => {
    const fx = fixture({ loaderEntries: [mcpClientEntry('bare')] });
    const realDsh = process.env['DSH_HOME'];
    const realHome = process.env['HOME'];
    try {
      delete process.env['DSH_HOME'];
      delete process.env['HOME'];
      const payload = await fx.controller.list();
      expect(payload.presets[0]?.mcp.find((s) => s.server === 'bare')).not.toHaveProperty('path');
    } finally {
      if (realDsh === undefined) delete process.env['DSH_HOME'];
      else process.env['DSH_HOME'] = realDsh;
      if (realHome === undefined) delete process.env['HOME'];
      else process.env['HOME'] = realHome;
    }
  });

  it('does not duplicate an offline row for a server that IS registered', async () => {
    const fx = fixture({ loaderEntries: [mcpClientEntry('search')] });
    const payload = await fx.controller.list();
    const rows = payload.presets[0]?.mcp.filter((s) => s.server === 'search') ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('unavailable');
    expect(rows[0]).toMatchObject({ reconnectable: true });
  });

  // dsh 0.1.7 replaced standingKeyFor with acquireScope (a retained lease the
  // reader must dispose). The controller probes whichever the live service
  // offers, so one build serves both hosts.
  describe('acquireScope host shape (dsh 0.1.7)', () => {
    it('lists through a lease, disposes it, and omits the dropped trust field', async () => {
      const host = fixture({ agentPresetsShape: 'lease' });
      const payload = await host.controller.list();
      // The 0.1.7 roster dropped trust; the entry honestly omits it.
      expect(payload.presets[0]).not.toHaveProperty('trust');
      expect(payload.presets[0]!.systemTools.length).toBeGreaterThan(0);
      expect(host.agentPresets!.leases!.length).toBeGreaterThan(0);
      expect(host.agentPresets!.leases!.every((lease) => lease.disposeCount === 1)).toBe(true);
    });

    it('releases every lease a set/setSkill read acquires', async () => {
      const host = fixture({ agentPresetsShape: 'lease' });
      await host.controller.set('alpha', 'bash', false); // presetAndTools + trailing list()
      await host.controller.setSkill('alpha', 'writing', false); // skill read + trailing list()
      expect(host.agentPresets!.leases!.length).toBeGreaterThan(0);
      expect(host.agentPresets!.leases!.every((lease) => lease.disposeCount === 1)).toBe(true);
    });

    it.each([
      ['tool schemas', { toolSchemasThrow: true }, 'schema reader failed'],
      ['skills', { skillsListThrows: true }, 'no reader'],
    ] as const)('releases an acquired lease when reading %s fails', async (_label, options, message) => {
      const host = fixture({ agentPresetsShape: 'lease', ...options });
      if (_label === 'tool schemas') {
        await expect(host.controller.set('alpha', 'bash', false)).rejects.toThrow(message);
      } else {
        await expect(host.controller.setSkill('alpha', 'writing', false)).rejects.toThrow(message);
      }
      expect(host.agentPresets!.leases!.length).toBeGreaterThan(0);
      expect(host.agentPresets!.leases!.every((lease) => lease.disposeCount === 1)).toBe(true);
    });

    it('surfaces a lease acquisition failure as the same 503', async () => {
      const host = fixture({ agentPresetsShape: 'lease', standingError: new Error('offline') });
      await expect(host.controller.set('alpha', 'bash', false))
        .rejects.toSatisfy((error) => { expectHttp(error, 503, 'preset "alpha" tools are unavailable: offline'); return true; });
    });
  });

  // A service offering neither API (a future host rename) must degrade to the
  // existing 503 channel, not throw a TypeError across the route boundary.
  it('reports 503 when the host exposes neither scope API', async () => {
    const settings = { register: () => ({ get: () => ({ presets: {}, presetSkills: {}, sessions: {} }), replace: () => Promise.resolve() }) };
    const bare = {
      list: () => Promise.resolve([{ id: 'alpha', name: 'Alpha' }]),
      composedPreset: () => undefined,
    };
    const ctx = { get: (name: string) => name === 'agentPresets' ? bare : name === 'settings' ? settings : name === 'tools' ? { schemas: () => [] } : undefined };
    const controller = createPresetToolController(ctx as never, createToolkitSettingsAccess(ctx as never));
    await expect(controller.set('alpha', 'bash', false))
      .rejects.toSatisfy((error) => { expectHttp(error, 503, 'preset "alpha" tools are unavailable: host exposes neither acquireScope nor standingKeyFor'); return true; });
  });
});
