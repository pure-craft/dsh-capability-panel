import { describe, expect, it } from 'vitest';
import type { InspectorPayload } from '../../src/contract.js';
import type { InsightMode, InsightsPayload } from '../../src/insights-contract.js';
import {
  ALL_MODES, cliCallCount, cliUsageFromInsights, cliUsageUrl, filterInsightRows, insightBarPercent, insightModeLabel,
  insightModeTotal, insightRows, insightSummary, insightTrend, insightsBackfillUrl, insightsUrl, resolveModeKey,
} from '../../src/client/insights-model.js';
import { insightsEn, insightsZh, insightsText } from '../../src/client/insights-locale.js';
import { INSIGHTS_CSS } from '../../src/client/insights-styles.js';

const mode = (overrides: Partial<InsightMode>): InsightMode => ({
  presetId: 'alpha', label: 'Alpha', available: true, sessions: 2, lastUsed: 100,
  totals: { skills: 1, mcp: 0, tools: 3, cli: 0 },
  usage: {
    skills: [{ name: 'loaded', count: 1, lastUsed: 100, removed: false }],
    mcp: [],
    tools: [{ name: 'used', count: 2, lastUsed: 90, removed: false }, { name: 'historic', count: 1, lastUsed: null, removed: true }],
    cli: [],
  },
  inventory: { tools: ['used', 'zero'], mcp: ['m/tool', 'm/off'], skills: ['loaded', 'never'], cli: null },
  ...overrides,
});

const alpha = mode({});
const beta = mode({
  presetId: 'beta', label: '', available: false, sessions: 1, lastUsed: 50,
  totals: { skills: 0, mcp: 1, tools: 1, cli: 2 },
  usage: {
    skills: [], mcp: [{ name: 'mcp__m__t1', count: 1, lastUsed: 50, removed: false }],
    tools: [{ name: 'read', count: 1, lastUsed: 40, removed: false }], cli: [{ name: 'git', count: 2, lastUsed: 30, removed: false }],
  },
  inventory: null,
});
const gamma = mode({
  presetId: null, label: '', available: true, sessions: 0, lastUsed: null,
  totals: { skills: 0, mcp: 0, tools: 0, cli: 0 },
  usage: { skills: [], mcp: [], tools: [], cli: [] },
  inventory: { tools: [], mcp: [], skills: [], cli: ['git'] },
});

const payload: InsightsPayload = {
  scope: 'workspace', range: '30d', cwd: '/workspace', presetId: null,
  coverage: { knownSessions: 3, indexedSessions: 3, complete: true, unknown: false },
  modes: [alpha, beta, gamma],
  days: [
    { day: 1, modes: { alpha: { skills: 1, mcp: 0, tools: 3, cli: 0 }, beta: { skills: 0, mcp: 1, tools: 1, cli: 2 } } },
    { day: 2, modes: { alpha: { skills: 0, mcp: 0, tools: 1, cli: 0 } } },
    { day: 3, modes: {} },
  ],
  warnings: [],
};
const inventory: InspectorPayload = {
  sessionId: 's',
  blocked: {},
  skills: [
    { name: 'loaded', state: 'loaded', enabled: true, loadCount: 1, source: 'bundled', provider: 'builtin' },
    { name: 'never', state: 'unloaded', enabled: false, loadCount: 0, source: 'bundled', provider: 'builtin' },
  ],
  systemTools: [
    { name: 'used', label: 'Used', enabled: true },
    { name: 'zero', label: 'Zero', enabled: true, reserved: true },
  ],
  mcp: [
    { server: 'm', enabled: false, tools: [{ name: 'm/tool', label: 'Tool', enabled: true }, { name: 'm/other', label: 'Other', enabled: true }] },
    { server: 'n', enabled: true, tools: [{ name: 'm/off', label: 'Off', enabled: false, reserved: true }] },
  ],
};

