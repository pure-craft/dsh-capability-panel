import { describe, expect, it, vi } from 'vitest';
import { createPresetToolController } from '../../src/host/preset-tools.js';
import { createToolkitSettingsAccess } from '../../src/host/settings-scope.js';
import { HttpError } from '../../src/host/errors.js';

interface FixtureOptions {
  writable?: boolean;
  settings?: boolean;
  storedGetThrows?: boolean;
  agentPresets?: boolean;
  noAcquireScope?: boolean;
  standingError?: Error | boolean;
  presetMetadata?: boolean;
  broken?: boolean;
  brokenReason?: string;
  tools?: boolean;
  toolSchemasThrow?: boolean;
  presetMcpTool?: boolean;
  skills?: boolean;
  disabledSkills?: string[];
  projectSkill?: boolean;
  skillsListThrows?: boolean;
  richSkills?: boolean;
  declaredServers?: string[];
  noFiber?: boolean;
}

function fixture(options: FixtureOptions = {}) {
  const values: { presets: Record<string, string[]>; presetSkills: Record<string, string[]>; sessions: Record<string, unknown> } = {
    presets: { alpha: ['bash'] },
    presetSkills: options.disabledSkills === undefined ? {} : { alpha: options.disabledSkills },
    sessions: {},
  };
  const edit = vi.fn((_entry: unknown, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>) => {
    const next = change(values, {});
    values.presets = (next['presets'] ?? {}) as Record<string, string[]>;
    values.presetSkills = (next['presetSkills'] ?? {}) as Record<string, string[]>;
    values.sessions = (next['sessions'] ?? {}) as Record<string, unknown>;
    return Promise.resolve();
  });
  const accessRefs = {
    cli: { get: () => undefined },
    insightsEntry: { get: () => undefined },
    presets: { get: () => { if (options.storedGetThrows === true) throw new Error('stored section is corrupt'); return values.presets; } },
    presetSkills: { get: () => { if (options.storedGetThrows === true) throw new Error('stored section is corrupt'); return values.presetSkills; } },
    sessions: { get: () => { if (options.storedGetThrows === true) throw new Error('stored section is corrupt'); return values.sessions; } },
  };
  const services: Record<string, unknown> = {};
  if (options.settings !== false && options.writable !== false) {
    services.configEditor = { edit };
  }
  if (options.agentPresets !== false) {
    const leaseState: { disposeCount: number }[] = [];
    const standing = () => options.standingError === undefined
      ? Promise.resolve({ preset: 'alpha' })
      : Promise.reject(options.standingError instanceof Error ? options.standingError : new Error('offline'));
    services.agentPresets = {
      list: () => Promise.resolve([{
        id: 'alpha',
        ...(options.presetMetadata === false ? {} : { name: 'Alpha', description: 'primary' }),
        ...(options.broken === true ? { broken: options.brokenReason ?? 'bad yaml' } : {}),
      }]),
      ...(options.noAcquireScope === true
        ? {}
        : {
          acquireScope: () => standing().then((key) => {
            const lease = { disposeCount: 0 };
            leaseState.push(lease);
            return {
              key,
              [Symbol.asyncDispose]: () => {
                lease.disposeCount += 1;
                return Promise.resolve();
              },
            };
          }),
        }),
      composedPreset: () => undefined,
    };
    (services.agentPresets as Record<string, unknown>)['leases'] = leaseState;
  }
  if (options.tools !== false) {
    services.tools = {
      getAll: (scope?: unknown) => {
        if (scope !== undefined && options.toolSchemasThrow === true) throw new Error('schema reader failed');
        return [
          { name: 'run_code' },
          { name: 'bash', description: 'shell' },
          { name: 'bash', description: 'duplicate ignored' },
          { name: 'mcp__search__web', description: 'lookup' },
          { name: 'mcp__search__image' },
          { name: '' },
          { name: 42 },
          ...(scope !== undefined && options.presetMcpTool === true ? [{ name: 'mcp__local__x', description: 'preset only' }] : []),
        ];
      },
    };
  }
  if (options.skills !== false) {
    services.skills = {
      list: (lookup: { cwd?: string; scope?: unknown }) => options.skillsListThrows === true
        ? Promise.reject(new Error('no reader'))
        : Promise.resolve(
          lookup.cwd !== undefined && options.projectSkill === true
            ? [{ name: 'writing', description: 'house style' }, { name: 'local-only' }]
            : options.richSkills === true
              ? [
                { name: 'writing', description: 'house style', source: 'user-agents', resourceBase: { kind: 'directory', path: '/agents/skills/writing' } },
                { name: 'preset-skill', source: 'custom', resourceBase: { kind: 'directory', path: '/presets/alpha/skills/preset-skill' } },
                { name: 'plain-custom', source: 'custom', resourceBase: { kind: 'directory', path: '/elsewhere/plain-custom' } },
                { name: 'url-skill', source: 'runtime', resourceBase: { kind: 'url', url: 'https://x' } },
                { name: 'empty-path', source: 'custom', resourceBase: { kind: 'directory', path: '' } },
                { name: 'opaque', source: 'custom', resourceBase: '/opaque' },
                { name: 'nameless', source: 'runtime' },
                { name: '', source: 'runtime' },
                { name: 'writing', description: 'duplicate ignored', source: 'runtime' },
              ]
              : [{ name: 'writing', description: 'house style' }],
        ),
    };
  }
  if (options.declaredServers !== undefined) {
    services.mcpManager = {
      list: () => options.declaredServers!.map((name) => ({ name, configured: true, status: { state: 'ready' } })),
      restart: () => Promise.resolve(),
    };
  }
  const ctx = {
    get: (name: string) => services[name],
    ...(options.writable === false || options.noFiber === true ? {} : { fiber: { entry: { options: { id: 'capability-panel' } } } }),
  };
  const access = createToolkitSettingsAccess(ctx as never, options.settings === false ? undefined : accessRefs);
  return {
    controller: createPresetToolController(ctx as never, access),
    values,
    edit,
    access,
    agentPresets: services.agentPresets as { leases?: { disposeCount: number }[]; acquireScope?: unknown } | undefined,
  };
}

