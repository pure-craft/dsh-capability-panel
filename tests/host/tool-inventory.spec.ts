import { describe, expect, it, vi } from 'vitest';
import { createCapabilityController } from '../../src/host/capabilities.js';
import { readMcp, readSystemTools } from '../../src/host/catalog.js';
import { registerPresetEnforcement } from '../../src/host/preset-enforcement.js';
import { createPresetToolController } from '../../src/host/preset-tools.js';
import type { AgentCreatedPayload, HostServices, ToolkitSettings, ToolsService } from '../../src/host/types.js';
import { visibleToolInventory } from '../../src/host/tool-inventory.js';

const first = 'mcp__preset__first';
const second = 'mcp__preset__second';
const ownMcp = 'mcp__own__first';
const row = (name: string) => ({ name, description: `Description for ${name}` });

function host(root: 'native' | 'ptc') {
  const global = ['read', 'mcp__global__first'];
  const preset = ['preset-system', first];
  const own = ['own-system', ownMcp];
  const presetKey = {};
  const masks = new Set<readonly string[]>();
  const scopedTools = { restrict: vi.fn(({ deny }: { deny: readonly string[] }) => {
    if (deny.includes('run_code')) throw new Error('reserved');
    masks.add(deny);
    return () => { masks.delete(deny); };
  }) };
  const agent: AgentCreatedPayload['agent'] = { id: 'agent', ctx: { get: (name: string) => name === 'tools' ? scopedTools : undefined } };
  const inherited = (scope: unknown): string[] => scope === agent || scope === presetKey ? [...global, ...preset] : global;
  const guards: Parameters<NonNullable<ToolsService['guard']>>[0][] = [];
  const tools: ToolsService = {
    visible(scope) {
      const registered = scope === agent
        ? [...inherited(scope).filter((name) => ![...masks].some((deny) => deny.includes(name))), ...own]
        : inherited(scope);
      return new Map(registered.map((name) => [name, row(name)]));
    },
    registered(name, scope) { return inherited(scope).includes(name) ? row(name) : undefined; },
    names(scope) {
      const restrictable = new Set(inherited(scope));
      return { restrictable, known: new Set([...restrictable, ...(scope === agent ? own : [])]) };
    },
    getAll(scope) {
      return root === 'ptc' ? [row('run_code')] : [...(this.visible?.(scope).keys() ?? [])].map(row);
    },
    guard(guard) { guards.push(guard); return () => {}; },
  };
  let stored: ToolkitSettings = { presets: {}, presetSkills: {}, sessions: {} };
  const dispose = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const listeners = new Map<string, (...args: never[]) => unknown>();
  const services = {
    agents: { get: (id: string) => id === agent.id ? agent : undefined },
    tools,
    settings: { writable: true },
    agentPresets: {
      list: () => Promise.resolve([{ id: 'test' }]),
      composedPreset: () => 'test',
      acquireScope: () => Promise.resolve({ key: presetKey, [Symbol.asyncDispose]: dispose }),
    },
    on: (event: string, listener: (...args: never[]) => unknown) => { listeners.set(event, listener); },
    effect: () => {},
    get(this: Record<string, unknown>, name: string) { return this[name]; },
  } as unknown as HostServices;
  const settings = createPresetToolController(services, {
    scope: () => ({ get: () => stored, replace: (value: object) => {
      stored = value as ToolkitSettings;
      return Promise.resolve();
    } }),
    serialize: (op) => op(),
  });
  return { services, tools, agent, preset, scopedTools, settings, guards, dispose, listeners };
}

describe.each(['native', 'ptc'] as const)('DSH 0.3 %s registry', (root) => {
  it('lists scoped bindings, switches inherited or Agent-owned tools, and keeps masked rows re-enableable', async () => {
    const h = host(root);
    const controller = createCapabilityController(h.services, () => {}, {});
    const sid = 'agent';
    const read = () => readSystemTools(h.services, [], new Set(controller.state(sid)?.systemTools.keys()), h.agent);
    const mcp = () => {
      const state = controller.state(sid);
      return readMcp(h.services, [], new Set(state?.mcpServers.keys()), new Set(state?.mcpTools.keys()), h.agent, 'test', undefined,
        new Map([...state?.mcpServers ?? []].map(([name, mask]) => [name, mask.names])));
    };
    expect(read().map((entry) => entry.name)).toEqual(['own-system', 'preset-system', 'read', ...(root === 'ptc' ? ['run_code'] : [])]);
    expect(mcp().find(({ server }) => server === 'preset')).toMatchObject({ source: 'test', tools: [{ name: first, description: row(first).description, enabled: true }] });
    await controller.set(sid, 'system-tool', 'preset-system', false);
    expect(h.tools.visible?.(h.agent).has('preset-system')).toBe(false);
    expect(read().find((entry) => entry.name === 'preset-system')?.enabled).toBe(false);
    await controller.set(sid, 'system-tool', 'own-system', false);
    expect(h.tools.visible?.(h.agent).has('own-system')).toBe(true);
    expect(h.guards[0]?.({ name: 'own-system', agent: h.agent })).toContain('tool disabled');
    await controller.set(sid, 'mcp-tool', ownMcp, false);
    expect(h.guards[0]?.({ name: ownMcp, agent: h.agent })).toContain('tool disabled');
    expect(h.guards[0]?.({ name: ownMcp, agent: { id: 'other' } })).toBeUndefined();
    await controller.set(sid, 'mcp-server', 'preset', false);
    expect(mcp().find(({ server }) => server === 'preset')).toMatchObject({ source: 'test', enabled: false, tools: [{ name: first, enabled: false }] });
    await controller.set(sid, 'mcp-tool', first, false);
    h.preset.push(second);
    await controller.remask(sid, { tools: [], skills: [] }, undefined);
    expect(controller.state(sid)?.mcpServers.get('preset')?.names).toEqual([second, first]);
    await controller.set(sid, 'mcp-server', 'preset', true);
    expect(mcp().find(({ server }) => server === 'preset')?.tools.every(({ enabled }) => enabled)).toBe(true);
    await controller.set(sid, 'system-tool', 'own-system', true);
    expect(h.guards[0]?.({ name: 'own-system', agent: h.agent })).toBeUndefined();
  });

  it('reads leased preset tools and seeds preset-local defaults without masking run_code', async () => {
    const h = host(root);
    const payload = await h.settings.setServer('test', 'preset', false);
    expect(payload.presets[0]?.mcp.find(({ server }) => server === 'preset')?.tools[0]).toMatchObject({ name: first, enabled: false });
    expect(h.dispose).toHaveBeenCalledTimes(2);
    await h.settings.set('test', 'preset-system', false);
    const controller = createCapabilityController(h.services, () => {}, {});
    const defaults = h.settings.defaultsFor('test');
    await controller.seed('agent', { tools: [...defaults?.tools ?? [], 'run_code'], skills: [] });
    expect(controller.state('agent')?.mcpServers.get('preset')?.names).toEqual([first]);
    expect(controller.state('agent')?.systemTools.has('preset-system')).toBe(true);
    expect(h.scopedTools.restrict).not.toHaveBeenCalledWith({ deny: ['run_code'] });
  });
});

