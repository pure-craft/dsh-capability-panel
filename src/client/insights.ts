import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { AxisBottom, AxisLeft } from '@visx/axis';
import { localPoint } from '@visx/event';
import { Group } from '@visx/group';
import { scaleBand, scaleLinear } from '@visx/scale';
import { BarStack } from '@visx/shape';
import { CapabilitySearch, CategoryFilter, FilterPicker } from './capability-filters.js';
import type { InsightCategory, InsightMode, InsightsPayload, InsightsRange } from '../insights-contract.js';
import { DEFAULT_INSIGHTS_RANGE, INSIGHT_CATEGORIES, insightsModeKey, isInsightsRange } from '../insights-contract.js';
import { parseInsightsPayload } from '../insights-wire.js';
import { getSnapshot, subscribe, refresh, setCapability } from './store.js';
import { capabilitySwitch } from './switch.js';
import { IconChevronDown } from './icons.js';
import { insightsText } from './insights-locale.js';
import {
  ALL_MODES, INSIGHT_SUGGESTION_MAX_IDLE, INSIGHT_SUGGESTION_MIN_SESSIONS,
  filterInsightRows, insightModeLabel, insightModeTotal, insightRows, insightSuggestions, insightSummary, insightTrend,
  insightsBackfillUrl, insightsUrl, resolveModeKey, type InsightCategoryFilter, type InsightIdleSuggestion, type InsightOrder,
  type InsightRow, type InsightSuggestionReport, type InsightTrendPoint,
} from './insights-model.js';
import { DEFAULT_BACKFILL_SELECTION, runBackfill } from './insights-backfill.js';
import type { BackfillSelection } from './insights-backfill.js';
export { INSIGHTS_CSS } from './insights-styles.js';

export interface InsightsSectionProps {
  readonly sessionId?: string;
  readonly onOpenConfiguration?: (presetId: string) => void;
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

export function InsightsModeFilter({ modes, locale, selectedMode, open, onOpenChange, onSelect }: {
  modes: readonly InsightMode[];
  locale: string;
  selectedMode: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (modeKey: string) => void;
}): React.ReactElement {
  const h = React.createElement;
  const text = (key: string) => insightsText(locale, key);
  const selected = selectedMode === ALL_MODES ? undefined : modes.find(mode => insightsModeKey(mode.presetId) === selectedMode);
  const label = selected === undefined ? text('allModes') : insightModeLabel(locale, selected);
  const removed = selected !== undefined && !selected.available;
  const items = [
    { id: ALL_MODES, label: text('allModes') },
    ...modes.map(mode => ({
      id: insightsModeKey(mode.presetId),
      label: h('span', { className: 'ci-insights-mode-option' }, insightModeLabel(locale, mode),
        mode.available ? null : h('span', { className: 'ci-tag ci-tag-removed' }, text('modeRemoved'))),
    })),
  ];
  return h('div', { className: 'ci-insights-mode-filter', role: 'group', 'aria-label': text('mode') },
    h(FilterPicker, {
      open,
      onOpenChange,
      anchor: h('button', {
        type: 'button', className: 'ci-insights-mode-trigger', 'aria-haspopup': 'menu', 'aria-expanded': open,
        'aria-label': `${text('mode')}：${label}${removed ? `（${text('modeRemoved')}）` : ''}`,
        title: removed ? text('modeRemoved') : label,
        onClick: () => { onOpenChange(!open); },
      }, h('span', { className: 'ci-insights-mode-value' }, label),
      removed ? h('span', { className: 'ci-tag ci-tag-removed' }, text('modeRemoved')) : null,
      h('span', { className: `ci-insights-mode-chevron${open ? ' ci-insights-mode-chevron-open' : ''}`, 'aria-hidden': true }, h(IconChevronDown, { size: 12 }))),
      items,
      selectedId: selectedMode,
      listClassName: 'ci-insights-mode-menu',
      onSelect: (key: string) => { onSelect(key); onOpenChange(false); },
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

export function InsightsSuggestions({ report, locale, onOpenConfiguration }: {
  report: InsightSuggestionReport;
  locale: string;
  onOpenConfiguration?: (presetId: string) => void;
}): React.ReactElement {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const zh = locale.toLowerCase().startsWith('zh');
  const listSeparator = zh ? '、' : ', ';
  const gate = report.idleStatus === 'partial'
    ? text('suggestionsGatePartial', { indexed: report.coverage.indexedSessions, known: report.coverage.knownSessions })
    : report.idleStatus === 'insufficient' ? text('suggestionsGateInsufficient', { min: INSIGHT_SUGGESTION_MIN_SESSIONS })
      : null;
  const showGate = gate !== null && !(report.idleStatus === 'partial' && report.suggestions.length === 0);
  const renderSuggestion = (suggestion: InsightIdleSuggestion) => {
    const percent = Math.round(suggestion.idleCount / suggestion.availableCount * 100);
    const breakdown = INSIGHT_CATEGORIES
      .filter(category => suggestion.idleByCategory[category] > 0)
      .map(category => `${categoryLabel(locale, category)} ${suggestion.idleByCategory[category]}`)
      .join(' · ');
    const action = report.idleStatus === 'partial'
      ? text('suggestionsActionPartial', { mode: suggestion.modeLabel, count: suggestion.idleCount })
      : text('suggestionsAction', { mode: suggestion.modeLabel, count: suggestion.idleCount });
    const groups = INSIGHT_CATEGORIES.map((category) => {
      const names = suggestion.items.filter(item => item.category === category).map(item => item.name);
      if (names.length === 0) return null;
      return h('p', { key: category, className: 'ci-suggestion-group' },
        h('span', { className: 'ci-suggestion-group-label' }, `${categoryLabel(locale, category)} ${names.length}`),
        h('span', { className: 'ci-suggestion-group-names' }, names.join(listSeparator)));
    });
    return h('li', { key: suggestion.id, className: 'ci-suggestion ci-suggestion-idle' },
      h('div', { className: 'ci-suggestion-head' },
        h('span', { className: 'ci-suggestion-kind' }, text(report.idleStatus === 'partial' ? 'suggestionsIdlePartialTag' : 'suggestionsIdleTag')),
        h('h4', { className: 'ci-suggestion-title' },
          text('suggestionsIdleTitle', { mode: suggestion.modeLabel, idle: suggestion.idleCount }))),
      h('p', { className: 'ci-suggestion-body' }, text('suggestionsIdleBody', {
        available: suggestion.availableCount, percent: text('percent', { value: percent }),
        sessions: suggestion.sessions, breakdown,
      })),
      h('div', { className: 'ci-suggestion-action-row' },
        h('p', { className: 'ci-suggestion-action' }, action),
        onOpenConfiguration === undefined ? null : h('button', {
          type: 'button', className: 'ci-insights-button ci-suggestion-open',
          onClick: () => { onOpenConfiguration(suggestion.modeKey); },
        }, text('suggestionsOpenConfig', { mode: suggestion.modeLabel }))),
      h('details', { className: 'ci-suggestion-items', open: true },
        h('summary', null, text('suggestionsItemsTitle', { count: suggestion.idleCount })),
        h('div', { className: 'ci-suggestion-groups' }, ...groups)));
  };
  return h('section', { className: 'ci-insights-panel ci-insights-suggestions', 'aria-label': text('suggestionsTitle') },
    h('div', { className: 'ci-insights-panel-head ci-insights-panel-head-row' },
      h('div', { className: 'ci-insights-panel-heading' },
        h('h3', { className: 'ci-insights-panel-title' }, text('suggestionsTitle')),
        h('p', { className: 'ci-insights-message' }, text('suggestionsHint'))),
      h('div', { className: 'ci-suggestions-badges' },
        h('span', { className: 'ci-tag ci-suggestions-count' }, text('suggestionsCount', { count: report.suggestions.length })),
        h('span', { className: 'ci-tag ci-suggestions-advisory' }, text('suggestionsAdvisory')))),
    showGate ? h('p', { className: 'ci-insights-note' }, gate) : null,
    report.suggestions.length === 0
      ? (report.idleStatus === 'insufficient' ? null : h('p', { className: 'ci-insights-message' },
        text(report.idleStatus === 'partial' ? 'suggestionsEmptyPartial' : 'suggestionsEmpty')))
      : h('ul', { className: 'ci-suggestions-list' }, ...report.suggestions.map(renderSuggestion)),
    h('p', { className: 'ci-insights-note ci-suggestions-formula' },
      text('suggestionsFormula', { min: INSIGHT_SUGGESTION_MIN_SESSIONS, modes: report.evaluatedModes })),
    h('details', { className: 'ci-suggestions-rules' },
      h('summary', null, text('suggestionsRulesTitle')),
      h('div', { className: 'ci-suggestions-rules-body' },
        h('p', null, text('suggestionsRuleInputs')),
        h('ul', null,
          h('li', null, text('suggestionsRuleIdle', { min: INSIGHT_SUGGESTION_MIN_SESSIONS })),
          h('li', null, text('suggestionsRuleOrder', { max: INSIGHT_SUGGESTION_MAX_IDLE }))))));
}

export interface InsightsBackfillDialogProps {
  readonly locale: string;
  readonly modes: readonly InsightMode[];
  readonly initial: BackfillSelection;
  readonly backfilling?: boolean;
  readonly progress?: string | null;
  readonly onStart: (selection: BackfillSelection) => void;
  readonly onCancel: () => void;
}

export function InsightsBackfillDialog({ locale, modes, initial, backfilling = false, progress = null, onStart, onCancel }: InsightsBackfillDialogProps): React.ReactElement {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const [days, setDays] = React.useState<BackfillSelection['days']>(initial.days);
  const [sessions, setSessions] = React.useState<BackfillSelection['sessions']>(initial.sessions);
  const [presetId, setPresetId] = React.useState<string | null>(initial.presetId);
  const [limit, setLimit] = React.useState<number | null>(initial.limit);
  const titleId = React.useId();
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const cancelRef = React.useRef(onCancel);
  cancelRef.current = onCancel;

  React.useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const selector = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    const focusables = () => dialog === null ? [] : Array.from(dialog.querySelectorAll<HTMLElement>(selector)).filter(item => !item.hidden);
    (dialog ?? focusables()[0])?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        cancelRef.current();
        return;
      }
      if (event.key !== 'Tab' || dialog === null) return;
      const items = focusables();
      if (items.length === 0) { event.preventDefault(); dialog.focus(); return; }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === dialog || !dialog.contains(active))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus({ preventScroll: true });
    };
  }, []);