function expectHttp(error: unknown, status: number, message: string): void {
  expect(error).toBeInstanceOf(HttpError);
  expect(error).toMatchObject({ status, message });
}

describe('preset tool settings', () => {
  it('lists complete preset tools and disposes every acquired scope lease', async () => {
    const host = fixture();
    const payload = await host.controller.list();
    expect(payload).toEqual({
      writable: true,
      presets: [{
        id: 'alpha',
        name: 'Alpha',
        description: 'primary',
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
    expect(host.agentPresets!.leases!.length).toBe(1);
    expect(host.agentPresets!.leases!.every((lease) => lease.disposeCount === 1)).toBe(true);
  });

  it('reports writable based on config editor and plugin entry', async () => {
    await expect(fixture({ writable: false }).controller.list()).resolves.toMatchObject({ writable: false });
    await expect(fixture({ noFiber: true }).controller.list()).resolves.toMatchObject({ writable: false });
    await expect(fixture().controller.list()).resolves.toMatchObject({ writable: true });
  });

  it('persists disable and enable changes without touching running agents', async () => {
    const host = fixture();
    await host.controller.set('alpha', 'run_code', true);
    expect(host.values.presets).toEqual({ alpha: ['bash'] });
    await host.controller.set('alpha', 'bash', true);
    expect(host.values.presets).toEqual({});
    await host.controller.set('alpha', 'bash', false);
    expect(host.values.presets).toEqual({ alpha: ['bash'] });
  });

  it('toggles a whole MCP server in one write and reports unknown servers', async () => {
    const host = fixture();
    await host.controller.setServer('alpha', 'search', false);
    expect(host.values.presets).toEqual({ alpha: ['bash', 'mcp__search__image', 'mcp__search__web'] });
    const fresh = fixture();
    fresh.values.presets = {};
    await fresh.controller.setServer('alpha', 'search', false);
    expect(fresh.values.presets).toEqual({ alpha: ['mcp__search__image', 'mcp__search__web'] });
    const payload = await host.controller.setServer('alpha', 'search', true);
    expect(host.values.presets).toEqual({ alpha: ['bash'] });
    expect(payload.presets[0]?.mcp[0]).toMatchObject({ server: 'search', enabled: true });
    await expect(host.controller.setServer('alpha', 'ghost', false)).rejects.toMatchObject({
      status: 404,
      message: 'MCP server "ghost" is not available in preset "alpha"',
    });
  });

  it('marks a server disabled only when every one of its tools is off', async () => {
    const host = fixture();
    await host.controller.set('alpha', 'mcp__search__web', false);
    expect((await host.controller.list()).presets[0]?.mcp[0]?.enabled).toBe(true);
    const all = await host.controller.setServer('alpha', 'search', false);
    expect(all.presets[0]?.mcp[0]?.enabled).toBe(false);
  });

  it('falls back to preset ids and marks unnamed presets', async () => {
    const payload = await fixture({ presetMetadata: false }).controller.list();
    expect(payload.presets[0]).toMatchObject({ id: 'alpha', name: 'alpha', unnamed: true });
    expect(payload.presets[0]).not.toHaveProperty('description');
  });

  it('lists broken presets without mounting them', async () => {
    const host = fixture({ broken: true, standingError: new Error('must not mount') });
    const payload = await host.controller.list();
    expect(payload.presets[0]).toMatchObject({ id: 'alpha', broken: 'bad yaml', skills: [], mcp: [], systemTools: [] });
  });

  it('redacts home paths in broken preset diagnostics across listing and writes', async () => {
    const reason = 'invalid config at /Users/alice/.dsh/presets/alpha.yaml';
    const host = fixture({ broken: true, brokenReason: reason });
    expect((await host.controller.list()).presets[0]?.broken).toBe('invalid config at ~/.dsh/presets/alpha.yaml');
    await expect(host.controller.set('alpha', 'bash', false))
      .rejects.toMatchObject({ status: 409, message: 'preset "alpha" is broken: invalid config at ~/.dsh/presets/alpha.yaml' });
    await expect(host.controller.setSkill('alpha', 'writing', false))
      .rejects.toMatchObject({ status: 409, message: 'preset "alpha" is broken: invalid config at ~/.dsh/presets/alpha.yaml' });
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
      [fixture({ noAcquireScope: true }).controller.set('alpha', 'bash', false), 503, 'preset "alpha" tools are unavailable: host does not expose preset scopes'],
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

  it('lists project skills marked and reflects stored disabled skills', async () => {
    const host = fixture({ projectSkill: true, disabledSkills: ['writing'] });
    const payload = await host.controller.list();
    expect(payload.presets[0]?.skills).toEqual([
      { name: 'local-only', enabled: true, project: true },
      { name: 'writing', description: 'house style', enabled: false },
    ]);
  });

  it('persists a skill toggle in its own map and reports skill validation errors', async () => {
    const host = fixture();
    await host.controller.setSkill('alpha', 'writing', false);
    expect(host.values.presetSkills).toEqual({ alpha: ['writing'] });
    await host.controller.setSkill('alpha', 'writing', true);
    expect(host.values.presetSkills).toEqual({});
    await expect(fixture().controller.setSkill('alpha', 'ghost', false)).rejects.toMatchObject({ status: 404 });
    await expect(fixture({ broken: true }).controller.setSkill('alpha', 'writing', false)).rejects.toMatchObject({ status: 409 });
    await expect(fixture().controller.setSkill('ghost', 'writing', false)).rejects.toMatchObject({ status: 404 });
    await expect(fixture({ skills: false }).controller.setSkill('alpha', 'writing', false)).rejects.toMatchObject({ status: 503 });
    await expect(fixture({ standingError: new Error('offline') }).controller.setSkill('alpha', 'writing', false))
      .rejects.toMatchObject({ status: 503, message: 'preset "alpha" skills are unavailable: offline' });
  });

  it('marks mount and skill-read failures as broken without failing the listing', async () => {
    const mountFail = await fixture({ standingError: new Error('offline') }).controller.list();
    expect(mountFail.presets[0]).toMatchObject({ broken: 'failed to mount: offline', skills: [], mcp: [], systemTools: [] });
    const skillsFail = await fixture({ skillsListThrows: true }).controller.list();
    expect(skillsFail.presets[0]).toMatchObject({ broken: 'failed to mount: no reader', skills: [] });
    expect(skillsFail.presets[0]!.systemTools.length).toBeGreaterThan(0);
    expect((await fixture({ skills: false }).controller.list()).presets[0]?.skills).toEqual([]);
  });

  it('returns defaults with the reserved transport filtered and degrades on unreadable settings', () => {
    const host = fixture();
    host.values.presets = { alpha: ['bash', 'run_code'] };
    host.values.presetSkills = { alpha: ['writing'] };
    expect(host.controller.defaultsFor('alpha')).toEqual({ tools: ['bash'], skills: ['writing'] });
    expect(host.controller.defaultsFor('nobody')).toEqual({ tools: [], skills: [] });
    expect(fixture({ settings: false }).controller.defaultsFor('alpha')).toBeUndefined();
    expect(fixture({ storedGetThrows: true }).controller.defaultsFor('alpha')).toBeUndefined();
  });

  it('serializes overlapping writes and recovers after a failed write', async () => {
    const host = fixture();
    await Promise.all([
      host.controller.setSkill('alpha', 'writing', false),
      host.controller.set('alpha', 'mcp__search__web', false),
    ]);
    expect(host.values.presets['alpha']).toEqual(['bash', 'mcp__search__web']);
    expect(host.values.presetSkills['alpha']).toEqual(['writing']);

    const failing = fixture();
    failing.edit.mockRejectedValueOnce(new Error('settings file is read-only'));
    await expect(failing.controller.setSkill('alpha', 'writing', false)).rejects.toThrow('read-only');
    await failing.controller.set('alpha', 'mcp__search__web', false);
    expect(failing.values.presets['alpha']).toEqual(['bash', 'mcp__search__web']);
  });

  it('reports the reserved transport enabled even when a stale entry disables it', async () => {
    const host = fixture();
    host.values.presets = { alpha: ['run_code'] };
    const row = (await host.controller.list()).presets[0]?.systemTools.find((tool) => tool.name === 'run_code');
    expect(row).toMatchObject({ reserved: true, enabled: true });
  });

  it('reports skill provenance and groups directory-backed skills by filesystem root', async () => {
    const listed = await fixture({ richSkills: true }).controller.list();
    const byName = new Map(listed.presets[0]!.skills.map((skill) => [skill.name, skill]));
    expect(byName.get('writing')).toMatchObject({ source: 'path:/agents/skills', path: '/agents/skills', group: 'path:/agents/skills' });
    expect(byName.get('preset-skill')).toMatchObject({ source: 'path:/presets/alpha/skills', path: '/presets/alpha/skills', group: 'path:/presets/alpha/skills' });
    expect(byName.get('plain-custom')).toMatchObject({ source: 'path:/elsewhere', path: '/elsewhere', group: 'path:/elsewhere' });
    expect(byName.get('url-skill')).not.toHaveProperty('path');
    expect(byName.get('empty-path')).not.toHaveProperty('path');
    expect(byName.get('empty-path')).not.toHaveProperty('group');
    expect(byName.get('opaque')).not.toHaveProperty('path');
  });

  it('marks preset-scoped MCP servers with the preset name and no preset path', async () => {
    const listed = await fixture({ presetMcpTool: true }).controller.list();
    const byServer = new Map(listed.presets[0]!.mcp.map((server) => [server.server, server]));
    expect(byServer.get('search')).toMatchObject({ source: 'host', path: process.env['DSH_HOME']! });
    expect(byServer.get('local')).toMatchObject({ source: 'Alpha' });
    expect(byServer.get('local')).not.toHaveProperty('path');
  });

  it('keeps declared-but-offline MCP servers visible and does not duplicate connected ones', async () => {
    const offline = fixture({ declaredServers: ['mock-late', 'search'] });
    offline.values.presets = { alpha: ['bash', 'mcp__mock-late__ping', 'mcp__mock-late__echo'] };
    const payload = await offline.controller.list();
    const late = payload.presets[0]?.mcp.find((server) => server.server === 'mock-late');
    expect(late).toMatchObject({ enabled: false, unavailable: true, reconnectable: true, source: 'host' });
    expect(late?.tools.map((tool) => tool.label)).toEqual(['echo', 'ping']);
    expect(late?.tools.every((tool) => !tool.enabled)).toBe(true);
    const rows = payload.presets[0]?.mcp.filter((server) => server.server === 'search') ?? [];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reconnectable: true });

    const bare = await fixture({ declaredServers: ['bare'] }).controller.list();
    expect(bare.presets[0]?.mcp.find((server) => server.server === 'bare')).toMatchObject({ unavailable: true, tools: [] });

    const realDsh = process.env['DSH_HOME'];
    const realHome = process.env['HOME'];
    try {
      delete process.env['DSH_HOME'];
      delete process.env['HOME'];
      const noHome = await fixture({ declaredServers: ['bare'] }).controller.list();
      expect(noHome.presets[0]?.mcp.find((server) => server.server === 'bare')).not.toHaveProperty('path');
    } finally {
      if (realDsh === undefined) delete process.env['DSH_HOME'];
      else process.env['DSH_HOME'] = realDsh;
      if (realHome === undefined) delete process.env['HOME'];
      else process.env['HOME'] = realHome;
    }
  });

  it('releases leases when scoped tool/skill reads fail', async () => {
    const schemaFail = fixture({ toolSchemasThrow: true });
    await expect(schemaFail.controller.set('alpha', 'bash', false)).rejects.toThrow('schema reader failed');
    expect(schemaFail.agentPresets!.leases!.every((lease) => lease.disposeCount === 1)).toBe(true);
    const skillFail = fixture({ skillsListThrows: true });
    await expect(skillFail.controller.setSkill('alpha', 'writing', false)).rejects.toThrow('no reader');
    expect(skillFail.agentPresets!.leases!.every((lease) => lease.disposeCount === 1)).toBe(true);
  });
});