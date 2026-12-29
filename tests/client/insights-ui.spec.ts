import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/client/icons.js', () => ({ IconSearch: () => null, IconChevronDown: () => null }));
vi.mock('../../src/client/store.js', () => ({
  subscribe: () => () => {},
  getSnapshot: () => ({ open: false, loading: false, payload: null, error: 'session store failed' }),
  refresh: vi.fn(),
  setCapability: vi.fn(),
}));
import { InsightsBackfillDialog, InsightsKpis, InsightsMatrix, InsightsRanking, InsightsSection, InsightsTrend } from '../../src/client/insights.js';
import { DEFAULT_BACKFILL_SELECTION } from '../../src/client/insights-backfill.js';
import type { InsightMode, InsightsPayload } from '../../src/insights-contract.js';
import { insightTrend } from '../../src/client/insights-model.js';

const localeSnapshot = { active: 'zh-CN', revision: 0 };
const props = { subscribeLocale: () => () => {}, getLocaleSnapshot: () => localeSnapshot };

const mode = (overrides: Partial<InsightMode>): InsightMode => ({
  presetId: 'alpha', label: '标准模式', available: true, sessions: 2, lastUsed: 100,
  totals: { skills: 1, mcp: 0, tools: 3, cli: 0 },
  usage: {
    skills: [{ name: 'loaded', count: 1, lastUsed: 100, removed: false }],
    mcp: [], cli: [],
    tools: [{ name: 'used', count: 2, lastUsed: 90, removed: false }],
  },
  inventory: { tools: ['used', 'zero'], mcp: [], skills: ['loaded', 'never'], cli: null },
  ...overrides,
});

describe('insights section initial SSR copy and control wiring', () => {
  it('defaults to the last 30 days and keeps refresh while data loads', () => {
    const markup = renderToStaticMarkup(React.createElement(InsightsSection, props));
    expect(markup).toContain('工具洞察');
    expect(markup).toContain('全局');
    expect(markup).toMatch(/aria-pressed="true"[^>]*>近 30 天<\/button>/);
    expect(markup).toContain('近 7 天');
    expect(markup).toContain('全部时间');
    expect(markup).toContain('刷新');
    expect(markup).not.toContain('补录历史会话');
    expect(markup).not.toContain('ci-backfill-picker');
    expect(markup).not.toContain('ci-backfill-dialog');
    expect(markup).toContain('正在读取统计…');
    expect(markup).not.toContain('当前工作区');
    expect(markup).not.toContain('session store failed');
    expect(markup).not.toContain('role="switch"');
    expect(markup).not.toContain('统计口径');
    expect(markup).not.toContain('ci-insights-definitions');
  });
  it('uses current-workspace default for a session', () => {
    const markup = renderToStaticMarkup(React.createElement(InsightsSection, { ...props, sessionId: 's' }));
    expect(markup).toContain('当前工作区');
    expect(markup).toMatch(/aria-pressed="true"[^>]*>当前工作区<\/button>/);
    expect(markup).not.toContain('补录历史会话');
  });
});

