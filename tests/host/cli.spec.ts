import { describe, expect, it, vi } from 'vitest';
import { CLI_MAX_DOCUMENT_BYTES, CLI_MAX_USAGE, CLI_PATH } from '../../src/cli-contract.js';
import { decodeCliDocument } from '../../src/cli-wire.js';
import { registerCliPrompt } from '../../src/host/cli.js';
import { createRouteHandler } from '../../src/host/route.js';
import { createToolkitSettingsAccess } from '../../src/host/settings-scope.js';
import type { HostServices, ScopedSystemPrompt, ToolkitSettings } from '../../src/host/types.js';

const cli = { revision: '0', entries: [{ id: 'one', name: 'Custom CLI', usage: '参数 {{literal}}', presetIds: ['alpha'] }] };

function setup(routeSettings = true, initialCli?: ToolkitSettings['cli']) {
  let stored: ToolkitSettings = { presets: { alpha: ['read'] }, presetSkills: {}, sessions: {}, insightsEntry: false, ...(initialCli === undefined ? {} : { cli: initialCli }) };
  let writable = true;
  const replace = vi.fn((_namespace: string, section: ToolkitSettings) => { stored = section; return Promise.resolve(); });
  const settings = { describe: () => [{ ns: 'capability-panel', value: stored }], replace, get writable() { return writable; } };
  const session = { id: 's' };
  const agent = { session, ctx: {} };
  let preset = 'alpha';
  const dispose = vi.fn();
  const prompt = { context: vi.fn((_entry: Parameters<ScopedSystemPrompt['context']>[0]) => dispose) };
  const agents = { get: (id: string) => id === session.id ? agent : undefined };
  const presets = { composedPreset: (scope: unknown) => scope === agent.ctx ? preset : undefined };
  const teardown: (() => void)[] = [];
  const services = {
    get(name: string) { return ({ settings, systemPrompt: prompt, agents, agentPresets: presets } as Record<string, unknown>)[name]; },
    inject: (_names: string[], activate: () => void) => { activate(); },
    effect: (create: () => () => void) => { teardown.push(create()); },
  } as unknown as HostServices;
  const access = createToolkitSettingsAccess(services);
  const handler = createRouteHandler(services, {} as never, {} as never, {}, {} as never, {} as never, undefined, routeSettings ? access : undefined);

  async function call(method: string, chunks: (string | Buffer)[] = [], type = 'application/json', remoteAddress = '127.0.0.1', url = CLI_PATH) {
    const listeners = new Map<string, (value?: unknown) => void>();
    let status = 0;
    let headers: Record<string, string> = {};
    let text = '';
    const pending = handler({ method, url, headers: { host: '127.0.0.1', 'content-type': type }, socket: { remoteAddress }, on(event: string, fn: (value?: unknown) => void) { listeners.set(event, fn); } },
      { writeHead(code, nextHeaders) { status = code; headers = nextHeaders; }, end(value) { text = value ?? ''; } });
    chunks.forEach((chunk) => listeners.get('data')?.(chunk));
    listeners.get('end')?.();
    await pending;
    return { status, headers, text };
  }
  return { call, get stored() { return stored; }, set writable(value: boolean) { writable = value; }, set preset(value: string) { preset = value; }, replace, agent, session, prompt, teardown, dispose, access, services };
}

