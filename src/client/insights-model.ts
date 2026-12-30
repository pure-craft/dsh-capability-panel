import type { InspectorPayload } from '../contract.js';
import type { InsightCategory, InsightMode, InsightModeTotals, InsightUsage, InsightsPayload, InsightsRange } from '../insights-contract.js';
import { DEFAULT_INSIGHTS_RANGE, INSIGHT_CATEGORIES, insightsModeKey } from '../insights-contract.js';
import { en, zh } from './locale.js';
import { presetDisplay } from './preset-display.js';
import { insightsText } from './insights-locale.js';
import type { BackfillSelection } from './insights-backfill.js';

export const ALL_MODES = '__all__';
export type InsightCategoryFilter = 'all' | InsightCategory;
export type InsightOrder = 'most' | 'unused';

export interface InsightControl {
  readonly kind: 'skill' | 'mcp-tool' | 'system-tool';
  readonly enabled: boolean;
  readonly reserved: boolean;
}

export interface InsightModeCount {
  readonly key: string;
  readonly count: number;
}

export interface InsightRow {
  readonly name: string;
  readonly label: string;
  readonly category: InsightCategory;
  readonly count: number | null;
  readonly removed: boolean;
  readonly lastUsed: number | null;
  readonly control?: InsightControl;
  /** Present on all-mode rows that have recorded calls: per-mode attribution. */
  readonly modeCounts?: readonly InsightModeCount[];
}

export interface InsightTrendPoint {
  readonly day: number;
  readonly values: Record<InsightCategory, number>;
  readonly total: number;
}

export function insightModeTotal(totals: InsightModeTotals): number {
  return INSIGHT_CATEGORIES.reduce((sum, category) => sum + totals[category], 0);
}

/**
 * The preset roster reports built-in presets without a display name, so the
 * statistics API falls back to their id (`standard`, `cordis`, ...). Resolve
 * those ids through the same localized labels the preset picker uses; keep
 * custom preset names verbatim.
 */
export function insightModeLabel(locale: string, mode: Pick<InsightMode, 'presetId' | 'label'>): string {
  if (mode.presetId === null) return insightsText(locale, 'unlabeledMode');
  const raw = mode.label === '' ? mode.presetId : mode.label;
  if (raw !== mode.presetId) return raw;
  const dictionary = locale.toLowerCase().startsWith('zh') ? zh : en;
  return presetDisplay({ id: mode.presetId, name: raw, unnamed: true }, key => dictionary[key]!).name;
}

export function resolveModeKey(payload: InsightsPayload, requested: string): string {
  if (requested === ALL_MODES) return ALL_MODES;
  return payload.modes.some(mode => insightsModeKey(mode.presetId) === requested) ? requested : ALL_MODES;
}

function controlFor(inventory: InspectorPayload | null, category: InsightCategory, name: string): InsightControl | undefined {
  if (inventory === null) return undefined;
  if (category === 'skills') {
    const skill = inventory.skills.find(item => item.name === name);
    return skill === undefined ? undefined : { kind: 'skill', enabled: skill.enabled, reserved: false };
  }
  if (category === 'tools') {
    const tool = inventory.systemTools.find(item => item.name === name);
    return tool === undefined ? undefined : { kind: 'system-tool', enabled: tool.enabled, reserved: tool.reserved === true };
  }
  if (category === 'mcp') {
    for (const server of inventory.mcp) {
      const tool = server.tools.find(item => item.name === name);
      if (tool !== undefined) return { kind: 'mcp-tool', enabled: server.enabled && tool.enabled, reserved: tool.reserved === true };
    }
  }
  return undefined;
}

function sortRows(rows: InsightRow[], order: InsightOrder): InsightRow[] {
  return [...rows].sort((a, b) => {
    // Unknowns are not unused: keep them after measured entries in both orders.
    if (a.count === null) return b.count === null ? a.name.localeCompare(b.name) || a.category.localeCompare(b.category) : 1;
    if (b.count === null) return -1;
    const byCount = order === 'unused' ? a.count - b.count : b.count - a.count;
    return byCount || a.name.localeCompare(b.name) || a.category.localeCompare(b.category);
  });
}

interface MergedUsage { name: string; category: InsightCategory; count: number; lastUsed: number | null; removed: boolean; modes: Map<string, number> | undefined }