describe('insights dimension model', () => {
  it('resolves mode keys and totals', () => {
    expect(insightModeTotal(alpha.totals)).toBe(4);
    expect(resolveModeKey(payload, ALL_MODES)).toBe(ALL_MODES);
    expect(resolveModeKey(payload, 'alpha')).toBe('alpha');
    expect(resolveModeKey(payload, 'missing')).toBe(ALL_MODES);
  });

  it('uses the same localized names as the preset picker for built-in modes', () => {
    expect(insightModeLabel('zh-CN', { presetId: 'standard', label: 'standard' })).toBe('标准模式');
    expect(insightModeLabel('zh-CN', { presetId: 'cordis', label: 'cordis' })).toBe('创造模式');
    expect(insightModeLabel('en-US', { presetId: 'chat', label: 'chat' })).toBe('Chat mode');
    expect(insightModeLabel('zh-CN', { presetId: 'custom-mode', label: '自定义模式' })).toBe('自定义模式');
    expect(insightModeLabel('zh-CN', { presetId: 'standard', label: 'My Standard' })).toBe('My Standard');
    expect(insightModeLabel('zh-CN', { presetId: null, label: '' })).toBe('未指定模式');
    expect(insightModeLabel('zh-CN', { presetId: 'removed', label: '' })).toBe('removed');
  });

  it('shows one mode with inventory zeros, removed tags and current-session controls', () => {
    const tools = insightRows(payload, inventory, 'tools', 'alpha', 'most');
    expect(tools.map(row => [row.name, row.count, row.removed])).toEqual([
      ['used', 2, false], ['historic', 1, true], ['zero', 0, false],
    ]);
    expect(tools.find(row => row.name === 'used')?.control).toEqual({ kind: 'system-tool', enabled: true, reserved: false });
    expect(tools.find(row => row.name === 'zero')?.control).toEqual({ kind: 'system-tool', enabled: true, reserved: true });
    expect(tools.find(row => row.name === 'historic')?.control).toBeUndefined();

    const skills = insightRows(payload, inventory, 'skills', 'alpha', 'unused');
    expect(skills.map(row => [row.name, row.count, row.control])).toEqual([
      ['never', 0, { kind: 'skill', enabled: false, reserved: false }],
      ['loaded', 1, { kind: 'skill', enabled: true, reserved: false }],
    ]);

    const mcp = insightRows(payload, inventory, 'mcp', 'alpha', 'most');
    expect(mcp.map(row => [row.name, row.count, row.control])).toEqual([
      ['m/off', 0, { kind: 'mcp-tool', enabled: false, reserved: true }],
      ['m/tool', 0, { kind: 'mcp-tool', enabled: false, reserved: false }],
    ]);
    expect(insightRows(payload, null, 'skills', 'alpha', 'most').every(row => row.control === undefined)).toBe(true);
    expect(insightRows(payload, inventory, 'cli', '', 'most').map(row => [row.name, row.count])).toEqual([['git', 0]]);
    expect(insightRows(payload, inventory, 'cli', 'alpha', 'most')).toEqual([]);
    expect(insightRows(payload, inventory, 'tools', 'no-such-mode')).toEqual([]);
  });

  it('aggregates all modes, unions inventories and marks removed only when every use is removed', () => {
    const tools = insightRows(payload, inventory, 'tools', ALL_MODES, 'most');
    expect(tools.map(row => [row.name, row.count, row.removed])).toEqual([
      ['used', 2, false], ['historic', 1, true], ['read', 1, false], ['zero', 0, false],
    ]);
    const cli = insightRows(payload, inventory, 'cli', ALL_MODES, 'most');
    expect(cli.map(row => [row.name, row.count])).toEqual([['git', 2]]);
    expect(tools.find(row => row.name === 'used')?.modeCounts).toEqual([{ key: 'alpha', count: 2 }]);
    expect(tools.find(row => row.name === 'historic')?.modeCounts).toEqual([{ key: 'alpha', count: 1 }]);
    expect(tools.find(row => row.name === 'read')?.modeCounts).toEqual([{ key: 'beta', count: 1 }]);
    expect(tools.find(row => row.name === 'zero')?.modeCounts).toBeUndefined();
    const skills = insightRows(payload, inventory, 'skills', ALL_MODES, 'unused');
    expect(skills.map(row => [row.name, row.count])).toEqual([['never', 0], ['loaded', 1]]);
    const all = insightRows(payload, inventory, 'all', ALL_MODES, 'most');
    expect(all.find(row => row.name === 'm/off')?.category).toBe('mcp');
  });

  it('keeps different categories with the same name and merges lastUsed values', () => {
    const same = mode({
      presetId: 'x', inventory: { tools: ['same'], skills: ['same'], mcp: [], cli: null },
      usage: {
        skills: [{ name: 'same', count: 1, lastUsed: null, removed: false }],
        mcp: [],
        tools: [{ name: 'same', count: 1, lastUsed: 8, removed: false }], cli: [],
      },
    });
    const other = mode({
      presetId: 'y', inventory: { tools: ['same'], skills: [], mcp: [], cli: null },
      usage: {
        skills: [], mcp: [],
        tools: [{ name: 'same', count: 1, lastUsed: 9, removed: false }, { name: 'solo', count: 1, lastUsed: null, removed: false }], cli: [],
      },
    });
    const data: InsightsPayload = { ...payload, modes: [same, other], coverage: { ...payload.coverage, complete: false }, days: [] };
    const rows = insightRows(data, null, 'all', ALL_MODES, 'most');
    expect(rows.filter(row => row.name === 'same').map(row => [row.category, row.count])).toEqual([
      ['tools', 2], ['skills', 1],
    ]);
    const allNull = mode({
      presetId: 'z', inventory: null,
      usage: {
        skills: [{ name: 'same', count: 1, lastUsed: null, removed: false }], mcp: [],
        tools: [{ name: 'same', count: 1, lastUsed: null, removed: false }], cli: [],
      },
    });
    const onlyNull: InsightsPayload = { ...payload, modes: [same, other, allNull], coverage: { ...payload.coverage, complete: false }, days: [] };
    expect(insightRows(onlyNull, null, 'all', ALL_MODES, 'most')[0]?.lastUsed).toBe(9);
    const nullFirst: InsightsPayload = { ...payload, modes: [allNull, same], coverage: { ...payload.coverage, complete: false }, days: [] };
    expect(insightRows(nullFirst, null, 'all', ALL_MODES, 'most').find(row => row.category === 'tools')?.lastUsed).toBe(8);
    const ghost = mode({
      inventory: null,
      usage: { skills: [{ name: 'ghost', count: 1, lastUsed: null, removed: false }], mcp: [], tools: [], cli: [] },
    });
    expect(insightRows({ ...payload, modes: [ghost] }, inventory, 'skills', 'alpha', 'most')[0]?.control).toBeUndefined();
    const ghostMcp = mode({
      inventory: null,
      usage: { skills: [], mcp: [{ name: 'ghost', count: 1, lastUsed: null, removed: false }], tools: [], cli: [] },
    });
    expect(insightRows({ ...payload, modes: [ghostMcp] }, inventory, 'mcp', 'alpha', 'most')[0]?.control).toBeUndefined();
    const unknownSame = mode({ presetId: 'q', inventory: { tools: ['dup'], skills: ['dup'], mcp: [], cli: null }, usage: { skills: [], mcp: [], tools: [], cli: [] } });
    const incomplete: InsightsPayload = { ...payload, modes: [unknownSame], coverage: { ...payload.coverage, complete: false }, days: [] };
    const unknownRows = insightRows(incomplete, null, 'all', ALL_MODES, 'most');
    expect(unknownRows.map(row => [row.name, row.category, row.count])).toEqual([
      ['dup', 'skills', null], ['dup', 'tools', null],
    ]);
    const mixed = { ...payload, coverage: { ...payload.coverage, complete: false }, modes: [mode({
      inventory: { tools: ['zero'], mcp: [], skills: [], cli: null },
      usage: { skills: [], mcp: [], cli: [], tools: [
        { name: 'used', count: 2, lastUsed: 1, removed: false },
        { name: 'dup', count: 1, lastUsed: 1, removed: true },
        { name: 'sticky', count: 1, lastUsed: 1, removed: true },
      ] },
    }), mode({
      presetId: 'second',
      inventory: null,
      usage: { skills: [], mcp: [], cli: [], tools: [
        { name: 'dup', count: 2, lastUsed: 2, removed: false },
        { name: 'sticky', count: 1, lastUsed: 2, removed: true },
      ] },
    })] };
    const mixedRows = insightRows(mixed, null, 'tools', ALL_MODES, 'most');
    expect(mixedRows.map(row => [row.name, row.count, row.removed])).toEqual([
      ['dup', 3, false], ['sticky', 2, true], ['used', 2, false], ['zero', null, false],
    ]);
    expect(mixedRows.find(row => row.name === 'dup')?.modeCounts).toEqual([{ key: 'second', count: 2 }, { key: 'alpha', count: 1 }]);
    expect(mixedRows.find(row => row.name === 'zero')?.modeCounts).toBeUndefined();
    expect(insightRows(mixed, null, 'tools', ALL_MODES, 'unused').map(row => row.name)).toEqual(['sticky', 'used', 'dup', 'zero']);
    const zeroFirst: InsightsPayload = { ...payload, coverage: { ...payload.coverage, complete: false }, modes: [
      mode({ presetId: 'a', inventory: { tools: ['zero'], mcp: [], skills: [], cli: null }, usage: { skills: [], mcp: [], cli: [], tools: [] } }),
      mode({ presetId: 'b', inventory: null, usage: { skills: [], mcp: [], cli: [], tools: [
        { name: 'high', count: 5, lastUsed: 1, removed: false }, { name: 'mid', count: 3, lastUsed: 1, removed: false },
      ] } }),
    ] };
    expect(insightRows(zeroFirst, null, 'tools', ALL_MODES, 'most').map(row => [row.name, row.count])).toEqual([
      ['high', 5], ['mid', 3], ['zero', null],
    ]);
  });

  it('filters current rows, normalizes bars and encodes request dimensions', () => {
    const rows = insightRows(payload, inventory, 'tools', 'alpha', 'most');
    expect(filterInsightRows(rows, 'nothing')).toEqual([]);
    expect(filterInsightRows(rows, 'ZERO').map(row => row.name)).toEqual(['zero']);
    expect(filterInsightRows(rows, 'tools').map(row => row.name)).toEqual(['used', 'historic', 'zero']);
    expect(filterInsightRows(rows, ' ')).toBe(rows);
    expect(insightBarPercent(null, 5)).toBe(0);
    expect(insightBarPercent(0, 0)).toBe(0);
    expect(insightBarPercent(2, 4)).toBe(50);
    expect(insightBarPercent(10, 4)).toBe(100);
    expect(insightBarPercent(-1, 4)).toBe(0);
    expect(insightsUrl(undefined, 'global')).toBe('/api/capability-panel/insights?scope=global');
    expect(insightsUrl('a&b', 'workspace', '7d')).toBe('/api/capability-panel/insights?scope=workspace&session=a%26b&range=7d');
    expect(insightsUrl(undefined, 'global', 'all')).toBe('/api/capability-panel/insights?scope=global&range=all');
    expect(insightsBackfillUrl(undefined, 'global', { days: 30, sessions: 'all', presetId: null, limit: 20 }))
      .toBe('/api/capability-panel/insights/backfill?scope=global&days=30&limit=20');
    expect(insightsBackfillUrl('a&b', 'workspace', { days: null, sessions: 'main', presetId: 'alpha', limit: 100 }))
      .toBe('/api/capability-panel/insights/backfill?scope=workspace&session=a%26b&sessionKind=main&preset=alpha&limit=100');
    expect(insightsBackfillUrl(undefined, 'global', { days: 90, sessions: 'all', presetId: '', limit: null }))
      .toBe('/api/capability-panel/insights/backfill?scope=global&days=90&preset=');
  });

  it('builds trend series and summaries for all and single modes', () => {
    const all = insightTrend(payload);
    expect(all.max).toBe(8);
    expect(all.points.map(point => [point.day, point.total, point.values.tools])).toEqual([[1, 8, 4], [2, 1, 1], [3, 0, 0]]);
    const single = insightTrend(payload, 'beta', 'cli');
    expect(single.categories).toEqual(['cli']);
    expect(single.points.map(point => point.total)).toEqual([2, 0, 0]);
    const missing = insightTrend(payload, 'missing', 'tools');
    expect(missing.points.map(point => point.total)).toEqual([0, 0, 0]);
    expect(missing.max).toBe(0);
    expect(insightSummary(payload)).toEqual({ calls: 8, used: 6, removed: 1, modes: 3, sessions: 3 });
    expect(insightSummary(payload, 'alpha')).toEqual({ calls: 4, used: 3, removed: 1, modes: 1, sessions: 2 });
    expect(insightSummary(payload, 'missing')).toEqual({ calls: 0, used: 0, removed: 0, modes: 0, sessions: 0 });
    const zero = mode({ presetId: 'zero-use', usage: { skills: [], mcp: [], cli: [], tools: [{ name: 'never', count: 0, lastUsed: null, removed: false }] }, totals: { skills: 0, mcp: 0, tools: 0, cli: 0 } });
    expect(insightSummary({ ...payload, modes: [zero] }, 'zero-use')).toMatchObject({ calls: 0, used: 0, removed: 0, modes: 1 });
  });
});

