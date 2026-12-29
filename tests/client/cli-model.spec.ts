import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLI_CONNECTORS_PATH, CLI_PATH, CLI_PLUGINS_PATH } from '../../src/cli-contract.js';
import { CliConflictError, cliConnectorIsOfficial, cliConnectorName, cliEntryUnchanged, filterCliConnectors, filterCliEntries, filterPluginCliEntries, newCliEntryId, pluginCliPresetLabel, requestCliConnectors, requestCliDocument, requestCliPlugins, setCliPreset } from '../../src/client/cli-model.js';

const git = { id: 'example-git', name: 'Git', usage: 'Review the commit history.', presetIds: ['a', 'b'] };
const lint = { id: 'example-lint', name: 'Linter', usage: 'Check formatting.', presetIds: [] };
const document = { entries: [git, lint], revision: 'example-revision' };

afterEach(() => { vi.unstubAllGlobals(); });

describe('CLI registry interaction', () => {
  it('matches the name and prose, leaving the complete list for a blank query', () => {
    expect(filterCliEntries(document.entries, ' ')).toBe(document.entries);
    expect(filterCliEntries(document.entries, ' GIT  ')).toEqual([git]);
    expect(filterCliEntries(document.entries, 'Formatting')).toEqual([lint]);
    expect(filterCliEntries(document.entries, 'missing')).toEqual([]);
  });

  it('rejects a stale edited entry without treating other edits or preset list order as conflicts', () => {
    expect(cliEntryUnchanged([{ ...git, presetIds: ['b', 'a'] }, { ...lint, usage: 'new' }], git)).toBe(true);
    expect(cliEntryUnchanged([lint], git)).toBe(false);
    expect(cliEntryUnchanged([{ ...git, name: 'Other Git' }], git)).toBe(false);
    expect(cliEntryUnchanged([{ ...git, usage: 'new help' }], git)).toBe(false);
    expect(cliEntryUnchanged([{ ...git, presetIds: ['a'] }], git)).toBe(false);
    expect(cliEntryUnchanged([{ ...git, presetIds: ['b', 'c'] }], git)).toBe(false);
  });

  it('generates a 128-bit identifier without relying on a secure context', () => {
    vi.stubGlobal('crypto', { getRandomValues: (buffer: Uint8Array) => { buffer.fill(10); return buffer; } });
    expect(newCliEntryId()).toBe('0a'.repeat(16));
  });

  it('assigns only the selected preset on the selected entry, without writing duplicates', () => {
    const enabled = setCliPreset(document.entries, git.id, 'c', true);
    expect(enabled).toEqual([{ ...git, presetIds: ['a', 'b', 'c'] }, lint]);
    expect(enabled[1]).toBe(lint);
    expect(setCliPreset(document.entries, git.id, 'a', false)).toEqual([{ ...git, presetIds: ['b'] }, lint]);
    expect(setCliPreset(document.entries, git.id, 'a', true)).toEqual(document.entries);
    expect(setCliPreset(document.entries, git.id, 'missing', false)).toEqual(document.entries);
  });

  it('requests same-origin GET and PUT with the last revision', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(document)).mockResolvedValueOnce(Response.json(document));
    vi.stubGlobal('fetch', fetcher);
    await expect(requestCliDocument()).resolves.toEqual(document);
    await expect(requestCliDocument(document)).resolves.toEqual(document);
    expect(fetcher).toHaveBeenNthCalledWith(1, CLI_PATH, { credentials: 'same-origin' });
    expect(fetcher).toHaveBeenNthCalledWith(2, CLI_PATH, {
      credentials: 'same-origin', method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(document),
    });
  });

  it('distinguishes stale revisions from opaque and detailed transport errors', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ error: 'settings locked' }, { status: 403 }))
      .mockResolvedValueOnce(new Response('upstream error', { status: 502 }))
      .mockResolvedValueOnce(Response.json(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal('fetch', fetcher);
    await expect(requestCliDocument(document)).rejects.toBeInstanceOf(CliConflictError);
    await expect(requestCliDocument()).rejects.toThrow('HTTP 403: settings locked');
    await expect(requestCliDocument()).rejects.toThrow('HTTP 502');
    await expect(requestCliDocument()).rejects.toThrow('HTTP 500');
    await expect(requestCliDocument()).rejects.toThrow('Invalid CLI revision');
  });
});

