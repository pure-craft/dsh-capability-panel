import type { ToolkitConfigRefs } from '../../src/host/types.js';

/** Mutable whole-document state backing one test's Config refs and editor. */
export interface TestConfigHandle {
  refs: ToolkitConfigRefs;
  current(): Record<string, unknown>;
  replace(next: Record<string, unknown>): void;
}

const DEFAULT_DOCUMENT: Record<string, unknown> = {
  cli: {},
  insightsEntry: {},
  presets: {},
  presetSkills: {},
  sessions: {},
};

/** Config refs whose `get()` follows the document replaced by the fake editor. */
export function createTestConfig(initial: Record<string, unknown> = {}): TestConfigHandle {
  let document: Record<string, unknown> = { ...DEFAULT_DOCUMENT, ...initial };
  const ref = <T>(pick: (doc: Record<string, unknown>) => T) => ({ get: () => pick(document) });
  return {
    refs: {
      cli: ref((doc) => doc.cli),
      insightsEntry: ref((doc) => doc.insightsEntry),
      presets: ref((doc) => doc.presets),
      presetSkills: ref((doc) => doc.presetSkills),
      sessions: ref((doc) => doc.sessions),
    },
    current: () => document,
    replace: (next) => { document = next; },
  };
}

/**
 * Attach the DSH 0.4 Config/editor surface a mounted plugin sees, and return
 * the refs to pass as apply()'s second argument.
 */
export function installConfig(ctx: Record<string, unknown>, initial: Record<string, unknown> = {}): ToolkitConfigRefs {
  const handle = createTestConfig(initial);
  ctx.fiber = { entry: { id: 'capability-panel', options: {} } };
  ctx.configEditor = {
    edit: (_entry: unknown, change: (current: Record<string, unknown>) => Record<string, unknown>) => {
      handle.replace(change(handle.current()));
      return Promise.resolve(handle.current());
    },
  };
  return handle.refs;
}