describe('insights localized host-aligned UI', () => {
  it('keeps translated keys equal and has honest missing-data copy', () => {
    expect(Object.keys(insightsZh).sort()).toEqual(Object.keys(insightsEn).sort());
    expect(insightsText('zh-CN', 'unusedLabel')).toBe('未使用');
    expect(insightsText('en-US', 'count', { count: 2 })).toBe('2');
    expect(insightsText('fr', 'missing')).toBe('missing');
    expect(insightsText('en', 'count')).toBe('{count}');
    expect(insightsText('zh', 'sessionOnly')).toContain('不会自动关闭');
    expect(insightsText('en', 'incomplete')).toContain('not counted as zero');
  });
  it('uses theme tokens, category colors and content stacking instead of nested scroll', () => {
    expect(INSIGHTS_CSS).toContain('--dsw-alias-label-primary');
    expect(INSIGHTS_CSS).toContain('--ci-cat-tools:var(--dsw-alias-state-business-primary,#4176e6)');
    expect(INSIGHTS_CSS).toContain('--ci-cat-mcp:var(--dsw-alias-state-purple-primary,#7c5cfc)');
    expect(INSIGHTS_CSS).toContain('--ci-cat-skills:var(--dsw-alias-state-success-primary,#16a36a)');
    expect(INSIGHTS_CSS).toContain('--ci-cat-cli:var(--dsw-alias-state-warn-primary,#d97706)');
    expect(INSIGHTS_CSS).toContain('.ci-insights-matrix');
    expect(INSIGHTS_CSS).toContain('@container ci-preset (width<520px)');
    expect(INSIGHTS_CSS).toContain('prefers-reduced-motion:reduce');
    expect(INSIGHTS_CSS.replace(/\.ci-capability-page\{[^}]*\}/, '')).not.toMatch(/overflow(?:-y)?\s*:\s*(?:auto|scroll)\b/i);
    expect(INSIGHTS_CSS).not.toMatch(/flex\s*:\s*1\s+1\s+0(?:px|%)?\s*(?:;|})/i);
  });
});