describe('insights KPI actions', () => {
  const summary = { calls: 12, used: 4, modes: 2, sessions: 5, removed: 0 };

  it('places the backfill entry inside the covered sessions card', () => {
    const markup = renderToStaticMarkup(React.createElement(InsightsKpis, {
      summary: { ...summary, removed: 2 }, locale: 'zh-CN', backfilling: false, onBackfill: () => {},
    }));
    expect(markup).toContain('ci-kpi-sessions');
    expect(markup).toContain('覆盖会话');
    expect(markup).toContain('ci-kpi-action');
    expect(markup).toContain('aria-label="点击补录历史会话"');
    expect(markup).toContain('title="点击补录历史会话"');
    expect(markup).toMatch(/<button[^>]*class="ci-kpi-action"[^>]*>点击补录<\/button>/);
    expect(markup).toContain('ci-kpi-warn');
    expect(markup).toMatch(/class="ci-kpi-foot"/);
    expect(markup).toContain('ci-kpi-hint');
    expect(markup).toContain('按能力分别累计');
    expect(markup).toContain('至少调用 1 次');
    expect(markup).toContain('历史调用但当前已不存在');
  });

  it('opens a dialog with time, session type, mode and limit filters', () => {
    const markup = renderToStaticMarkup(React.createElement(InsightsBackfillDialog, {
      locale: 'zh-CN', modes: [mode({}), mode({ presetId: null, label: '', totals: { skills: 0, mcp: 0, tools: 0, cli: 0 } })],
      initial: DEFAULT_BACKFILL_SELECTION, onStart: () => {}, onCancel: () => {},
    }));
    expect(markup).toContain('class="ci-backfill-backdrop"');
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain('aria-labelledby=');
    expect(markup).toContain('补录历史会话');
    expect(markup).toContain('按会话从新到旧补录所选范围内尚未统计的会话');
    expect(markup).toContain('会话创建时间');
    expect(markup).toContain('最近 7 天');
    expect(markup).toContain('最近 30 天');
    expect(markup).toContain('最近 90 天');
    expect(markup).toContain('全部时间');
    expect(markup).toContain('会话类型');
    expect(markup).toContain('全部会话');
    expect(markup).toContain('仅主会话');
    expect(markup).toContain('模式');
    expect(markup).toContain('全部模式');
    expect(markup).toContain('标准模式');
    expect(markup).toContain('未指定模式');
    expect(markup).toContain('本次最多处理');
    expect(markup).toContain('最多 20 个会话');
    expect(markup).toContain('最多 100 个会话');
    expect(markup).toContain('不设数量上限');
    expect(markup).toMatch(/aria-pressed="true"[^>]*>最近 30 天<\/button>/);
    expect(markup).toMatch(/aria-pressed="true"[^>]*>全部会话<\/button>/);
    expect(markup).toMatch(/aria-pressed="true"[^>]*>全部模式<\/button>/);
    expect(markup).toMatch(/aria-pressed="true"[^>]*>最多 20 个会话<\/button>/);
    expect(markup).toContain('将补录：最近 30 天 · 全部会话 · 全部模式 · 最多 20 个会话。');
    expect(markup).toContain('aria-label="关闭"');
    expect(markup).toContain('开始补录');
    expect(markup).toContain('取消');
    expect(markup).not.toContain('ci-backfill-picker');
  });

  it('disables the card action and swaps copy while backfilling', () => {
    const markup = renderToStaticMarkup(React.createElement(InsightsKpis, {
      summary, locale: 'zh-CN', backfilling: true, onBackfill: () => {},
    }));
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('disabled=""');
    expect(markup).toContain('aria-label="正在补录所选范围内的历史会话，请稍候…"');
    expect(markup).toMatch(/<button[^>]*class="ci-kpi-action"[^>]*>补录中<\/button>/);
  });
});

