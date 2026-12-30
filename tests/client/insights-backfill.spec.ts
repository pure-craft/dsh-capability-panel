import { describe, expect, it, vi } from 'vitest';
import { BACKFILL_POLL_MS, runBackfill } from '../../src/client/insights-backfill.js';

const baseUrl = '/api/capability-panel/insights/backfill?scope=global&limit=100';
const statusUrl = '/api/capability-panel/insights/backfill/status';

function running(processed: number, remaining: number, skipped = 0, warnings?: unknown) {
  return { status: 'running', processedSessions: processed, remainingSessions: remaining, skippedSessions: skipped, warnings };
}

function done(processed: number, remaining: number, skipped = 0, warnings?: unknown) {
  return { status: 'done', processedSessions: processed, remainingSessions: remaining, skippedSessions: skipped, warnings };
}

describe('insights backfill runner', () => {
  it('starts one host job and polls progress until it finishes', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const progress: { processed: number; skipped: number; remaining: number }[] = [];
    const responses = [
      running(0, 0),
      running(4, 120, 1),
      running(8, 100, 2),
      done(12, 80, 3, ['warn', 42]),
    ];
    const outcome = await runBackfill({
      baseUrl,
      target: 100,
      isCurrent: () => true,
      request: (url, init) => {
        calls.push({ url, ...(init === undefined ? {} : { init }) });
        return Promise.resolve(responses.shift());
      },
      onProgress: (next) => { progress.push(next); },
      delay: () => Promise.resolve(),
    });
    expect(calls.map(call => call.url)).toEqual([baseUrl, statusUrl, statusUrl, statusUrl]);
    expect(calls[0]?.init).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(calls[1]?.init).toBeUndefined();
    expect(progress).toEqual([
      { processed: 4, skipped: 1, remaining: 120 },
      { processed: 8, skipped: 2, remaining: 100 },
    ]);
    expect(outcome).toEqual({
      status: 'finished', processed: 12, skipped: 3, remaining: 80, reachedTarget: false, warnings: ['warn'],
    });
  });

  it('finishes immediately when the job is already done and defaults optional fields', async () => {
    const request = vi.fn(() => Promise.resolve({
      status: 'done', processedSessions: 3, remainingSessions: 0, warnings: 'not-an-array',
    }));
    const outcome = await runBackfill({
      baseUrl, target: 5, isCurrent: () => true, request, onProgress: () => { throw new Error('must not report progress'); },
    });
    expect(request).toHaveBeenCalledWith(baseUrl, expect.objectContaining({ method: 'POST' }));
    expect(outcome).toEqual({
      status: 'finished', processed: 3, skipped: 0, remaining: 0, reachedTarget: false, warnings: [],
    });
  });

  it('ignores an initial empty running snapshot and reports target completion', async () => {
    const progress = vi.fn();
    let polled = 0;
    const outcome = await runBackfill({
      baseUrl,
      target: 20,
      isCurrent: () => true,
      request: () => Promise.resolve(polled++ === 0 ? running(0, 0) : done(20, 2)),
      onProgress: progress,
      delay: () => Promise.resolve(),
    });
    expect(progress).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      status: 'finished', processed: 20, skipped: 0, remaining: 2, reachedTarget: true, warnings: [],
    });
  });

  it('skips progress for empty running snapshots during polling', async () => {
    const progress = vi.fn();
    let calls = 0;
    const outcome = await runBackfill({
      baseUrl,
      target: null,
      isCurrent: () => true,
      request: () => Promise.resolve(calls++ === 2 ? done(0, 0) : running(0, 0)),
      onProgress: progress,
      delay: () => Promise.resolve(),
    });
    expect(progress).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      status: 'finished', processed: 0, skipped: 0, remaining: 0, reachedTarget: false, warnings: [],
    });
  });

  it('stops polling at the configured poll budget and returns the latest snapshot', async () => {
    const request = vi.fn(() => Promise.resolve(running(1, 1)));
    const outcome = await runBackfill({
      baseUrl,
      target: null,
      isCurrent: () => true,
      request,
      onProgress: () => {},
      delay: () => Promise.resolve(),
      maxPolls: 2,
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(outcome).toEqual({
      status: 'finished', processed: 1, skipped: 0, remaining: 1, reachedTarget: false, warnings: [],
    });
  });

  it('uses the default poll delay', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const pending = runBackfill({
        baseUrl,
        target: null,
        isCurrent: () => true,
        request: () => Promise.resolve(calls++ === 0 ? running(1, 2, 1) : done(2, 0, 1)),
        onProgress: () => {},
      });
      await vi.advanceTimersByTimeAsync(BACKFILL_POLL_MS);
      expect(await pending).toEqual({
        status: 'finished', processed: 2, skipped: 1, remaining: 0, reachedTarget: false, warnings: [],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects malformed responses', async () => {
    const values = [
      null,
      {},
      { status: 'paused', processedSessions: 0, remainingSessions: 0 },
      { status: 'done', processedSessions: 'one', remainingSessions: 0 },
      { status: 'done', processedSessions: 0 },
    ];
    for (const value of values) {
      await expect(runBackfill({
        baseUrl, target: null, isCurrent: () => true, request: () => Promise.resolve(value), onProgress: () => {},
      })).rejects.toThrow('Invalid backfill response');
    }
  });

  it('cancels before starting and when invalidated during every polling phase', async () => {
    const request = vi.fn(() => Promise.resolve(done(1, 0)));
    expect(await runBackfill({
      baseUrl, target: null, isCurrent: () => false, request, onProgress: () => {},
    })).toEqual({ status: 'cancelled' });
    expect(request).not.toHaveBeenCalled();

    let current = true;
    const afterStart = await runBackfill({
      baseUrl,
      target: null,
      isCurrent: () => current,
      request: () => {
        current = false;
        return Promise.resolve(running(1, 1));
      },
      onProgress: () => {},
    });
    expect(afterStart).toEqual({ status: 'cancelled' });

    current = true;
    const beforePoll = await runBackfill({
      baseUrl,
      target: null,
      isCurrent: () => current,
      request: () => Promise.resolve(running(1, 1)),
      onProgress: () => {},
      delay: () => { current = false; return Promise.resolve(); },
    });
    expect(beforePoll).toEqual({ status: 'cancelled' });

    current = true;
    const afterPoll = await runBackfill({
      baseUrl,
      target: null,
      isCurrent: () => current,
      request: (url) => {
        if (url === statusUrl) current = false;
        return Promise.resolve(running(1, 1));
      },
      onProgress: () => {},
      delay: () => Promise.resolve(),
    });
    expect(afterPoll).toEqual({ status: 'cancelled' });
  });
});
