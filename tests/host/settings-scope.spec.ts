import { describe, expect, it, vi } from 'vitest';
import { createToolkitSettingsAccess } from '../../src/host/settings-scope.js';
import type { ConfigEditorLike, HostServices, ToolkitConfigRefs, ToolkitSettings } from '../../src/host/types.js';

function refs(initial: ToolkitSettings = { presets: {}, presetSkills: {}, sessions: {} }): ToolkitConfigRefs & { current: ToolkitSettings } {
  const state = { current: initial };
  const ref = <K extends keyof ToolkitSettings>(key: K) => ({ get: () => state.current[key] });
  return {
    get current() { return state.current; },
    set current(value: ToolkitSettings) { state.current = value; },
    cli: ref('cli'),
    insightsEntry: ref('insightsEntry'),
    presets: ref('presets'),
    presetSkills: ref('presetSkills'),
    sessions: ref('sessions'),
  };
}

function makeServices(options: {
  editor?: unknown;
  entry?: unknown;
  fiber?: unknown;
} = {}): HostServices {
  const editor = 'editor' in options ? options.editor : {
    edit: vi.fn((_entry: unknown, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>) =>
      Promise.resolve(change({ extra: true }, {}))),
  };
  return {
    fiber: 'fiber' in options ? options.fiber : { entry: options.entry ?? { options: { id: 'capability-panel' } } },
    get(name: string) {
      if (name === 'configEditor') return editor as ConfigEditorLike | undefined;
      return undefined;
    },
  } as unknown as HostServices;
}

const SECTION: ToolkitSettings = { presets: { alpha: ['bash'] }, presetSkills: {}, sessions: {} };

describe('toolkit settings access', () => {
  it('reads live volatile Config refs without any settings inventory', () => {
    const config = refs(SECTION);
    const access = createToolkitSettingsAccess(makeServices(), config);
    expect(access.scope()!.get()).toEqual({ presets: { alpha: ['bash'] }, presetSkills: {}, sessions: {} });
    config.current = { presets: { beta: ['read'] }, presetSkills: {}, sessions: {} };
    expect(access.scope()!.get().presets).toEqual({ beta: ['read'] });
  });

  it('writes through configEditor.edit with read-modify-write of the entry config', async () => {
    const edit = vi.fn((_entry: unknown, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>) =>
      Promise.resolve(change({ presets: { keep: ['x'] } }, {})));
    const access = createToolkitSettingsAccess(makeServices({ editor: { edit } }), refs(SECTION));
    await access.scope()!.replace({ sessions: { s: { skills: { office: false } } } });
    expect(edit).toHaveBeenCalledWith(
      { options: { id: 'capability-panel' } },
      expect.any(Function),
    );
    const change = edit.mock.calls[0]![1];
    expect(change({ presets: { keep: ['x'] } }, { inherited: true })).toEqual({
      presets: { keep: ['x'] },
      sessions: { s: { skills: { office: false } } },
    });
  });

  it('returns undefined scope without Config refs and still serializes work', async () => {
    const access = createToolkitSettingsAccess(makeServices());
    expect(access.scope()).toBeUndefined();
    await expect(access.serialize(() => Promise.resolve(42))).resolves.toBe(42);
    const failure = access.serialize(() => Promise.reject(new Error('boom')));
    await expect(failure).rejects.toThrow('boom');
    await expect(access.serialize(() => Promise.resolve('after'))).resolves.toBe('after');
  });

  it('keeps read-only scope when configEditor is absent or malformed and reports 503 on write', async () => {
    for (const editor of [undefined, null, 42, {}]) {
      const access = createToolkitSettingsAccess(makeServices({ editor }), refs(SECTION));
      expect(access.scope()!.get().presets).toEqual({ alpha: ['bash'] });
      await expect(access.scope()!.replace({ presets: {} })).rejects.toMatchObject({ status: 503 });
    }
    const noEntry = createToolkitSettingsAccess(makeServices({ fiber: {} }), refs(SECTION));
    await expect(noEntry.scope()!.replace({ presets: {} })).rejects.toMatchObject({ status: 503 });
    const noWriteConfig = createToolkitSettingsAccess(makeServices(), undefined);
    expect(noWriteConfig.scope()).toBeUndefined();
  });

  it('rebinds when configEditor is replaced and caches the same live service', async () => {
    const first = { edit: vi.fn(() => Promise.resolve()) };
    const second = { edit: vi.fn(() => Promise.resolve()) };
    let live: unknown = first;
    const services = {
      fiber: { entry: { options: { id: 'x' } } },
      get: (name: string) => name === 'configEditor' ? live : undefined,
    } as unknown as HostServices;
    const access = createToolkitSettingsAccess(services, refs(SECTION));
    const scopeA = access.scope()!;
    const scopeB = access.scope()!;
    expect(Object.getOwnPropertyDescriptor(scopeA, 'replace')?.value).toBe(Object.getOwnPropertyDescriptor(scopeB, 'replace')?.value);
    await scopeA.replace({ presets: { a: ['x'] } });
    expect(first.edit).toHaveBeenCalledOnce();
    live = second;
    await access.scope()!.replace({ presets: { b: ['y'] } });
    expect(second.edit).toHaveBeenCalledOnce();
  });
});