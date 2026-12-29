import { describe, expect, it, vi } from 'vitest';
import { CLI_CONNECTORS_PATH, CLI_MAX_DOCUMENT_BYTES, CLI_MAX_USAGE, CLI_PATH, CLI_PLUGINS_PATH } from '../../src/cli-contract.js';
import { decodeCliDocument } from '../../src/cli-wire.js';
import { createCliRegistry, exposedCliDocumentation, readCliExposure, registerCliPrompt } from '../../src/host/cli.js';
import { createRouteHandler } from '../../src/host/route.js';
import { createToolkitSettingsAccess } from '../../src/host/settings-scope.js';
import type { PluginCliSource } from '../../src/host/plugin-cli.js';
import type { HostServices, ScopedSystemPrompt, ToolkitSettings } from '../../src/host/types.js';
import type { ToolkitSettingsAccess } from '../../src/host/settings-scope.js';

const cli = { revision: '0', entries: [{ id: 'one', name: 'Custom CLI', usage: '参数 {{literal}}', presetIds: ['alpha'] }] };

type AccountTitle = string | { en: string; zh?: string; 'zh-CN'?: string };
type AccountEntry = { key: string; packageName?: string; copy?: { title?: AccountTitle } };
type ConnectorAccountsMock = { watch(signal: AbortSignal): AsyncIterable<{ accounts: readonly AccountEntry[] }> };

function accountService(views: readonly { accounts: readonly AccountEntry[] }[], onSignal?: (signal: AbortSignal) => void): ConnectorAccountsMock {
  return {
    async *watch(signal: AbortSignal) {
      onSignal?.(signal);
      await Promise.resolve();
      for (const view of views) yield view;
    },
  };
}

function setup(routeSettings = true, initialCli?: ToolkitSettings['cli'], connectorAccounts?: ConnectorAccountsMock, pluginCli?: PluginCliSource) {
  let stored: ToolkitSettings = { presets: { alpha: ['read'] }, presetSkills: {}, sessions: {}, insightsEntry: false, ...(initialCli === undefined ? {} : { cli: initialCli }) };
  let writable = true;
  const replace = vi.fn((_entry: unknown, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>) => {
    stored = change(stored as unknown as Record<string, unknown>, {}) as unknown as ToolkitSettings;
    return Promise.resolve();
  });
  const configEditor = { edit: replace };
  const configRefs = {
    cli: { get: () => stored.cli },
    insightsEntry: { get: () => stored.insightsEntry },
    presets: { get: () => stored.presets },
    presetSkills: { get: () => stored.presetSkills },
    sessions: { get: () => stored.sessions },
  };
  const session = { id: 's' };
  const agent = { session, ctx: {} };
  let preset = 'alpha';
  const dispose = vi.fn();
  const prompt = { context: vi.fn((_entry: Parameters<ScopedSystemPrompt['context']>[0]) => dispose) };
  const agents = { get: (id: string) => id === session.id ? agent : undefined };
  const presets = { composedPreset: (scope: unknown) => scope === agent.ctx ? preset : undefined };
  const teardown: (() => void)[] = [];
  const services = {
    get(name: string) { return ({ configEditor: writable ? configEditor : undefined, systemPrompt: prompt, agents, agentPresets: presets, connectorAccounts } as Record<string, unknown>)[name]; },
    inject: (_names: string[], activate: () => void) => { activate(); },
    effect: (create: () => () => void) => { teardown.push(create()); },
    fiber: { entry: { options: { id: 'capability-panel' } } },
  } as unknown as HostServices;
  const access = createToolkitSettingsAccess(services, configRefs);
  const handler = createRouteHandler(services, {} as never, {} as never, {}, {} as never, {} as never, undefined, routeSettings ? access : undefined, pluginCli);

  async function call(method: string, chunks: (string | Buffer)[] = [], type = 'application/json', remoteAddress = '127.0.0.1', url = CLI_PATH) {
    const listeners = new Map<string, (value?: unknown) => void>();
    let status = 0;
    let headers: Record<string, string> = {};
    let text = '';
    const pending = handler({ method, url, headers: { host: '127.0.0.1', 'content-type': type }, on(event: string, fn: (value?: unknown) => void) { listeners.set(event, fn); } },
      { writeHead(code, nextHeaders) { status = code; headers = nextHeaders; }, end(value) { text = value ?? ''; } });
    chunks.forEach((chunk) => listeners.get('data')?.(chunk));
    listeners.get('end')?.();
    await pending;
    return { status, headers, text };
  }
  return { call, get stored() { return stored; }, set writable(value: boolean) { writable = value; }, set preset(value: string) { preset = value; }, replace, agent, session, prompt, teardown, dispose, access, services };
}