function mergeUsage(target: Map<string, MergedUsage>, category: InsightCategory, usage: InsightUsage, modeKey?: string): void {
  const key = category + ':' + usage.name;
  const old = target.get(key);
  const modes = modeKey !== undefined && usage.count > 0
    ? (old?.modes ?? new Map<string, number>()) : old?.modes;
  if (modeKey !== undefined && usage.count > 0) {
    modes!.set(modeKey, (modes!.get(modeKey) ?? 0) + usage.count);
  }
  if (old === undefined) {
    target.set(key, { name: usage.name, category, count: usage.count, lastUsed: usage.lastUsed, removed: usage.removed, modes });
    return;
  }
  target.set(key, {
    ...old, count: old.count + usage.count,
    lastUsed: old.lastUsed === null ? usage.lastUsed : usage.lastUsed === null ? old.lastUsed : Math.max(old.lastUsed, usage.lastUsed),
    removed: old.removed && usage.removed, modes,
  });
}

function rowWithControl(entry: MergedUsage, count: number | null, inventory: InspectorPayload | null,
  modeCounts?: readonly InsightModeCount[]): InsightRow {
  const control = controlFor(inventory, entry.category, entry.name);
  return { name: entry.name, label: entry.name, category: entry.category, count,
    removed: entry.removed, lastUsed: entry.lastUsed, ...(control === undefined ? {} : { control }),
    ...(modeCounts === undefined ? {} : { modeCounts }) };
}

/** Usage is read-only. Controls always come from the current session inventory. */
export function insightRows(payload: InsightsPayload, inventory: InspectorPayload | null,
  category: InsightCategoryFilter = 'all', modeKey: string = ALL_MODES, order: InsightOrder = 'most'): InsightRow[] {
  const categories: readonly InsightCategory[] = category === 'all' ? INSIGHT_CATEGORIES : [category];
  const zero = payload.coverage.complete && !payload.coverage.unknown ? 0 : null;
  const usage = new Map<string, MergedUsage>();
  const rows: InsightRow[] = [];

  if (modeKey === ALL_MODES) {
    for (const mode of payload.modes) {
      const modeKey = insightsModeKey(mode.presetId);
      for (const item of categories) {
        for (const entry of mode.usage[item]) mergeUsage(usage, item, entry, modeKey);
      }
      if (mode.inventory === null) continue;
      for (const item of categories) {
        const names = mode.inventory[item];
        if (names === null) continue;
        for (const name of names) {
          const key = item + ':' + name;
          if (usage.has(key)) continue;
          usage.set(key, { name, category: item, count: 0, lastUsed: null, removed: false, modes: undefined });
        }
      }
    }
    for (const entry of usage.values()) {
      // A union inventory keeps capabilities still present in any mode alive;
      // a historical row is removed only when every mode that saw it says so.
      const used = payload.modes.some(mode => mode.usage[entry.category].some(item => item.name === entry.name));
      const modeCounts = entry.modes === undefined ? undefined
        : [...entry.modes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([key, count]) => ({ key, count }));
      rows.push(rowWithControl(entry, used ? entry.count : zero, inventory, modeCounts));
    }
  } else {
    const mode = payload.modes.find(item => insightsModeKey(item.presetId) === modeKey);
    if (mode !== undefined) {
      for (const item of categories) {
        for (const entry of mode.usage[item]) mergeUsage(usage, item, entry);
      }
      if (mode.inventory !== null) {
        for (const item of categories) {
          const names = mode.inventory[item];
          if (names === null) continue;
          for (const name of names) {
            const key = item + ':' + name;
            if (usage.has(key)) continue;
            usage.set(key, { name, category: item, count: 0, lastUsed: null, removed: false, modes: undefined });
          }
        }
      }
      for (const entry of usage.values()) {
        const observed = mode.usage[entry.category].some(item => item.name === entry.name);
        rows.push(rowWithControl(entry, observed ? entry.count : zero, inventory));
      }
    }
  }
  return sortRows(rows, order);
}

export function insightBarPercent(count: number | null, maximum: number): number {
  return count === null || maximum <= 0 ? 0 : Math.min(100, Math.max(0, count / maximum * 100));
}

export function filterInsightRows(rows: InsightRow[], query: string): InsightRow[] {
  const needle = query.trim().toLowerCase();
  return needle === '' ? rows : rows.filter(({ name, label, category }) => name.toLowerCase().includes(needle)
    || label.toLowerCase().includes(needle) || category.includes(needle));
}

export function insightTrend(payload: InsightsPayload, modeKey: string = ALL_MODES, category: InsightCategoryFilter = 'all'):
{ points: InsightTrendPoint[]; max: number; categories: readonly InsightCategory[] } {
  const categories: readonly InsightCategory[] = category === 'all' ? INSIGHT_CATEGORIES : [category];
  const points = payload.days.map(day => {
    const values: Record<InsightCategory, number> = { skills: 0, mcp: 0, tools: 0, cli: 0 };
    const sources = modeKey === ALL_MODES
      ? Object.values(day.modes)
      : [day.modes[modeKey]].filter((value): value is InsightModeTotals => value !== undefined);
    for (const source of sources) {
      for (const item of categories) values[item] += source[item];
    }
    const total = categories.reduce((sum, item) => sum + values[item], 0);
    return { day: day.day, values, total };
  });
  return { points, categories, max: points.reduce((maximum, point) => Math.max(maximum, point.total), 0) };
}