describe('insights visual components', () => {
  it('renders mode × category matrix with accessible drilldown buttons', () => {
    const removed = mode({ presetId: 'old', label: '旧模式', available: false, sessions: 1, totals: { skills: 0, mcp: 5, tools: 0, cli: 0 } });
    const builtin = mode({ presetId: 'standard', label: 'standard', sessions: 1, totals: { skills: 0, mcp: 0, tools: 2, cli: 0 } });
    const markup = renderToStaticMarkup(React.createElement(InsightsMatrix, {
      modes: [mode({}), removed, builtin], locale: 'zh-CN', selectedMode: 'alpha', selectedCategory: 'tools', onSelect: () => {},
    }));
    expect(markup).toContain('模式 × 场景分布');
    expect(markup).toContain('标准模式');
    expect(markup).toContain('旧模式');
    expect(markup).not.toContain('>standard<');
    expect(markup).toContain('模式已移除');
    expect(markup).toContain('aria-label="标准模式 工具: 3"');
    expect(markup).toMatch(/aria-pressed="true"[^>]*>3<\/button>/);
    expect(markup).toContain('ci-heat-4');
    expect(markup).toContain('ci-matrix-colhead');
  });

  it('renders stacked daily trend with legend and honest empty state', () => {
    const payload: InsightsPayload = {
      scope: 'global', range: '7d', cwd: null, presetId: null,
      coverage: { knownSessions: 1, indexedSessions: 1, complete: true, unknown: false },
      modes: [mode({})],
      days: [
        { day: 1, modes: { alpha: { skills: 1, mcp: 0, tools: 3, cli: 0 } } },
        { day: 2, modes: { alpha: { skills: 0, mcp: 2, tools: 0, cli: 1 } } },
      ],
      warnings: [],
    };
    const markup = renderToStaticMarkup(React.createElement(InsightsTrend, { trend: insightTrend(payload), locale: 'zh-CN' }));
    expect(markup).toContain('ci-trend-chart');
    expect(markup).toContain('ci-trend-summary');
    expect(markup).toContain('区间合计');
    expect(markup).toContain('7 次');
    expect(markup).toContain('日均');
    expect(markup).toContain('3.5 次');
    expect(markup).toContain('峰值日');
    expect(markup).toContain('01-02 · 4 次');
    expect(markup).toContain('visx-bar-stack');
    expect(markup).toContain('ci-trend-bars');
    expect(markup).toContain('ci-trend-average-line');
    expect(markup).toContain('ci-trend-average-label');
    expect(markup).toContain('日均 3.5');
    expect(markup).toContain('ci-trend-hit');
    expect(markup).toContain('ci-trend-dot ci-cat-bg-tools');
    expect(markup).toContain('ci-trend-dot ci-cat-bg-mcp');
    expect(markup).toContain('ci-trend-dot ci-cat-bg-cli');
    expect(markup).toContain('01-02');
    expect(markup).toContain('工具');
    expect(markup).toContain('CLI');
    expect(markup).toContain('ci-sr-only');
    expect(markup).toContain('1970-01-02');
    const empty = renderToStaticMarkup(React.createElement(InsightsTrend, { trend: insightTrend({ ...payload, days: [] }), locale: 'zh-CN' }));
    expect(empty).toContain('该时间范围内暂无调用趋势');
  });

  it('renders Visx ranking chart, removed tags, unused/unknown states and session controls', () => {
    const rows = [
      { name: 'first', label: 'First tool with a long capability name for truncation', category: 'tools' as const, count: 20, removed: false, lastUsed: null },
      { name: 'second', label: 'Second tool', category: 'tools' as const, count: 5, removed: true, lastUsed: null },
      { name: 'zero', label: 'Zero tool', category: 'skills' as const, count: 0, removed: false, lastUsed: null },
      { name: 'unknown', label: '未知工具', category: 'cli' as const, count: null, removed: false, lastUsed: null },
    ];
    const markup = renderToStaticMarkup(React.createElement(InsightsRanking, {
      rows, locale: 'zh-CN', category: 'all',
      renderControl: (row) => row.name === 'second' ? React.createElement('button', null, 'Session toggle') : null,
    }));
    expect(markup).toContain('能力排行');
    expect(markup).toContain('ci-ranking-canvas');
    expect(markup).toContain('ci-ranking-bar ci-cat-fill-tools');
    expect(markup).toContain('ci-ranking-hit');
    expect(markup).toContain('ci-ranking-label');
    expect(markup).toContain('ci-ranking-value');
    expect(markup).toContain('ci-ranking-share');
    expect(markup).toContain('ci-ranking-rank');
    expect(markup).not.toContain('ci-ranking-track');
    expect(markup).toContain('>80%</text>');
    expect(markup).toContain('ci-ranking-legend');
    expect(markup).toContain('ci-ranking-chart');
    expect(markup).toContain('ci-ranking-details');
    expect(markup).toContain('全部明细（4 项）');
    expect(markup).toMatch(/<details[^>]*class="ci-ranking-details"[^>]*open/);
    expect(markup.match(/ci-ranking-bar ci-cat-fill-/g)).toHaveLength(2);
    expect(markup).toContain('>20</text>');
    expect(markup).toContain('>5</text>');
    expect(markup).toContain('>0</text>');
    expect(markup).toContain('>—</text>');
    expect(markup).toContain('ci-row-used');
    expect(markup).toContain('ci-row-idle');
    expect(markup).toContain('未使用');
    expect(markup).toContain('数据不足');
    expect(markup).toContain('已移除');
    expect(markup).toContain('占比 80%');
    expect(markup).toContain('Session toggle');
    expect(markup).toContain('First tool with a long capability name for truncation');
    expect(renderToStaticMarkup(React.createElement(InsightsRanking, {
      rows: [], locale: 'zh-CN', category: 'all', renderControl: () => null,
    }))).toBe('');
  });

  it('caps the ranking chart and keeps remaining capabilities in collapsed details', () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({
      name: `tool-${index}`, label: `Tool ${index}`, category: 'tools' as const, count: 12 - index, removed: false, lastUsed: null,
    }));
    const markup = renderToStaticMarkup(React.createElement(InsightsRanking, {
      rows, locale: 'zh-CN', category: 'tools', renderControl: () => null,
    }));
    expect(markup).toContain('展示前 10 项，共 12 项');
    expect(markup.match(/ci-ranking-bar ci-cat-fill-/g)).toHaveLength(10);
    expect(markup).not.toMatch(/<details[^>]*ci-ranking-details[^>]*open/);
    expect(markup).toContain('Tool 11');
  });
});