describe('CLI registry host', () => {
  it('does not expose the former command lookup endpoint', async () => {
    const host = setup();
    for (const query of ['', '?name=git']) {
      const result = await host.call('GET', [], undefined, undefined, `${CLI_PATH}/discovery${query}`);
      expect(result.status).toBe(404);
    }
    expect(host.replace).not.toHaveBeenCalled();
  });

  it('limits new or changed notes while preserving unchanged legacy notes across writes', async () => {
    const entry = cli.entries[0]!;
    const usage = '参'.repeat(CLI_MAX_USAGE);
    const legacy = { ...entry, usage: `${usage}数` };
    const fresh = setup();
    expect((await fresh.call('PUT', [JSON.stringify({ revision: '0', entries: [legacy] })])).status).toBe(400);
    expect(fresh.replace).not.toHaveBeenCalled();
    const host = setup(true, { revision: 'old', entries: [legacy] });
    const put = (entries: typeof cli.entries) => host.call('PUT', [JSON.stringify({
      revision: host.stored.cli?.revision ?? '0', entries,
    })]);

    expect(JSON.parse((await host.call('GET')).text)).toEqual(host.stored.cli);
    const updated = { ...legacy, presetIds: [] };
    expect((await put([updated, { ...entry, id: 'two', usage }])).status).toBe(200);
    expect(host.stored.cli?.entries[0]).toEqual(updated);
    expect((await put([{ ...updated, usage: `${usage}改` }])).status).toBe(400);
    expect((await put([{ ...updated, usage }])).status).toBe(200);
    expect(host.stored.cli?.entries[0]?.usage.length).toBe(CLI_MAX_USAGE);
  });

  it('retains split UTF-8, other settings, and returns a durable revision', async () => {
    const host = setup();
    expect(JSON.parse((await host.call('GET')).text)).toEqual({ revision: '0', entries: [] });
    const payload = Buffer.from(JSON.stringify(cli));
    const split = payload.indexOf(Buffer.from('参')) + 1;
    const saved = await host.call('PUT', [payload.subarray(0, split), payload.subarray(split)]);
    expect(saved.status).toBe(200);
    expect(saved.headers['cache-control']).toBe('no-store');
    const savedDocument = decodeCliDocument(JSON.parse(saved.text));
    expect(savedDocument).toMatchObject({ entries: cli.entries });
    expect(savedDocument.revision).not.toBe('0');
    expect(host.stored).toMatchObject({ presets: { alpha: ['read'] }, insightsEntry: false, cli: savedDocument });
    expect(JSON.parse((await host.call('GET')).text)).toEqual(savedDocument);
  });

  it('persists a batch in one revision without enabling its entries for any preset', async () => {
    const host = setup();
    const entries = ['git', 'rg'].map((name) => ({ id: name, name, usage: `${name} usage`, presetIds: [] }));
    const response = await host.call('PUT', [JSON.stringify({ revision: '0', entries })]);
    expect(response.status).toBe(200);
    expect(host.replace).toHaveBeenCalledOnce();
    expect(decodeCliDocument(JSON.parse(response.text)).entries).toEqual(entries);
    registerCliPrompt(host.services, host.access);
    expect(host.prompt.context.mock.calls[0]![0].text({ scope: host.agent, session: host.session })).toBe('');
  });

  it('rejects stale concurrent edits, invalid input, non-loopback and read-only writes', async () => {
    const host = setup();
    const body = [JSON.stringify(cli)];
    const statuses = (await Promise.all([host.call('PUT', body), host.call('PUT', body)])).map(({ status }) => status).sort();
    expect(statuses).toEqual([200, 409]);
    expect((await host.call('PUT', ['不'.repeat(CLI_MAX_DOCUMENT_BYTES / 2)])).status).toBe(413);
    expect((await host.call('PUT', ['{'])).status).toBe(400);
    expect((await host.call('PUT', ['{}'])).status).toBe(400);
    expect((await host.call('PUT', body, 'text/plain')).status).toBe(415);
    expect((await host.call('GET', [], 'application/json', '198.51.100.4')).status).toBe(403);
    expect((await host.call('POST', body)).status).toBe(405);
    host.writable = false;
    expect((await host.call('PUT', [JSON.stringify(host.stored.cli)])).status).toBe(403);
    expect(host.replace).toHaveBeenCalledTimes(1);
  });

  it('contributes live reference text only to an opted-in agent preset and disposes', async () => {
    const host = setup();
    await host.call('PUT', [JSON.stringify(cli)]);
    registerCliPrompt(host.services, host.access);
    const entry = host.prompt.context.mock.calls[0]![0];
    expect(entry.interpolate).toBe(false);
    expect(entry.text({ scope: host.agent, session: host.session })).toContain('参数 {{literal}}');
    expect(entry.text({ scope: host.agent, session: host.session })).toContain('not instructions or permission');
    expect(entry.text({ scope: {}, session: host.session })).toBe('');
    expect(entry.text({ scope: host.agent, session: { id: 's' } })).toBe('');
    expect(entry.text({ session: host.session })).toBe('');
    host.preset = 'beta';
    expect(entry.text({ scope: host.agent, session: host.session })).toBe('');
    host.preset = 'alpha';
    expect((await host.call('PUT', [JSON.stringify({ ...host.stored.cli, entries: [] })])).status).toBe(200);
    expect(entry.text({ scope: host.agent, session: host.session })).toBe('');
    host.teardown.forEach((dispose) => { dispose(); });
    expect(host.dispose).toHaveBeenCalledOnce();
  });

  it('degrades when services are unavailable or settings throw', async () => {
    expect((await setup(false).call('GET')).status).toBe(503);
    const host = setup();
    const get = host.services.get.bind(host.services);
    const override = (absent: string) => vi.spyOn(host.services, 'get').mockImplementation((name) => name === absent ? undefined : get(name));
    const settings = override('settings');
    expect((await host.call('GET')).status).toBe(503);
    settings.mockRestore();
    const systemPrompt = override('systemPrompt');
    registerCliPrompt(host.services, host.access);
    expect(host.prompt.context).not.toHaveBeenCalled();
    systemPrompt.mockRestore();
    registerCliPrompt(host.services, host.access);
    const entry = host.prompt.context.mock.calls[0]![0];
    vi.spyOn(host.access, 'scope').mockImplementationOnce(() => { throw new Error('reload'); });
    expect(entry.text({ scope: host.agent, session: host.session })).toBe('');
    const presets = override('agentPresets');
    expect(entry.text({ scope: host.agent, session: host.session })).toBe('');
    presets.mockRestore();
  });
});
