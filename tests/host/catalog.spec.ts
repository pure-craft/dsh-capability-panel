import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPayload, coerceString, displayPath, dshHome, EMPTY_STATE, parentDir, readMcp, readSystemTools } from '../../src/host/catalog.js';

describe('coerceString', () => {
  it('returns the value when it is a string', () => {
    expect(coerceString('hello', 'fallback')).toBe('hello');
  });

  it('returns the fallback when the value is not a string', () => {
    expect(coerceString(42, 'fallback')).toBe('fallback');
    expect(coerceString(null, 'fallback')).toBe('fallback');
    expect(coerceString(undefined, 'fallback')).toBe('fallback');
  });
});

describe('parentDir', () => {
  it('returns the parent of a nested directory', () => {
    expect(parentDir('/agents/skills/lark-base')).toBe('/agents/skills');
  });

  it('tolerates trailing slashes and Windows separators', () => {
    expect(parentDir('/agents/skills/')).toBe('/agents');
    expect(parentDir('C:\\skills\\lark-base')).toBe('C:\\skills');
  });

  it('keeps a rootless or root path unchanged', () => {
    expect(parentDir('skills')).toBe('skills');
    expect(parentDir('/')).toBe('/');
  });
});

describe('displayPath', () => {
  it('makes a path under the session cwd relative', () => {
    expect(displayPath('/repo/.dsh/skills', '/repo')).toBe('.dsh/skills');
  });

  it('abbreviates the user home as ~', () => {
    const home = process.env['HOME']!;
    expect(displayPath(`${home}/.dsh/skills`)).toBe('~/.dsh/skills');
  });

  it('leaves paths outside home and cwd absolute', () => {
    expect(displayPath('/opt/skills')).toBe('/opt/skills');
  });

  it('ignores an empty cwd and a non-prefix cwd', () => {
    expect(displayPath('/repo2/skills', '')).toBe('/repo2/skills');
    expect(displayPath('/repo2/skills', '/repo')).toBe('/repo2/skills');
  });

  it('stays absolute when HOME is unset or empty', () => {
    const real = process.env['HOME'];
    try {
      delete process.env['HOME'];
      expect(displayPath('/x/skills')).toBe('/x/skills');
      process.env['HOME'] = '';
      expect(displayPath('/x/skills')).toBe('/x/skills');
    } finally {
      if (real === undefined) delete process.env['HOME'];
      else process.env['HOME'] = real;
    }
  });
});

describe('system-tool catalog diagnostics', () => {
  it('reports a missing tools service when read independently', () => {
    const degraded: string[] = [];
    const services = { get: () => undefined };

    expect(readSystemTools(services as never, degraded, new Set())).toEqual([]);
    expect(degraded).toEqual(['tools service unavailable']);
  });

  it('does not duplicate a diagnostic already emitted by the MCP reader', () => {
    const degraded = ['tools service unavailable'];
    const services = { get: () => undefined };

    readSystemTools(services as never, degraded, new Set());
    expect(degraded).toEqual(['tools service unavailable']);
  });
});

