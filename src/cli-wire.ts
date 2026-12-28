import {
  CLI_LEGACY_MAX_USAGE,
  CLI_MAX_CONNECTORS,
  CLI_MAX_ENTRIES,
  CLI_MAX_ID,
  CLI_MAX_NAME,
  CLI_MAX_PRESETS,
  CLI_MAX_USAGE,
  type CliConnector,
  type CliDocument,
} from './cli-contract.js';

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a CLI configuration object');
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, limit: number, field: string): string {
  if (typeof value !== 'string' || value.length > limit || value.trim() === '') {
    throw new Error(`Invalid CLI ${field}: expected a nonblank string of at most ${limit} characters`);
  }
  return value;
}

function identifier(value: unknown, field: string): string {
  const result = text(value, CLI_MAX_ID, field);
  if (result.trim() !== result) throw new Error(`Invalid CLI ${field}: unexpected surrounding whitespace`);
  return result;
}

function list(value: unknown, limit: number, field: string): unknown[] {
  if (!Array.isArray(value) || value.length > limit) {
    throw new Error(`Invalid CLI ${field}: expected at most ${limit} items`);
  }
  return value;
}

/** Decode and copy only the documented fields; never retain caller-owned objects. */
export function decodeCliDocument(input: unknown, { allowLegacyUsage = false } = {}): CliDocument {
  const raw = record(input);
  const revision = identifier(raw.revision, 'revision');
  const ids = new Set<string>();
  const entries = list(raw.entries, CLI_MAX_ENTRIES, 'entries').map((item) => {
    const entry = record(item);
    const id = identifier(entry.id, 'entry ID');
    if (ids.has(id)) throw new Error('Duplicate CLI entry ID');
    ids.add(id);
    const presetIds = list(entry.presetIds, CLI_MAX_PRESETS, 'presets').map((preset) => identifier(preset, 'preset ID'));
    if (new Set(presetIds).size !== presetIds.length) throw new Error('Duplicate CLI preset ID');
    return { id, name: text(entry.name, CLI_MAX_NAME, 'name').trim(), usage: text(entry.usage, allowLegacyUsage ? CLI_LEGACY_MAX_USAGE : CLI_MAX_USAGE, 'usage'), presetIds };
  });
  return { entries, revision };
}

/** Decode the read-only connector view; same field discipline as the editable CLI document. */
export function decodeCliConnectors(input: unknown): readonly CliConnector[] {
  const raw = record(input);
  const packages = new Set<string>();
  return list(raw.connectors, CLI_MAX_CONNECTORS, 'connectors').map((item) => {
    const entry = record(item);
    const packageName = identifier(entry.packageName, 'connector package');
    if (packages.has(packageName)) throw new Error('Duplicate CLI connector package');
    packages.add(packageName);
    const name = text(entry.name, CLI_MAX_NAME, 'connector name').trim();
    const nameZh = entry.nameZh === undefined ? undefined : text(entry.nameZh, CLI_MAX_NAME, 'connector name').trim();
    const program = entry.program === undefined ? undefined : identifier(entry.program, 'connector program');
    return {
      packageName,
      name,
      ...(nameZh === undefined ? {} : { nameZh }),
      ...(program === undefined ? {} : { program }),
    };
  });
}
