import * as React from 'react';
import { CapabilitySearch, CategoryFilter } from './capability-filters.js';
import type { InsightCategory, InsightMode, InsightsPayload, InsightsRange } from '../insights-contract.js';
import { DEFAULT_INSIGHTS_RANGE, INSIGHT_CATEGORIES, insightsModeKey, isInsightsRange } from '../insights-contract.js';
import { parseInsightsPayload } from '../insights-wire.js';
import { getSnapshot, subscribe, refresh, setCapability } from './store.js';
import { capabilitySwitch } from './switch.js';
import { insightsText } from './insights-locale.js';
import {
  ALL_MODES, filterInsightRows, insightBarPercent, insightModeLabel, insightModeTotal, insightRows, insightSummary, insightTrend,
  insightsUrl, resolveModeKey, type InsightCategoryFilter, type InsightOrder, type InsightRow, type InsightTrendPoint,
} from './insights-model.js';
export { INSIGHTS_CSS } from './insights-styles.js';

export interface InsightsSectionProps {
  readonly sessionId?: string;
  readonly initialScope?: 'workspace' | 'global';
  readonly subscribeLocale: (listener: () => void) => () => void;
  readonly getLocaleSnapshot: () => { readonly active: string; readonly revision: number };
}

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { credentials: 'same-origin', ...init });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function categoryLabel(locale: string, category: InsightCategory | 'all'): string {
  if (category === 'all') return insightsText(locale, 'allCategories');
  const key = category === 'tools' ? 'catTools' : category === 'mcp' ? 'catMcp' : category === 'skills' ? 'catSkills' : 'catCli';
  return insightsText(locale, key);
}

function dayLabel(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(5, 10);
}

function ModeChips({ modes, locale, selectedMode, onSelect }: {
  modes: readonly InsightMode[];
  locale: string;
  selectedMode: string;
  onSelect: (modeKey: string) => void;
}): React.ReactElement {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const total = modes.reduce((sum, mode) => sum + insightModeTotal(mode.totals), 0);
  const format = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  return h('div', { className: 'ci-insights-chips', role: 'group', 'aria-label': text('mode') },
    h('button', { type: 'button', className: 'ci-mode-chip', 'aria-pressed': selectedMode === ALL_MODES, onClick: () => { onSelect(ALL_MODES); } },
      text('allModes'), h('span', { className: 'ci-mode-chip-count' }, format.format(total))),
    ...modes.map((mode) => {
      const key = insightsModeKey(mode.presetId);
      const label = insightModeLabel(locale, mode);
      const modeTotal = insightModeTotal(mode.totals);
      return h('button', {
        key: `mode:${key}`, type: 'button', className: `ci-mode-chip${modeTotal === 0 ? ' ci-mode-chip-empty' : ''}`, 'aria-pressed': selectedMode === key,
        title: mode.available ? label : text('modeRemoved'),
        onClick: () => { onSelect(key); },
      }, label, mode.available ? null : h('span', { className: 'ci-tag ci-tag-removed' }, text('modeRemoved')),
      h('span', { className: 'ci-mode-chip-count' }, format.format(modeTotal)));
    }));
}

export function InsightsKpis({ summary, locale, backfilling, onBackfill }: {
  summary: ReturnType<typeof insightSummary>;
  locale: string;
  backfilling: boolean;
  onBackfill: () => void;
}): React.ReactElement {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const format = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  const cards = [
    ['kpiCalls', summary.calls, 'kpiCallsHint'],
    ['kpiUsed', summary.used, 'kpiUsedHint'],
    ['kpiModes', summary.modes, 'kpiModesHint'],
    ['kpiSessions', summary.sessions, 'kpiSessionsHint'],
    ['kpiRemoved', summary.removed, 'kpiRemovedHint'],
  ] as const;
  return h('div', { className: 'ci-insights-kpis' }, ...cards.map(([label, value, hint]) => {
    const isSessions = label === 'kpiSessions';
    const labelNode = h('span', { className: 'ci-kpi-label' }, text(label));
    return h('div', {
      key: label, className: `ci-insights-kpi${isSessions ? ' ci-kpi-sessions' : ''}${label === 'kpiRemoved' && value > 0 ? ' ci-kpi-warn' : ''}`,
    }, h('span', { className: 'ci-kpi-value' }, format.format(value)),
    isSessions ? h('div', { className: 'ci-kpi-foot' }, labelNode, h('button', {
      type: 'button', className: 'ci-kpi-action', title: text(backfilling ? 'backfilling' : 'backfill'),
      'aria-label': text(backfilling ? 'backfillLoading' : 'backfill'), 'aria-busy': backfilling, disabled: backfilling, onClick: onBackfill,
    }, text(backfilling ? 'backfillBusyShort' : 'backfillShort'))) : labelNode,
    h('span', { className: 'ci-kpi-hint' }, text(hint)));
  }));
}