describe('MCP source detection', () => {
  const hostMcpNames = ['mcp__hostsvr__tool_a', 'mcp__hostsvr__tool_b'];
  const presetMcpNames = ['mcp__preset__tool_x'];

  function makeToolsService(hostNames: string[], presetNames: string[]) {
    const hostSchemas = hostNames.map((name) => ({ name, description: '' }));
    const agentSchemas = [...hostSchemas, ...presetNames.map((name) => ({ name, description: '' }))];
    return {
      getAll(scope?: unknown) {
        return scope === undefined ? hostSchemas : agentSchemas;
      },
    };
  }

  it('marks all-host MCP servers with source "host"', () => {
    const degraded: string[] = [];
    const tools = makeToolsService(hostMcpNames, []);
    const services = { get: (name: string) => (name === 'tools' ? tools : undefined) };
    const result = readMcp(services as never, degraded, new Set(), new Set());
    expect(result).toHaveLength(1);
    expect(result[0]?.source).toBe('host');
  });

  it('marks preset-only MCP servers with the preset name', () => {
    const degraded: string[] = [];
    const tools = makeToolsService(hostMcpNames, presetMcpNames);
    const services = { get: (name: string) => (name === 'tools' ? tools : undefined) };
    const agent = {} as never;
    const result = readMcp(services as never, degraded, new Set(), new Set(), agent, 'my-preset');
    const presetServer = result.find((s) => s.server === 'preset');
    expect(presetServer?.source).toBe('my-preset');
  });

  it('falls back to "preset" when preset name is unknown', () => {
    const degraded: string[] = [];
    const tools = makeToolsService(hostMcpNames, presetMcpNames);
    const services = { get: (name: string) => (name === 'tools' ? tools : undefined) };
    const agent = {} as never;
    const result = readMcp(services as never, degraded, new Set(), new Set(), agent, undefined);
    const presetServer = result.find((s) => s.server === 'preset');
    expect(presetServer?.source).toBe('preset');
  });

  it('reports tools service unavailable gracefully', () => {
    const degraded: string[] = [];
    const services = { get: () => undefined };
    expect(readMcp(services as never, degraded, new Set(), new Set())).toEqual([]);
    expect(degraded).toEqual(['tools service unavailable']);
  });

  it('labels a host server with the DSH home path', () => {
    const degraded: string[] = [];
    const tools = makeToolsService(hostMcpNames, []);
    const services = { get: (name: string) => (name === 'tools' ? tools : undefined) };
    const result = readMcp(services as never, degraded, new Set(), new Set());
    expect(result[0]?.path).toBe(displayPath(process.env['DSH_HOME']!));
  });

  it('labels a preset server with the preset path when known', () => {
    const degraded: string[] = [];
    const tools = makeToolsService(hostMcpNames, presetMcpNames);
    const services = { get: (name: string) => (name === 'tools' ? tools : undefined) };
    const agent = {} as never;
    const withPath = readMcp(services as never, degraded, new Set(), new Set(), agent, 'my-preset', '/presets/mine');
    expect(withPath.find((s) => s.server === 'preset')?.path).toBe('/presets/mine');
    const withoutPath = readMcp(services as never, degraded, new Set(), new Set(), agent, 'my-preset');
    expect(withoutPath.find((s) => s.server === 'preset')).not.toHaveProperty('path');
  });
});

describe('MCP session reachability', () => {
  it('shows a tool another plugin masked in this session as off, though we did not disable it', () => {
    const degraded: string[] = [];
    const all = [
      { name: 'mcp__chrome__navigate', description: '' },
      { name: 'mcp__chrome__screenshot', description: '' },
    ];
    const tools = {
      // Global registry keeps both; the session view lost one to another
      // plugin's session-scoped restrict (e.g. a lazy-load manager).
      getAll(scope?: unknown) {
        return scope === undefined ? all : all.filter((entry) => entry.name !== 'mcp__chrome__screenshot');
      },
    };
    const services = { get: (name: string) => (name === 'tools' ? tools : undefined) };
    const result = readMcp(services as never, degraded, new Set(), new Set(), {});
    const server = result.find((row) => row.server === 'chrome');
    expect(server?.tools.find((t) => t.name === 'mcp__chrome__navigate')?.enabled).toBe(true);
    expect(server?.tools.find((t) => t.name === 'mcp__chrome__screenshot')?.enabled).toBe(false);
  });

  it('keeps every registered tool on when no agent view is given', () => {
    const degraded: string[] = [];
    const tools = { getAll: () => [{ name: 'mcp__chrome__navigate', description: '' }] };
    const services = { get: (name: string) => (name === 'tools' ? tools : undefined) };
    const result = readMcp(services as never, degraded, new Set(), new Set());
    expect(result.find((row) => row.server === 'chrome')?.tools[0]?.enabled).toBe(true);
  });
});

