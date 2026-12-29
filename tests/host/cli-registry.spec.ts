import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCliRegistrySource, jsoncToJson, parseCliRegistry } from '../../src/host/cli-registry.js';
import type { HostServices } from '../../src/host/types.js';
import type { ToolkitSettingsAccess } from '../../src/host/settings-scope.js';

const temp = () => mkdtemp(join(tmpdir(), 'capability-cli-registry-'));

function accessWith(cli: unknown, scopeAvailable = true): ToolkitSettingsAccess {
  return {
    scope: () => scopeAvailable ? { get: () => ({ cli }) as never, replace: async () => {} } : undefined,
    serialize: work => work(),
  };
}

function connectorHost(packages: readonly string[]): HostServices {
  const accounts = packages.map(packageName => ({ key: packageName, packageName, copy: { title: packageName } }));
  return {
    get: (name: string) => name === 'connectorAccounts'
      ? { watch: function* () { yield { accounts }; } }
      : undefined,
  } as unknown as HostServices;
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('CLI registry parsing', () => {
  it('strips JSONC comments and trailing commas without changing strings', () => {
    expect(jsoncToJson('{ // line\n "a": "x // y /* z */ \\"q\\" \\\\", /* block */ "b": 1, }')).toBe('{ \n "a": "x // y /* z */ \\"q\\" \\\\",  "b": 1 }');
    expect(jsoncToJson('{"a": 1} // eof')).toBe('{"a": 1} ');
    expect(jsoncToJson('/* unterminated')).toBe('');
  });

  it('parses valid entries and ignores malformed ones', () => {
    expect(parseCliRegistry('not json')).toEqual([]);
    expect(parseCliRegistry('null')).toEqual([]);
    expect(parseCliRegistry('5')).toEqual([]);
    expect(parseCliRegistry('[]')).toEqual([]);
    expect(parseCliRegistry('{}')).toEqual([]);
    expect(parseCliRegistry('{"cli": "bad"}')).toEqual([]);
    expect(parseCliRegistry(JSON.stringify({ cli: [
      null,
      'text',
      { command: 5 },
      { command: 'bad$name' },
      { command: 'invalid-presets', presets: 'bad' },
      { command: 'invalid-item', presets: ['dev', 5] },
      { command: 'empty-preset', presets: [''] },
      { command: '/usr/bin/cli-alpha.exe', presets: ['dev'] },
      { command: 'cli-beta', presets: [' dev ', 'dev', 'ops'] },
      { command: 'plain-cli' },
      { command: 'cli-gamma' },
      { command: 'cli-gamma', presets: ['qa', 'qa'] },
    ] }))).toEqual([
      { name: 'cli-alpha', presetIds: ['dev'] },
      { name: 'cli-beta', presetIds: ['dev', 'ops'] },
      { name: 'plain-cli' },
      { name: 'cli-gamma', presetIds: ['qa'] },
    ]);
  });

  it('merges global cli.json, panel entries and connector programs', async () => {
    const home = await temp();
    await writeFile(join(home, 'cli.json'), JSON.stringify({ version: '2.0.0', cli: [
      { command: 'lark-cli', presets: ['dev'] },
      { command: 'cli-beta', presets: ['dev'] },
      { command: 'plain-cli' },
    ] }));
    const access = accessWith({ entries: [
      { id: '1', name: 'bad$name', usage: '', presetIds: ['x'] },
      { id: '2', name: 'lark-cli', usage: '', presetIds: ['ops'] },
      { id: '3', name: 'cli-beta', usage: '', presetIds: ['ops', 'dev'] },
      { id: '4', name: 'panel-cli --flag', usage: '', presetIds: [] },
      { id: '5', name: 'plain-cli', usage: '', presetIds: ['ops'] },
    ] });
    const source = createCliRegistrySource(connectorHost([
      '@deepseek-ai/dsh-feishu', '@deepseek-ai/dsh-wecom', 'third-party',
    ]), access, { dshHome: home });
    expect(await source.global()).toEqual([
      { name: 'lark-cli', presetIds: ['dev', 'ops'] },
      { name: 'cli-beta', presetIds: ['dev', 'ops'] },
      { name: 'plain-cli' },
      { name: 'panel-cli', presetIds: [] },
      { name: 'wecom-cli' },
    ]);
  });

  it('merges plugin-provided CLIs without overriding local entries', async () => {
    const home = await temp();
    const source = createCliRegistrySource(
      connectorHost(['@deepseek-ai/dsh-feishu']),
      accessWith({ entries: [{ id: 'local', name: 'local-cli', usage: 'Local', presetIds: ['dev'] }] }),
      {
        dshHome: home,
        plugins: {
          list: () => [
            { packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Jira', presetIds: ['dev', 'ops'] },
            { packageName: '@acme/dsh-plain', name: 'plain-plugin-cli', usage: 'Plain' },
            { packageName: '@acme/dsh-local', name: 'local-cli', usage: 'Should not win', presetIds: ['ops'] },
          ],
        },
      },
    );
    expect(await source.global()).toEqual([
      { name: 'local-cli', presetIds: ['dev'] },
      { name: 'jira-cli', presetIds: ['dev', 'ops'] },
      { name: 'plain-plugin-cli' },
      { name: 'lark-cli' },
    ]);
  });

  it('keeps entries without presets and handles missing files, access and connectors', async () => {
    const home = await temp();
    await writeFile(join(home, 'cli.json'), JSON.stringify({ cli: [{ command: 'plain-cli' }] }));
    const source = createCliRegistrySource({ get: () => undefined } as unknown as HostServices, undefined, { dshHome: home });
    expect(await source.global()).toEqual([{ name: 'plain-cli' }]);

    const missing = createCliRegistrySource(connectorHost([]), accessWith(undefined, false), { dshHome: join(home, 'nope') });
    expect(await missing.global()).toEqual([]);
    const noCli = createCliRegistrySource(connectorHost([]), accessWith(undefined), { dshHome: join(home, 'nope') });
    expect(await noCli.global()).toEqual([]);
  });

  it('uses DSH_HOME and falls back to the home directory', async () => {
    const envHome = await temp();
    await writeFile(join(envHome, 'cli.json'), JSON.stringify({ cli: [{ command: 'env-cli' }] }));
    vi.stubEnv('DSH_HOME', envHome);
    expect(await createCliRegistrySource(connectorHost([]), undefined).global()).toEqual([{ name: 'env-cli' }]);

    const fakeHome = await temp();
    await mkdir(join(fakeHome, '.dsh'), { recursive: true });
    await writeFile(join(fakeHome, '.dsh', 'cli.json'), JSON.stringify({ cli: [{ command: 'home-cli' }] }));
    vi.stubEnv('DSH_HOME', '');
    vi.stubEnv('HOME', fakeHome);
    expect(await createCliRegistrySource(connectorHost([]), undefined).global()).toEqual([{ name: 'home-cli' }]);
  });

  it('reads workspace overrides and returns an empty list without a workspace file', async () => {
    const source = createCliRegistrySource(connectorHost([]), undefined, { dshHome: await temp() });
    expect(await source.workspace(null)).toEqual([]);
    expect(await source.workspace('')).toEqual([]);
    expect(await source.workspace(join(tmpdir(), 'missing-capability-cli-workspace'))).toEqual([]);

    const workspace = await temp();
    await mkdir(join(workspace, '.dsh'), { recursive: true });
    await writeFile(join(workspace, '.dsh', 'cli.json'), JSON.stringify({ cli: [{ command: 'workspace-cli', presets: ['dev'] }] }));
    expect(await source.workspace(workspace)).toEqual([{ name: 'workspace-cli', presetIds: ['dev'] }]);
  });
});
