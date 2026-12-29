export const CLI_PATH = '/api/capability-panel/cli';
export const CLI_CONNECTORS_PATH = `${CLI_PATH}/connectors`;
export const CLI_PLUGINS_PATH = `${CLI_PATH}/plugins`;

export const CLI_MAX_ENTRIES = 32;
export const CLI_MAX_PLUGIN_ENTRIES = 64;
export const CLI_MAX_PACKAGE = 214;
export const CLI_MAX_NAME = 100;
/** Matches the default DSH skill catalog description budget (UTF-16 units). */
export const CLI_MAX_USAGE = 500;
/** Read compatibility for entries saved before the shorter limit. */
export const CLI_LEGACY_MAX_USAGE = 4_000;
export const CLI_MAX_ID = 128;
export const CLI_MAX_PRESETS = 100;
export const CLI_MAX_CONNECTORS = 32;
export const CLI_MAX_DOCUMENT_BYTES = 256 * 1024;

/** Read-only view of a registered CLI connector, discovered from connectorAccounts. */
export interface CliConnector {
  readonly packageName: string;
  /** Connector-provided title; the default/English text. */
  readonly name: string;
  /** Chinese title when the connector supplies one. */
  readonly nameZh?: string;
  /** Command name; currently supplied only for known official CLI connectors. */
  readonly program?: string;
}

/** Documentation only: nothing here is used to execute or install a command. */
export interface CliEntry {
  id: string;
  name: string;
  usage: string;
  presetIds: string[];
}

/** PUT uses the revision from the most recent GET (or successful PUT). */
export interface CliDocument {
  entries: CliEntry[];
  revision: string;
}


/**
 * A CLI declaration registered by another DSH plugin through
 * `ctx.capabilityPanel.registerCli()`. Declarations are runtime-only; the
 * panel never persists the usage text or installs the command.
 */
export interface PluginCliRegistration {
  /** npm package name of the registering plugin, shown as its source. */
  readonly packageName: string;
  /** Executable name used for prompt documentation and call attribution. */
  readonly name: string;
  /** Usage notes added to the system prompt for the selected presets. */
  readonly usage: string;
  /** Presets that receive the notes; omitted means every preset. */
  readonly presetIds?: readonly string[];
}

/** Read-only snapshot of one plugin-provided CLI entry. */
export interface PluginCliEntry {
  readonly packageName: string;
  readonly name: string;
  readonly usage: string;
  readonly presetIds?: readonly string[];
}

/** Handle returned to the registering plugin for explicit withdrawal. */
export interface CapabilityPanelCliHandle {
  dispose(): void;
}

/** Public Host service exposed as `ctx.capabilityPanel` for other plugins. */
export interface CapabilityPanelCli {
  registerCli(registration: PluginCliRegistration): CapabilityPanelCliHandle;
}