describe('displayPath home abbreviation boundary', () => {
  it('does not abbreviate a sibling that merely shares the home prefix', () => {
    const real = process.env['HOME'];
    try {
      process.env['HOME'] = '/home/user';
      expect(displayPath('/home/user/skills/x')).toBe('~/skills/x');
      expect(displayPath('/home/user2/skills/x')).toBe('/home/user2/skills/x');
      expect(displayPath('/home/user')).toBe('~');
    } finally {
      if (real === undefined) delete process.env['HOME'];
      else process.env['HOME'] = real;
    }
  });
});

describe('readMcp offline declared servers', () => {
  const managed = (name: string, configured = true, state = 'failed') => ({ name, configured, status: { state } });

  it('keeps a declared-but-unregistered server as an unavailable row', () => {
    const degraded: string[] = [];
    const tools = {
      getAll: () => [{ name: 'mcp__yunxiao__tool_a', description: '' }],
    };
    const services = {
      get: (name: string) => {
        if (name === 'tools') return tools;
        if (name === 'mcpManager') return { list: () => [managed('mock-late'), managed('yunxiao', true, 'ready')], restart: () => Promise.resolve() };
        return undefined;
      },
    };
    const result = readMcp(
      services as never,
      degraded,
      new Set(),
      new Set(['mcp__mock-late__ping']),
      undefined,
      undefined,
      undefined,
      new Map([['mock-late', ['mcp__mock-late__ping', 'mcp__mock-late__echo']]]),
    );
    const offline = result.find((s) => s.server === 'mock-late');
    expect(offline).toMatchObject({
      enabled: false,
      unavailable: true,
      reconnectable: true,
      source: 'host',
    });
    expect(offline?.tools.map((t) => t.label)).toEqual(['ping', 'echo']);
    expect(offline?.tools.every((t) => t.enabled === false)).toBe(true);
    // The connected server keeps its own row and gains reconnectable too.
    const online = result.find((s) => s.server === 'yunxiao');
    expect(online).toMatchObject({ enabled: true, reconnectable: true });
    expect(online).not.toHaveProperty('unavailable');
  });

  it('falls back to per-tool stored names when no server roster was recorded', () => {
    const degraded: string[] = [];
    const tools = { getAll: () => [] };
    const services = {
      get: (name: string) => (name === 'tools' ? tools : name === 'mcpManager' ? { list: () => [managed('ghost')], restart: () => Promise.resolve() } : undefined),
    };
    const result = readMcp(services as never, degraded, new Set(), new Set(['mcp__ghost__b', 'mcp__ghost__a']));
    const offline = result.find((s) => s.server === 'ghost');
    expect(offline?.tools.map((t) => t.label)).toEqual(['a', 'b']);
  });

  it('omits the path when no home is known, and keeps it when DSH_HOME is set', () => {
    const degraded: string[] = [];
    const tools = { getAll: () => [] };
    const services = {
      get: (name: string) => (name === 'tools' ? tools : name === 'mcpManager' ? { list: () => [managed('bare')], restart: () => Promise.resolve() } : undefined),
    };
    const realDsh = process.env['DSH_HOME'];
    const realHome = process.env['HOME'];
    try {
      delete process.env['DSH_HOME'];
      delete process.env['HOME'];
      const withoutHome = readMcp(services as never, degraded, new Set(), new Set());
      expect(withoutHome.find((s) => s.server === 'bare')).not.toHaveProperty('path');
      process.env['DSH_HOME'] = '/dsh-home';
      const withHome = readMcp(services as never, degraded, new Set(), new Set());
      expect(withHome.find((s) => s.server === 'bare')?.path).toBe('/dsh-home');
    } finally {
      if (realDsh === undefined) delete process.env['DSH_HOME'];
      else process.env['DSH_HOME'] = realDsh;
      if (realHome === undefined) delete process.env['HOME'];
      else process.env['HOME'] = realHome;
    }
  });

  it('renders an empty roster row when nothing is stored for the server', () => {
    const degraded: string[] = [];
    const tools = { getAll: () => [] };
    const services = {
      get: (name: string) => (name === 'tools' ? tools : name === 'mcpManager' ? { list: () => [managed('bare')], restart: () => Promise.resolve() } : undefined),
    };
    const result = readMcp(services as never, degraded, new Set(), new Set());
    expect(result.find((s) => s.server === 'bare')).toMatchObject({ unavailable: true, tools: [] });
  });

  it('degrades instead of throwing when the manager read fails', () => {
    const degraded: string[] = [];
    const tools = { getAll: () => [] };
    const services = {
      get: (name: string) => (name === 'tools'
        ? tools
        : name === 'mcpManager' ? { list: () => { throw new Error('mid-reload'); }, restart: () => Promise.resolve() } : undefined),
    };
    expect(readMcp(services as never, degraded, new Set(), new Set())).toEqual([]);
    expect(degraded.some((note) => note.includes('tool read failed'))).toBe(true);
  });
});