export function InsightsMatrix({ modes, locale, selectedMode, selectedCategory, onSelect }: {
  modes: readonly InsightMode[];
  locale: string;
  selectedMode: string;
  selectedCategory: InsightCategoryFilter;
  onSelect: (modeKey: string, category: InsightCategoryFilter) => void;
}): React.ReactElement {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const format = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  let maxCell = 0;
  for (const mode of modes) for (const category of INSIGHT_CATEGORIES) maxCell = Math.max(maxCell, mode.totals[category]);
  const heat = (value: number): string => {
    if (value <= 0 || maxCell <= 0) return 'ci-heat-0';
    return `ci-heat-${Math.max(1, Math.ceil(value / maxCell * 4))}`;
  };
  return h('div', { className: 'ci-insights-matrix', role: 'table', 'aria-label': text('matrixTitle') },
    h('div', { className: 'ci-matrix-row ci-matrix-head', role: 'row' },
      h('span', { className: 'ci-matrix-corner', role: 'columnheader' }, text('mode')),
      ...INSIGHT_CATEGORIES.map(category => h('span', { key: category, role: 'columnheader', className: 'ci-matrix-colhead' }, categoryLabel(locale, category))),
      h('span', { className: 'ci-matrix-colhead ci-matrix-total-head', role: 'columnheader' }, text('total'))),
    ...modes.map((mode) => {
      const key = insightsModeKey(mode.presetId);
      const label = insightModeLabel(locale, mode);
      return h('div', { key: `row:${key}`, className: 'ci-matrix-row', role: 'row' },
        h('button', {
          type: 'button', role: 'rowheader', className: 'ci-matrix-mode', 'aria-pressed': selectedMode === key,
          title: text('sessions', { count: mode.sessions }), onClick: () => { onSelect(key, 'all'); },
        }, h('span', { className: 'ci-matrix-mode-name' }, label),
        mode.available ? null : h('span', { className: 'ci-tag ci-tag-removed' }, text('modeRemoved'))),
        ...INSIGHT_CATEGORIES.map(category => h('button', {
          key: category, type: 'button', className: `ci-matrix-cell ${heat(mode.totals[category])}`,
          'aria-pressed': selectedMode === key && selectedCategory === category,
          'aria-label': `${label} ${categoryLabel(locale, category)}: ${format.format(mode.totals[category])}`,
          onClick: () => { onSelect(key, category); },
        }, format.format(mode.totals[category]))),
        h('span', { className: 'ci-matrix-cell ci-matrix-total' }, format.format(insightModeTotal(mode.totals))));
    }));
}

