import { HttpError } from './errors.js';
import { normalizeToolkitSettings } from './settings-schema.js';
import type { ConfigEditorLike, HostServices, SettingsScopeLike, ToolkitConfigRefs, ToolkitSettings } from './types.js';

/** A whole-section read of this plugin's Config references. */
type SectionRead = () => ToolkitSettings;
/** A wholesale section write through the Host config editor. */
type SectionWrite = (section: object) => Promise<void>;

/**
 * Read the plugin's live Config references. DSH's volatile Config fields are
 * `{ get() }` references against the reconciled entry config; each read goes
 * through the live reference so edits apply without remounting the plugin.
 */
function readConfig(config: ToolkitConfigRefs): ToolkitSettings {
  return normalizeToolkitSettings({
    cli: config.cli.get(),
    insightsEntry: config.insightsEntry.get(),
    presets: config.presets.get(),
    presetSkills: config.presetSkills.get(),
    sessions: config.sessions.get(),
  });
}

export interface ToolkitSettingsAccess {
  /**
   * The live section read/write pair, or undefined when this plugin has no
   * Config references (a bare ctx.plugin mount without a Loader entry).
   */
  scope(): SettingsScopeLike<ToolkitSettings> | undefined;
  /**
   * One write queue for the whole namespace. Every writer persists via a
   * read-modify-write of the same config entry; serializing read+write as one
   * critical section keeps a session toggle from wiping a preset edit made in
   * another tab.
   */
  serialize<T>(work: () => Promise<T>): Promise<T>;
}

/** Narrow a live service object to the public config editor shape. */
function usableEditor(editor: unknown): ConfigEditorLike | undefined {
  if (editor === null || typeof editor !== 'object') return undefined;
  const candidate = editor as Partial<ConfigEditorLike>;
  return typeof candidate.edit === 'function' ? candidate as ConfigEditorLike : undefined;
}

export function createToolkitSettingsAccess(ctx: HostServices, config?: ToolkitConfigRefs): ToolkitSettingsAccess {
  let writeQueue: Promise<unknown> = Promise.resolve();
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = writeQueue.then(work, work);
    writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  if (config === undefined) return { scope: () => undefined, serialize };

  const read: SectionRead = () => readConfig(config);
  const write: SectionWrite = async (section) => {
    const entry = ctx.fiber?.entry;
    if (entry === undefined) throw new HttpError(503, 'plugin entry is unavailable for configuration writes');
    const editor = usableEditor(ctx.get('configEditor', false));
    if (editor === undefined) throw new HttpError(503, 'configuration editor is unavailable');
    await editor.edit(entry, (current) => ({ ...current, ...section }));
  };
  return {
    scope() {
      // The pair closes over no editor instance: `write` looks up the live
      // configEditor on every call, so a Host replacing/removing it during HMR
      // is honored without rebinding. Reads still work from Config refs; a
      // missing editor surfaces a 503 on write.
      return { get: read, replace: write };
    },
    serialize,
  };
}