describe('dshHome', () => {
  it('prefers DSH_HOME, falls back to HOME/.dsh, and survives with neither', () => {
    const realDsh = process.env['DSH_HOME'];
    const realHome = process.env['HOME'];
    try {
      process.env['DSH_HOME'] = '/dsh';
      expect(dshHome()).toBe('/dsh');
      delete process.env['DSH_HOME'];
      process.env['HOME'] = '/home';
      expect(dshHome()).toBe('/home/.dsh');
      delete process.env['HOME'];
      expect(dshHome()).toBeUndefined();
    } finally {
      if (realDsh === undefined) delete process.env['DSH_HOME'];
      else process.env['DSH_HOME'] = realDsh;
      if (realHome === undefined) delete process.env['HOME'];
      else process.env['HOME'] = realHome;
    }
  });
});

describe('buildPayload MCP source with preset', () => {
  it('resolves the preset name when agent has a composed preset', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [],
    };
    const tools = {
      getAll: (scope?: unknown) => scope === undefined ? [] : [{ name: 'mcp__local__read' }],
    };
    const agentPresets = {
      composedPreset: () => 'my-preset',
      list: () => [{ id: 'my-preset', trust: 'user' as const, path: '/tmp', name: 'My Preset' }],
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        if (name === 'agentPresets') return agentPresets;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    const local = payload.mcp.find((server) => server.server === 'local');
    expect(local).toMatchObject({ source: 'My Preset' });
    expect(local).not.toHaveProperty('path');
  });

  it('falls back to preset id when preset name is unavailable', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [],
    };
    const tools = {
      getAll: (scope?: unknown) => scope === undefined ? [] : [{ name: 'mcp__local__read' }],
    };
    const agentPresets = {
      composedPreset: () => 'my-preset',
      list: () => [],
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        if (name === 'agentPresets') return agentPresets;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    const server = payload.mcp.find((row) => row.server === 'local');
    expect(server?.source).toBe('my-preset');
    expect(server).not.toHaveProperty('path');
  });

  it('handles a failing preset list gracefully', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [],
    };
    const tools = {
      getAll: (scope?: unknown) => scope === undefined ? [] : [{ name: 'mcp__local__read' }],
    };
    const agentPresets = {
      composedPreset: () => 'my-preset',
      list: () => { throw new Error('boom'); },
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        if (name === 'agentPresets') return agentPresets;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    const server = payload.mcp.find((row) => row.server === 'local');
    expect(server?.source).toBe('my-preset');
    expect(server).not.toHaveProperty('path');
  });

  // dsh 0.1.7's roster rows carry no path and no trust. The session payload
  // must still resolve the preset NAME (labels keep working) while every
  // path-derived affordance — MCP row paths, preset skill grouping — simply
  // has nothing to show.
  it('reads a path-less 0.1.7 preset row without degrading the name', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [
        { name: 'custom-skill', description: '', source: 'custom', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/presets/mine/skills/custom-skill' }, invocation: { modelInvocable: true, userInvocable: true } },
      ],
    };
    const tools = {
      // Global schemas() knows nothing of `mine`; the agent-scoped view does —
      // a preset-scoped server, exactly what carries the preset's path.
      getAll: (scope?: unknown) => scope === undefined ? [] : [{ name: 'mcp__mine__tool' }],
    };
    const agentPresets = {
      composedPreset: () => 'mine',
      list: () => [{ id: 'mine', name: 'Mine' }],
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        if (name === 'agentPresets') return agentPresets;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    const server = payload.mcp.find((s) => s.server === 'mine');
    expect(server?.source).toBe('Mine');
    expect(server).not.toHaveProperty('path');
    // No preset dirs are known, so the custom skill cannot join a preset
    // group — it groups by its raw discovery root instead.
    expect(payload.skills.find((s) => s.name === 'custom-skill')?.group).toBe('path:/presets/mine/skills');
  });

  it('falls back to "unknown" when skill source or provider is not a string', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [
        { name: 'odd-skill', description: '', source: 42, provider: null, invocation: { modelInvocable: true, userInvocable: true } },
      ],
    };
    const tools = {
      getAll() { return []; },
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    expect(payload.skills[0]?.source).toBe('unknown');
    expect(payload.skills[0]?.provider).toBe('unknown');
  });

  it('carries the resourceBase directory path into the skill entry', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [
        { name: 'fs-skill', description: '', source: 'custom', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/skills/custom' }, invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'url-skill', description: '', source: 'runtime', provider: 'plugin', resourceBase: { kind: 'url', url: 'https://x' }, invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'empty-path', description: '', source: 'runtime', provider: 'plugin', resourceBase: { kind: 'directory', path: '' }, invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'no-base', description: '', source: 'runtime', provider: 'plugin', invocation: { modelInvocable: true, userInvocable: true } },
      ],
    };
    const tools = {
      getAll() { return []; },
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    expect(payload.skills.find((s) => s.name === 'fs-skill')?.path).toBe('/skills');
    expect(payload.skills.find((s) => s.name === 'url-skill')).not.toHaveProperty('path');
    expect(payload.skills.find((s) => s.name === 'empty-path')).not.toHaveProperty('path');
    expect(payload.skills.find((s) => s.name === 'no-base')).not.toHaveProperty('path');
  });

  it('carries the right-sidebar address of each skill instruction file', async () => {
    const agent = { ctx: {}, session: { header: { cwd: '/ws' } } };
    const agents = { get: () => agent };
    const skills = {
      list: () => [
        { name: 'in-workspace', description: '', source: 'project-dsh', provider: 'filesystem', path: '/ws/.dsh/skills/in-workspace/SKILL.md', invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'outside', description: '', source: 'user-dsh', provider: 'filesystem', path: '/home/u/.dsh/skills/outside/SKILL.md', invocation: { modelInvocable: true, userInvocable: true } },
        // A virtual skill: the runtime registered it in memory, so there is no
        // file to show and the row must carry no entry at all.
        { name: 'virtual', description: '', source: 'runtime', provider: 'plugin', invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'empty-file', description: '', source: 'runtime', provider: 'plugin', path: '', invocation: { modelInvocable: true, userInvocable: true } },
        // Switched off in this session by the panel itself, but still a skill
        // with a file on disk: the address must survive the switch, or closing a
        // skill would also take away the way to read it.
        { name: 'switched-off', description: '', source: 'user-dsh', provider: 'filesystem', path: '/home/u/.dsh/skills/switched-off/SKILL.md', invocation: { modelInvocable: true, userInvocable: true } },
      ],
    };
    const tools = {
      getAll() { return []; },
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', {
      ...EMPTY_STATE,
      // A key in this map is a skill the panel switched off in this session; the
      // value is the undo callback the session holds for it.
      skills: new Map([['switched-off', () => {}]]),
    });
    // The 0.3 host helper uses session-scoped absolute paths for both workspace
    // and user-level skill files, so changing the workspace doesn't retarget them.
    expect(payload.skills.find((s) => s.name === 'in-workspace')?.fileAddress)
      .toBe('dsh-resource://file/session/s1//ws/.dsh/skills/in-workspace/SKILL.md');
    expect(payload.skills.find((s) => s.name === 'outside')?.fileAddress)
      .toBe('dsh-resource://file/session/s1//home/u/.dsh/skills/outside/SKILL.md');
    expect(payload.skills.find((s) => s.name === 'virtual')).not.toHaveProperty('fileAddress');
    expect(payload.skills.find((s) => s.name === 'empty-file')).not.toHaveProperty('fileAddress');
    // Switching a skill off is a statement about loading it, not about reading
    // it: as long as the listing still reports the instruction file, the row
    // keeps its address. The shadow the switch registers is what has to keep
    // reporting it — pinned in tests/integration/switching.spec.ts.
    const off = payload.skills.find((s) => s.name === 'switched-off');
    expect(off?.enabled).toBe(false);
    expect(off?.fileAddress).toBe('dsh-resource://file/session/s1//home/u/.dsh/skills/switched-off/SKILL.md');
  });

  it('probes the canonical SKILL.md for provider skills that report no path', async () => {
    // The Host's bundled Office provider lists candidates with a private
    // `locator` and no `path`, so the panel builds the preview address from
    // the directory bundle's conventional SKILL.md — probed, not assumed.
    const dir = mkdtempSync(join(tmpdir(), 'capability-panel-catalog-'));
    try {
      const officeDir = join(dir, 'office-docx');
      mkdirSync(officeDir);
      writeFileSync(join(officeDir, 'SKILL.md'), '---\nname: office-docx\n---\n');
      const agent = { ctx: {} };
      const agents = { get: () => agent };
      const skills = {
        list: () => [
          { name: 'office-docx', description: '', source: 'bundled', provider: 'dsh-office', resourceBase: { kind: 'directory', path: officeDir }, invocation: { modelInvocable: true, userInvocable: true } },
          // Same shape but the directory names its file differently: the row
          // keeps no preview entry rather than a guessed wrong address.
          { name: 'odd-doc', description: '', source: 'bundled', provider: 'example-badge', resourceBase: { kind: 'directory', path: dir }, invocation: { modelInvocable: true, userInvocable: true } },
        ],
      };
      const tools = {
        getAll() { return []; },
      };
      const services = {
        get(name: string) {
          if (name === 'agents') return agents;
          if (name === 'skills') return skills;
          if (name === 'tools') return tools;
          return undefined;
        },
      };
      const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
      expect(payload.skills.find((s) => s.name === 'office-docx')?.fileAddress)
        .toBe(`dsh-resource://file/session/s1/${officeDir}/SKILL.md`);
      expect(payload.skills.find((s) => s.name === 'odd-doc')).not.toHaveProperty('fileAddress');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('groups custom skills by their discovery directory when presets carry no path', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [
        { name: 'preset-skill', description: '', source: 'custom', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/presets/cordis/skills/preset-skill' }, invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'preset-root', description: '', source: 'custom', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/presets/cordis/x' }, invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'plain-custom', description: '', source: 'custom', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/elsewhere/skills/plain-custom' }, invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'presetless-dir', description: '', source: 'user-dsh', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/presets/cordis/skills/presetless-dir' }, invocation: { modelInvocable: true, userInvocable: true } },
        // A runtime plugin may use source=custom and a directory resourceBase
        // solely so its bundled SKILL.md can be previewed. Even if installed
        // beneath a preset/profile directory, it is not a filesystem-discovered
        // preset skill and must remain outside that preset's group/count.
        { name: 'plugin-skill', description: '', source: 'custom', provider: 'example-actions', resourceBase: { kind: 'directory', path: '/presets/cordis/node_modules/example-actions/skills/example-actions-authoring' }, invocation: { modelInvocable: true, userInvocable: true } },
      ],
    };
    const tools = {
      getAll() { return []; },
    };
    const agentPresets = {
      composedPreset: () => 'cordis',
      list: () => [
        { id: 'cordis', trust: 'system' as const, path: '/presets/cordis', name: 'Cordis' },
        { id: 'no-path', trust: 'user' as const },
        { id: 'empty-path', trust: 'user' as const, path: '' },
        { id: 'no-name', trust: 'user' as const, path: '/presets/noname' },
      ],
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        if (name === 'agentPresets') return agentPresets;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    // DSH 0.4 roster rows carry no preset directory, so filesystem skills
    // group by their raw discovery root.
    expect(payload.skills.find((s) => s.name === 'preset-skill')?.group).toBe('path:/presets/cordis/skills');
    expect(payload.skills.find((s) => s.name === 'preset-root')?.group).toBe('path:/presets/cordis');
    // A custom dir outside every preset groups by its raw discovery root.
    expect(payload.skills.find((s) => s.name === 'plain-custom')?.group).toBe('path:/elsewhere/skills');
    // Only custom filesystem discoveries join a preset group; real user-dsh
    // and runtime plugin registrations group by their own directory instead —
    // never by the coarse runtime source, and never into the preset's count.
    expect(payload.skills.find((s) => s.name === 'presetless-dir')?.group).toBe('path:/presets/cordis/skills');
    expect(payload.skills.find((s) => s.name === 'plugin-skill')?.group).toBe('path:/presets/cordis/node_modules/example-actions/skills');
  });

  it('groups same-source skills from different directories by their discovery root', async () => {
    // The reported mis-grouping: the Host's bundled Office skills and a
    // plugin's packaged skill BOTH report source "bundled". Grouping by
    // source merged them into one bucket whose header showed whichever
    // directory came first — the Office skills read as living inside the
    // plugin's install tree.
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [
        { name: 'example-actions-authoring', description: '', source: 'bundled', provider: 'example-actions', resourceBase: { kind: 'directory', path: '/home/u/.dsh/profiles/desktop/node_modules/example-actions/skills/example-actions-authoring' }, invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'office-docx', description: '', source: 'bundled', provider: 'dsh-office', resourceBase: { kind: 'directory', path: '/app/runtime/office-skills/office-docx' }, invocation: { modelInvocable: true, userInvocable: true } },
        { name: 'office-pptx', description: '', source: 'bundled', provider: 'dsh-office', resourceBase: { kind: 'directory', path: '/app/runtime/office-skills/office-pptx' }, invocation: { modelInvocable: true, userInvocable: true } },
        // A virtual skill has no directory at all: it keeps plain source
        // grouping rather than inventing a root.
        { name: 'virtual', description: '', source: 'bundled', provider: 'dsh-office', invocation: { modelInvocable: true, userInvocable: true } },
      ],
    };
    const tools = {
      getAll() { return []; },
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    expect(payload.skills.find((s) => s.name === 'example-actions-authoring')?.group)
      .toBe('path:/home/u/.dsh/profiles/desktop/node_modules/example-actions/skills');
    expect(payload.skills.find((s) => s.name === 'office-docx')?.group).toBe('path:/app/runtime/office-skills');
    expect(payload.skills.find((s) => s.name === 'office-pptx')?.group).toBe('path:/app/runtime/office-skills');
    expect(payload.skills.find((s) => s.name === 'virtual')).not.toHaveProperty('group');
  });

  it('keeps the original provenance when a panel shadow lists before the original', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const skills = {
      list: () => [
        // The shadow the panel registered: wins the same-name listing but
        // carries no meaningful provenance of its own.
        { name: 'lark-base', description: '', source: 'custom', provider: 'capability-panel', invocation: { modelInvocable: false, userInvocable: true } },
        { name: 'lark-base', description: 'original', source: 'user-agents', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/agents/skills' }, path: '/agents/skills/lark-base/SKILL.md', invocation: { modelInvocable: true, userInvocable: true } },
        // Same swap, but the original carries no directory — nothing to copy.
        { name: 'lark-doc', description: '', source: 'custom', provider: 'capability-panel', invocation: { modelInvocable: false, userInvocable: true } },
        { name: 'lark-doc', description: 'original', source: 'user-agents', provider: 'filesystem', invocation: { modelInvocable: true, userInvocable: true } },
        // Same swap again, but the original sits under a preset's directory:
        // the preset group must follow the swap too.
        { name: 'preset-skill', description: '', source: 'custom', provider: 'capability-panel', invocation: { modelInvocable: false, userInvocable: true } },
        { name: 'preset-skill', description: 'original', source: 'custom', provider: 'filesystem', resourceBase: { kind: 'directory', path: '/presets/cordis/skills/preset-skill' }, invocation: { modelInvocable: true, userInvocable: true } },
      ],
    };
    const tools = {
      getAll() { return []; },
    };
    const agentPresets = {
      composedPreset: () => 'cordis',
      list: () => [{ id: 'cordis', trust: 'system' as const, path: '/presets/cordis', name: 'Cordis' }],
    };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'skills') return skills;
        if (name === 'tools') return tools;
        if (name === 'agentPresets') return agentPresets;
        return undefined;
      },
    };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE);
    const skill = payload.skills.find((s) => s.name === 'lark-base');
    expect(skill?.source).toBe('user-agents');
    expect(skill?.provider).toBe('filesystem');
    expect(skill?.path).toBe('/agents');
    // The instruction file's address follows the same swap: the shadow carries
    // no file of its own, so a merged row that dropped it would lose the entry.
    expect(skill?.fileAddress).toBe('dsh-resource://file/session/s1//agents/skills/lark-base/SKILL.md');
    expect(skill?.enabled).toBe(false);
    const noPath = payload.skills.find((s) => s.name === 'lark-doc');
    expect(noPath?.source).toBe('user-agents');
    expect(noPath).not.toHaveProperty('path');
    expect(noPath).not.toHaveProperty('fileAddress');
    const presetSkill = payload.skills.find((s) => s.name === 'preset-skill');
    expect(presetSkill?.source).toBe('custom');
    expect(presetSkill?.group).toBe('path:/presets/cordis/skills');
  });
});