  React.useEffect(() => {
    if (backfilling) dialogRef.current?.focus({ preventScroll: true });
  }, [backfilling]);

  const timeOptions: ReadonlyArray<{ value: BackfillSelection['days']; label: string }> = [
    { value: 7, label: text('backfillTime7d') },
    { value: 30, label: text('backfillTime30d') },
    { value: 90, label: text('backfillTime90d') },
    { value: null, label: text('backfillTimeAll') },
  ];
  const sessionOptions: ReadonlyArray<{ value: BackfillSelection['sessions']; label: string }> = [
    { value: 'all', label: text('backfillSessionsAll') },
    { value: 'main', label: text('backfillSessionsMain') },
  ];
  const presetOptions: ReadonlyArray<{ value: string | null; label: string }> = [
    { value: null, label: text('backfillPresetAll') },
    ...modes.map(mode => ({ value: insightsModeKey(mode.presetId), label: insightModeLabel(locale, mode) })),
  ];
  const limitOptions: ReadonlyArray<{ value: number | null; label: string }> = [
    { value: 20, label: text('backfillLimitCount', { count: 20 }) },
    { value: 100, label: text('backfillLimitCount', { count: 100 }) },
    { value: null, label: text('backfillLimitAll') },
  ];
  const selectedPreset = presetId === null ? undefined : modes.find(mode => insightsModeKey(mode.presetId) === presetId);
  const presetLabel = presetId === null ? text('backfillPresetAll')
    : selectedPreset !== undefined ? insightModeLabel(locale, selectedPreset)
    : presetId === '' ? text('unlabeledMode') : presetId;
  const timeLabel = timeOptions.find(option => option.value === days)?.label ?? text('backfillTimeAll');
  const sessionLabel = sessions === 'main' ? text('backfillSessionsMain') : text('backfillSessionsAll');
  const limitLabel = limit === null ? text('backfillLimitAll') : text('backfillLimitCount', { count: limit });

