export const CLI_PATH = '/api/capability-panel/cli';
export const CLI_CONNECTORS_PATH = `${CLI_PATH}/connectors`;

export const CLI_MAX_ENTRIES = 32;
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