export function InsightsTrend({ trend, locale }: {
  trend: { points: readonly InsightTrendPoint[]; max: number; categories: readonly InsightCategory[] };
  locale: string;
}): React.ReactElement {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const format = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  const { points, max, categories } = trend;
  if (max === 0 || points.length === 0) return h('p', { className: 'ci-insights-message' }, text('trendEmpty'));
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const middle = points[Math.floor(points.length / 2)]!;
  return h('figure', { className: 'ci-insights-chart ci-trend-chart' },
    h('div', { className: 'ci-trend-plot-wrap' },
      h('div', { className: 'ci-trend-yaxis', 'aria-hidden': true },
        h('span', null, format.format(max)), h('span', null, format.format(Math.round(max / 2))), h('span', null, '0')),
      h('div', { className: 'ci-trend-plot', role: 'img', 'aria-label': text('trendTitle') },
        ...points.map((point) => {
          const description = `${dayLabel(point.day)} · ${categories.map(category => `${categoryLabel(locale, category)} ${point.values[category]}`).join(' · ')}`;
          return h('div', { key: point.day, className: 'ci-trend-col', title: description },
            h('div', { className: 'ci-trend-stack', style: { height: `${point.total / max * 100}%` } },
              ...categories.map((category) => point.values[category] <= 0 ? null : h('span', {
                key: category, className: `ci-trend-seg ci-cat-bg-${category}`,
                style: { height: `${point.values[category] / point.total * 100}%` },
              }))));
        }))),
    h('div', { className: 'ci-trend-xaxis', 'aria-hidden': true },
      h('span', null, dayLabel(first.day)), h('span', null, dayLabel(middle.day)), h('span', null, dayLabel(last.day))),
    h('div', { className: 'ci-trend-legend' }, ...categories.map(category =>
      h('span', { key: category, className: 'ci-trend-legend-item' },
        h('span', { className: `ci-trend-dot ci-cat-bg-${category}`, 'aria-hidden': true }), categoryLabel(locale, category)))));
}

export function InsightsRanking({ rows, locale, category, renderControl }: {
  rows: readonly InsightRow[];
  locale: string;
  category: InsightCategoryFilter;
  renderControl: (row: InsightRow) => React.ReactElement | null;
}): React.ReactElement | null {
  if (rows.length === 0) return null;
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const format = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  const maximum = rows.reduce((max, row) => Math.max(max, row.count ?? 0), 0);
  const totalCount = rows.reduce((sum, row) => sum + (row.count ?? 0), 0);
  return h('figure', { className: 'ci-insights-chart ci-insights-ranking' },
    h('figcaption', { className: 'ci-insights-caption' }, text('detailTitle'), category === 'all' ? '' : ` · ${categoryLabel(locale, category)}`),
    h('ol', { className: 'ci-insights-list', role: 'list' }, ...rows.map((row, index) => {
      const count = row.count === null ? text('unknown') : row.count === 0 ? text('unusedLabel') : text('count', { count: format.format(row.count) });
      const share = row.count !== null && row.count > 0 && totalCount > 0
        ? text('share', { value: Math.round(row.count / totalCount * 100) }) : null;
      const hasUsage = row.count !== null && row.count > 0;
      return h('li', { key: `${row.category}:${row.name}`, className: `ci-insights-row ${hasUsage ? 'ci-row-used' : 'ci-row-idle'}` },
        h('span', { className: 'ci-insights-rank', 'aria-hidden': true }, index + 1),
        h('div', { className: 'ci-insights-row-main' },
          h('div', { className: 'ci-insights-row-head' },
            h('span', { className: 'ci-insights-name', title: row.name }, row.label),
            category === 'all' ? h('span', { className: 'ci-tag' }, categoryLabel(locale, row.category)) : null,
            row.removed ? h('span', { className: 'ci-tag ci-tag-removed', title: text('removedHint') }, text('removedTag')) : null)),
        h('div', { className: 'ci-insights-row-stats' },
          h('span', { className: 'ci-insights-count' }, count),
          share === null ? null : h('span', { className: 'ci-insights-share' }, share)),
        hasUsage ? h('span', { className: 'ci-insights-meter', 'aria-hidden': true },
          h('span', { className: `ci-insights-meter-fill ci-cat-bg-${row.category}`, style: { width: `${insightBarPercent(row.count, maximum)}%` } })) : null,
        h('span', { className: 'ci-insights-row-control' }, renderControl(row)));
    })),
    maximum > 0 ? h('div', { className: 'ci-insights-axis', 'aria-hidden': true }, h('span', null, '0'), h('span', null, format.format(maximum))) : null);
}