describe('CLI registry host', () => {
  it('lists every CLI connector from connectorAccounts, including third-party ones, and enriches known official command names', async () => {
    let watchedSignal: AbortSignal | undefined;
    const host = setup(true, undefined, accountService([{ accounts: [
      { key: 'mcp:notion', copy: { title: { en: 'Notion', zh: 'Notion' } } },
      { key: '@deepseek-ai/dsh-feishu', packageName: '@deepseek-ai/dsh-feishu', copy: { title: { en: 'Feishu', zh: '飞书' } } },
      { key: '@acme/dsh-jira-cli', packageName: '@acme/dsh-jira-cli', copy: { title: { en: 'Jira CLI', zh: 'Jira 命令行' } } },
      { key: '@acme/plain', packageName: '@acme/plain', copy: { title: 'Plain CLI' } },
      { key: '@acme/blank-string', packageName: '@acme/blank-string', copy: { title: '  ' } },
      { key: '@acme/cn', packageName: '@acme/cn', copy: { title: { en: 'Foo', 'zh-CN': '福' } } },
      { key: '@acme/no-title', packageName: '@acme/no-title' },
      { key: '@acme/same', packageName: '@acme/same', copy: { title: { en: 'Same' } } },
      { key: '@acme/blank', packageName: '@acme/blank', copy: { title: { en: ' ', zh: ' ' } } },
      { key: 'custom', packageName: '@acme/custom', copy: { title: 'Custom' } },
      { key: '@deepseek-ai/dsh-feishu', packageName: '@deepseek-ai/dsh-feishu', copy: { title: { en: 'Feishu updated', zh: '飞书' } } },
    ] }], (signal) => { watchedSignal = signal; }));
    const response = await host.call('GET', [], undefined, undefined, CLI_CONNECTORS_PATH);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const { connectors } = JSON.parse(response.text) as { connectors: { packageName: string; name: string; nameZh?: string; program?: string }[] };
    expect(connectors).toHaveLength(8);
    expect(connectors.find((item) => item.packageName === '@deepseek-ai/dsh-feishu')).toEqual({
      packageName: '@deepseek-ai/dsh-feishu', name: 'Feishu updated', nameZh: '飞书', program: 'lark-cli',
    });
    expect(connectors.find((item) => item.packageName === '@acme/dsh-jira-cli')).toEqual({
      packageName: '@acme/dsh-jira-cli', name: 'Jira CLI', nameZh: 'Jira 命令行',
    });
    expect(connectors.find((item) => item.packageName === '@acme/plain')).toEqual({ packageName: '@acme/plain', name: 'Plain CLI' });
    expect(connectors.find((item) => item.packageName === '@acme/blank-string')).toEqual({ packageName: '@acme/blank-string', name: '@acme/blank-string' });
    expect(connectors.find((item) => item.packageName === '@acme/cn')).toEqual({ packageName: '@acme/cn', name: 'Foo', nameZh: '福' });
    expect(connectors.find((item) => item.packageName === '@acme/no-title')).toEqual({ packageName: '@acme/no-title', name: '@acme/no-title' });
    expect(connectors.find((item) => item.packageName === '@acme/same')).toEqual({ packageName: '@acme/same', name: 'Same' });
    expect(connectors.find((item) => item.packageName === '@acme/blank')).toEqual({ packageName: '@acme/blank', name: '@acme/blank' });
    expect(connectors.some((item) => item.packageName === '@acme/custom' || item.packageName === 'mcp:notion')).toBe(false);
    expect(watchedSignal?.aborted).toBe(true);
  });

  it('returns no connectors when the registry is absent, empty, unreadable, or the method is wrong', async () => {
    expect(JSON.parse((await setup().call('GET', [], undefined, undefined, CLI_CONNECTORS_PATH)).text)).toEqual({ connectors: [] });
    const empty = setup(true, undefined, accountService([]));
    expect(JSON.parse((await empty.call('GET', [], undefined, undefined, CLI_CONNECTORS_PATH)).text)).toEqual({ connectors: [] });
    const broken = setup(true, undefined, { async *watch() { await Promise.resolve(); throw new Error('registry reloading'); } });
    expect(JSON.parse((await broken.call('GET', [], undefined, undefined, CLI_CONNECTORS_PATH)).text)).toEqual({ connectors: [] });
    expect((await setup(false).call('GET', [], undefined, undefined, CLI_CONNECTORS_PATH)).status).toBe(200);
    expect((await setup().call('POST', [JSON.stringify(cli)], undefined, undefined, CLI_CONNECTORS_PATH)).status).toBe(405);
  });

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

  it('rejects stale concurrent edits, invalid input and read-only writes', async () => {
    const host = setup();
    const body = [JSON.stringify(cli)];
    const statuses = (await Promise.all([host.call('PUT', body), host.call('PUT', body)])).map(({ status }) => status).sort();
    expect(statuses).toEqual([200, 409]);
    expect((await host.call('PUT', ['不'.repeat(CLI_MAX_DOCUMENT_BYTES / 2)])).status).toBe(413);
    expect((await host.call('PUT', ['{'])).status).toBe(400);
    expect((await host.call('PUT', ['{}'])).status).toBe(400);
    expect((await host.call('PUT', body, 'text/plain')).status).toBe(415);
    expect((await host.call('GET', [], 'application/json', '198.51.100.4')).status).toBe(200);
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

  it('lists plugin-provided CLIs read-only and rejects other methods', async () => {
    const plugin = { packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Query Jira issues.', presetIds: ['alpha'] };
    const host = setup(true, undefined, undefined, { list: () => [plugin] });
    const response = await host.call('GET', [], undefined, undefined, CLI_PLUGINS_PATH);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(response.text)).toEqual({ entries: [plugin] });
    const post = await host.call('POST', ['{}'], undefined, undefined, CLI_PLUGINS_PATH);
    expect(post.status).toBe(405);
    expect(JSON.parse(post.text)).toEqual({ error: 'method not allowed' });
    expect(JSON.parse((await setup().call('GET', [], undefined, undefined, CLI_PLUGINS_PATH)).text)).toEqual({ entries: [] });
  });

  it('adds plugin CLI documentation to prompts for matching presets and lets local entries win', () => {
    const host = setup(true, { revision: '0', entries: [{ id: 'local', name: 'shared-cli', usage: 'Local shared usage', presetIds: ['alpha'] }] });
    const pluginCli: PluginCliSource = {
      list: () => [
        { packageName: '@acme/dsh-jira', name: 'shared-cli', usage: 'Plugin shared usage', presetIds: ['alpha'] },
        { packageName: '@acme/dsh-jira', name: 'all-cli', usage: 'All presets usage' },
        { packageName: '@acme/dsh-jira', name: 'alpha-cli', usage: 'Alpha usage', presetIds: ['alpha'] },
        { packageName: '@acme/dsh-jira', name: 'beta-cli', usage: 'Beta usage', presetIds: ['beta'] },
      ],
    };
    registerCliPrompt(host.services, host.access, pluginCli);
    const entry = host.prompt.context.mock.calls[0]![0];
    const alpha = entry.text({ scope: host.agent, session: host.session });
    expect(alpha).toContain('Local shared usage');
    expect(alpha).toContain('All presets usage');
    expect(alpha).toContain('Alpha usage');
    expect(alpha).not.toContain('Plugin shared usage');
    expect(alpha).not.toContain('Beta usage');
    host.preset = 'beta';
    const beta = entry.text({ scope: host.agent, session: host.session });
    expect(beta).toContain('All presets usage');
    expect(beta).toContain('Beta usage');
    expect(beta).not.toContain('Local shared usage');
    expect(beta).not.toContain('Plugin shared usage');
    expect(beta).not.toContain('Alpha usage');
  });

  it('degrades when services are unavailable or settings throw', async () => {
    expect((await setup(false).call('GET')).status).toBe(503);
    const host0 = setup();
    const noConfig = createToolkitSettingsAccess(host0.services, undefined);
    const registry = createCliRegistry(host0.services, noConfig);
    expect(() => registry.read()).toThrow('CLI registry settings unavailable');
    await expect(registry.write(cli)).rejects.toMatchObject({ status: 503 });
    registerCliPrompt(host0.services, noConfig);
    expect(host0.prompt.context.mock.calls[0]![0].text({ scope: host0.agent, session: host0.session })).toBe('');
    const bare = setup();
    registerCliPrompt(bare.services, bare.access, { list: () => [{ packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Jira usage' }] });
    expect(bare.prompt.context.mock.calls[0]![0].text({ scope: bare.agent, session: bare.session })).toContain('Jira usage');
    const host = setup();
    const get = host.services.get.bind(host.services);
    const override = (absent: string) => vi.spyOn(host.services, 'get').mockImplementation((name) => name === absent ? undefined : get(name));
    const configEditor = override('configEditor');
    expect((await host.call('PUT', [JSON.stringify(cli)])).status).toBe(403);
    configEditor.mockRestore();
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


describe('CLI exposure resolution', () => {
  const localEntries = [
    { id: 'one', name: 'local-one', usage: 'Local usage', presetIds: ['alpha'] },
    { id: 'two', name: 'local-two', usage: 'Local other usage', presetIds: ['beta'] },
  ];
  const pluginCli: PluginCliSource = {
    list: () => [
      { packageName: '@acme/a', name: 'local-one', usage: 'Plugin shadow' },
      { packageName: '@acme/a', name: 'all-cli', usage: 'All usage' },
      { packageName: '@acme/a', name: 'beta-cli', usage: 'Beta usage', presetIds: ['beta'] },
      { packageName: '@acme/a', name: 'alpha-cli', usage: 'Alpha usage', presetIds: ['alpha'] },
    ],
  };

  it('resolves local and plugin entries for a preset with local-shadow and preset filters', () => {
    expect(exposedCliDocumentation([], undefined, undefined)).toEqual([]);
    expect(exposedCliDocumentation(localEntries, pluginCli, 'alpha')).toEqual([
      { name: 'local-one', usage: 'Local usage', source: 'local' },
      { name: 'all-cli', usage: 'All usage', source: 'plugin', packageName: '@acme/a' },
      { name: 'alpha-cli', usage: 'Alpha usage', source: 'plugin', packageName: '@acme/a' },
    ]);
    expect(exposedCliDocumentation(localEntries, pluginCli, 'beta')).toEqual([
      { name: 'local-two', usage: 'Local other usage', source: 'local' },
      { name: 'all-cli', usage: 'All usage', source: 'plugin', packageName: '@acme/a' },
      { name: 'beta-cli', usage: 'Beta usage', source: 'plugin', packageName: '@acme/a' },
    ]);
  });

  it('reads exposure from live settings and degrades when settings are absent or throwing', () => {
    const serialize = async <T>(work: () => Promise<T>): Promise<T> => work();
    expect(readCliExposure(undefined, pluginCli, undefined, [])).toEqual([]);
    expect(readCliExposure(undefined, pluginCli, 'alpha', [])).toEqual([
      { name: 'local-one', usage: 'Plugin shadow', source: 'plugin', packageName: '@acme/a' },
      { name: 'all-cli', usage: 'All usage', source: 'plugin', packageName: '@acme/a' },
      { name: 'alpha-cli', usage: 'Alpha usage', source: 'plugin', packageName: '@acme/a' },
    ]);
    const noScope: ToolkitSettingsAccess = { scope: () => undefined, serialize };
    expect(readCliExposure(noScope, undefined, 'alpha', [])).toEqual([]);
    const noCli: ToolkitSettingsAccess = {
      scope: () => ({
        get: () => ({ presets: {}, presetSkills: {}, sessions: {} }),
        replace: async () => {},
      }),
      serialize,
    };
    expect(readCliExposure(noCli, pluginCli, 'alpha', [])).toHaveLength(3);
    const withCli: ToolkitSettingsAccess = {
      scope: () => ({
        get: () => ({ presets: {}, presetSkills: {}, sessions: {}, cli: { revision: '0', entries: localEntries } }),
        replace: async () => {},
      }),
      serialize,
    };
    expect(readCliExposure(withCli, undefined, 'alpha', [])).toEqual([
      { name: 'local-one', usage: 'Local usage', source: 'local' },
    ]);
    const degraded: string[] = [];
    const failError: ToolkitSettingsAccess = { scope: () => { throw new Error('boom'); }, serialize };
    expect(readCliExposure(failError, pluginCli, 'alpha', degraded)).toEqual([]);
    expect(degraded[0]).toContain('boom');
    const failString: ToolkitSettingsAccess = { scope: () => { throw 'nope'; }, serialize };
    expect(readCliExposure(failString, pluginCli, 'alpha', degraded)).toEqual([]);
    expect(degraded[1]).toContain('nope');
  });
});
