import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRouteHandler } from '../../src/host/route.js';

interface FixtureOptions {
  skillsList?: unknown[];
  skillsListThrows?: boolean;
  noSkillsService?: boolean;
  noAgentsService?: boolean;
  agent?: unknown;
  agentPresetsList?: unknown[] | undefined;
  agentPresetsListThrows?: boolean;
  noAgentPresetsService?: boolean;
  desktopFiles?: unknown;
  mcpManager?: unknown;
}

const openDesktop = vi.fn((_request: { path?: unknown }, _signal?: AbortSignal) => Promise.resolve(undefined));

function fixture(options: FixtureOptions = {}) {
  openDesktop.mockReset();
  openDesktop.mockResolvedValue(undefined);
  const skills = {
    list: () => options.skillsListThrows === true
      ? Promise.reject(new Error('skills gone'))
      : Promise.resolve(options.skillsList ?? []),
  };
  const agentPresets = {
    list: () => options.agentPresetsListThrows === true
      ? Promise.reject(new Error('presets gone'))
      : Promise.resolve(options.agentPresetsList ?? []),
  };
  const services = {
    get(name: string): unknown {
      if (name === 'skills') return options.noSkillsService === true ? undefined : skills;
      if (name === 'agents') return options.noAgentsService === true ? undefined : { get: () => options.agent };
      if (name === 'agentPresets') return options.noAgentPresetsService === true ? undefined : agentPresets;
      if (name === 'desktopFiles') return 'desktopFiles' in options
        ? options.desktopFiles
        : { canOpen: () => true, open: openDesktop };
      if (name === 'mcpManager') return options.mcpManager;
      return undefined;
    },
  };
  const payload = { presets: [], writable: true };
  const handler = createRouteHandler(
    services as never,
    { states: new Map(), state: () => undefined, set: () => Promise.resolve(), seed: () => Promise.resolve(), restore: () => Promise.resolve(), reseed: () => Promise.resolve(), remask: () => Promise.resolve() },
    { blocked: {}, read: () => Promise.resolve({ blocked: {}, records: [], warnings: [] }) } as never,
    {},
    { list: () => Promise.resolve(payload), set: () => Promise.resolve(payload), setServer: () => Promise.resolve(payload), setSkill: () => Promise.resolve(payload), defaultsFor: () => undefined },
    { overridesFor: () => undefined, record: () => Promise.resolve() },
  );
  return { handler };
}

async function call(fx: ReturnType<typeof fixture>, body?: unknown, method = 'POST', contentType = 'application/json', url = '/api/capability-panel/open-folder') {
  const listeners = new Map<string, ((value?: unknown) => void)[]>();
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:3080', 'content-type': contentType },
    on(event: string, listener: (value?: unknown) => void) {
      const bucket = listeners.get(event) ?? [];
      bucket.push(listener);
      listeners.set(event, bucket);
      return req;
    },
  };
  let status = 0;
  let text = '';
  const pending = fx.handler(req, {
    writeHead(code: number) { status = code; },
    end(chunk?: string) { text = chunk ?? ''; },
  });
  if (body !== undefined) for (const listener of listeners.get('data') ?? []) listener(JSON.stringify(body));
  for (const listener of listeners.get('end') ?? []) listener();
  await pending;
  return { status, text, json: () => JSON.parse(text) as Record<string, unknown> };
}

function openedPath(): unknown {
  const call = openDesktop.mock.calls.at(-1);
  return call?.[0]?.path;
}

