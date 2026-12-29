import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readCliConnectors } from './cli.js';
import type { PluginCliSource } from './plugin-cli.js';
import { normalizeCommandName } from './shell-command.js';
import type { ToolkitSettingsAccess } from './settings-scope.js';
import type { HostServices } from './types.js';

/** A CLI command that may be attributed to a mode; omitted presetIds means every preset. */
export interface RegisteredCli {
  readonly name: string;
  readonly presetIds?: readonly string[];
}

export interface CliRegistrySource {
  /** Registry entries not tied to a workspace: DSH cli.json, panel entries, plugin declarations, connector programs. */
  global(): Promise<readonly RegisteredCli[]>;
  /** Workspace-level `.dsh/cli.json` overrides for one session directory. */
  workspace(cwd: string | null | undefined): Promise<readonly RegisteredCli[]>;
}

/** Strip JSONC comments and trailing commas without touching string literals. */
export function jsoncToJson(source: string): string {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    const next = source[index + 1];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; output += char; continue; }
    if (char === '/' && next === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\n' && source[index] !== '\r') index += 1;
      output += source[index] ?? '';
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index += 1;
      index += 1;
      continue;
    }
    output += char;
  }
  return output.replace(/,(\s*[}\]])/g, '$1');
}

/** Parse the dsh-cli-manager file format; malformed entries are ignored, never surfaced as commands. */
export function parseCliRegistry(source: string): RegisteredCli[] {
  let raw: unknown;
  try { raw = JSON.parse(jsoncToJson(source)); } catch { return []; }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const list = (raw as Record<string, unknown>)['cli'];
  if (!Array.isArray(list)) return [];
  const found = new Map<string, RegisteredCli>();
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record['command'] !== 'string') continue;
    const name = normalizeCommandName(record['command']);
    if (name === '') continue;
    const presets = record['presets'];
    if (presets !== undefined && (!Array.isArray(presets) || presets.some(preset => typeof preset !== 'string' || preset.trim() === ''))) continue;
    const presetIds = presets === undefined ? undefined : [...new Set((presets as string[]).map(preset => preset.trim()))];
    found.set(name, presetIds === undefined ? { name } : { name, presetIds });
  }
  return [...found.values()];
}

async function readOptional(path: string): Promise<string | undefined> {
  try { return await readFile(path, 'utf8'); } catch { return undefined; }
}

function mergePanelEntries(target: Map<string, RegisteredCli>, access: ToolkitSettingsAccess | undefined): void {
  const entries = access?.scope()?.get().cli?.entries;
  if (entries === undefined) return;
  for (const entry of entries) {
    const name = normalizeCommandName(entry.name);
    if (name === '') continue;
    const existing = target.get(name);
    if (existing === undefined) {
      target.set(name, { name, presetIds: [...entry.presetIds] });
    } else if (existing.presetIds !== undefined) {
      target.set(name, { name, presetIds: [...new Set([...existing.presetIds, ...entry.presetIds])] });
    }
  }
}

function mergePluginEntries(target: Map<string, RegisteredCli>, plugins: PluginCliSource | undefined): void {
  if (plugins === undefined) return;
  for (const entry of plugins.list()) {
    if (target.has(entry.name)) continue;
    target.set(entry.name, entry.presetIds === undefined ? { name: entry.name } : { name: entry.name, presetIds: [...entry.presetIds] });
  }
}

async function mergeConnectorPrograms(target: Map<string, RegisteredCli>, ctx: HostServices): Promise<void> {
  const connectors = await readCliConnectors(ctx);
  for (const connector of connectors) {
    if (connector.program === undefined) continue;
    const name = normalizeCommandName(connector.program);
    if (name === '' || target.has(name)) continue;
    target.set(name, { name });
  }
}

export function createCliRegistrySource(
  ctx: HostServices,
  access: ToolkitSettingsAccess | undefined,
  options: { readonly dshHome?: string; readonly plugins?: PluginCliSource } = {},
): CliRegistrySource {
  const dshHome = options.dshHome ?? (process.env['DSH_HOME'] || join(homedir(), '.dsh'));
  return {
    async global() {
      const map = new Map<string, RegisteredCli>();
      const source = await readOptional(join(dshHome, 'cli.json'));
      if (source !== undefined) for (const entry of parseCliRegistry(source)) map.set(entry.name, entry);
      mergePanelEntries(map, access);
      mergePluginEntries(map, options.plugins);
      await mergeConnectorPrograms(map, ctx);
      return [...map.values()];
    },
    async workspace(cwd) {
      if (typeof cwd !== 'string' || cwd === '') return [];
      const source = await readOptional(join(cwd, '.dsh', 'cli.json'));
      return source === undefined ? [] : parseCliRegistry(source);
    },
  };
}