export function InsightsSection(props: InsightsSectionProps): React.ReactElement {
  const h = React.createElement;
  const locale = React.useSyncExternalStore(props.subscribeLocale, props.getLocaleSnapshot, props.getLocaleSnapshot).active;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const session = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [scope, setScope] = React.useState<'workspace' | 'global'>(props.initialScope ?? (props.sessionId === undefined ? 'global' : 'workspace'));
  const effectiveScope = props.sessionId === undefined ? 'global' : scope;
  const [range, setRange] = React.useState<InsightsRange>(DEFAULT_INSIGHTS_RANGE);
  const [mode, setMode] = React.useState<string>(ALL_MODES);
  const [category, setCategory] = React.useState<InsightCategoryFilter>('all');
  const [query, setQuery] = React.useState('');
  const [order, setOrder] = React.useState<InsightOrder>('most');
  const [response, setResponse] = React.useState<{ url: string; payload: InsightsPayload } | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [revision, setRevision] = React.useState(0);
  const [backfilling, setBackfilling] = React.useState(false);
  const [backfillNote, setBackfillNote] = React.useState<string | null>(null);
  const generation = React.useRef(0);
  const actionGeneration = React.useRef(0);
  const requestUrl = insightsUrl(props.sessionId, effectiveScope, range);
  React.useEffect(() => {
    actionGeneration.current += 1;
    setBackfilling(false); setBackfillNote(null);
    return () => { actionGeneration.current += 1; };
  }, [props.sessionId, scope]);
  React.useEffect(() => {
    const mine = ++generation.current;
    setLoading(true); setError(null);
    void getJson(requestUrl).then((value) => {
      const result = parseInsightsPayload(value);
      if (result.range !== range || result.scope !== effectiveScope || result.presetId !== null) throw new Error(insightsText(locale, 'filterMismatch'));
      if (generation.current === mine) setResponse({ url: requestUrl, payload: result });
    }).catch((reason: unknown) => {
      if (generation.current === mine) {
        setResponse(null);
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }).finally(() => { if (generation.current === mine) setLoading(false); });
    return () => { generation.current += 1; };
  }, [requestUrl, range, effectiveScope, revision, locale]);
  React.useEffect(() => { if (props.sessionId !== undefined) void refresh(props.sessionId); }, [props.sessionId]);

  const backfill = () => {
    const mine = actionGeneration.current;
    setBackfilling(true); setError(null); setBackfillNote(text('backfillLoading'));
    let processed = 0;
    let skipped = 0;
    let remaining = 0;
    let warnings: string[] = [];
    const run = async () => {
      for (let round = 0; round < 500; round++) {
        if (mine !== actionGeneration.current) return;
        const value = await getJson(insightsUrl(props.sessionId, effectiveScope).replace('/insights?', '/insights/backfill?'), {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
        });
        if (value === null || typeof value !== 'object' || !('processedSessions' in value) || !('remainingSessions' in value)
          || typeof value.processedSessions !== 'number' || typeof value.remainingSessions !== 'number') throw new Error('Invalid backfill response');
        const skippedValue = 'skippedSessions' in value && typeof value.skippedSessions === 'number' ? value.skippedSessions : 0;
        warnings = 'warnings' in value && Array.isArray(value.warnings)
          ? value.warnings.filter((warning): warning is string => typeof warning === 'string') : [];
        processed += value.processedSessions;
        skipped += skippedValue;
        remaining = value.remainingSessions;
        if (mine !== actionGeneration.current) return;
        if (remaining > 0) setBackfillNote(text('backfillProgress', { processed, remaining }));
        if (remaining <= 0 || (value.processedSessions === 0 && skippedValue === 0)) break;
      }
      if (mine !== actionGeneration.current) return;
      const summary = remaining <= 0 ? text('backfillDone', { processed, skipped }) : text('backfillPartial', { processed, remaining });
      setBackfillNote([summary, ...warnings].join(' '));
      setRevision((previous) => previous + 1);
    };
    void run().catch((reason: unknown) => {
      if (mine === actionGeneration.current) setError(reason instanceof Error ? reason.message : String(reason));
    }).finally(() => { if (mine === actionGeneration.current) setBackfilling(false); });
  };

  const inventory = props.sessionId !== undefined && session.payload?.sessionId === props.sessionId ? session.payload : null;
  const payload = response?.payload;
  const currentPayload = response?.url === requestUrl && payload?.scope === effectiveScope && payload.presetId === null ? payload : null;
  const activeMode = currentPayload === null ? ALL_MODES : resolveModeKey(currentPayload, mode);
  const allRows = currentPayload === null ? [] : insightRows(currentPayload, inventory, category, activeMode, order);
  const rows = filterInsightRows(allRows, query);
  const summary = currentPayload === null ? null : insightSummary(currentPayload, activeMode);
  const trend = currentPayload === null ? null : insightTrend(currentPayload, activeMode, category);
  const selectedMode = currentPayload?.modes.find(item => insightsModeKey(item.presetId) === activeMode);
  const activeModeLabel = activeMode === ALL_MODES ? text('allModes')
    : selectedMode === undefined ? text('allModes') : insightModeLabel(locale, selectedMode);
  const pending = loading || (response === null && error === null);
  const categoryTotals: Record<InsightCategory, number> = { skills: 0, mcp: 0, tools: 0, cli: 0 };
  if (currentPayload !== null) {
    for (const item of currentPayload.modes) {
      if (activeMode !== ALL_MODES && insightsModeKey(item.presetId) !== activeMode) continue;
      for (const key of INSIGHT_CATEGORIES) categoryTotals[key] += item.totals[key];
    }
  }
  const scopeOptions = props.sessionId === undefined
    ? [{ id: 'global' as const, label: text('global') }]
    : [{ id: 'workspace' as const, label: text('workspace') }, { id: 'global' as const, label: text('global') }];
  const rangeOptions = [
    { id: '7d' as const, label: text('last7Days') }, { id: '30d' as const, label: text('last30Days') }, { id: 'all' as const, label: text('allTime') },
  ];
  const categoryOptions = [
    { id: 'all' as const, label: categoryLabel(locale, 'all') },
    ...INSIGHT_CATEGORIES.map(item => ({ id: item, label: categoryLabel(locale, item), count: categoryTotals[item] })),
  ];
  const orderOptions = [{ id: 'most' as const, label: text('mostUsed') }, { id: 'unused' as const, label: text('unusedFirst') }];
  const coverageText = currentPayload === null ? null : text(currentPayload.coverage.complete && !currentPayload.coverage.unknown ? 'coverageComplete' : 'coverageIncomplete', {
    indexed: currentPayload.coverage.indexedSessions, known: currentPayload.coverage.knownSessions,
  });
  return h('section', { className: 'ci-preset-section ci-insights-section', 'aria-label': text('title') },
    h('div', { className: 'ci-insights-head' },
      h('div', null,
        h('h2', { className: 'ci-settings-title' }, text('title')),
        h('p', { className: 'ci-settings-intro' }, text('intro'))),
      h('div', { className: 'ci-insights-controls' },
        h('div', { className: 'ci-insights-control-group' },
          h(CategoryFilter<'workspace' | 'global'>, { label: text('scope'), value: effectiveScope, options: scopeOptions, onChange: setScope }),
          h(CategoryFilter<InsightsRange>, { label: text('range'), value: range, options: rangeOptions, onChange: (next) => { if (isInsightsRange(next)) setRange(next); } })),
        h('div', { className: 'ci-insights-actions' },
          h('button', { type: 'button', className: 'ci-insights-button', disabled: loading || backfilling, onClick: () => { setRevision((previous) => previous + 1); } }, text('refresh'))))),
    h('div', { className: 'ci-insights-meta' },
      h('span', { className: 'ci-insights-rangezone' }, text('rangeZone')),
      coverageText === null ? null : h('span', {
        className: `ci-insights-coverage${currentPayload!.coverage.complete && !currentPayload!.coverage.unknown ? '' : ' ci-insights-coverage-warn'}`,
      }, h('span', { className: 'ci-insights-coverage-dot', 'aria-hidden': true }), coverageText)),
    currentPayload !== null && (!currentPayload.coverage.complete || currentPayload.coverage.unknown) ? h('p', { className: 'ci-settings-note ci-insights-notice', role: 'status' }, text('insufficient')) : null,
    error === null ? null : h('p', { className: 'ci-insights-status ci-insights-error', role: 'alert' }, text('error'), ' ', error),
    backfillNote === null ? null : h('p', { className: 'ci-insights-status', role: 'status', 'aria-live': 'polite' }, backfillNote),
    ...(currentPayload?.warnings ?? []).map((warning, index) => h('p', { key: index, className: 'ci-insights-status', role: 'status' }, warning)),
    pending && currentPayload === null ? h('p', { className: 'ci-insights-message', role: 'status' }, text('loading')) : null,
    currentPayload === null ? (pending || error !== null ? null : h('p', { className: 'ci-insights-message' }, text('empty')))
      : [
        h(InsightsKpis, { key: 'kpis', summary: summary!, locale, backfilling, onBackfill: backfill }),
        h(ModeChips, { key: 'modes', modes: currentPayload.modes, locale, selectedMode: activeMode, onSelect: (key: string) => { setMode(key); } }),
        h('section', { key: 'matrix', className: 'ci-insights-panel' },
          h('div', { className: 'ci-insights-panel-head ci-insights-panel-head-row' },
            h('div', { className: 'ci-insights-panel-heading' },
              h('h3', { className: 'ci-insights-panel-title' }, text('matrixTitle')),
              h('p', { className: 'ci-insights-message' }, text('matrixHint'))),
            h('div', { className: 'ci-heat-legend', 'aria-hidden': true },
              h('span', null, text('heatLow')),
              ...[1, 2, 3, 4].map(level => h('span', { key: `heat:${level}`, className: `ci-heat-swatch ci-heat-${level}` })),
              h('span', null, text('heatHigh')))),
          currentPayload.modes.length === 0 ? h('p', { className: 'ci-insights-message' }, text('empty'))
            : h(InsightsMatrix, { modes: currentPayload.modes, locale, selectedMode: activeMode, selectedCategory: category,
              onSelect: (nextMode: string, nextCategory: InsightCategoryFilter) => { setMode(nextMode); setCategory(nextCategory); } }),
          h('p', { className: 'ci-insights-note' }, text('matrixNote'))),
        h('section', { key: 'trend', className: 'ci-insights-panel' },
          h('div', { className: 'ci-insights-panel-head' },
            h('h3', { className: 'ci-insights-panel-title' }, text('trendTitle')),
            h('p', { className: 'ci-insights-message' }, text('trendHint'))),
          h(InsightsTrend, { trend: trend!, locale })),
        h('section', { key: 'detail', className: 'ci-insights-panel' },
          h('div', { className: 'ci-insights-panel-head ci-insights-panel-head-row' },
            h('div', { className: 'ci-insights-panel-heading' },
              h('h3', { className: 'ci-insights-panel-title' }, text('detailTitle'), ' · ', activeModeLabel),
              h('p', { className: 'ci-insights-message' }, text('detailHint'))),
            activeMode !== ALL_MODES || category !== 'all' || query !== ''
              ? h('button', { type: 'button', className: 'ci-insights-button ci-insights-reset', onClick: () => { setMode(ALL_MODES); setCategory('all'); setQuery(''); } }, text('resetFilters'))
              : null),
          h('div', { className: 'ci-insights-detail-toolbar' },
            h(CategoryFilter<InsightCategoryFilter>, { label: text('category'), value: category, options: categoryOptions, onChange: setCategory }),
            h(CategoryFilter<InsightOrder>, { label: text('order'), value: order, options: orderOptions, onChange: setOrder }),
            h(CapabilitySearch, { label: text('search'), placeholder: text('searchPlaceholder'), name: 'ci-insights-search', value: query, onChange: setQuery })),
          category === 'cli' ? h('p', { className: 'ci-insights-note' }, text('cliRankingNote')) : null,
          rows.length === 0
            ? h('p', { className: 'ci-insights-message' }, text(allRows.length > 0 ? 'noMatch' : 'emptyNoData'))
            : h(InsightsRanking, { rows, locale, category, renderControl: (row: InsightRow) => {
              const { control } = row;
              const { sessionId } = props;
              return control === undefined || sessionId === undefined ? null : capabilitySwitch({
                checked: control.enabled, disabled: control.reserved || loading, busy: session.loading,
                label: text(control.enabled ? 'disable' : 'enable', { name: row.label }),
                onCheckedChange: (enabled) => { void setCapability(sessionId, control.kind, row.name, enabled); },
              });
            } }),
          h('p', { className: 'ci-settings-note' }, text(props.sessionId === undefined ? 'noSession' : 'sessionOnly'))),
      ]);
}