describe('session payload CLI exposure', () => {
  it('carries CLI documentation exposed to the session preset from settings and plugins', async () => {
    const agent = { ctx: {} };
    const agents = { get: () => agent };
    const agentPresets = { composedPreset: () => 'alpha', list: () => Promise.resolve([{ id: 'alpha', name: 'Alpha' }]) };
    const services = {
      get(name: string) {
        if (name === 'agents') return agents;
        if (name === 'agentPresets') return agentPresets;
        return undefined;
      },
    };
    const settingsAccess = {
      scope: () => ({
        get: () => ({
          presets: {}, presetSkills: {}, sessions: {},
          cli: { revision: '0', entries: [{ id: 'one', name: 'local-cli', usage: 'Local usage', presetIds: ['alpha'] }] },
        }),
        replace: async () => {},
      }),
      serialize: async <T>(work: () => Promise<T>): Promise<T> => work(),
    };
    const pluginCli = { list: () => [{ packageName: '@acme/dsh-plugin', name: 'plugin-cli', usage: 'Plugin usage' }] };
    const payload = await buildPayload(services as never, 's1', EMPTY_STATE, {}, { settingsAccess, pluginCli });
    expect(payload.presetId).toBe('alpha');
    expect(payload.cli).toEqual([
      { name: 'local-cli', usage: 'Local usage', source: 'local' },
      { name: 'plugin-cli', usage: 'Plugin usage', source: 'plugin', packageName: '@acme/dsh-plugin' },
    ]);
  });

  it('returns no CLI exposure for a sessionless payload', async () => {
    const payload = await buildPayload({ get: () => undefined } as never, null, EMPTY_STATE);
    expect(payload.cli).toEqual([]);
    expect(payload).not.toHaveProperty('presetId');
  });
});
