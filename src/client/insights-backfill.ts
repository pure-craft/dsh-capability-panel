export interface BackfillSelection {
  readonly days: 7 | 30 | 90 | null;
  readonly sessions: 'all' | 'main';
  /** null = every mode; '' = sessions without an agent preset. */
  readonly presetId: string | null;
  readonly limit: number | null;
}

export const DEFAULT_BACKFILL_SELECTION: BackfillSelection = {
  days: 30, sessions: 'all', presetId: null, limit: 20,
};

export const BACKFILL_BATCH_LIMIT = 20;
export const BACKFILL_STALLED_LIMIT = 4;
export const BACKFILL_MAX_ROUNDS = 500;

export interface BackfillProgress {
  readonly processed: number;
  readonly skipped: number;
  readonly remaining: number;
}

export interface RunBackfillOptions {
  readonly baseUrl: string;
  readonly target: number | null;
  readonly isCurrent: () => boolean;
  readonly request: (url: string) => Promise<unknown>;
  readonly onProgress: (progress: BackfillProgress) => void;
}

export type BackfillOutcome =
  | { readonly status: 'cancelled' }
  | {
    readonly status: 'finished';
    readonly processed: number;
    readonly skipped: number;
    readonly remaining: number;
    readonly reachedTarget: boolean;
    readonly warnings: string[];
  };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number';
}

/**
 * Drive the bounded backfill protocol: request at most 20 sessions per batch,
 * stop at the chosen target, when history is exhausted, after four rounds
 * without progress, or when the caller is invalidated.
 */
export async function runBackfill(options: RunBackfillOptions): Promise<BackfillOutcome> {
  const { baseUrl, target, isCurrent, request, onProgress } = options;
  let processed = 0;
  let skipped = 0;
  let remaining = 0;
  let stalled = 0;
  let warnings: string[] = [];
  for (let round = 0; round < BACKFILL_MAX_ROUNDS; round++) {
    if (!isCurrent()) return { status: 'cancelled' };
    if (target !== null && processed >= target) break;
    const batchLimit = target === null ? null : Math.min(BACKFILL_BATCH_LIMIT, target - processed);
    const value = await request(batchLimit === null ? baseUrl : `${baseUrl}&limit=${batchLimit}`);
    if (!isRecord(value) || !isNumber(value['processedSessions']) || !isNumber(value['remainingSessions'])) {
      throw new Error('Invalid backfill response');
    }
    const warningsValue = value['warnings'];
    warnings = Array.isArray(warningsValue)
      ? warningsValue.filter((warning): warning is string => typeof warning === 'string')
      : [];
    processed += value['processedSessions'];
    skipped = isNumber(value['skippedSessions']) ? value['skippedSessions'] : 0;
    remaining = value['remainingSessions'];
    stalled = value['processedSessions'] > 0 ? 0 : stalled + 1;
    if (!isCurrent()) return { status: 'cancelled' };
    if (remaining > 0 && (target === null || processed < target)) {
      onProgress({ processed, skipped, remaining });
    }
    if (remaining <= 0 || (target !== null && processed >= target) || stalled >= BACKFILL_STALLED_LIMIT) break;
  }
  return { status: 'finished', processed, skipped, remaining, reachedTarget: target !== null && processed >= target, warnings };
}