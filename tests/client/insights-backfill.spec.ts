import { describe, expect, it, vi } from 'vitest';
import { BACKFILL_MAX_ROUNDS, BACKFILL_STALLED_LIMIT, runBackfill } from '../../src/client/insights-backfill.js';

const baseUrl = '/api/capability-panel/insights/backfill?scope=global';

describe('insights backfill runner', () => {
  it('requests bounded batches and stops once the target is reached', async () => {
    const urls: string[] = [];
    const progress: { processed: number; skipped: number; remaining: number }[] = [];
    const responses = [
      { processedSessions: 20, remainingSessions: 100, skippedSessions: 1 },
      { processedSessions: 20, remainingSessions: 80, skippedSessions: 2 },
      { processedSessions: 20, remainingSessions: 60, skippedSessions: 3 },
      { processedSessions: 20, remainingSessions: 40, skippedSessions: 4 },
      { processedSessions: 20, remainingSessions: 20, skippedSessions: 5, warnings: ['warn', 42] },
    ];
    const outcome = await runBackfill({
      baseUrl,
      target: 100,
      isCurrent: () => true,
      request: (url) => {
        urls.push(url);
        return Promise.resolve(responses.shift());
      },
      onProgress: (next) => { progress.push(next); },
    });
    expect(urls).toEqual(Array.from({ length: 5 }, () => `${baseUrl}&limit=20`));
    expect(progress).toEqual([
      { processed: 20, skipped: 1, remaining: 100 },
      { processed: 40, skipped: 2, remaining: 80 },
      { processed: 60, skipped: 3, remaining: 60 },
      { processed: 80, skipped: 4, remaining: 40 },
    ]);
    expect(outcome).toEqual({
      status: 'finished', processed: 100, skipped: 5, remaining: 20, reachedTarget: true, warnings: ['warn'],
    });
  });

  it('shrinks the final batch to the remaining target and handles an already-met target', async () => {
    const urls: string[] = [];
    const first = await runBackfill({
      baseUrl,
      target: 25,
      isCurrent: () => true,
      request: (url) => {
        urls.push(url);
        return Promise.resolve(urls.length === 1
          ? { processedSessions: 20, remainingSessions: 10 }
          : { processedSessions: 5, remainingSessions: 5 });
      },
      onProgress: () => {},
    });
    expect(urls).toEqual([`${baseUrl}&limit=20`, `${baseUrl}&limit=5`]);
    expect(first).toEqual({
      status: 'finished', processed: 25, skipped: 0, remaining: 5, reachedTarget: true, warnings: [],
    });

    const request = vi.fn(() => Promise.resolve({ processedSessions: 1, remainingSessions: 1 }));
    const alreadyDone = await runBackfill({
      baseUrl, target: 0, isCurrent: () => true, request, onProgress: () => {},
    });
    expect(request).not.toHaveBeenCalled();
    expect(alreadyDone).toEqual({
      status: 'finished', processed: 0, skipped: 0, remaining: 0, reachedTarget: true, warnings: [],
    });
  });

  it('stops all-history backfill after four rounds without progress and keeps last warnings', async () => {
    const urls: string[] = [];
    const progress: number[] = [];
    const outcome = await runBackfill({
      baseUrl,
      target: null,
      isCurrent: () => true,
      request: (url) => {
        urls.push(url);
        return Promise.resolve({ processedSessions: 0, remainingSessions: 3, skippedSessions: 2, warnings: ['stalled', 7] });
      },
      onProgress: ({ processed }) => { progress.push(processed); },
    });
    expect(urls).toEqual(Array.from({ length: BACKFILL_STALLED_LIMIT }, () => baseUrl));
    expect(progress).toEqual([0, 0, 0, 0]);
    expect(outcome).toEqual({
      status: 'finished', processed: 0, skipped: 2, remaining: 3, reachedTarget: false, warnings: ['stalled'],
    });
  });

  it('finishes when no sessions remain and defaults optional response fields', async () => {
    const calls = vi.fn(() => Promise.resolve({ processedSessions: 3, remainingSessions: 0, warnings: 'not-an-array' }));
    const outcome = await runBackfill({
      baseUrl, target: null, isCurrent: () => true, request: calls, onProgress: () => { throw new Error('must not report progress'); },
    });
    expect(calls).toHaveBeenCalledWith(baseUrl);
    expect(outcome).toEqual({
      status: 'finished', processed: 3, skipped: 0, remaining: 0, reachedTarget: false, warnings: [],
    });
  });

  it('stops after the maximum number of productive rounds', async () => {
    const request = vi.fn(() => Promise.resolve({ processedSessions: 1, remainingSessions: 1 }));
    const outcome = await runBackfill({
      baseUrl, target: null, isCurrent: () => true, request, onProgress: () => {},
    });
    expect(request).toHaveBeenCalledTimes(BACKFILL_MAX_ROUNDS);
    expect(outcome).toEqual({
      status: 'finished', processed: BACKFILL_MAX_ROUNDS, skipped: 0, remaining: 1, reachedTarget: false, warnings: [],
    });
  });

  it('rejects malformed responses', async () => {
    for (const value of [null, {}, { processedSessions: 'one', remainingSessions: 0 }, { processedSessions: 1 }]) {
      await expect(runBackfill({
        baseUrl, target: null, isCurrent: () => true, request: () => Promise.resolve(value), onProgress: () => {},
      })).rejects.toThrow('Invalid backfill response');
    }
  });

  it('cancels before starting and after an in-flight request when invalidated', async () => {
    const request = vi.fn(() => Promise.resolve({ processedSessions: 1, remainingSessions: 1 }));
    expect(await runBackfill({
      baseUrl, target: null, isCurrent: () => false, request, onProgress: () => {},
    })).toEqual({ status: 'cancelled' });
    expect(request).not.toHaveBeenCalled();

    let current = true;
    const onProgress = vi.fn();
    const outcome = await runBackfill({
      baseUrl,
      target: null,
      isCurrent: () => current,
      request: () => {
        current = false;
        return Promise.resolve({ processedSessions: 1, remainingSessions: 1 });
      },
      onProgress,
    });
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(onProgress).not.toHaveBeenCalled();
  });
});