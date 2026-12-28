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
import { InsightsKpis, InsightsMatrix, InsightsRanking, InsightsSection, InsightsTrend } from '../../src/client/insights.js';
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
    expect(markup).toContain('aria-label="补录历史会话"');
    expect(markup).toContain('title="补录历史会话"');
    expect(markup).toMatch(/<button[^>]*class="ci-kpi-action"[^>]*>补录<\/button>/);
    expect(markup).toContain('ci-kpi-warn');
    expect(markup).toMatch(/class="ci-kpi-foot"/);
    expect(markup).toContain('ci-kpi-hint');
    expect(markup).toContain('按能力分别累计');
    expect(markup).toContain('至少调用 1 次');
    expect(markup).toContain('历史调用但当前已不存在');
  });

  it('disables the card action and swaps copy while backfilling', () => {
    const markup = renderToStaticMarkup(React.createElement(InsightsKpis, {
      summary, locale: 'zh-CN', backfilling: true, onBackfill: () => {},
    }));
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('disabled=""');
    expect(markup).toContain('aria-label="正在补录历史会话，请稍候…"');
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
    expect(markup).toContain('role="img"');
    expect(markup).toContain('ci-trend-seg ci-cat-bg-tools');
    expect(markup).toContain('ci-trend-seg ci-cat-bg-mcp');
    expect(markup).toContain('ci-trend-seg ci-cat-bg-cli');
    expect(markup).toContain('01-02');
    expect(markup).toContain('工具');
    expect(markup).toContain('CLI');
    const empty = renderToStaticMarkup(React.createElement(InsightsTrend, { trend: insightTrend({ ...payload, days: [] }), locale: 'zh-CN' }));
    expect(empty).toContain('该时间范围内暂无调用趋势');
  });

  it('renders ranking bars, removed tags, unused/unknown states and session controls', () => {
    const rows = [
      { name: 'first', label: 'First tool', category: 'tools' as const, count: 20, removed: false, lastUsed: null },
      { name: 'second', label: 'Second tool', category: 'tools' as const, count: 5, removed: true, lastUsed: null },
      { name: 'zero', label: 'Zero tool', category: 'skills' as const, count: 0, removed: false, lastUsed: null },
      { name: 'unknown', label: 'Unknown tool', category: 'cli' as const, count: null, removed: false, lastUsed: null },
    ];
    const markup = renderToStaticMarkup(React.createElement(InsightsRanking, {
      rows, locale: 'zh-CN', category: 'all',
      renderControl: (row) => row.name === 'second' ? React.createElement('button', null, 'Session toggle') : null,
    }));
    expect(markup).toContain('能力排行');
    expect([...markup.matchAll(/style="width:(\d+)%"/g)].map((match) => match[1])).toEqual(['100', '25']);
    expect(markup.match(/class="ci-insights-meter"/g)).toHaveLength(2);
    expect(markup).toContain('ci-row-used');
    expect(markup).toContain('ci-row-idle');
    expect(markup).toContain('未使用');
    expect(markup).toContain('数据不足');
    expect(markup).toContain('已移除');
    expect(markup).toContain('占比 80%');
    expect(markup).toContain('Session toggle');
    expect(markup).toContain('<span>0</span><span>20</span>');
    expect(renderToStaticMarkup(React.createElement(InsightsRanking, {
      rows: [], locale: 'zh-CN', category: 'all', renderControl: () => null,
    }))).toBe('');
  });
});