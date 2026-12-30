import { describe, expect, it } from 'vitest';
import { parseInsightsPayload } from '../src/insights-wire.js';

const totals = { skills: 0, mcp: 1, tools: 2, cli: 3 };
const valid = () => ({
  scope: 'global', cwd: null, presetId: null,
  coverage: { knownSessions: 1, indexedSessions: 1, complete: true, unknown: false },
  modes: [{
    presetId: null, label: 'Base', available: true, sessions: 1, lastUsed: 1, totals,
    usage: {
      skills: [{ name: 'skill', count: 1, lastUsed: null, removed: true }],
      mcp: [{ name: 'mcp__a__b', count: 1, lastUsed: 2 }],
      tools: [], cli: [],
    },
    inventory: { tools: ['read'], mcp: [], skills: ['skill'], cli: null },
  }],
  days: [{ day: 10, modes: { '': totals } }],
  warnings: ['test'],
});

describe('insights wire', () => {
  it('reads metadata without retaining untrusted extra fields', () => {
    expect(parseInsightsPayload({ ...valid(), arguments: 'secret' })).toMatchObject({ ...valid(), range: '30d' });
    expect(parseInsightsPayload({ ...valid(), scope: 'workspace', cwd: '/workspace', presetId: 'dev', range: '7d' }))
      .toMatchObject({ scope: 'workspace', cwd: '/workspace', presetId: 'dev', range: '7d' });
  });
  it('normalizes optional fields and nullable inventory variants', () => {
    const value = valid();
    const parsed = parseInsightsPayload(value);
    expect(parsed.modes[0]?.usage.mcp[0]?.removed).toBe(false);
    expect(parsed.modes[0]?.usage.skills[0]?.removed).toBe(true);
    const withCli = valid();
    withCli.modes[0]!.inventory = { tools: [], mcp: [], skills: [], cli: ['git'] } as never;
    expect(parseInsightsPayload(withCli).modes[0]?.inventory?.cli).toEqual(['git']);
    const withEnabled = valid();
    withEnabled.modes[0]!.inventory = {
      tools: ['read', 'disabled'], mcp: [], skills: ['skill'], cli: null,
      enabled: { tools: ['read'], mcp: [], skills: [], cli: null },
    } as never;
    expect(parseInsightsPayload(withEnabled).modes[0]?.inventory?.enabled).toEqual({ tools: ['read'], mcp: [], skills: [], cli: null });
    const noInventory = valid();
    noInventory.modes[0]!.inventory = null as never;
    expect(parseInsightsPayload(noInventory).modes[0]?.inventory).toBeNull();
  });
  it.each(['7d', '30d', 'all'])('retains the selected range %s', range => {
    expect(parseInsightsPayload({ ...valid(), range }).range).toBe(range);
  });
  it.each([null, '14d', 7])('rejects an unrecognized range %s', range => {
    expect(() => parseInsightsPayload({ ...valid(), range })).toThrow();
  });
  it.each([
    null, [], {}, { ...valid(), scope: 'other' }, { ...valid(), cwd: 1 }, { ...valid(), coverage: null },
    { ...valid(), coverage: { ...valid().coverage, complete: 1 } }, { ...valid(), coverage: { ...valid().coverage, indexedSessions: -1 } },
    { ...valid(), modes: {} }, { ...valid(), modes: [null] },
    { ...valid(), modes: [{ ...valid().modes[0], label: 1 }] },
    { ...valid(), modes: [{ ...valid().modes[0], available: 'yes' }] },
    { ...valid(), modes: [{ ...valid().modes[0], presetId: 1 }] },
    { ...valid(), modes: [{ ...valid().modes[0], sessions: '1' }] },
    { ...valid(), modes: [{ ...valid().modes[0], lastUsed: '1' }] },
    { ...valid(), modes: [{ ...valid().modes[0], lastUsed: -1 }] },
    { ...valid(), modes: [{ ...valid().modes[0], totals: {} }] },
    { ...valid(), modes: [{ ...valid().modes[0], usage: {} }] },
    { ...valid(), modes: [{ ...valid().modes[0], usage: { ...valid().modes[0]!.usage, tools: {} } }] },
    { ...valid(), modes: [{ ...valid().modes[0], usage: { ...valid().modes[0]!.usage, tools: [{ name: '', count: 0, lastUsed: null }] } }] },
    { ...valid(), modes: [{ ...valid().modes[0], usage: { ...valid().modes[0]!.usage, tools: [{ name: 'a', count: 1.5, lastUsed: null }] } }] },
    { ...valid(), modes: [{ ...valid().modes[0], usage: { ...valid().modes[0]!.usage, tools: [{ name: 'a', count: 1, lastUsed: null, removed: 'yes' }] } }] },
    { ...valid(), modes: [{ ...valid().modes[0], inventory: 1 }] },
    { ...valid(), modes: [{ ...valid().modes[0], inventory: { tools: [1], mcp: [], skills: [], cli: null } }] },
    { ...valid(), modes: [{ ...valid().modes[0], inventory: { tools: [''], mcp: [], skills: [], cli: null } }] },
    { ...valid(), modes: [{ ...valid().modes[0], inventory: { tools: [], mcp: [], skills: [], cli: null, enabled: 1 } }] },
    { ...valid(), modes: [{ ...valid().modes[0], inventory: { tools: [], mcp: [], skills: [], cli: null, enabled: { tools: [1], mcp: [], skills: [], cli: null } } }] },
    { ...valid(), days: {} }, { ...valid(), days: [null] }, { ...valid(), days: [{ day: -1, modes: {} }] },
    { ...valid(), days: [{ day: 1, modes: null }] }, { ...valid(), days: [{ day: 1, modes: { '': { skills: 0 } } }] },
    { ...valid(), warnings: [1] },
  ])('rejects malformed response %#', value => {
    expect(() => parseInsightsPayload(value)).toThrow();
  });
});