  const group = (key: string, labelKey: string, hintKey: string | null, options: ReadonlyArray<{ value: string | number | null; label: string }>,
    selected: string | number | null, onSelect: (value: string | number | null) => void) => {
    const groupLabelId = `${titleId}-${key}`;
    return h('div', { key, className: 'ci-backfill-group', role: 'group', 'aria-labelledby': groupLabelId },
      h('div', { className: 'ci-backfill-group-head' },
        h('span', { id: groupLabelId, className: 'ci-backfill-group-label' }, text(labelKey)),
        hintKey === null ? null : h('span', { className: 'ci-backfill-group-hint' }, text(hintKey))),
      h('div', { className: 'ci-backfill-options' },
        ...options.map(option => h('button', {
          key: `${key}:${String(option.value)}`, type: 'button', className: 'ci-backfill-option',
          'aria-pressed': option.value === selected,
          onClick: () => { onSelect(option.value); },
        }, option.label))));
  };

  const progressBlock = h('div', {
    className: 'ci-backfill-progress', role: 'status', 'aria-live': 'polite', 'aria-busy': true,
  },
  h('span', { className: 'ci-backfill-spinner', 'aria-hidden': true }),
  h('div', { className: 'ci-backfill-progress-body' },
    h('p', { className: 'ci-backfill-progress-note' }, progress ?? text('backfillLoading')),
    h('p', { className: 'ci-backfill-warning' }, text('backfillInterruptWarning'))));

  const content = h('div', {
    className: 'ci-backfill-backdrop',
    onMouseDown: (event: React.MouseEvent<HTMLDivElement>) => { if (event.target === event.currentTarget) onCancel(); },
  }, h('div', {
    ref: dialogRef, className: 'ci-backfill-dialog', role: 'dialog', 'aria-modal': true,
    'aria-busy': backfilling, 'aria-labelledby': titleId, tabIndex: -1,
  },
  h('div', { className: 'ci-backfill-head' },
    h('div', null,
      h('h3', { id: titleId, className: 'ci-backfill-title' }, text(backfilling ? 'backfillDialogBusyTitle' : 'backfillDialogTitle')),
      backfilling ? null : h('p', { className: 'ci-backfill-subtitle' }, text('backfillDialogHint'))),
    h('button', { type: 'button', className: 'ci-backfill-close', 'aria-label': text('close'), title: text('close'), onClick: onCancel }, '×')),
  ...(backfilling ? [
    progressBlock,
    h('div', { className: 'ci-backfill-actions' },
      h('button', { type: 'button', className: 'ci-insights-button', onClick: onCancel }, text('backfillStop'))),
  ] : [
    group('time', 'backfillTimeLabel', 'backfillTimeHint', timeOptions, days, value => { setDays(value as BackfillSelection['days']); }),
    group('sessions', 'backfillSessionsLabel', 'backfillSessionsHint', sessionOptions, sessions, value => { setSessions(value as BackfillSelection['sessions']); }),
    group('mode', 'backfillModeLabel', null, presetOptions, presetId, value => { setPresetId(value as string | null); }),
    group('limit', 'backfillLimitLabel', 'backfillLimitHint', limitOptions, limit, value => { setLimit(value as number | null); }),
    h('p', { className: 'ci-backfill-summary', role: 'note' }, text('backfillSelectionSummary', {
      time: timeLabel, sessions: sessionLabel, mode: presetLabel, limit: limitLabel,
    })),
    h('div', { className: 'ci-backfill-actions' },
      h('button', { type: 'button', className: 'ci-insights-button', onClick: onCancel }, text('cancel')),
      h('button', {
        type: 'button', className: 'ci-insights-button ci-insights-button-primary ci-backfill-primary',
        onClick: () => { onStart({ days, sessions, presetId, limit }); },
      }, text('backfillStart'))),
  ])));