export interface InsightSummary {
  readonly calls: number;
  readonly used: number;
  readonly removed: number;
  readonly modes: number;
  readonly sessions: number;
}

export function insightSummary(payload: InsightsPayload, modeKey: string = ALL_MODES): InsightSummary {
  const modes = modeKey === ALL_MODES ? payload.modes : payload.modes.filter(mode => insightsModeKey(mode.presetId) === modeKey);
  const used = new Set<string>();
  const removed = new Set<string>();
  let calls = 0;
  let sessions = 0;
  for (const mode of modes) {
    calls += insightModeTotal(mode.totals);
    sessions += mode.sessions;
    for (const category of INSIGHT_CATEGORIES) {
      for (const entry of mode.usage[category]) {
        const key = category + ':' + entry.name;
        if (entry.count > 0) used.add(key);
        if (entry.removed) removed.add(key);
      }
    }
  }
  return { calls, used: used.size, removed: removed.size, modes: modes.length, sessions };
}

export const INSIGHT_SUGGESTION_MIN_SESSIONS = 5;
export const INSIGHT_SUGGESTION_MAX_IDLE = 3;

const SUGGESTION_CATEGORIES = ['skills', 'mcp', 'tools'] as const;

export interface InsightIdleItem {
  readonly category: InsightCategory;
  readonly name: string;
}

export interface InsightIdleSuggestion {
  readonly id: string;
  readonly kind: 'idle';
  readonly modeKey: string;
  readonly modeLabel: string;
  readonly sessions: number;
  readonly idleCount: number;
  /** Enabled configured capabilities evaluated for this mode (Skills + MCP + tools). */
  readonly availableCount: number;
  readonly idleByCategory: Readonly<Record<InsightCategory, number>>;
  /** Every idle capability, ordered by category then name; the UI renders the full list. */
  readonly items: readonly InsightIdleItem[];
}

export interface InsightSuggestionReport {
  readonly suggestions: readonly InsightIdleSuggestion[];
  /**
   * `ok`: full coverage; `partial`: evaluated from observed sessions while
   * coverage is incomplete; `insufficient`: no mode met the sample/inventory
   * gate, so idle-capability evaluation was skipped.
   */
  readonly idleStatus: 'ok' | 'partial' | 'insufficient';
  readonly coverage: {
    readonly complete: boolean;
    readonly indexedSessions: number;
    readonly knownSessions: number;
  };
  readonly evaluatedModes: number;
  readonly idleCount: number;
}

function compareIdleSuggestions(a: InsightIdleSuggestion, b: InsightIdleSuggestion): number {
  if (a.idleCount !== b.idleCount) return b.idleCount - a.idleCount;
  const ratioA = a.idleCount / a.availableCount;
  const ratioB = b.idleCount / b.availableCount;
  if (ratioA !== ratioB) return ratioB - ratioA;
  if (a.sessions !== b.sessions) return b.sessions - a.sessions;
  return a.modeKey.localeCompare(b.modeKey);
}

/**
 * Transparent, deterministic, advisory-only recommendation over the observed
 * insights payload. No hidden model or cost estimation:
 *   1. Consider only capabilities currently enabled in a mode's preset
 *      inventory (Skills, MCP tools, system tools; CLI has no preset toggle
 *      and is left out).
 *   2. A mode is eligible when it is available, has a known inventory, and has
 *      at least INSIGHT_SUGGESTION_MIN_SESSIONS observed sessions. Incomplete
 *      coverage does not block the sample-based estimate; it is marked
 *      `partial` and wording stays "observed sessions", never global zero.
 *   3. A capability is idle when its observed call count in the selected range
 *      is 0. The result keeps the full item list, not a sample.
 *   4. Sort modes by idle count desc → idle ratio desc → observed sessions desc
 *      → mode key asc; show at most INSIGHT_SUGGESTION_MAX_IDLE modes.
 * Suggestions never modify presets or switches.
 */