describe('CLI tab usage projection', () => {
  it('builds workspace 30-day URLs with and without a preset filter', () => {
    expect(cliUsageUrl('a&b')).toBe('/api/capability-panel/insights?scope=workspace&range=30d&session=a%26b');
    expect(cliUsageUrl('s 1', 'alpha')).toBe('/api/capability-panel/insights?scope=workspace&range=30d&session=s+1&preset=alpha');
    expect(cliUsageUrl('s', '')).toBe('/api/capability-panel/insights?scope=workspace&range=30d&session=s&preset=');
  });

  it('projects counts for one preset or all modes and keeps incomplete zeroes unknown', () => {
    const cli = (name: string, count: number): InsightMode['usage']['cli'][number] =>
      ({ name, count, lastUsed: 1, removed: false });
    const withCli = mode({
      presetId: 'beta',
      usage: { ...beta.usage, cli: [cli('git', 2), cli('flash', 1)] },
    });
    const other = mode({
      presetId: 'alpha',
      usage: { ...alpha.usage, cli: [cli('flash', 3)] },
    });
    const data: InsightsPayload = { ...payload, presetId: null, modes: [withCli, other, gamma] };
    const single = cliUsageFromInsights(data, 'beta');
    expect(single.complete).toBe(true);
    expect(Object.fromEntries(single.counts)).toEqual({ git: 2, flash: 1 });
    expect(cliCallCount(single, 'git')).toBe(2);
    expect(cliCallCount(single, 'missing')).toBe(0);

    const all = cliUsageFromInsights(data);
    expect(Object.fromEntries(all.counts)).toEqual({ git: 2, flash: 4 });
    expect(Object.fromEntries(cliUsageFromInsights(data, '').counts)).toEqual({});

    const partial = cliUsageFromInsights({ ...data, coverage: { ...data.coverage, complete: false } }, 'beta');
    expect(partial.complete).toBe(false);
    expect(cliCallCount(partial, 'git')).toBe(2);
    expect(cliCallCount(partial, 'missing')).toBeNull();
    const unknown = cliUsageFromInsights({ ...data, coverage: { ...data.coverage, unknown: true } }, 'beta');
    expect(unknown.complete).toBe(false);
  });
});
