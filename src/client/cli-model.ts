import { CLI_CONNECTORS_PATH, CLI_PATH, CLI_PLUGINS_PATH } from '../cli-contract.js';
import type { CliConnector, CliDocument, CliEntry, PluginCliEntry } from '../cli-contract.js';
import { decodeCliConnectors, decodeCliDocument, decodeCliPlugins } from '../cli-wire.js';
import type { Translate } from './locale.js';

/** getRandomValues (unlike randomUUID) also works on a non-secure Web origin. */
export function newCliEntryId(): string {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const OFFICIAL_CONNECTOR_NAME_KEYS: Readonly<Record<string, string>> = {
  '@deepseek-ai/dsh-feishu': 'cli.connector.feishu',
  '@deepseek-ai/dsh-wecom': 'cli.connector.wecom',
  '@deepseek-ai/dsh-dingtalk': 'cli.connector.dingtalk',
  '@deepseek-ai/dsh-tencent-meeting': 'cli.connector.tencent-meeting',
};

export function cliConnectorIsOfficial(packageName: string): boolean {
  return OFFICIAL_CONNECTOR_NAME_KEYS[packageName] !== undefined;
}

export function cliConnectorName(connector: CliConnector, t: Translate, locale: string): string {
  const key = OFFICIAL_CONNECTOR_NAME_KEYS[connector.packageName];
  if (key !== undefined) return t(key);
  if (locale.toLowerCase().startsWith('zh') && connector.nameZh !== undefined) return connector.nameZh;
  return connector.name;
}

export function filterCliConnectors(connectors: readonly CliConnector[], query: string, t: Translate, locale: string): readonly CliConnector[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return connectors;
  return connectors.filter((connector) => {
    const fields = [cliConnectorName(connector, t, locale), connector.program ?? '', connector.packageName];
    return fields.some((field) => field.toLowerCase().includes(needle));
  });
}

export function filterPluginCliEntries(entries: readonly PluginCliEntry[], query: string): readonly PluginCliEntry[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return entries;
  return entries.filter(({ packageName, name, usage }) =>
    packageName.toLowerCase().includes(needle) || name.toLowerCase().includes(needle) || usage.toLowerCase().includes(needle));
}

export function pluginCliPresetLabel(entry: PluginCliEntry, t: Translate): string {
  return entry.presetIds === undefined
    ? t('cli.pluginPresetAll')
    : t('cli.pluginPresetList', { presets: entry.presetIds.join(', ') });
}

export function filterCliEntries(entries: readonly CliEntry[], query: string): readonly CliEntry[] {
  const needle = query.trim().toLowerCase();
  return needle === '' ? entries : entries.filter(({ name, usage }) =>
    name.toLowerCase().includes(needle) || usage.toLowerCase().includes(needle));
}

/** Compare only the edited entry; a reload may bring unrelated changes. */
export function cliEntryUnchanged(entries: readonly CliEntry[], baseline: CliEntry): boolean {
  const current = entries.find(({ id }) => id === baseline.id);
  return current !== undefined && current.name === baseline.name && current.usage === baseline.usage &&
    current.presetIds.length === baseline.presetIds.length && baseline.presetIds.every((id) => current.presetIds.includes(id));
}

/** Toggling one preset leaves all other assignments (and all other entries) intact. */
export function setCliPreset(entries: readonly CliEntry[], entryId: string, presetId: string, enabled: boolean): CliEntry[] {
  return entries.map((entry) => {
    if (entry.id !== entryId || entry.presetIds.includes(presetId) === enabled) return entry;
    const presetIds = enabled ? [...entry.presetIds, presetId] : entry.presetIds.filter((id) => id !== presetId);
    return { ...entry, presetIds };
  });
}

export class CliConflictError extends Error {}

async function responseError(response: Response): Promise<Error> {
  let detail = '';
  try {
    const body = await response.json() as { error?: unknown } | null;
    if (typeof body?.error === 'string') detail = `: ${body.error}`;
  } catch {}
  return new Error(`HTTP ${response.status}${detail}`);
}

export async function requestCliDocument(document?: CliDocument): Promise<CliDocument> {
  const request = document === undefined ? undefined : {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(document),
  };
  const response = await fetch(CLI_PATH, { credentials: 'same-origin', ...request });
  if (response.status === 409) throw new CliConflictError();
  if (!response.ok) throw await responseError(response);
  return decodeCliDocument(await response.json(), { allowLegacyUsage: true });
}

export async function requestCliConnectors(): Promise<readonly CliConnector[]> {
  const response = await fetch(CLI_CONNECTORS_PATH, { credentials: 'same-origin' });
  if (!response.ok) throw await responseError(response);
  return decodeCliConnectors(await response.json());
}

export async function requestCliPlugins(): Promise<readonly PluginCliEntry[]> {
  const response = await fetch(CLI_PLUGINS_PATH, { credentials: 'same-origin' });
  if (!response.ok) throw await responseError(response);
  return decodeCliPlugins(await response.json());
}
