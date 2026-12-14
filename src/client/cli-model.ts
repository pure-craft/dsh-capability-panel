import { CLI_PATH } from '../cli-contract.js';
import type { CliDocument, CliEntry } from '../cli-contract.js';
import { decodeCliDocument } from '../cli-wire.js';

/** getRandomValues (unlike randomUUID) also works on a non-secure Web origin. */
export function newCliEntryId(): string {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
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
export async function requestCliDocument(document?: CliDocument): Promise<CliDocument> {
  const request = document === undefined ? undefined : {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(document),
  };
  const response = await fetch(CLI_PATH, { credentials: 'same-origin', ...request });
  if (response.status === 409) throw new CliConflictError();
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json() as { error?: unknown } | null;
      if (typeof body?.error === 'string') detail = `: ${body.error}`;
    } catch {}
    throw new Error(`HTTP ${response.status}${detail}`);
  }
  return decodeCliDocument(await response.json(), { allowLegacyUsage: true });
}
