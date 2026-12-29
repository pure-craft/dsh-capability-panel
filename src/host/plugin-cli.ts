import {
  CLI_MAX_PLUGIN_ENTRIES,
  type CapabilityPanelCliHandle,
  type PluginCliEntry,
  type PluginCliRegistration,
} from '../cli-contract.js';
import { decodePluginCliEntry } from '../cli-wire.js';

/** The caller context surface needed to tie a registration to its plugin's lifetime. */
export interface PluginCliOwner {
  effect(factory: () => () => void, label?: string): unknown;
}

/** Read-only source consumed by the prompt, route and insight layers. */
export interface PluginCliSource {
  list(): readonly PluginCliEntry[];
}

interface EntryRecord extends PluginCliEntry {
  readonly key: string;
}

/**
 * Runtime registry of CLIs declared by other plugins. Declarations are never
 * persisted: the panel keeps only the live registrations, and each one is
 * withdrawn with the registering plugin's Cordis effect.
 */
export class PluginCliRegistry implements PluginCliSource {
  private readonly byKey = new Map<string, EntryRecord>();
  private readonly byName = new Map<string, EntryRecord>();
  private readonly limit: number;

  constructor(limit = CLI_MAX_PLUGIN_ENTRIES) {
    this.limit = limit;
  }

  register(owner: PluginCliOwner, input: PluginCliRegistration): CapabilityPanelCliHandle {
    const entry = decodePluginCliEntry(input);
    const key = `${entry.packageName}\u0000${entry.name}`;
    const collision = this.byName.get(entry.name);
    if (collision !== undefined && collision.packageName !== entry.packageName) {
      throw new Error(`CLI "${entry.name}" is already registered by ${collision.packageName}`);
    }
    if (!this.byKey.has(key) && this.byKey.size >= this.limit) {
      throw new Error(`At most ${this.limit} plugin-provided CLIs can be registered`);
    }
    const record: EntryRecord = { ...entry, key };
    this.byKey.set(key, record);
    this.byName.set(entry.name, record);
    owner.effect(() => () => { this.remove(record); }, `capabilityPanel.registerCli(${entry.name})`);
    return { dispose: () => { this.remove(record); } };
  }

  list(): readonly PluginCliEntry[] {
    return [...this.byKey.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ packageName, name, usage, presetIds }) => ({
        packageName,
        name,
        usage,
        ...(presetIds === undefined ? {} : { presetIds: [...presetIds] }),
      }));
  }

  private remove(record: EntryRecord): void {
    if (this.byKey.get(record.key) !== record) return;
    this.byKey.delete(record.key);
    this.byName.delete(record.name);
  }
}