it('retains known masked rows during reseeds but drops providers that unregister', async () => {
  const h = host('ptc');
  const sid = 'agent';
  const controller = createCapabilityController(h.services, () => {}, {});
  const seed = (tools: string[]) => controller.seed(sid, { tools, skills: [] });
  const catalog = (maskedServerNames?: ReadonlyMap<string, readonly string[]>) => {
    const state = controller.state(sid);
    return readMcp(h.services, [], new Set(state?.mcpServers.keys()), new Set(state?.mcpTools.keys()), h.agent, 'test', undefined, maskedServerNames)
      .find(({ server }) => server === 'preset')?.tools.map(({ name }) => name);
  };
  h.preset.push(second);
  await seed([first]);
  await seed([first]);
  expect(controller.state(sid)?.mcpTools.has(first)).toBe(true);
  expect(catalog()).toEqual([first, second]);
  h.preset.splice(h.preset.indexOf(first), 1);
  expect(catalog()).toEqual([second]);
  await seed([second]);
  const roster = new Map([['preset', [second]]]);
  await seed([second]);
  expect(catalog(roster)).toEqual([second]);
  h.preset.splice(h.preset.indexOf(second), 1, first);
  expect(catalog(roster)).toEqual([first]);
  await controller.set(sid, 'mcp-tool', first, true);
  await controller.set(sid, 'mcp-server', 'preset', false);
  expect(controller.state(sid)?.mcpServers.get('preset')?.names).toEqual([first]);
  h.preset.splice(h.preset.indexOf(first), 1, second);
  await seed([second]);
  expect(controller.state(sid)?.mcpServers.get('preset')?.names).toEqual([second]);
});

it('probes root absence, ambiguity, and declaration-only fallback distinctly', () => {
  const unavailable = new Error('no selected root');
  unavailable.name = 'ToolRegistryUnavailableError';
  const registered = vi.fn(() => row('resolved'));
  const tools = {
    visible: () => new Map<string, unknown>([['resolved', { definitions: [] }], ['absent', null], ['valid', row('valid')]]),
    registered: (name: string) => name === 'absent' ? undefined : registered(),
    getAll: () => { throw unavailable; },
  } satisfies ToolsService;
  expect([...visibleToolInventory(tools).keys()]).toEqual(['resolved', 'valid']);
  expect(registered).toHaveBeenCalledOnce();
  expect([...visibleToolInventory({ visible: () => new Map([['visible', row('visible')]]), registered }).keys()]).toEqual(['visible']);
  expect([...visibleToolInventory({ getAll: () => [row('run_code'), row('')] }).keys()]).toEqual(['run_code']);
  expect(() => visibleToolInventory({})).toThrow('host exposes no tool inventory');
  expect(() => visibleToolInventory({ ...tools, registered: () => { throw new Error('ambiguous'); } })).toThrow('ambiguous');
  expect(() => visibleToolInventory({ ...tools, getAll: () => { throw new Error('other failure'); } })).toThrow('other failure');
});

it('does not reject host lifecycle events if async seed, restore, or reseed fail', async () => {
  const h = host('ptc');
  const realController = createCapabilityController(h.services, () => {}, {});
  const failure = new Error('registry reload');
  const seed = vi.fn().mockRejectedValue(failure);
  const restore = vi.fn().mockRejectedValue(failure);
  const reseed = vi.fn().mockRejectedValue(failure);
  const overridesFor = () => ({ skills: {}, mcpServers: {}, mcpTools: {}, systemTools: {} });
  await h.settings.set('test', 'preset-system', false);
  registerPresetEnforcement(h.services, { ...realController, seed, restore, reseed }, h.settings,
    { overridesFor, record: vi.fn() });
  const created = h.listeners.get('agent/created') as (payload: AgentCreatedPayload) => Promise<void>;
  const selected = h.listeners.get('agent-preset/selected') as (id: string, preset: string) => Promise<void>;
  await expect(created({ agent: h.agent })).resolves.toBeUndefined();
  expect(seed).toHaveBeenCalledOnce();
  expect(restore).toHaveBeenCalledOnce();
  await expect(selected('agent', 'test')).resolves.toBeUndefined();
  expect(reseed).toHaveBeenCalledOnce();
});
