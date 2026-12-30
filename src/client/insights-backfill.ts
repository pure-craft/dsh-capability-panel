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

export const BACKFILL_POLL_MS = 400;
export const BACKFILL_MAX_POLLS = 20_000;

export interface BackfillProgress {
  readonly processed: number;
  readonly skipped: number;
  readonly remaining: number;
}

export interface RunBackfillOptions {
  readonly baseUrl: string;
  readonly target: number | null;
  readonly isCurrent: () => boolean;
  readonly request: (url: string, init?: RequestInit) => Promise<unknown>;
  readonly onProgress: (progress: BackfillProgress) => void;
  readonly delay?: () => Promise<void>;
  readonly maxPolls?: number;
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

interface Snapshot {
  readonly status: 'running' | 'done';
  readonly processed: number;
  readonly skipped: number;
  readonly remaining: number;
  readonly warnings: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number';
}

function parseSnapshot(value: unknown): Snapshot {
  if (!isRecord(value)) throw new Error('Invalid backfill response');
  const status = value['status'];
  if ((status !== 'running' && status !== 'done')
    || !isNumber(value['processedSessions']) || !isNumber(value['remainingSessions'])) {
    throw new Error('Invalid backfill response');
  }
  const warningsValue = value['warnings'];
  return {
    status,
    processed: value['processedSessions'],
    skipped: isNumber(value['skippedSessions']) ? value['skippedSessions'] : 0,
    remaining: value['remainingSessions'],
    warnings: Array.isArray(warningsValue)
      ? warningsValue.filter((warning): warning is string => typeof warning === 'string')
      : [],
  };
}

function waitForNextPoll(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, BACKFILL_POLL_MS); });
}

/**
 * Start one host-side backfill job and poll its progress until it finishes,
 * the caller is invalidated, or the poll budget is exhausted.
 */
export async function runBackfill(options: RunBackfillOptions): Promise<BackfillOutcome> {
  const { baseUrl, target, isCurrent, request, onProgress } = options;
  if (!isCurrent()) return { status: 'cancelled' };
  let snapshot = parseSnapshot(await request(baseUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  }));
  if (!isCurrent()) return { status: 'cancelled' };
  if (snapshot.status === 'running' && (snapshot.remaining > 0 || snapshot.processed > 0)) {
    onProgress({ processed: snapshot.processed, skipped: snapshot.skipped, remaining: snapshot.remaining });
  }
  const statusUrl = `${baseUrl.split('?')[0]!}/status`;
  const delay = options.delay ?? waitForNextPoll;
  const maxPolls = options.maxPolls ?? BACKFILL_MAX_POLLS;
  for (let polls = 0; snapshot.status === 'running' && polls < maxPolls; polls++) {
    await delay();
    if (!isCurrent()) return { status: 'cancelled' };
    snapshot = parseSnapshot(await request(statusUrl));
    if (!isCurrent()) return { status: 'cancelled' };
    if (snapshot.status === 'running' && (snapshot.remaining > 0 || snapshot.processed > 0)) {
      onProgress({ processed: snapshot.processed, skipped: snapshot.skipped, remaining: snapshot.remaining });
    }
  }
  return {
    status: 'finished',
    processed: snapshot.processed,
    skipped: snapshot.skipped,
    remaining: snapshot.remaining,
    reachedTarget: target !== null && snapshot.processed >= target,
    warnings: snapshot.warnings,
  };
}