  if (typeof document === 'undefined') return content;
  return ReactDOM.createPortal(content, document.body);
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

const TREND_COLORS: Record<InsightCategory, string> = {
  tools: 'var(--ci-cat-tools)',
  mcp: 'var(--ci-cat-mcp)',
  skills: 'var(--ci-cat-skills)',
  cli: 'var(--ci-cat-cli)',
};

interface TrendDatum extends Record<string, string | number> {
  readonly key: string;
  readonly day: number;
  readonly label: string;
  readonly total: number;
  readonly skills: number;
  readonly mcp: number;
  readonly tools: number;
  readonly cli: number;
}

function dayFullLabel(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

function axisTickValues(labels: readonly string[], chartWidth: number): string[] {
  if (labels.length <= 8) return [...labels];
  const maxTicks = Math.max(2, Math.floor(chartWidth / 68));
  const step = Math.ceil(labels.length / maxTicks);
  const values = labels.filter((_, index) => index % step === 0);
  const last = labels[labels.length - 1];
  if (last !== undefined && values[values.length - 1] !== last) values.push(last);
  return values;
}

function TrendTooltipCard({ datum, locale }: { readonly datum: TrendDatum; readonly locale: string }): React.ReactElement {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const format = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  const total = Math.max(1, datum.total);
  const categories = INSIGHT_CATEGORIES.filter(category => datum[category] > 0);
  return h(React.Fragment, null,
    h('div', { className: 'ci-trend-tooltip-head' },
      h('span', null, dayFullLabel(datum.day)),
      h('span', { className: 'ci-trend-tooltip-total' }, text('count', { count: format.format(datum.total) }))),
    h('div', { className: 'ci-trend-tooltip-list' },
      ...categories.map((category) => {
        const value = datum[category];
        return h('div', { key: category, className: 'ci-trend-tooltip-row' },
          h('span', { className: `ci-trend-tooltip-dot ci-cat-bg-${category}`, 'aria-hidden': true }),
          h('span', { className: 'ci-trend-tooltip-name' }, categoryLabel(locale, category)),
          h('span', { className: 'ci-trend-tooltip-value' }, format.format(value)),
          h('span', { className: 'ci-trend-tooltip-share' }, text('percent', { value: Math.round(value / total * 100) })));
      })));
}

export function InsightsTrend({ trend, locale }: {
  trend: { points: readonly InsightTrendPoint[]; max: number; categories: readonly InsightCategory[] };
  locale: string;
}): React.ReactElement {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const format = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  const decimal = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en', { maximumFractionDigits: 1 });
  const canvasRef = React.useRef<HTMLDivElement>(null);
  const svgRef = React.useRef<SVGSVGElement>(null);
  const [width, setWidth] = React.useState(720);
  const [active, setActive] = React.useState<{ index: number; x: number; y: number } | null>(null);
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const measure = () => {
      const next = Math.floor(canvas.clientWidth);
      if (next > 0) setWidth(Math.max(260, next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => { window.removeEventListener('resize', measure); };
    }
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => { observer.disconnect(); };
  }, []);
  const { points, max, categories } = trend;
  const data: TrendDatum[] = points.map((point) => ({
    key: String(point.day),
    day: point.day,
    label: dayLabel(point.day),
    total: point.total,
    skills: point.values.skills,
    mcp: point.values.mcp,
    tools: point.values.tools,
    cli: point.values.cli,
  }));
  const totalCalls = data.reduce((sum, datum) => sum + datum.total, 0);
  if (max === 0 || data.length === 0) return h('p', { className: 'ci-insights-message' }, text('trendEmpty'));
  const peak = data.reduce((best, datum) => datum.total > best.total ? datum : best, data[0]!);
  const average = totalCalls / data.length;
  const height = width < 520 ? 200 : 252;
  const margin = { top: 16, right: 12, bottom: 30, left: 40 };
  const innerWidth = Math.max(120, width - margin.left - margin.right);
  const innerHeight = height - margin.top - margin.bottom;
  const labelByKey = new Map(data.map(datum => [datum.key, datum.label]));
  const xScale = scaleBand<string>({
    domain: data.map(datum => datum.key),
    range: [0, innerWidth],
    padding: data.length > 20 ? 0.28 : 0.4,
  });
  const yScale = scaleLinear<number>({ domain: [0, max], range: [innerHeight, 0], nice: true });
  const yTicks = yScale.ticks(4).filter(value => Number.isInteger(value));
  const xTicks = axisTickValues(data.map(datum => datum.key), innerWidth);
  const activeDatum = active === null ? undefined : data[active.index];
  const categoryTotals = categories.map((category) => ({
    category,
    value: data.reduce((sum, datum) => sum + datum[category], 0),
  }));
  const showTooltipLeft = active !== null && active.x > width - 200;
  return h('figure', { className: 'ci-insights-chart ci-trend-chart', 'aria-label': text('trendTitle') },
    h('div', { className: 'ci-trend-summary' },
      h('span', { className: 'ci-trend-summary-item' },
        h('span', { className: 'ci-trend-summary-label' }, text('trendSummaryTotal')),
        h('strong', null, text('count', { count: format.format(totalCalls) }))),
      h('span', { className: 'ci-trend-summary-item' },
        h('span', { className: 'ci-trend-summary-label' }, text('trendSummaryAverage')),
        h('strong', null, text('count', { count: decimal.format(totalCalls / data.length) }))),
      h('span', { className: 'ci-trend-summary-item' },
        h('span', { className: 'ci-trend-summary-label' }, text('trendSummaryPeak')),
        h('strong', null, `${dayLabel(peak.day)} · ${text('count', { count: format.format(peak.total) })}`))),
    h('div', {
      className: 'ci-trend-canvas', ref: canvasRef,
      onMouseLeave: () => { setActive(null); },
    },
      h('svg', {
        ref: svgRef, width, height, style: { display: 'block', maxWidth: '100%' },
        role: 'img', 'aria-label': text('trendTitle'),
        onMouseLeave: () => { setActive(null); },
      },
        h(Group, { top: margin.top, left: margin.left },
          ...yTicks.map(value => h('line', {
            key: `grid:${value}`, x1: 0, x2: innerWidth, y1: yScale(value), y2: yScale(value), className: 'ci-trend-grid-line',
          })),
          h('line', {
            x1: 0, x2: innerWidth, y1: yScale(average), y2: yScale(average), className: 'ci-trend-average-line',
          }),
          activeDatum === undefined ? null : h('rect', {
            x: xScale(activeDatum.key) ?? 0, y: 0, width: xScale.bandwidth(), height: innerHeight,
            className: 'ci-trend-hover-band', rx: 3,
          }),
          h(BarStack<TrendDatum, InsightCategory>, {
            data, keys: [...categories], x: (datum: TrendDatum) => datum.key, xScale, yScale,
            color: (key: InsightCategory) => TREND_COLORS[key],
            className: 'ci-trend-bars',
          }),
          h('text', {
            x: innerWidth, y: Math.max(10, yScale(average) - 6), textAnchor: 'end',
            className: 'ci-trend-average-label',
          }, `${text('trendSummaryAverage')} ${decimal.format(average)}`),
          ...data.map((datum, index) => {
            const x = xScale(datum.key) ?? 0;
            return h('rect', {
              key: `hit:${datum.key}`, x, y: 0, width: xScale.bandwidth(), height: innerHeight,
              fill: 'transparent', className: 'ci-trend-hit',
              onMouseMove: (event: React.MouseEvent<SVGRectElement>) => {
                const svg = svgRef.current;
                if (svg === null) return;
                const point = localPoint(svg, event);
                if (point === null) return;
                setActive({ index, x: point.x, y: point.y });
              },
            });
          }),
          h(AxisLeft, {
            scale: yScale, numTicks: 4, tickValues: yTicks, hideTicks: true, hideAxisLine: true, tickLength: 0,
            tickFormat: value => format.format(Number(value)),
            tickLabelProps: () => ({
              fill: 'var(--dsw-alias-label-tertiary,#81858c)', fontSize: 11, textAnchor: 'end' as const, dx: -8, dy: '0.32em',
            }),
          }),
          h(AxisBottom, {
            top: innerHeight, scale: xScale, tickValues: xTicks, hideTicks: true, hideAxisLine: false, tickLength: 0,
            stroke: 'var(--dsw-alias-border-l2,rgba(0,0,0,.1))',
            tickFormat: value => labelByKey.get(String(value)) ?? String(value),
            tickLabelProps: () => ({
              fill: 'var(--dsw-alias-label-tertiary,#81858c)', fontSize: 11, textAnchor: 'middle' as const, dy: '0.65em',
            }),
          }))),
      active === null || activeDatum === undefined ? null : h('div', {
        className: 'ci-trend-tooltip', role: 'status',
        style: {
          left: showTooltipLeft ? active.x - 12 : active.x + 12,
          top: Math.min(Math.max(active.y, 56), height - 56),
          transform: showTooltipLeft ? 'translate(-100%, -50%)' : 'translateY(-50%)',
        },
      }, h(TrendTooltipCard, { datum: activeDatum, locale }))),
    h('div', { className: 'ci-trend-legend' }, ...categoryTotals.map(({ category, value }) =>
      h('span', { key: category, className: 'ci-trend-legend-item' },
        h('span', { className: `ci-trend-dot ci-cat-bg-${category}`, 'aria-hidden': true }),
        categoryLabel(locale, category),
        h('span', { className: 'ci-trend-legend-value' }, format.format(value))))),
    h('div', { className: 'ci-sr-only' },
      h('table', null,
        h('caption', null, text('trendTitle')),
        h('thead', null, h('tr', null,
          h('th', { scope: 'col' }, text('trendDate')),
          ...categories.map(category => h('th', { key: category, scope: 'col' }, categoryLabel(locale, category))),
          h('th', { scope: 'col' }, text('total')))),
        h('tbody', null, ...data.map(datum => h('tr', { key: datum.key },
          h('th', { scope: 'row' }, dayFullLabel(datum.day)),
          ...categories.map(category => h('td', { key: category }, datum[category])),
          h('td', null, datum.total)))))));
}

const RANKING_CHART_LIMIT = 10;
const RANKING_PAGE_SIZE = 25;

interface RankingDatum {
  readonly key: string;
  readonly row: InsightRow;
  readonly label: string;
  readonly category: InsightCategory;
}

function truncateSvgLabel(label: string, maxPixels: number): string {
  let width = 0;
  let result = '';
  for (const char of label) {
    const charWidth = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/u.test(char) ? 11.5 : 6.8;
    if (width + charWidth > Math.max(24, maxPixels - 10)) return `${result}…`;
    width += charWidth;
    result += char;
  }
  return result;
}

export function InsightsRanking({ rows, locale, category, renderControl, modes, hasControls, resetKey }: {
  rows: readonly InsightRow[];
  locale: string;
  category: InsightCategoryFilter;
  renderControl: (row: InsightRow) => React.ReactElement | null;
  modes?: readonly InsightMode[];
  hasControls?: boolean;
  resetKey?: string;
}): React.ReactElement | null {
  const h = React.createElement;
  const text = (key: string, params?: Record<string, string | number>) => insightsText(locale, key, params);
  const format = new Intl.NumberFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  const canvasRef = React.useRef<HTMLDivElement>(null);
  const svgRef = React.useRef<SVGSVGElement>(null);
  const [width, setWidth] = React.useState(720);
  const [active, setActive] = React.useState<{ index: number; x: number; y: number } | null>(null);
  const [page, setPage] = React.useState(0);
  const [pageDraft, setPageDraft] = React.useState('1');
  const pageCount = Math.max(1, Math.ceil(rows.length / RANKING_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  React.useEffect(() => { setPage(0); }, [resetKey]);
  React.useEffect(() => { if (page !== currentPage) setPage(currentPage); }, [page, currentPage]);
  React.useEffect(() => { setPageDraft(String(currentPage + 1)); }, [currentPage]);
  const jumpToPage = (): void => {
    const next = Number(pageDraft);
    if (Number.isInteger(next) && next >= 1 && next <= pageCount) setPage(next - 1);
    else setPageDraft(String(currentPage + 1));
  };
  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const measure = () => {
      const next = Math.floor(canvas.clientWidth);
      if (next > 0) setWidth(Math.max(260, next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => { window.removeEventListener('resize', measure); };
    }
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => { observer.disconnect(); };
  }, []);
  if (rows.length === 0) return null;

  const chartRows: RankingDatum[] = rows.slice(0, RANKING_CHART_LIMIT).map(row => ({
    key: `${row.category}:${row.name}`,
    row,
    label: row.label,
    category: row.category,
  }));
  const pageStart = currentPage * RANKING_PAGE_SIZE;
  const pageRows = rows.slice(pageStart, pageStart + RANKING_PAGE_SIZE);
  const controls = pageRows.map(row => renderControl(row));
  const showControls = hasControls ?? controls.some(control => control !== null);
  const maximum = chartRows.reduce((max, datum) => Math.max(max, datum.row.count ?? 0), 0);
  const totalCount = rows.reduce((sum, row) => sum + (row.count ?? 0), 0);
  const margin = { top: 8, right: width < 520 ? 44 : 56, bottom: maximum > 0 ? 26 : 0, left: width < 520 ? 112 : Math.min(200, Math.max(156, Math.round(width * 0.23))) };
  const rowHeight = 36;
  const innerWidth = Math.max(110, width - margin.left - margin.right);
  const innerHeight = chartRows.length * rowHeight;
  const height = margin.top + innerHeight + margin.bottom;
  const yScale = scaleBand<string>({ domain: chartRows.map(datum => datum.key), range: [0, innerHeight], padding: 0.22 });
  const xScale = scaleLinear<number>({ domain: [0, maximum > 0 ? maximum : 1], range: [0, innerWidth], nice: true });
  const xTicks = maximum > 0 ? xScale.ticks(4).filter(value => Number.isInteger(value)) : [];
  const activeDatum = active === null ? undefined : chartRows[active.index];
  const activeRow = activeDatum?.row;
  const showTooltipLeft = active !== null && active.x > width - 230;
  const visibleCategories = INSIGHT_CATEGORIES.filter(cat => chartRows.some(datum => datum.category === cat));
  const countLabel = (row: InsightRow): string => row.count === null ? text('unknown') : row.count === 0 ? text('unusedLabel') : text('count', { count: format.format(row.count) });
  const sharePercent = (row: InsightRow): string | null => {
    if (row.count === null || row.count <= 0 || totalCount <= 0) return null;
    const percent = row.count / totalCount * 100;
    return percent < 1 ? '<1' : String(Math.round(percent));
  };
  const shareValue = (row: InsightRow): string | null => {
    const value = sharePercent(row);
    return value === null ? null : text('percent', { value });
  };
  const shareLabel = (row: InsightRow): string | null => {
    const value = sharePercent(row);
    return value === null ? null : text('share', { value });
  };
  const chartNote = rows.length > chartRows.length
    ? text('rankingChartTopNote', { shown: chartRows.length, total: rows.length })
    : text('rankingChartHint', { shown: chartRows.length });
  const modeLabelByKey = new Map((modes ?? []).map(mode => [insightsModeKey(mode.presetId), insightModeLabel(locale, mode)]));
  const breakdownFor = (row: InsightRow): { key: string; label: string; count: number }[] =>
    (row.modeCounts ?? []).map(item => ({
      key: item.key, count: item.count,
      label: modeLabelByKey.get(item.key) ?? (item.key === '' ? text('unlabeledMode') : item.key),
    }));
  const activeBreakdown = activeRow === undefined ? [] : breakdownFor(activeRow);

  return h('figure', { className: 'ci-insights-chart ci-insights-ranking ci-ranking-chart' },
    h('figcaption', { className: 'ci-insights-caption' }, text('detailTitle'), category === 'all' ? '' : ` · ${categoryLabel(locale, category)}`),
    h('p', { className: 'ci-ranking-note' }, chartNote),
    h('div', {
      className: 'ci-ranking-canvas', ref: canvasRef,
      onMouseLeave: () => { setActive(null); },
    },
      h('svg', {
        ref: svgRef, width, height, style: { display: 'block', maxWidth: '100%' },
        role: 'img', 'aria-label': text('rankingChartLabel'),
        onMouseLeave: () => { setActive(null); },
      },
        h(Group, { top: margin.top, left: margin.left },
          ...xTicks.map(value => h('line', {
            key: `grid:${value}`, x1: xScale(value), x2: xScale(value), y1: 0, y2: innerHeight, className: 'ci-ranking-grid-line',
          })),
          activeDatum === undefined ? null : h('rect', {
            x: 0, y: yScale(activeDatum.key) ?? 0, width: innerWidth, height: yScale.bandwidth(),
            className: 'ci-ranking-hover-band', rx: 6,
          }),
          ...chartRows.map((datum) => {
            const rowTop = yScale(datum.key) ?? 0;
            const barHeight = Math.min(16, yScale.bandwidth());
            const count = datum.row.count;
            const barWidth = count !== null && count > 0 ? Math.max(3, xScale(count)) : 0;
            const numeric = count === null ? '—' : format.format(count);
            const share = shareValue(datum.row);
            const valueX = barWidth > 0 ? barWidth + 8 : 2;
            return h(Group, { key: `row:${datum.key}`, top: rowTop },
              barWidth > 0 ? h('rect', {
                x: 0, y: (yScale.bandwidth() - barHeight) / 2, width: barWidth, height: barHeight, rx: 4,
                className: `ci-ranking-bar ci-cat-fill-${datum.category}`,
              }) : null,
              h('text', {
                x: valueX, y: share === null ? yScale.bandwidth() / 2 : yScale.bandwidth() / 2 - 4,
                dy: '0.32em', textAnchor: 'start', className: 'ci-ranking-value',
              }, numeric),
              share === null ? null : h('text', {
                x: valueX, y: yScale.bandwidth() / 2 + 9,
                dy: '0.32em', textAnchor: 'start', className: 'ci-ranking-share',
              }, share));
          }),
          ...chartRows.map((datum, index) => h('text', {
            key: `label:${datum.key}`,
            x: -10,
            y: (yScale(datum.key) ?? 0) + yScale.bandwidth() / 2,
            dy: '0.32em',
            textAnchor: 'end',
            className: 'ci-ranking-label',
          },
          h('tspan', { className: 'ci-ranking-rank' }, String(index + 1)),
          h('tspan', { dx: 7 }, truncateSvgLabel(datum.label, margin.left - 36)))),
          ...chartRows.map((datum, index) => {
            const rowTop = yScale(datum.key) ?? 0;
            return h('rect', {
              key: `hit:${datum.key}`,
              x: 0, y: rowTop, width: innerWidth + margin.right - 6, height: yScale.bandwidth(),
              fill: 'transparent', className: 'ci-ranking-hit',
              onMouseMove: (event: React.MouseEvent<SVGRectElement>) => {
                const svg = svgRef.current;
                if (svg === null) return;
                const point = localPoint(svg, event);
                if (point === null) return;
                setActive({ index, x: point.x, y: point.y });
              },
            });
          }),
          maximum > 0 ? h(AxisBottom, {
            top: innerHeight, scale: xScale, tickValues: xTicks, hideTicks: true, hideAxisLine: false, tickLength: 0,
            stroke: 'var(--dsw-alias-border-l2,rgba(0,0,0,.1))',
            tickFormat: value => format.format(Number(value)),
            tickLabelProps: () => ({
              fill: 'var(--dsw-alias-label-tertiary,#81858c)', fontSize: 11, textAnchor: 'middle' as const, dy: '0.65em',
            }),
          }) : null)),
      active === null || activeDatum === undefined || activeRow === undefined ? null : h('div', {
        className: 'ci-trend-tooltip ci-ranking-tooltip', role: 'status',
        style: {
          left: showTooltipLeft ? active.x - 12 : active.x + 12,
          top: Math.min(Math.max(active.y, 48), height - 48),
          transform: showTooltipLeft ? 'translate(-100%, -50%)' : 'translateY(-50%)',
        },
      },
        h('div', { className: 'ci-trend-tooltip-head' },
          h('span', { className: 'ci-ranking-tooltip-title' }, `#${active.index + 1} ${activeRow.label}`),
          h('span', { className: 'ci-trend-tooltip-total' }, countLabel(activeRow))),
        h('div', { className: 'ci-ranking-tooltip-meta' },
          h('span', { className: `ci-trend-tooltip-dot ci-cat-bg-${activeRow.category}`, 'aria-hidden': true }),
          h('span', null, categoryLabel(locale, activeRow.category)),
          activeRow.removed ? h('span', { className: 'ci-tag ci-tag-removed', title: text('removedHint') }, text('removedTag')) : null,
          shareLabel(activeRow) === null ? null : h('span', { className: 'ci-trend-tooltip-share' }, shareLabel(activeRow))),
        activeBreakdown.length === 0 ? null : h('div', { className: 'ci-ranking-tooltip-modes' },
          h('span', { className: 'ci-ranking-tooltip-modes-label' }, text('byMode')),
          ...activeBreakdown.slice(0, 3).map(item => h('span', { key: item.key, className: 'ci-ranking-tooltip-mode' },
            item.label, ' ', format.format(item.count))),
          activeBreakdown.length > 3 ? h('span', { className: 'ci-ranking-tooltip-mode-more' },
            text('moreModes', { count: activeBreakdown.length - 3 })) : null))),
    visibleCategories.length > 1 ? h('div', { className: 'ci-ranking-legend' }, ...visibleCategories.map(cat =>
      h('span', { key: cat, className: 'ci-trend-legend-item' },
        h('span', { className: `ci-trend-dot ci-cat-bg-${cat}`, 'aria-hidden': true }),
        categoryLabel(locale, cat)))) : null,
    h('details', { className: 'ci-ranking-details', open: showControls ? true : undefined },
      h('summary', { className: 'ci-ranking-details-summary' }, text('rankingDetails', { count: rows.length })),
      h('ol', { className: 'ci-insights-list ci-ranking-detail-list', role: 'list' }, ...pageRows.map((row, index) => {
        const hasUsage = row.count !== null && row.count > 0;
        const share = shareLabel(row);
        const blueprint = breakdownFor(row);
        return h('li', { key: `${row.category}:${row.name}`, className: `ci-insights-row ci-ranking-detail-row ${hasUsage ? 'ci-row-used' : 'ci-row-idle'}` },
          h('span', { className: 'ci-insights-rank', 'aria-hidden': true }, pageStart + index + 1),
          h('div', { className: 'ci-insights-row-main' },
            h('div', { className: 'ci-insights-row-head' },
              h('span', { className: 'ci-insights-name', title: row.name }, row.label),
              category === 'all' ? h('span', { className: 'ci-tag' }, categoryLabel(locale, row.category)) : null,
              row.removed ? h('span', { className: 'ci-tag ci-tag-removed', title: text('removedHint') }, text('removedTag')) : null,
              blueprint.length === 1 ? h('span', {
                className: 'ci-insights-mode-count ci-insights-mode-count-inline',
                title: `${text('byMode')}：${blueprint[0]!.label}`,
              }, h('span', { className: 'ci-insights-mode-count-label' }, blueprint[0]!.label),
              h('span', { className: 'ci-insights-mode-count-value' }, format.format(blueprint[0]!.count))) : null),
            blueprint.length <= 1 ? null : h('div', { className: 'ci-insights-row-modes' },
              h('span', { className: 'ci-insights-row-modes-label' }, text('byMode')),
              ...blueprint.slice(0, 4).map(item => h('span', { key: item.key, className: 'ci-insights-mode-count' },
                h('span', { className: 'ci-insights-mode-count-label' }, item.label),
                h('span', { className: 'ci-insights-mode-count-value' }, format.format(item.count)))),
              blueprint.length > 4 ? h('span', { className: 'ci-insights-mode-count-more' },
                text('moreModes', { count: blueprint.length - 4 })) : null)),
          h('div', { className: 'ci-insights-row-stats' },
            h('span', { className: 'ci-insights-count' }, countLabel(row)),
            share === null ? null : h('span', { className: 'ci-insights-share' }, share)),
          h('span', { className: 'ci-insights-row-control' }, controls[index]));
      })),
      pageCount > 1 ? h('div', { className: 'ci-ranking-pagination', role: 'navigation', 'aria-label': text('rankingPagination') },
        h('span', { className: 'ci-ranking-page-summary' }, text('rankingPageSummary', {
          from: pageStart + 1, to: Math.min(rows.length, pageStart + RANKING_PAGE_SIZE),
          total: rows.length, page: currentPage + 1, pages: pageCount,
        })),
        h('div', { className: 'ci-ranking-page-actions' },
          h('span', { className: 'ci-ranking-page-jump' },
            h('span', null, text('pageJumpLabel')),
            h('input', {
              type: 'number', inputMode: 'numeric', min: 1, max: pageCount, className: 'ci-ranking-page-input',
              'aria-label': text('pageJumpAria'), value: pageDraft,
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setPageDraft(event.currentTarget.value); },
              onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'Enter') { event.preventDefault(); jumpToPage(); }
              },
            }),
            h('span', null, `/ ${pageCount} ${text('pageJumpUnit')}`),
            h('button', { type: 'button', className: 'ci-insights-button', onClick: jumpToPage }, text('pageJumpAction'))),
          h('button', { type: 'button', className: 'ci-insights-button', disabled: currentPage === 0,
            onClick: () => { setPage(currentPage - 1); } }, text('previousPage')),
          h('button', { type: 'button', className: 'ci-insights-button', disabled: currentPage === pageCount - 1,
            onClick: () => { setPage(currentPage + 1); } }, text('nextPage')))) : null,
      h('div', { className: 'ci-sr-only' },
        h('table', null,
          h('caption', null, text('detailTitle')),
          h('thead', null, h('tr', null,
            h('th', { scope: 'col' }, text('capabilityColumn')),
            ...chartRows.map(datum => h('th', { key: datum.key, scope: 'col' }, datum.label)),
            h('th', { scope: 'col' }, text('total')))),
          h('tbody', null, h('tr', null,
            h('th', { scope: 'row' }, text('detailTitle')),
            ...chartRows.map(datum => h('td', { key: datum.key }, countLabel(datum.row))),
            h('td', null, format.format(totalCount))))))));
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
  const [modeMenuOpen, setModeMenuOpen] = React.useState(false);
  const [category, setCategory] = React.useState<InsightCategoryFilter>('all');
  const [query, setQuery] = React.useState('');
  const [order, setOrder] = React.useState<InsightOrder>('most');
  const [response, setResponse] = React.useState<{ url: string; payload: InsightsPayload } | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [revision, setRevision] = React.useState(0);
  const [backfilling, setBackfilling] = React.useState(false);
  const [backfillPickerOpen, setBackfillPickerOpen] = React.useState(false);
  const [backfillSelection, setBackfillSelection] = React.useState<BackfillSelection>(DEFAULT_BACKFILL_SELECTION);
  const [backfillNote, setBackfillNote] = React.useState<string | null>(null);
  const generation = React.useRef(0);
  const actionGeneration = React.useRef(0);
  const backfillAbort = React.useRef<AbortController | null>(null);
  const cancelBackfillJob = () => {
    const abort = backfillAbort.current;
    if (abort === null) return;
    backfillAbort.current = null;
    abort.abort();
    void getJson('/api/capability-panel/insights/backfill/cancel', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    }).catch(() => {});
  };
  const requestUrl = insightsUrl(props.sessionId, effectiveScope, range);
  React.useEffect(() => {
    actionGeneration.current += 1;
    cancelBackfillJob();
    setBackfilling(false); setBackfillPickerOpen(false); setBackfillNote(null); setModeMenuOpen(false);
    return () => { actionGeneration.current += 1; cancelBackfillJob(); };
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

  const backfill = (selection: BackfillSelection) => {
    const mine = ++actionGeneration.current;
    const target = selection.limit;
    setBackfillSelection(selection);
    setBackfillPickerOpen(true);
    setBackfilling(true); setError(null);
    setBackfillNote(target === null ? text('backfillLoading') : text('backfillScopedLoading', { count: target }));
    const base = insightsBackfillUrl(props.sessionId, effectiveScope, selection);
    const abort = new AbortController();
    backfillAbort.current?.abort();
    backfillAbort.current = abort;
    void runBackfill({
      baseUrl: base,
      target,
      isCurrent: () => mine === actionGeneration.current,
      request: (url, init) => getJson(url, { ...init, signal: abort.signal }),
      onProgress: ({ processed, remaining }) => {
        setBackfillNote(target === null
          ? text('backfillProgress', { processed, remaining })
          : text('backfillScopedProgress', { processed, target }));
      },
    }).then((outcome) => {
      if (outcome.status !== 'finished' || mine !== actionGeneration.current) return;
      const { processed, skipped, remaining, reachedTarget, warnings } = outcome;
      const summary = remaining <= 0 ? text('backfillDone', { processed, skipped })
        : reachedTarget ? text('backfillScopedDone', { processed, remaining })
        : text('backfillPartial', { processed, remaining });
      setBackfillNote([summary, ...warnings].join(' '));
      setBackfillPickerOpen(false);
      setRevision((previous) => previous + 1);
    }).catch((reason: unknown) => {
      if (mine === actionGeneration.current) {
        setError(reason instanceof Error ? reason.message : String(reason));
        setBackfillNote(null);
        setBackfillPickerOpen(false);
      }
    }).finally(() => {
      if (backfillAbort.current === abort) backfillAbort.current = null;
      if (mine === actionGeneration.current) setBackfilling(false);
    });
  };

  const closeBackfillDialog = () => {
    if (backfilling) {
      actionGeneration.current += 1;
      cancelBackfillJob();
      setBackfilling(false);
      setBackfillNote(text('backfillInterrupted'));
      setRevision((previous) => previous + 1);
    }
    setBackfillPickerOpen(false);
  };

  const inventory = props.sessionId !== undefined && session.payload?.sessionId === props.sessionId ? session.payload : null;
  const payload = response?.payload;
  const currentPayload = response?.url === requestUrl && payload?.scope === effectiveScope && payload.presetId === null ? payload : null;
  const activeMode = currentPayload === null ? ALL_MODES : resolveModeKey(currentPayload, mode);
  const allRows = currentPayload === null ? [] : insightRows(currentPayload, inventory, category, activeMode, order);
  const rows = filterInsightRows(allRows, query);
  const summary = currentPayload === null ? null : insightSummary(currentPayload, activeMode);
  const trend = currentPayload === null ? null : insightTrend(currentPayload, activeMode, category);
  const suggestionReport = currentPayload === null ? null : insightSuggestions(currentPayload, activeMode, locale);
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
    currentPayload !== null && (!currentPayload.coverage.complete || currentPayload.coverage.unknown) ? h('p', { className: 'ci-settings-note ci-insights-notice', role: 'status' }, text('incomplete')) : null,
    error === null ? null : h('p', { className: 'ci-insights-status ci-insights-error', role: 'alert' }, text('error'), ' ', error),
    backfillNote === null || backfillPickerOpen ? null : h('p', { className: 'ci-insights-status', role: 'status', 'aria-live': 'polite' }, backfillNote),
    ...(currentPayload?.warnings ?? []).map((warning, index) => h('p', { key: index, className: 'ci-insights-status', role: 'status' }, warning)),
    pending && currentPayload === null ? h('p', { className: 'ci-insights-message', role: 'status' }, text('loading')) : null,
    currentPayload === null ? (pending || error !== null ? null : h('p', { className: 'ci-insights-message' }, text('empty')))
      : [
        h(InsightsKpis, { key: 'kpis', summary: summary!, locale, backfilling, onBackfill: () => { setBackfillNote(null); setBackfillPickerOpen(true); } }),
        backfillPickerOpen ? h(InsightsBackfillDialog, {
          key: 'backfill-picker', locale, modes: currentPayload.modes, initial: backfillSelection,
          backfilling, progress: backfillNote,
          onStart: backfill, onCancel: closeBackfillDialog,
        }) : null,
        h(ModeChips, { key: 'modes', modes: currentPayload.modes, locale, selectedMode: activeMode, onSelect: (key: string) => { setMode(key); } }),
        suggestionReport === null ? null : h(InsightsSuggestions, { key: 'suggestions', report: suggestionReport, locale, ...(props.onOpenConfiguration === undefined ? {} : { onOpenConfiguration: props.onOpenConfiguration }) }),
        h('section', { key: 'detail', className: 'ci-insights-panel' },
          h('div', { className: 'ci-insights-panel-head ci-insights-panel-head-row' },
            h('div', { className: 'ci-insights-panel-heading' },
              h('h3', { className: 'ci-insights-panel-title' }, text('detailTitle'), ' · ', activeModeLabel),
              h('p', { className: 'ci-insights-message' }, text('detailHint'))),
            activeMode !== ALL_MODES || category !== 'all' || query !== ''
              ? h('button', { type: 'button', className: 'ci-insights-button ci-insights-reset', onClick: () => { setMode(ALL_MODES); setCategory('all'); setQuery(''); setModeMenuOpen(false); } }, text('resetFilters'))
              : null),
          h('div', { className: 'ci-insights-detail-toolbar' },
            h(InsightsModeFilter, {
              modes: currentPayload.modes, locale, selectedMode: activeMode, open: modeMenuOpen,
              onOpenChange: setModeMenuOpen, onSelect: setMode,
            }),
            h(CategoryFilter<InsightCategoryFilter>, { label: text('category'), value: category, options: categoryOptions, onChange: setCategory }),
            h(CategoryFilter<InsightOrder>, { label: text('order'), value: order, options: orderOptions, onChange: setOrder }),
            h(CapabilitySearch, { label: text('search'), placeholder: text('searchPlaceholder'), name: 'ci-insights-search', value: query, onChange: setQuery })),
          h('p', { className: 'ci-settings-note' }, text(props.sessionId === undefined ? 'noSession' : 'sessionOnly')),
          category === 'cli' ? h('p', { className: 'ci-insights-note' }, text('cliRankingNote')) : null,
          rows.length === 0
            ? h('p', { className: 'ci-insights-message' }, text(allRows.length > 0 ? 'noMatch' : 'emptyNoData'))
            : h(InsightsRanking, { rows, locale, category, modes: currentPayload.modes,
              hasControls: props.sessionId !== undefined && rows.some(row => row.control !== undefined),
              resetKey: `${effectiveScope}:${range}:${activeMode}:${category}:${order}:${query}`,
              renderControl: (row: InsightRow) => {
              const { control } = row;
              const { sessionId } = props;
              return control === undefined || sessionId === undefined ? null : capabilitySwitch({
                checked: control.enabled, disabled: control.reserved || loading, busy: session.loading,
                label: text(control.enabled ? 'disable' : 'enable', { name: row.label }),
                onCheckedChange: (enabled) => { void setCapability(sessionId, control.kind, row.name, enabled); },
              });
            } })),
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
      ]);
}