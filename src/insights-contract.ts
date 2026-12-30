/** Usage metadata only; no tool arguments or result bodies cross this boundary. */
export type InsightCategory = 'skills' | 'mcp' | 'tools' | 'cli';

export const INSIGHT_CATEGORIES: readonly InsightCategory[] = ['skills', 'mcp', 'tools', 'cli'];

export interface InsightUsage {
  readonly name: string;
  readonly count: number;
  readonly lastUsed: number | null;
  /** Historical usage whose capability no longer exists in the mode (or globally). */
  readonly removed: boolean;
}

export interface InsightInventoryLists {
  readonly tools: readonly string[];
  readonly mcp: readonly string[];
  readonly skills: readonly string[];
  /** null when CLI entries cannot be resolved for the mode. */
  readonly cli: readonly string[] | null;
}

export interface InsightInventory extends InsightInventoryLists {
  /**
   * Subset of configured capabilities currently enabled in the mode.
   * Optional for compatibility with older hosts; when absent consumers assume
   * the configured lists are enabled.
   */
  readonly enabled?: InsightInventoryLists;
}

export interface InsightModeTotals {
  readonly skills: number;
  readonly mcp: number;
  readonly tools: number;
  readonly cli: number;
}

export interface InsightMode {
  readonly presetId: string | null;
  readonly label: string;
  /** False when the preset no longer exists in the host. */
  readonly available: boolean;
  readonly sessions: number;
  readonly lastUsed: number | null;
  readonly totals: InsightModeTotals;
  readonly usage: {
    readonly skills: readonly InsightUsage[];
    readonly mcp: readonly InsightUsage[];
    readonly tools: readonly InsightUsage[];
    readonly cli: readonly InsightUsage[];
  };
  /** null when availability cannot be checked (unknown preset or broken mount). */
  readonly inventory: InsightInventory | null;
}

export interface InsightDay {
  readonly day: number;
  readonly modes: Readonly<Record<string, InsightModeTotals>>;
}

/** Recent windows include today and the preceding UTC calendar days. */
export type InsightsRange = '7d' | '30d' | 'all';

export const DEFAULT_INSIGHTS_RANGE: InsightsRange = '30d';

/** Upper bound accepted for an explicit backfill target; omit limit to process the whole selection. */
export const INSIGHTS_BACKFILL_LIMIT_MAX = 10_000;

export function insightsModeKey(presetId: string | null): string { return presetId ?? ''; }

export function isInsightsRange(value: unknown): value is InsightsRange {
  return value === '7d' || value === '30d' || value === 'all';
}

export interface InsightsPayload {
  readonly scope: 'workspace' | 'global';
  readonly range: InsightsRange;
  readonly cwd: string | null;
  readonly presetId: string | null;
  readonly coverage: {
    readonly knownSessions: number;
    readonly indexedSessions: number;
    readonly complete: boolean;
    readonly unknown: boolean;
  };
  readonly modes: readonly InsightMode[];
  readonly days: readonly InsightDay[];
  readonly warnings: readonly string[];
}

export interface InsightsQuery {
  readonly sessionId?: string;
  readonly scope: 'workspace' | 'global';
  readonly range?: InsightsRange;
  readonly presetId?: string;
  /** Backfill only: include sessions created within the last N UTC calendar days. */
  readonly days?: number;
  /** Backfill only: skip subagent and side-conversation sessions when 'main'. */
  readonly sessionKind?: 'all' | 'main';
  /** Maximum sessions to complete in one backfill run; omitted processes the whole selection. */
  readonly limit?: number;
}

export interface InsightsBackfillResult {
  readonly processedSessions: number;
  readonly remainingSessions: number;
  readonly skippedSessions: number;
  readonly warnings: readonly string[];
}

export interface InsightsBackfillStatus extends InsightsBackfillResult {
  readonly status: 'running' | 'done';
}