describe('provided CLI connector view', () => {
  const feishu = { packageName: '@deepseek-ai/dsh-feishu', name: 'Feishu', nameZh: '飞书', program: 'lark-cli' };
  const jira = { packageName: '@acme/dsh-jira-cli', name: 'Jira CLI', nameZh: 'Jira 命令行' };
  const noZh = { packageName: '@acme/dsh-plain', name: 'Plain CLI' };
  const t = (key: string) => ({ 'cli.connector.feishu': '飞书' }[key] ?? key);

  it('localizes official connectors, respects connector-provided titles for third-party ones, and filters on every visible field', () => {
    const connectors = [feishu, jira, noZh];
    expect(cliConnectorIsOfficial(feishu.packageName)).toBe(true);
    expect(cliConnectorIsOfficial(jira.packageName)).toBe(false);
    expect(cliConnectorName(feishu, t, 'zh')).toBe('飞书');
    expect(cliConnectorName(jira, t, 'zh-CN')).toBe('Jira 命令行');
    expect(cliConnectorName(jira, t, 'en')).toBe('Jira CLI');
    expect(cliConnectorName(noZh, t, 'zh')).toBe('Plain CLI');
    expect(filterCliConnectors(connectors, '  ', t, 'zh')).toBe(connectors);
    expect(filterCliConnectors(connectors, '飞书', t, 'zh')).toEqual([feishu]);
    expect(filterCliConnectors(connectors, '命令行', t, 'zh')).toEqual([jira]);
    expect(filterCliConnectors(connectors, 'LARK', t, 'en')).toEqual([feishu]);
    expect(filterCliConnectors(connectors, 'dsh-jira', t, 'en')).toEqual([jira]);
    expect(filterCliConnectors(connectors, 'missing', t, 'en')).toEqual([]);
  });

  it('requests the read-only connector list from its own endpoint and reports failures', async () => {
    const payload = { connectors: [feishu] };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json(payload))
      .mockResolvedValueOnce(Response.json({ error: 'offline' }, { status: 503 }))
      .mockResolvedValueOnce(new Response('bad', { status: 502 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(requestCliConnectors()).resolves.toEqual([feishu]);
    expect(fetcher).toHaveBeenNthCalledWith(1, CLI_CONNECTORS_PATH, { credentials: 'same-origin' });
    await expect(requestCliConnectors()).rejects.toThrow('HTTP 503: offline');
    await expect(requestCliConnectors()).rejects.toThrow('HTTP 502');
  });
});

describe('plugin-provided CLI view', () => {
  const plugin = { packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Query Jira issues.' };
  const scoped = { ...plugin, name: 'jira-scoped', presetIds: ['dev', 'ops'] };
  const t = (key: string, params?: Record<string, unknown>) => key === 'cli.pluginPresetAll' ? 'All presets' : `Presets: ${typeof params?.presets === 'string' ? params.presets : ''}`;

  it('filters by package, name and usage and labels preset scope', () => {
    expect(filterPluginCliEntries([plugin, scoped], '  ')).toEqual([plugin, scoped]);
    expect(filterPluginCliEntries([plugin, scoped], 'jira')).toEqual([plugin, scoped]);
    expect(filterPluginCliEntries([plugin, scoped], 'ACME')).toEqual([plugin, scoped]);
    expect(filterPluginCliEntries([plugin, scoped], 'QUERY')).toEqual([plugin, scoped]);
    expect(filterPluginCliEntries([plugin, scoped], 'missing')).toEqual([]);
    expect(pluginCliPresetLabel(plugin, t)).toBe('All presets');
    expect(pluginCliPresetLabel(scoped, t)).toBe('Presets: dev, ops');
  });

  it('requests plugin CLIs from the read-only endpoint and reports failures', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ entries: [plugin] }))
      .mockResolvedValueOnce(Response.json({ error: 'offline' }, { status: 503 }))
      .mockResolvedValueOnce(new Response('bad', { status: 502 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(requestCliPlugins()).resolves.toEqual([plugin]);
    expect(fetcher).toHaveBeenNthCalledWith(1, CLI_PLUGINS_PATH, { credentials: 'same-origin' });
    await expect(requestCliPlugins()).rejects.toThrow('HTTP 503: offline');
    await expect(requestCliPlugins()).rejects.toThrow('HTTP 502');
  });
});
