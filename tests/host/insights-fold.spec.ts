import { describe, expect, it } from 'vitest';
import { applyInsights, createInsightsDefinition, extractShellCommands, initInsights, insightsModeKey,
  insightsStateV2Schema, legacyInsightsStateSchema, normalizeInsightsState, UTC_DAY_MS } from '../../src/host/insights-fold.js';
import type { InsightsEvent } from '../../src/host/insights-fold.js';
const event = (type: string, seq: number, data: unknown, time = seq): InsightsEvent => ({ type, seq, time, data });

describe('insights fold', () => {
  it('handles caps, timestamps, malformed wrappers and repeated identities', () => {
    let state = initInsights({ id: 'a', agentPreset: 'base' }, 0);
    expect(applyInsights(state, event('agent-preset/selected', 0, { agentPreset: 'base' }))).toBe(state);
    for (const message of [{}, { source: {} }, { source: { kind: 'skill-invocation', name: '' } }]) expect(applyInsights(state, event('user/message', 0, message))).toBe(state);
    state = applyInsights(state, event('tool/call', 1, { name: 'read' }, NaN));
    expect(state.undated).toBe(true);
    state = applyInsights(state, event('tool/call', 2, { name: 'read' }, 5));
    state = applyInsights(state, event('tool/call', 3, { name: 'read' }, 2));
    expect(state.tools['read']).toEqual({ count: 3, lastUsed: 5 });
    expect(state.modes['base']?.tools['read']).toEqual({ count: 3, lastUsed: 5 });
    for (const content of [undefined, [null, { text: 5 }, { text: 'not a wrapper' }]]) {
      state = applyInsights(state, event('tool/call', 4, { name: 'skill', callId: 's' }));
      state = applyInsights(state, event('tool/call', 5, { name: 'skill', callId: 's' }));
      state = applyInsights(state, event('tool/result', 6, { message: { toolCallId: 's', content } }));
    }
    state = applyInsights(state, event('tool/call', 7, { name: 'skill', callId: 's' }));
    state = applyInsights(state, event('tool/result', 8, { error: {}, message: { toolCallId: 's' } }));
    state.pending = Array.from({ length: 200 }, (_, i) => String(i));
    state = applyInsights(state, event('tool/call', 9, { name: 'skill', callId: 'extra' }));
    expect(state.limited).toBe(true);
    expect(state.pending).toHaveLength(200);
    expect(state.pending).not.toContain('0');
    expect(state.pending).toContain('199');
    expect(state.pending.at(-1)).toBe('extra');
    state.limited = false;
    state.tools = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [String(i), { count: 1, lastUsed: null }]));
    state = applyInsights(state, event('tool/call', 10, { name: 'overflow' }));
    expect(state.limited).toBe(true);
    expect(Object.keys(state.tools)).toHaveLength(2000);
    expect(state.tools).not.toHaveProperty('overflow');
    state = applyInsights(state, event('tool/call', 11, { name: '1999' }));
    expect(state.tools['1999']).toEqual({ count: 2, lastUsed: 11 });
    expect(Object.keys(state.tools)).toHaveLength(2000);
  });
  it('counts calls but only successful paired skill content and explicit invocations', () => {
    let state = initInsights({ id: 'a' }, 0);
    state = applyInsights(state, event('tool/call', 0, { name: 'skill', callId: 's', arguments: '{"name":"fake"}' }));
    expect(state.skills).toEqual({});
    state = applyInsights(state, event('tool/result', 1, { message: { source: { callId: 's' }, content: [{ type: 'text', text: '<skill_content name="real">' }] } }));
    state = applyInsights(state, event('tool/result', 2, { message: { source: { callId: 's' }, content: [{ text: '<skill_content name="real">' }] } }));
    state = applyInsights(state, event('developer/message', 3, { message: { source: { kind: 'skill-invocation', name: 'explicit' } } }));
    expect(state.tools).toEqual({ skill: { count: 1, lastUsed: 0 } });
    expect(state.skills).toEqual({ real: { count: 1, lastUsed: 1 }, explicit: { count: 1, lastUsed: 3 } });
  });
  it('does not duplicate inherited activity but restores inherited preset selections', () => {
    let state = initInsights({ id: 'fork', agentPreset: 'old' }, 3);
    state = applyInsights(state, event('agent-preset/selected', 0, { agentPreset: 'new' }));
    const inherited = applyInsights(state, event('tool/call', 1, { name: 'read' }));
    expect(inherited).toBe(state);
    state = applyInsights(state, event('tool/call', 3, { name: 'read' }));
    expect(state.presetId).toBe('new');
    expect(state.tools['read']?.count).toBe(1);
    expect(state.modes['new']?.tools['read']?.count).toBe(1);
  });
  it('rejects failures, quotations, missing pairs and malformed events', () => {
    let state = initInsights({ id: 'a' }, 0);
    for (const item of [event('tool/result', 0, { message: { content: [{ text: '<skill_content name="quote">' }] } }), event('tool/call', 1, null), event('ignored', 2, {})]) expect(applyInsights(state, item)).toBe(state);
    state = applyInsights(state, event('tool/call', 3, { name: 'skill', callId: 's' }));
    state = applyInsights(state, event('tool/result', 4, { message: { toolCallId: 's', isError: true, content: [{ text: '<skill_content name="failed">' }] } }));
    expect(state.skills).toEqual({});
    expect(state.pending).toEqual([]);
    expect(createInsightsDefinition().stateVersion).toBe(4);
    expect(createInsightsDefinition().wire.view(state)).toBe(state);
    expect(createInsightsDefinition().stateSchema.parse(state)).toEqual(state);
  });
  it('attributes daily usage to the preset active at call time and splits shell commands into CLI', () => {
    const day = 20_000;
    let state = initInsights({ id: 'a', agentPreset: 'base' }, 0);
    state = applyInsights(state, event('tool/call', 0, { name: 'read' }, day * UTC_DAY_MS + 5));
    state = applyInsights(state, event('agent-preset/selected', 1, { agentPreset: 'next' }));
    state = applyInsights(state, event('tool/call', 2, {
      name: 'bash', arguments: JSON.stringify({ command: 'git status && npm test\n/usr/bin/gh.exe pr view' }),
    }, day * UTC_DAY_MS + 10));
    expect(state.modes['base']?.tools['read']).toEqual({ count: 1, lastUsed: day * UTC_DAY_MS + 5 });
    expect(state.modes['next']?.tools['bash']?.count).toBe(1);
    expect(state.modes['next']?.cli).toEqual({
      git: { count: 1, lastUsed: day * UTC_DAY_MS + 10 },
      npm: { count: 1, lastUsed: day * UTC_DAY_MS + 10 },
      gh: { count: 1, lastUsed: day * UTC_DAY_MS + 10 },
    });
    expect(state.daily[String(day)]?.modes['base']?.tools['read']?.count).toBe(1);
    expect(state.daily[String(day)]?.modes['next']?.cli['git']?.count).toBe(1);
    state = applyInsights(state, event('tool/call', 3, { name: 'pwsh' }, day * UTC_DAY_MS + 20));
    expect(state.modes['next']?.tools['pwsh']?.count).toBe(1);
    expect(state.modes['next']?.cli['pwsh']).toBeUndefined();
  });
  it('retains 60 days, drops the oldest bucket and ignores out-of-order old days in daily data', () => {
    const start = 30_000;
    let state = initInsights({ id: 'a', agentPreset: 'base' }, 0);
    for (let i = 0; i < 62; i++) {
      state = applyInsights(state, event('tool/call', i, { name: 'read' }, (start + i) * UTC_DAY_MS + 1));
    }
    expect(Object.keys(state.daily)).toHaveLength(60);
    expect(state.droppedThroughDay).toBe(start + 1);
    state = applyInsights(state, event('tool/call', 62, { name: 'read' }, start * UTC_DAY_MS + 1));
    expect(state.tools['read']?.count).toBe(63);
    expect(state.modes['base']?.tools['read']?.count).toBe(63);
    expect(state.daily[String(start)]).toBeUndefined();
    expect(state.daily[String(start + 61)]?.modes['base']?.tools['read']?.count).toBe(1);
  });
  it('extracts bounded executable names from structured and string arguments', () => {
    const command = 'git status && npm test | sed -n 1p\nFOO=1 /usr/bin/gh.exe pr view; cd /tmp; "quoted" x; echo $HOME; /';
    expect(extractShellCommands(JSON.stringify({ command }))).toEqual(['git', 'npm', 'sed', 'gh']);
    expect(extractShellCommands({ command })).toEqual(['git', 'npm', 'sed', 'gh']);
    expect(extractShellCommands('{bad')).toEqual([]);
    expect(extractShellCommands('{}')).toEqual([]);
    expect(extractShellCommands(JSON.stringify({ command: '   ' }))).toEqual([]);
    expect(extractShellCommands({ command: 'FOO=bar' })).toEqual([]);
    expect(extractShellCommands(5)).toEqual([]);
    const many = Array.from({ length: 25 }, (_, i) => `cmd${i}`).join(';');
    expect(extractShellCommands({ command: many })).toHaveLength(20);
    expect(extractShellCommands({ command: 'a'.repeat(70) })[0]).toHaveLength(64);
    expect(extractShellCommands({ command: 'cd /tmp; export X=1; source foo' })).toEqual([]);
    expect(extractShellCommands({ command: ';git status' })).toEqual(['git']);
    expect(extractShellCommands({ command: 'git status; git diff; git log' })).toEqual(['git']);
  });
  it('normalizes v1 and v2 stored states into the current mode-aware shape', () => {
    const current = initInsights({ id: 'a', agentPreset: 'base' }, 0);
    expect(normalizeInsightsState(insightsStateV2Schema.parse({ ...current }))).toMatchObject({ dated: true });
    expect(normalizeInsightsState(current).state).toEqual(current);
    const v2 = insightsStateV2Schema.parse({
      inherited: 0, presetId: 'base', tools: { read: { count: 2, lastUsed: 5 } }, skills: { demo: { count: 1, lastUsed: 6 } },
      pending: [], limited: false,
      daily: { '10': { tools: { read: { count: 2, lastUsed: 5 } }, skills: { demo: { count: 1, lastUsed: 6 } } } },
      droppedThroughDay: null, undated: false,
    });
    const normalizedV2 = normalizeInsightsState(v2);
    expect(normalizedV2.dated).toBe(true);
    expect(normalizedV2.state.cli).toEqual({});
    expect(normalizedV2.state.modes['base']).toEqual({
      tools: { read: { count: 2, lastUsed: 5 } }, skills: { demo: { count: 1, lastUsed: 6 } }, cli: {},
    });
    expect(normalizedV2.state.daily['10']?.modes['base']?.tools['read']?.count).toBe(2);
    const v1 = legacyInsightsStateSchema.parse({
      tools: { read: { count: 1, lastUsed: null } }, skills: {}, inherited: 0, limited: false, presetId: 'legacy', pending: [],
    });
    const normalizedV1 = normalizeInsightsState(v1);
    expect(normalizedV1.dated).toBe(false);
    expect(normalizedV1.state.daily).toEqual({});
    expect(normalizedV1.state.modes['legacy']?.tools['read']?.count).toBe(1);
    expect(insightsModeKey(null)).toBe('');
  });
});