export function insightSuggestions(payload: InsightsPayload, modeKey: string = ALL_MODES, locale: string = 'zh-CN'): InsightSuggestionReport {
  const complete = payload.coverage.complete && !payload.coverage.unknown;
  const selectedModes = modeKey === ALL_MODES
    ? payload.modes
    : payload.modes.filter(mode => insightsModeKey(mode.presetId) === modeKey);
  const eligibleModes = selectedModes.filter(mode =>
    mode.available && mode.inventory !== null && mode.sessions >= INSIGHT_SUGGESTION_MIN_SESSIONS);
  const idleStatus: InsightSuggestionReport['idleStatus'] = eligibleModes.length === 0 ? 'insufficient'
    : complete ? 'ok' : 'partial';

  const idleCandidates: InsightIdleSuggestion[] = [];
  let totalIdle = 0;
  if (idleStatus !== 'insufficient') {
    for (const mode of eligibleModes) {
      const inventory = mode.inventory!;
      // Older hosts do not send `enabled`; assume configured lists are enabled.
      const enabled = inventory.enabled ?? inventory;
      const idleByCategory: Record<InsightCategory, number> = { skills: 0, mcp: 0, tools: 0, cli: 0 };
      const items: InsightIdleItem[] = [];
      let availableCount = 0;
      for (const category of SUGGESTION_CATEGORIES) {
        const names: readonly string[] = enabled[category];
        const unique = [...new Set(names)];
        availableCount += unique.length;
        const used = new Set(mode.usage[category].filter(entry => entry.count > 0).map(entry => entry.name));
        for (const name of unique) {
          if (used.has(name)) continue;
          idleByCategory[category] += 1;
          items.push({ category, name });
        }
      }
      const idleCount = items.length;
      if (idleCount === 0) continue;
      totalIdle += idleCount;
      items.sort((a, b) => INSIGHT_CATEGORIES.indexOf(a.category) - INSIGHT_CATEGORIES.indexOf(b.category)
        || a.name.localeCompare(b.name));
      idleCandidates.push({
        id: `idle:${insightsModeKey(mode.presetId)}`,
        kind: 'idle',
        modeKey: insightsModeKey(mode.presetId),
        modeLabel: insightModeLabel(locale, mode),
        sessions: mode.sessions,
        idleCount,
        availableCount,
        idleByCategory,
        items,
      });
    }
  }
  idleCandidates.sort(compareIdleSuggestions);
  return {
    suggestions: idleCandidates.slice(0, INSIGHT_SUGGESTION_MAX_IDLE),
    idleStatus,
    coverage: {
      complete, indexedSessions: payload.coverage.indexedSessions, knownSessions: payload.coverage.knownSessions,
    },
    evaluatedModes: idleStatus === 'insufficient' ? 0 : eligibleModes.length,
    idleCount: totalIdle,
  };
}

export interface CliUsageView {
  readonly counts: ReadonlyMap<string, number>;
  readonly complete: boolean;
}

/** Insights URL used by the capability panel's CLI tab for its 30-day counts. */
export function cliUsageUrl(sessionId: string, presetId?: string): string {
  const params = new URLSearchParams({ scope: 'workspace', range: '30d' });
  params.set('session', sessionId);
  if (presetId !== undefined) params.set('preset', presetId);
  return `/api/capability-panel/insights?${params.toString()}`;
}

/** Project an insights payload to the CLI call counts shown in the CLI tab. */
export function cliUsageFromInsights(payload: InsightsPayload, presetId?: string): CliUsageView {
  const modes = presetId === undefined
    ? payload.modes
    : payload.modes.filter(mode => insightsModeKey(mode.presetId) === insightsModeKey(presetId === '' ? null : presetId));
  const counts = new Map<string, number>();
  for (const mode of modes) {
    for (const entry of mode.usage.cli) counts.set(entry.name, (counts.get(entry.name) ?? 0) + entry.count);
  }
  return { counts, complete: payload.coverage.complete && !payload.coverage.unknown };
}

/** Zero is only known when coverage is complete; otherwise absent means unknown. */
export function cliCallCount(usage: CliUsageView, name: string): number | null {
  const count = usage.counts.get(name);
  if (count !== undefined) return count;
  return usage.complete ? 0 : null;
}

export function insightsUrl(sessionId: string | undefined, scope: 'workspace' | 'global', range: InsightsRange = DEFAULT_INSIGHTS_RANGE): string {
  const params = new URLSearchParams({ scope });
  if (sessionId !== undefined) params.set('session', sessionId);
  if (range !== DEFAULT_INSIGHTS_RANGE) params.set('range', range);
  return `/api/capability-panel/insights?${params.toString()}`;
}

export function insightsBackfillUrl(sessionId: string | undefined, scope: 'workspace' | 'global', selection: BackfillSelection): string {
  const params = new URLSearchParams({ scope });
  if (sessionId !== undefined) params.set('session', sessionId);
  if (selection.days !== null) params.set('days', String(selection.days));
  if (selection.sessions !== 'all') params.set('sessionKind', selection.sessions);
  if (selection.presetId !== null) params.set('preset', selection.presetId);
  if (selection.limit !== null) params.set('limit', String(selection.limit));
  return `/api/capability-panel/insights/backfill?${params.toString()}`;
}