describe('open-folder route', () => {
  beforeEach(() => {
    vi.stubEnv('DSH_HOME', '/dsh-home');
    vi.stubEnv('HOME', '/home');
    vi.stubEnv('DSH_AGENTS_HOME', '/agents-home');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rejects bad method, content type, body, and source input', async () => {
    expect((await call(fixture(), undefined, 'GET')).status).toBe(405);
    expect((await call(fixture(), { source: 'user-dsh' }, 'POST', 'text/plain')).status).toBe(415);
    expect((await call(fixture(), null)).status).toBe(400);
    expect((await call(fixture(), 'hello')).status).toBe(400);
    const missing = await call(fixture(), { sessionId: 's1' });
    expect(missing.status).toBe(400);
    expect(missing.json()).toEqual({ error: 'source is required' });
    expect((await call(fixture(), { source: '' })).status).toBe(400);
  });

  it('opens a source matched in the live listing', async () => {
    const fx = fixture({
      agent: { session: { header: { cwd: '/ws' } } },
      skillsList: [
        { name: 'other', source: 'user-agents', resourceBase: { kind: 'directory', path: '/wrong' } },
        { name: 'mine', source: 'custom', resourceBase: { kind: 'directory', path: '/skills/custom' } },
      ],
    });
    const result = await call(fx, { sessionId: 's1', source: 'custom' });
    expect(result.status).toBe(200);
    expect(result.json()).toEqual({ ok: true });
    expect(openedPath()).toBe('/skills');
  });

  it('falls back to the source group root and skips invalid listing entries', async () => {
    const fx = fixture({
      agent: { session: { header: { cwd: '/ws' } } },
      skillsList: [
        { name: 'a', source: 'user-dsh', resourceBase: null },
        { name: 'b', source: 'user-dsh', resourceBase: '/opaque' },
        { name: 'c', source: 'user-dsh', resourceBase: { kind: 'url', url: 'https://x' } },
        { name: 'd', source: 'user-dsh', resourceBase: { kind: 'directory', path: 42 } },
        { name: 'e', source: 'user-dsh', resourceBase: { kind: 'directory', path: '' } },
      ],
    });
    const result = await call(fx, { sessionId: 's1', source: 'user-dsh' });
    expect(result.status).toBe(200);
    expect(openedPath()).toBe('/dsh-home/skills');
  });

  it('lists without a cwd when the agent has no session', async () => {
    const fx = fixture({
      agent: {},
      skillsList: [{ name: 'a', source: 'custom', resourceBase: { kind: 'directory', path: '/skills/custom' } }],
    });
    expect((await call(fx, { sessionId: 's1', source: 'custom' })).status).toBe(200);
    expect(openedPath()).toBe('/skills');
  });

  it('handles missing skills/agents services and listing errors', async () => {
    for (const fx of [
      fixture({ noSkillsService: true, agent: {} }),
      fixture({ agent: undefined }),
      fixture({ noAgentsService: true }),
      fixture({ skillsListThrows: true, agent: {} }),
    ]) {
      const result = await call(fx, { sessionId: 's1', source: 'user-dsh' });
      expect(result.status).toBe(200);
      expect(openedPath()).toBe('/dsh-home/skills');
    }
  });

  it('opens a validated path: group and rejects unlisted or unavailable groups', async () => {
    const listed = fixture({
      agent: { session: { header: { cwd: '/ws' } } },
      skillsList: [
        { name: 'a', source: 'bundled', resourceBase: { kind: 'directory', path: '/plugin/skills/a' } },
        { name: 'b', source: 'bundled', resourceBase: { kind: 'directory', path: '/app/office-skills/b' } },
      ],
    });
    const ok = await call(listed, { sessionId: 's1', source: 'path:/app/office-skills' });
    expect(ok.status).toBe(200);
    expect(openedPath()).toBe('/app/office-skills');

    const unlisted = fixture({
      agent: { session: { header: { cwd: '/ws' } } },
      skillsList: [{ name: 'a', source: 'bundled', resourceBase: { kind: 'directory', path: '/plugin/skills/a' } }],
    });
    expect((await call(unlisted, { sessionId: 's1', source: 'path:/etc' })).status).toBe(404);
    const privatePath = await call(unlisted, { sessionId: 's1', source: 'path:/Users/alice/secret' });
    expect(privatePath.status).toBe(404);
    expect(privatePath.json()).toEqual({ error: 'cannot open folder for source "path:~/secret"' });

    const invalidEntries = fixture({
      agent: {},
      skillsList: [
        { name: 'a', source: 'bundled', resourceBase: null },
        { name: 'b', source: 'bundled', resourceBase: '/opaque' },
        { name: 'c', source: 'bundled', resourceBase: { kind: 'url', url: 'https://x' } },
        { name: 'd', source: 'bundled', resourceBase: { kind: 'directory', path: 42 } },
        { name: 'e', source: 'bundled', resourceBase: { kind: 'directory', path: '' } },
        { name: 'f', source: 'bundled', resourceBase: { kind: 'directory', path: '/elsewhere/f' } },
        { name: 'g', source: 'bundled', resourceBase: { kind: 'directory', path: '/app/office-skills/g' } },
      ],
    });
    expect((await call(invalidEntries, { sessionId: 's1', source: 'path:/app/office-skills' })).status).toBe(200);

    const noSession = fixture({
      skillsList: [{ name: 'a', source: 'bundled', resourceBase: { kind: 'directory', path: '/app/office-skills/a' } }],
    });
    expect((await call(noSession, { source: 'path:/app/office-skills' })).status).toBe(200);

    const throwing = fixture({ skillsListThrows: true, agent: {} });
    expect((await call(throwing, { sessionId: 's1', source: 'path:/x' })).status).toBe(404);
    expect((await call(fixture({ noSkillsService: true }), { source: 'path:/x' })).status).toBe(404);

    const collide = fixture({
      agent: {},
      skillsList: [{ name: 'x', source: 'path:/skills', resourceBase: { kind: 'directory', path: '/skills/x' } }],
    });
    expect((await call(collide, { sessionId: 's1', source: 'path:/skills' })).status).toBe(200);
  });

  it('resolves global source directories and missing homes', async () => {
    expect((await call(fixture(), { source: 'user-dsh' })).status).toBe(200);
    expect(openedPath()).toBe('/dsh-home/skills');

    vi.stubEnv('DSH_HOME', undefined);
    await call(fixture(), { source: 'user-dsh' });
    expect(openedPath()).toBe('/home/.dsh/skills');

    vi.stubEnv('HOME', undefined);
    expect((await call(fixture(), { source: 'user-dsh' })).status).toBe(404);
  });

  it('resolves agents home sources', async () => {
    await call(fixture(), { source: 'user-agents' });
    expect(openedPath()).toBe('/agents-home/skills');
    vi.stubEnv('DSH_AGENTS_HOME', undefined);
    await call(fixture(), { source: 'user-agents' });
    expect(openedPath()).toBe('/home/.agents/skills');
  });

  it('resolves project sources from cwd or falls back to process cwd', async () => {
    const fx = fixture({ agent: { session: { header: { cwd: '/ws' } } } });
    await call(fx, { sessionId: 's1', source: 'project-dsh' });
    expect(openedPath()).toBe('/ws/.dsh/skills');
    await call(fx, { sessionId: 's1', source: 'project-agents' });
    expect(openedPath()).toBe('/ws/.agents/skills');

    await call(fixture(), { source: 'project-dsh' });
    expect(openedPath()).toBe(`${process.cwd()}/.dsh/skills`);

    expect((await call(fixture({ agent: undefined }), { sessionId: 's1', source: 'project-dsh' })).status).toBe(404);
    expect((await call(fixture({ agent: {} }), { sessionId: 's1', source: 'project-dsh' })).status).toBe(404);
  });

  it('resolves host source directories and missing home', async () => {
    await call(fixture(), { source: 'host' });
    expect(openedPath()).toBe('/dsh-home');
    vi.stubEnv('DSH_HOME', undefined);
    await call(fixture(), { source: 'host' });
    expect(openedPath()).toBe('/home/.dsh');
    vi.stubEnv('HOME', undefined);
    expect((await call(fixture(), { source: 'host' })).status).toBe(404);
  });

  it('cannot resolve preset directories on DSH 0.4 (roster rows carry no path)', async () => {
    for (const fx of [
      fixture({ agentPresetsList: [{ id: 'x', name: 'my-preset' }] }),
      fixture({ noAgentPresetsService: true }),
      fixture({ agentPresetsListThrows: true }),
    ]) {
      expect((await call(fx, { source: 'my-preset' })).status).toBe(404);
    }
    expect((await call(fixture({ agentPresetsListThrows: true }), { source: 'bundled' })).status).toBe(404);
    expect((await call(fixture({ agentPresetsListThrows: true }), { source: 'runtime' })).status).toBe(404);
  });

  it('uses desktopFiles and maps unsupported or failure to errors', async () => {
    const open = vi.fn(() => Promise.resolve(undefined));
    const result = await call(fixture({ desktopFiles: { canOpen: () => true, open } }), { source: 'user-dsh' });
    expect(result.status).toBe(200);
    expect(open).toHaveBeenCalledWith({ path: '/dsh-home/skills' }, expect.any(AbortSignal));

    const unsupported = await call(fixture({ desktopFiles: { canOpen: () => false, open } }), { source: 'user-dsh' });
    expect(unsupported.status).toBe(503);
    expect(unsupported.json()).toEqual({ error: 'this deployment cannot open folders on a desktop' });

    const missing = await call(fixture({ desktopFiles: undefined }), { source: 'user-dsh' });
    expect(missing.status).toBe(503);

    const partial = await call(fixture({ desktopFiles: { canOpen: () => true } }), { source: 'user-dsh' });
    expect(partial.status).toBe(503);

    const rejecting = vi.fn(() => Promise.reject(new Error('Path has no verified Host path')));
    const failed = await call(fixture({ desktopFiles: { canOpen: () => true, open: rejecting } }), { source: 'user-dsh' });
    expect(failed.status).toBe(500);
    expect(failed.json()).toEqual({ error: 'failed to open folder: Path has no verified Host path' });
  });

  it('restarts a configured MCP server over POST /reconnect via mcpManager', async () => {
    const restart = vi.fn(() => Promise.resolve());
    const mcpManager = {
      list: () => [{ name: 'mock-late', configured: true, status: { state: 'ready' } }],
      restart,
    };
    const fx = fixture({ mcpManager });
    const result = await call(fx, { server: 'mock-late' }, 'POST', 'application/json', '/api/capability-panel/reconnect');
    expect(result.status).toBe(200);
    expect(result.json()).toEqual({ ok: true, server: 'mock-late' });
    expect(restart).toHaveBeenCalledWith('mock-late');
  });

  it('maps reconnect failures: bad input, missing/unknown/disabled manager entries', async () => {
    const url = '/api/capability-panel/reconnect';
    const fx = fixture({
      mcpManager: {
        list: () => [
          { name: 'off', configured: true, status: { state: 'disabled' } },
          { name: 'temp', configured: false, status: { state: 'ready' } },
        ],
        restart: () => Promise.resolve(),
      },
    });
    expect((await call(fx, { server: 'ghost' }, 'POST', 'application/json', url)).status).toBe(404);
    expect((await call(fx, { server: 'off' }, 'POST', 'application/json', url)).status).toBe(409);
    expect((await call(fx, {}, 'POST', 'application/json', url)).status).toBe(400);
    expect((await call(fx, null, 'POST', 'application/json', url)).status).toBe(400);
    expect((await call(fx, undefined, 'GET', 'application/json', url)).status).toBe(405);
    expect((await call(fx, { server: 'off' }, 'POST', 'text/plain', url)).status).toBe(415);
    expect((await call(fixture(), { server: 'x' }, 'POST', 'application/json', url)).status).toBe(503);
  });
});