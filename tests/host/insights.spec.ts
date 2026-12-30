import { describe, expect, it, vi } from 'vitest';
import { createInsightsController } from '../../src/host/insights.js';
import { applyInsights, initInsights, INSIGHTS_KEY, UTC_DAY_MS } from '../../src/host/insights-fold.js';
import type { InsightsEvent } from '../../src/host/insights-fold.js';
import type { InsightsPayload } from '../../src/insights-contract.js';
import type { PresetToolPayload } from '../../src/preset-contract.js';

const query = { scope: 'global' as const };
const modeOf = (payload: InsightsPayload, presetId: string | null) => payload.modes.find(mode => mode.presetId === presetId);
const usageOf = (payload: InsightsPayload, presetId: string | null, category: 'skills' | 'mcp' | 'tools' | 'cli', name: string) =>
  modeOf(payload, presetId)?.usage[category].find(row => row.name === name);

function fixture(count = 2) {
  const header = { id: 'one', cwd: '/work', agentPreset: 'base' };
  const events: InsightsEvent[] = Array.from({ length: count }, (_, seq) => ({ type: 'tool/call', seq, time: seq, data: { name: 'read', callId: `c${seq}` } }));
  const close = vi.fn(async () => {});
  const read = vi.fn((offset: number, length: number) => Promise.resolve({ events: events.slice(offset, offset + length) }));
  const services: Record<string, unknown> = {
    sessionQuery: { listSessions: vi.fn(() => Promise.resolve([{ header }])) },
    sessionPersistence: { stat: vi.fn(() => Promise.resolve({ revision: 'r' })), open: vi.fn(() => Promise.resolve({ header, inheritedEventCount: 0, read, close })) },
  };
  return { header, events, read, close, services, ctx: { get: (key: string) => services[key] } };
}

function withLive(f: ReturnType<typeof fixture>, states: Record<string, unknown>) {
  f.services['sessionProjections'] = {
    register: () => Promise.resolve({
      stateOf: (session: { header: { id: string } }) => states[session.header.id],
      dispose: () => Promise.resolve(),
    }),
  };
  f.services['agents'] = { get: (id: string) => ({ session: { header: id === f.header.id ? f.header : { ...f.header, id }, seq: 10 } }) };
}

describe('insights controller', () => {
  it('uses operation time at exact UTC calendar-day boundaries across modes and daily buckets', async () => {
    const f = fixture(0);
    const today = Date.UTC(2026, 11, 14);
    const oldest7 = today - 6 * UTC_DAY_MS;
    const oldest30 = today - 29 * UTC_DAY_MS;
    const header = { ...f.header, id: 'other', agentPreset: 'other' };
    const events = [oldest30 - 1, oldest30, oldest7 - 1, oldest7, today, today + UTC_DAY_MS - 1, today + UTC_DAY_MS]
      .map((time, seq) => ({ time, seq, type: 'tool/call', data: { name: 'read' } }));
    const first = [...events, { time: oldest7, seq: events.length, type: 'user/message', data: { source: { kind: 'skill-invocation', name: 'demo' } } }]
      .reduce(applyInsights, initInsights(f.header, 0));
    const second = applyInsights(initInsights(header, 0), { time: oldest7 - 1, seq: 0, type: 'tool/call', data: { name: 'write' } });
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: f.header }, { header }]) };
    withLive(f, { one: first, other: second });
    const controller = createInsightsController(f.ctx, () => today + 1);
    const week = await controller.read({ ...query, range: '7d' });
    expect(week).toMatchObject({
      range: '7d', coverage: { knownSessions: 2, indexedSessions: 2, complete: true, unknown: false },
    });
    expect(week.days).toHaveLength(7);
    expect(week.days.at(-1)?.day).toBe(Math.floor((today + 1) / UTC_DAY_MS));
    expect(usageOf(week, 'base', 'tools', 'read')).toEqual({ name: 'read', count: 3, lastUsed: today + UTC_DAY_MS - 1, removed: false });
    expect(usageOf(week, 'base', 'skills', 'demo')).toMatchObject({ count: 1, lastUsed: oldest7 });
    expect(modeOf(week, 'base')).toMatchObject({ sessions: 1, totals: { skills: 1, tools: 3, mcp: 0, cli: 0 } });
    expect(modeOf(week, 'other')).toBeUndefined();
    expect(week.days.find(day => day.day === Math.floor((today + UTC_DAY_MS - 1) / UTC_DAY_MS))?.modes['base']?.tools).toBe(2);

    const month = await controller.read({ ...query, range: '30d', presetId: 'base' });
    expect(month.modes).toHaveLength(1);
    expect(usageOf(month, 'base', 'tools', 'read')?.count).toBe(5);

    const fallback = await controller.read(query);
    expect(fallback.range).toBe('30d');
    expect(fallback.days).toHaveLength(30);
    expect(usageOf(fallback, 'base', 'tools', 'read')?.count).toBe(5);
    expect(usageOf(fallback, 'other', 'tools', 'write')?.count).toBe(1);

    const all = await controller.read({ ...query, range: 'all' });
    expect(usageOf(all, 'base', 'tools', 'read')).toMatchObject({ count: 7, lastUsed: today + UTC_DAY_MS });
    expect(usageOf(all, 'other', 'tools', 'write')?.count).toBe(1);
    const allFiltered = await controller.read({ ...query, range: 'all', presetId: 'base' });
    expect(allFiltered.days.some(day => day.modes['other'] !== undefined)).toBe(false);
    expect(allFiltered.days.some(day => day.modes['base'] !== undefined)).toBe(true);
    expect(f.read).not.toHaveBeenCalled();
  });

  it('keeps v1 aggregate checkpoints for all time, marks recent unknown, and safely replays dated data', async () => {
    const f = fixture(2100);
    const today = Date.UTC(2026, 11, 14);
    f.events[2099] = { ...f.events[2099]!, time: today };
    const legacy = { tools: { read: { count: 2100, lastUsed: today } }, skills: {}, inherited: 0, limited: false, presetId: 'base', pending: [] };
    const values = new Map<string, unknown>([['one', { header: JSON.stringify(f.header), stateVersion: 4, next: 2099, state: legacy }]]);
    const domainClose = vi.fn(async () => {});
    f.services['storageDomain'] = {
      open: () => Promise.resolve({ table: () => ({ get: (id: string) => values.get(id), put: (id: string, value: unknown) => { values.set(id, value); return Promise.resolve(); } }), close: domainClose }),
    };
    const controller = createInsightsController(f.ctx, () => today);
    const recent = { ...query, range: '7d' as const };
    const allTime = { ...query, range: 'all' as const };
    expect(await controller.read(allTime)).toMatchObject({ coverage: { complete: true, indexedSessions: 1 } });
    expect(usageOf(await controller.read(allTime), 'base', 'tools', 'read')).toMatchObject({ count: 2100 });
    expect(await controller.read(recent)).toMatchObject({ modes: [], coverage: { complete: false, indexedSessions: 0, unknown: true } });
    expect(f.read).not.toHaveBeenCalled();
    expect(await controller.backfill(recent)).toMatchObject({ remainingSessions: 0, skippedSessions: 0, processedSessions: 1 });
    const done = await controller.read(recent);
    expect(usageOf(done, 'base', 'tools', 'read')).toMatchObject({ count: 1 });
    expect(done.coverage).toMatchObject({ complete: true, indexedSessions: 1, unknown: false });
    expect(values.get('one')).toMatchObject({ revision: 'r', complete: true, next: 2100 });
    expect(await controller.backfill(recent)).toMatchObject({ remainingSessions: 0, skippedSessions: 1, processedSessions: 0 });
    await controller.dispose();
    expect(domainClose).toHaveBeenCalledOnce();
  });

  it('does not claim a known zero when event times are missing or retention crossed the selected range', async () => {
    const f = fixture(2);
    const today = Date.UTC(2026, 11, 14);
    f.events[0] = { ...f.events[0]!, time: Number.NaN };
    const controller = createInsightsController(f.ctx, () => today);
    await controller.backfill(query);
    expect(usageOf(await controller.read({ ...query, range: 'all' }), 'base', 'tools', 'read')?.count).toBe(2);
    expect((await controller.read({ ...query, range: '7d' })).coverage).toMatchObject({ complete: false, unknown: true });

    const g = fixture(62);
    for (let i = 0; i < g.events.length; i++) g.events[i] = { ...g.events[i]!, time: today + i * UTC_DAY_MS };
    const retention = createInsightsController(g.ctx, () => today);
    await retention.backfill(query);
    expect(usageOf(await retention.read({ ...query, range: 'all' }), 'base', 'tools', 'read')?.count).toBe(62);
    const recent = await retention.read({ ...query, range: '7d' });
    expect(recent.modes).toEqual([]);
    expect(recent.coverage).toMatchObject({ complete: false, unknown: true });
  });

  it('contains storage, listing, projection, catalog and backend failures', async () => {
    const listing = fixture();
    listing.services['sessionQuery'] = { listSessions: () => Promise.reject(new Error('listing down')) };
    expect((await createInsightsController(listing.ctx).read(query)).warnings[0]).toContain('listing down');

    const mounting = fixture(0);
    mounting.services['sessionProjections'] = { register: () => { throw new Error('mounting'); } };
    expect((await createInsightsController(mounting.ctx).read(query)).warnings[0]).toContain('mounting');

    const storedError = fixture(0);
    storedError.services['storageDomain'] = {
      open: () => Promise.resolve({ table: () => ({ get: () => { throw new Error('store read failed'); }, put: () => Promise.resolve() }), close: () => Promise.resolve() }),
    };
    expect((await createInsightsController(storedError.ctx).read(query)).warnings[0]).toContain('store read failed');

    const h = fixture(0);
    withLive(h, { one: applyInsights(initInsights(h.header, 0), { type: 'tool/call', seq: 0, time: 9, data: { name: 'read' } }) });
    const failed = await createInsightsController(h.ctx, Date.now, { list: () => Promise.reject(new Error('catalog down')) }).read({ ...query, range: 'all' });
    expect(failed.warnings.some((warning) => warning.includes('catalog down'))).toBe(true);

    const oversized = fixture(0);
    oversized.read.mockImplementation(() => Promise.resolve({ events: Array.from({ length: 101 }, (_, seq) => ({ type: 'ignored', seq, time: 0, data: {} })) }));
    expect((await createInsightsController(oversized.ctx).backfill(query)).warnings[0]).toContain('exceeded');

    const invalid = fixture(0);
    withLive(invalid, { one: { nonsense: true } });
    expect(await createInsightsController(invalid.ctx).read({ ...query, range: 'all' })).toMatchObject({
      modes: [], coverage: { complete: false, unknown: true },
    });

    const throwing = fixture(0);
    withLive(throwing, { one: initInsights(throwing.header, 0) });
    throwing.services['sessionProjections'] = {
      register: () => Promise.resolve({ stateOf: () => { throw new Error('state failed'); }, dispose: () => Promise.resolve() }),
    };
    expect((await createInsightsController(throwing.ctx).read({ ...query, range: 'all' })).warnings[0]).toContain('state failed');
  });

  it('awaits the modern projection handle and releases it on dispose', async () => {
    const f = fixture();
    const state = initInsights(f.header, 0);
    state.tools = { read: { count: 2, lastUsed: 9 } };
    state.modes = { base: { tools: { read: { count: 2, lastUsed: 9 } }, skills: {}, cli: {} } };
    const live = { header: f.header, seq: 2 };
    const stateOf = vi.fn(() => state);
    const dispose = vi.fn(async () => {});
    const callableDisposer = vi.fn();
    const ready = Promise.resolve({ stateOf, dispose });
    const register = vi.fn(() => Object.assign(callableDisposer, { then: ready.then.bind(ready) }));
    const legacyStateOf = vi.fn(() => { throw new Error('deprecated'); });
    f.services['sessionProjections'] = { register, stateOf: legacyStateOf };
    f.services['agents'] = { get: () => ({ session: live }) };
    const controller = createInsightsController(f.ctx);
    const liveRead = await controller.read({ ...query, range: 'all' });
    expect(liveRead.coverage.complete).toBe(true);
    expect(usageOf(liveRead, 'base', 'tools', 'read')?.count).toBe(2);
    expect(stateOf).toHaveBeenCalledWith(live);
    expect(legacyStateOf).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
    await controller.dispose();
    expect(register).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(callableDisposer).not.toHaveBeenCalled();
  });

  it('releases a late modern handle after service replacement and reports registration rejection', async () => {
    const f = fixture();
    const dispose = vi.fn(async () => {});
    type Handle = { stateOf: () => undefined; dispose: typeof dispose };
    let resolveHandle!: (handle: Handle) => void;
    f.services['sessionProjections'] = { register: () => new Promise<Handle>(resolve => { resolveHandle = resolve; }) };
    const controller = createInsightsController(f.ctx);
    f.services['sessionProjections'] = { register: () => Promise.reject(new Error('failed registration')) };
    controller.connect();
    resolveHandle({ stateOf: () => undefined, dispose });
    expect((await controller.read(query)).warnings[0]).toContain('failed registration');
    expect(dispose).toHaveBeenCalledOnce();
    await controller.dispose();
  });

  it('ignores an in-flight stale handle and contains a rejected release', async () => {
    const f = fixture();
    const dispose = vi.fn(() => Promise.reject(new Error('old service stopped')));
    const stateOf = vi.fn(() => initInsights(f.header, 0));
    let release!: (handle: { stateOf: typeof stateOf; dispose: typeof dispose }) => void;
    const ready = new Promise<{ stateOf: typeof stateOf; dispose: typeof dispose }>(resolve => { release = resolve; });
    f.services['sessionProjections'] = { register: () => ready };
    f.services['agents'] = { get: () => ({ session: { header: f.header, seq: 2 } }) };
    const controller = createInsightsController(f.ctx);
    const pending = controller.read(query);
    await Promise.resolve(); await Promise.resolve();
    const nextDispose = vi.fn(async () => {});
    const register = vi.fn(() => Promise.resolve({ stateOf: () => undefined, dispose: nextDispose }));
    f.services['sessionProjections'] = { register };
    controller.connect();
    release({ stateOf, dispose });
    expect((await pending).coverage.indexedSessions).toBe(0);
    expect(dispose).toHaveBeenCalledOnce();
    expect(stateOf).not.toHaveBeenCalled();
    await controller.dispose();
    expect(nextDispose).toHaveBeenCalledOnce();
    controller.connect();
    expect(register).toHaveBeenCalledOnce();
  });

  it('reports a failed persistence lookup without marking history complete', async () => {
    const f = fixture();
    const controller = createInsightsController(f.ctx);
    await controller.backfill(query);
    f.services['sessionPersistence'] = { stat: () => Promise.reject(new Error('stat unavailable')) };
    expect(await controller.read(query)).toMatchObject({
      coverage: { complete: false, indexedSessions: 0 }, warnings: [expect.stringContaining('stat unavailable')],
    });
  });

  it('merges sessions, survives changed revisions and honors cancellation', async () => {
    const f = fixture();
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: f.header }, { header: { ...f.header, id: 'two' } }]) };
    const state = initInsights(f.header, 0);
    state.tools = { read: { count: 2, lastUsed: 5 }, other: { count: 1, lastUsed: null } };
    state.skills = { skill: { count: 1, lastUsed: 6 } };
    state.modes = { base: { tools: state.tools, skills: state.skills, cli: {} } };
    withLive(f, { one: state, two: state });
    const controller = createInsightsController(f.ctx);
    const merged = await controller.read({ ...query, range: 'all' });
    expect(usageOf(merged, 'base', 'tools', 'read')?.count).toBe(4);
    expect(modeOf(merged, 'base')?.sessions).toBe(2);
    f.services['agents'] = undefined;
    const aborted = new AbortController(); aborted.abort();
    expect((await controller.backfill(query, aborted.signal)).remainingSessions).toBe(2);
    await controller.backfill(query);
    f.services['sessionPersistence'] = { stat: () => Promise.resolve({ revision: 'new' }), open: () => Promise.reject(new Error('unavailable')) };
    expect((await controller.read({ ...query, range: 'all' })).coverage.complete).toBe(false);
    expect((await controller.backfill(query)).warnings[0]).toContain('unavailable');
  });

  it('runs a background job with progress status and drops sessions that disappear', async () => {
    const f = fixture(0);
    const headers = Array.from({ length: 22 }, (_, index) => ({ ...f.header, id: String(index) }));
    const list = vi.fn(() => Promise.resolve(headers.map(header => ({ header }))));
    f.services['sessionQuery'] = { listSessions: list };
    const controller = createInsightsController(f.ctx);
    expect(controller.backfillStatus()).toMatchObject({ status: 'done', processedSessions: 0, remainingSessions: 0 });
    expect(controller.startBackfill({ ...query, limit: 20 })).toMatchObject({ status: 'running', processedSessions: 0, remainingSessions: 0 });
    await vi.waitFor(() => {
      expect(controller.backfillStatus()).toMatchObject({ status: 'done', processedSessions: 20, remainingSessions: 2 });
    });
    expect(list).toHaveBeenCalledTimes(1);
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: f.header }]) };
    f.services['sessionPersistence'] = { stat: () => Promise.resolve(undefined) };
    expect(controller.startBackfill(query)).toMatchObject({ status: 'running' });
    await vi.waitFor(() => {
      expect(controller.backfillStatus()).toMatchObject({ status: 'done', processedSessions: 0, remainingSessions: 0, skippedSessions: 0 });
    });
    expect(list).toHaveBeenCalledTimes(1);
    f.services['sessionProjections'] = { register: () => () => {}, stateOf: () => undefined };
    f.services['agents'] = { get: () => ({ session: { header: f.header, seq: 0 } }) };
    expect((await controller.read(query)).coverage.unknown).toBe(true);
  });

  it('cancels, replaces and disposes active background jobs', async () => {
    const f = fixture();
    const controller = createInsightsController(f.ctx);
    controller.cancelBackfill();
    expect(controller.startBackfill({ ...query, limit: 10 })).toMatchObject({ status: 'running' });
    controller.cancelBackfill();
    expect(controller.startBackfill({ ...query, limit: 10 })).toMatchObject({ status: 'running' });
    await vi.waitFor(() => { expect(controller.backfillStatus().status).toBe('done'); });
    expect(controller.startBackfill(query)).toMatchObject({ status: 'running' });
    await controller.dispose();
    expect(controller.startBackfill(query)).toMatchObject({ status: 'done', warnings: [expect.stringContaining('unavailable')] });
  });

  it('retries a session when its revision changes mid-read', async () => {
    const f = fixture(0);
    let statCalls = 0;
    f.services['sessionPersistence'] = {
      stat: vi.fn(() => Promise.resolve({ revision: String(statCalls++) })),
      open: () => Promise.resolve({ header: f.header, inheritedEventCount: 0, read: f.read, close: f.close }),
    };
    const controller = createInsightsController(f.ctx);
    expect(await controller.backfill(query)).toMatchObject({ processedSessions: 0, remainingSessions: 1 });
  });

  it('contains overlapping backfills and service replacement', async () => {
    const f = fixture(1);
    const unregister = vi.fn(async () => {});
    f.services['sessionProjections'] = { register: () => Promise.resolve({ stateOf: () => undefined, dispose: unregister }) };
    const controller = createInsightsController(f.ctx);
    f.services['sessionProjections'] = undefined;
    controller.connect();
    await vi.waitFor(() => { expect(unregister).toHaveBeenCalledOnce(); });
    let release!: (value: { revision: string }) => void;
    let calls = 0;
    let entered!: () => void;
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const stat = () => calls++ === 0 ? new Promise<{ revision: string }>(resolve => { release = resolve; entered(); }) : Promise.resolve({ revision: 'r' });
    f.services['sessionPersistence'] = { stat, open: () => Promise.resolve({ header: f.header, inheritedEventCount: 0, read: f.read, close: f.close }) };
    const first = controller.backfill(query);
    await ready;
    expect((await controller.backfill(query)).warnings[0]).toContain('active');
    const pending = first;
    release({ revision: 'r' });
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    release({ revision: 'r' });
    await pending;
  });

  it('keeps listing log-free and marks missing history unknown', async () => {
    const f = fixture();
    const controller = createInsightsController(f.ctx);
    const result = await controller.read({ scope: 'workspace', sessionId: 'one' });
    expect(result.cwd).toBe('/work');
    expect(result.coverage).toEqual({ knownSessions: 1, indexedSessions: 0, complete: false, unknown: true });
    expect(f.read).not.toHaveBeenCalled();
    await controller.dispose();
  });

  it('indexes each session to completion and skips already indexed sessions later', async () => {
    const f = fixture(2100);
    const controller = createInsightsController(f.ctx);
    expect(await controller.backfill(query)).toMatchObject({ processedSessions: 1, remainingSessions: 0, skippedSessions: 0 });
    expect(f.read).toHaveBeenCalledTimes(22);
    expect(usageOf(await controller.read({ ...query, range: 'all' }), 'base', 'tools', 'read')?.count).toBe(2100);
    expect((await controller.read({ ...query, range: 'all' })).coverage.complete).toBe(true);
    const calls = f.read.mock.calls.length;
    expect(await controller.backfill(query)).toMatchObject({ processedSessions: 0, remainingSessions: 0, skippedSessions: 1 });
    expect(f.read).toHaveBeenCalledTimes(calls);
    expect(f.close).toHaveBeenCalledTimes(1);
  });

  it('resumes a partially indexed session after abort without rereading earlier chunks', async () => {
    const f = fixture(250);
    const abort = new AbortController();
    const originalRead = f.read.getMockImplementation()!;
    let first = true;
    f.read.mockImplementation(async (offset: number, length: number) => {
      const result = await originalRead(offset, length);
      if (first) { first = false; abort.abort(); }
      return result;
    });
    const controller = createInsightsController(f.ctx);
    expect(await controller.backfill(query, abort.signal)).toMatchObject({ processedSessions: 0, remainingSessions: 1 });
    expect(f.read).toHaveBeenCalledTimes(1);
    f.read.mockImplementation(originalRead);
    expect(await controller.backfill(query)).toMatchObject({ processedSessions: 1, remainingSessions: 0 });
    expect(f.read).toHaveBeenCalledTimes(3);
    expect(usageOf(await controller.read({ ...query, range: 'all' }), 'base', 'tools', 'read')?.count).toBe(250);
  });

  it('prefers a dated partial cell over undated legacy history in recent reads', async () => {
    const f = fixture(250);
    const abort = new AbortController();
    const originalRead = f.read.getMockImplementation()!;
    let first = true;
    f.read.mockImplementation(async (offset: number, length: number) => {
      const result = await originalRead(offset, length);
      if (first) { first = false; abort.abort(); }
      return result;
    });
    const legacy = { tools: {}, skills: {}, inherited: 0, limited: false, presetId: 'base', pending: [] };
    const values = new Map<string, unknown>([['one', { header: JSON.stringify(f.header), stateVersion: 4, next: 0, state: legacy }]]);
    f.services['storageDomain'] = {
      open: () => Promise.resolve({
        table: () => ({ get: (id: string) => values.get(id), put: (id: string, value: unknown) => { values.set(id, value); return Promise.resolve(); } }),
        close: () => Promise.resolve(),
      }),
    };
    const controller = createInsightsController(f.ctx);
    await controller.backfill(query, abort.signal);
    const recent = await controller.read({ ...query, range: '7d' });
    expect(recent.modes).toEqual([]);
    expect(recent.coverage.complete).toBe(false);
    await controller.dispose();
  });

  it('caps sessions per backfill request so the UI can choose a smaller range', async () => {
    const f = fixture(0);
    const headers = [0, 1, 2].map(index => ({ id: `s${index}`, cwd: '/work', agentPreset: 'base' }));
    const eventsById = new Map(headers.map((header, index) => [header.id, [
      { type: 'tool/call', seq: 0, time: index, data: { name: 'read', callId: `c${index}` } },
    ]]));
    f.services['sessionQuery'] = { listSessions: vi.fn(() => Promise.resolve(headers.map(header => ({ header })))) };
    const open = vi.fn((id: string) => {
      const header = headers.find(item => item.id === id)!;
      const events = eventsById.get(id)!;
      return Promise.resolve({
        header, inheritedEventCount: 0,
        read: vi.fn((offset: number, length: number) => Promise.resolve({ events: events.slice(offset, offset + length) })),
        close: vi.fn(async () => {}),
      });
    });
    f.services['sessionPersistence'] = {
      stat: vi.fn(() => Promise.resolve({ revision: 'r' })),
      open,
    };
    const controller = createInsightsController(f.ctx);
    expect(await controller.backfill({ ...query, limit: 2 })).toMatchObject({
      processedSessions: 2, remainingSessions: 1, skippedSessions: 0,
    });
    expect(open).toHaveBeenCalledTimes(2);
    expect(await controller.backfill(query)).toMatchObject({ processedSessions: 1, remainingSessions: 0 });
    expect(open).toHaveBeenCalledTimes(3);

    const many = fixture(0);
    const manyHeaders = Array.from({ length: 22 }, (_, index) => ({ id: `m${index}`, cwd: '/work', agentPreset: 'base' }));
    many.services['sessionQuery'] = { listSessions: vi.fn(() => Promise.resolve(manyHeaders.map(header => ({ header })))) };
    many.services['sessionPersistence'] = {
      stat: vi.fn(() => Promise.resolve({ revision: 'r' })),
      open: vi.fn((id: string) => {
        const header = manyHeaders.find(item => item.id === id)!;
        const events = [{ type: 'tool/call', seq: 0, time: 1, data: { name: 'read' } }];
        return Promise.resolve({
          header, inheritedEventCount: 0,
          read: vi.fn((offset: number, length: number) => Promise.resolve({ events: events.slice(offset, offset + length) })),
          close: vi.fn(async () => {}),
        });
      }),
    };
    const manyController = createInsightsController(many.ctx);
    expect(await manyController.backfill({ ...query, limit: 100 })).toMatchObject({
      processedSessions: 22, remainingSessions: 0,
    });
  });

  it('bounds concurrent session reads and processes sessions in parallel waves', async () => {
    const f = fixture(0);
    const headers = Array.from({ length: 10 }, (_, index) => ({ id: `c${index}`, cwd: '/work', agentPreset: 'base' }));
    let active = 0;
    let peak = 0;
    const opened: string[] = [];
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve(headers.map(header => ({ header }))) };
    f.services['sessionPersistence'] = {
      stat: vi.fn(() => Promise.resolve({ revision: 'r' })),
      open: vi.fn((id: string) => {
        const header = headers.find(item => item.id === id)!;
        active++;
        peak = Math.max(peak, active);
        opened.push(id);
        return Promise.resolve({
          header, inheritedEventCount: 0,
          read: vi.fn(async () => {
            await new Promise(resolve => setTimeout(resolve, 5));
            return { events: [{ type: 'tool/call', seq: 0, time: 1, data: { name: 'read' } }] };
          }),
          close: vi.fn(() => { active--; return Promise.resolve(); }),
        });
      }),
    };
    const controller = createInsightsController(f.ctx);
    const result = await controller.backfill(query);
    expect(result).toMatchObject({ processedSessions: 10, remainingSessions: 0 });
    expect(peak).toBe(4);
    expect(opened).toHaveLength(10);
  });

  it('stops scheduling remaining waves when aborted during a batch', async () => {
    const f = fixture(0);
    const headers = Array.from({ length: 8 }, (_, index) => ({ id: `a${index}`, cwd: '/work', agentPreset: 'base' }));
    const abort = new AbortController();
    let openedCount = 0;
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve(headers.map(header => ({ header }))) };
    f.services['sessionPersistence'] = {
      stat: vi.fn(() => Promise.resolve({ revision: 'r' })),
      open: vi.fn((id: string) => {
        openedCount++;
        abort.abort();
        const header = headers.find(item => item.id === id)!;
        return Promise.resolve({
          header, inheritedEventCount: 0,
          read: vi.fn(() => Promise.resolve({ events: [] })),
          close: vi.fn(() => Promise.resolve()),
        });
      }),
    };
    const controller = createInsightsController(f.ctx);
    const result = await controller.backfill(query, abort.signal);
    expect(result).toMatchObject({ processedSessions: 0, remainingSessions: 8 });
    expect(openedCount).toBe(4);
  });

  it('reads live projections and filters preset usage', async () => {
    const f = fixture();
    const state = initInsights(f.header, 0);
    state.tools = { read: { count: 2, lastUsed: 9 } };
    state.modes = { base: { tools: { read: { count: 2, lastUsed: 9 } }, skills: {}, cli: {} } };
    const unregister = vi.fn(async () => {});
    const register = vi.fn(() => Promise.resolve({ stateOf: () => state, dispose: unregister }));
    f.services['sessionProjections'] = { register };
    f.services['agents'] = { get: () => ({ session: { header: f.header, seq: 2 } }) };
    const controller = createInsightsController(f.ctx);
    const filtered = await controller.read({ ...query, range: 'all', presetId: 'other' });
    expect(filtered.modes).toEqual([]);
    const result = await controller.read({ ...query, range: 'all' });
    expect(usageOf(result, 'base', 'tools', 'read')?.count).toBe(2);
    expect(result.coverage.complete).toBe(true);
    expect(register).toHaveBeenCalledWith(expect.objectContaining({ key: INSIGHTS_KEY }));
    controller.connect();
    expect(register).toHaveBeenCalledTimes(1);
    await controller.dispose();
    expect(unregister).toHaveBeenCalledOnce();
  });

  it('rejects gaps and revision changes without publishing complete history', async () => {
    const f = fixture();
    f.events[1] = { ...f.events[1]!, seq: 8 };
    const controller = createInsightsController(f.ctx);
    expect((await controller.backfill(query)).warnings[0]).toContain('History changed');
    expect((await controller.read(query)).coverage.complete).toBe(false);
    expect(f.close).toHaveBeenCalledOnce();
  });

  it('degrades absent services, invalid workspace and disposed backfill', async () => {
    const controller = createInsightsController({ get: () => undefined });
    expect((await controller.read(query)).coverage.unknown).toBe(true);
    expect((await controller.backfill(query)).warnings[0]).toContain('unavailable');
    await controller.dispose();
    expect((await controller.backfill(query)).warnings).not.toEqual([]);
    const f = fixture();
    expect((await createInsightsController(f.ctx).read({ scope: 'workspace' })).warnings[0]).toContain('unknown');
  });

  it('persists complete metadata with revisions and skips unchanged stored history', async () => {
    const f = fixture();
    const values = new Map<string, unknown>();
    const put = vi.fn((id: string, value: unknown) => { values.set(id, value); return Promise.resolve(); });
    const domainClose = vi.fn(async () => {});
    f.services['storageDomain'] = { open: vi.fn(() => Promise.resolve({ table: () => ({ get: (id: string) => values.get(id), put }), close: domainClose })) };
    const first = createInsightsController(f.ctx);
    await first.backfill(query);
    expect(put).toHaveBeenCalledOnce();
    expect(values.get('one')).toMatchObject({ revision: 'r', complete: true, next: 2 });
    await first.dispose();
    f.services['sessionProjections'] = { register: () => Promise.resolve({ stateOf: () => undefined, dispose() {} }) };
    const second = createInsightsController(f.ctx);
    const result = await second.read({ ...query, range: 'all' });
    expect(usageOf(result, 'base', 'tools', 'read')?.count).toBe(2);
    expect(result.coverage.complete).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(await second.backfill(query)).toMatchObject({ processedSessions: 0, skippedSessions: 1 });
    await second.dispose();
    expect(domainClose).toHaveBeenCalledTimes(2);
  });

  it('skips revision stats for closed sessions from the listing', async () => {
    const f = fixture();
    const values = new Map<string, unknown>();
    f.services['storageDomain'] = {
      open: () => Promise.resolve({
        table: () => ({
          get: (id: string) => values.get(id),
          put: (id: string, value: unknown) => { values.set(id, value); return Promise.resolve(); },
        }),
        close: () => Promise.resolve(),
      }),
    };
    const writer = createInsightsController(f.ctx);
    await writer.backfill(query);
    const cellStat = vi.fn(() => Promise.reject(new Error('stat should be skipped')));
    f.services['sessionPersistence'] = { stat: cellStat };
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: f.header, live: false }]) };
    const cached = await writer.read({ ...query, range: 'all' });
    expect(usageOf(cached, 'base', 'tools', 'read')?.count).toBe(2);
    expect(cached.warnings).toEqual([]);
    expect(cellStat).not.toHaveBeenCalled();
    await writer.dispose();

    const stat = vi.fn(() => Promise.reject(new Error('stat should be skipped')));
    f.services['sessionPersistence'] = { stat };
    const stored = await createInsightsController(f.ctx).read({ ...query, range: 'all' });
    expect(usageOf(stored, 'base', 'tools', 'read')?.count).toBe(2);
    expect(stored.coverage).toMatchObject({ complete: true, indexedSessions: 1 });
    expect(stored.warnings).toEqual([]);
    expect(stat).not.toHaveBeenCalled();

    const cellFixture = fixture();
    const abort = new AbortController();
    const events = Array.from({ length: 100 }, (_, seq): InsightsEvent => ({ type: 'tool/call', seq, time: seq, data: { name: 'read' } }));
    let reads = 0;
    cellFixture.services['sessionPersistence'] = {
      stat: vi.fn(() => Promise.resolve({ revision: 'r' })),
      open: () => Promise.resolve({
        header: cellFixture.header, inheritedEventCount: 0,
        read: () => {
          if (reads++ === 0) { abort.abort(); return Promise.resolve({ events }); }
          return Promise.resolve({ events: [] });
        },
        close: vi.fn(async () => {}),
      }),
    };
    const cellController = createInsightsController(cellFixture.ctx);
    await cellController.backfill(query, abort.signal);
    const partialStat = vi.fn(() => Promise.reject(new Error('stat should be skipped')));
    cellFixture.services['sessionPersistence'] = { stat: partialStat };
    cellFixture.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: cellFixture.header, live: false }]) };
    const partial = await cellController.read({ ...query, range: 'all' });
    expect(usageOf(partial, 'base', 'tools', 'read')?.count).toBe(100);
    expect(partial.coverage).toMatchObject({ complete: false, indexedSessions: 1 });
    expect(partial.warnings).toEqual([]);
    expect(partialStat).not.toHaveBeenCalled();
  });

  it('labels historical usage as removed when the preset or capability no longer exists', async () => {
    const f = fixture(0);
    const header = { ...f.header, agentPreset: 'base' };
    const events: InsightsEvent[] = [
      { type: 'tool/call', seq: 0, time: 10, data: { name: 'read' } },
      { type: 'tool/call', seq: 1, time: 11, data: { name: 'bash', arguments: JSON.stringify({ command: 'git status' }) } },
      { type: 'tool/call', seq: 2, time: 12, data: { name: 'oldtool' } },
      { type: 'tool/call', seq: 3, time: 13, data: { name: 'mcp__m__old' } },
      { type: 'user/message', seq: 4, time: 14, data: { source: { kind: 'skill-invocation', name: 'oldskill' } } },
      { type: 'tool/call', seq: 5, time: 15, data: { name: 'skill', callId: 's' } },
    ];
    const state = events.reduce(applyInsights, initInsights(header, 0));
    withLive(f, { one: state });
    const catalog: PresetToolPayload = { writable: false, presets: [
      { id: 'base', name: '标准模式', skills: [
        { name: 'loaded', enabled: true }, { name: 'disabled-skill', enabled: false },
      ],
        mcp: [
          { server: 'm', enabled: true, tools: [
            { name: 'mcp__m__t', label: 't', enabled: true }, { name: 'mcp__m__disabled', label: 'd', enabled: false },
          ] },
          { server: 'off', enabled: false, tools: [{ name: 'mcp__off__t', label: 'o', enabled: true }] },
        ],
        systemTools: [
          { name: 'read', label: 'Read', enabled: true }, { name: 'bash', label: 'bash', enabled: true },
          { name: 'skill', label: 'skill', enabled: true }, { name: 'mcp__m__x', label: 'x', enabled: true },
          { name: 'disabled-tool', label: 'Disabled', enabled: false },
        ] },
      { id: 'broken', name: 'Broken', broken: 'mount failed', skills: [], mcp: [], systemTools: [] },
      { id: 'zero', name: 'Zero', skills: [], mcp: [], systemTools: [] },
      { id: 'same-a', name: 'Same', skills: [], mcp: [], systemTools: [] },
      { id: 'same-b', name: 'Same', skills: [], mcp: [], systemTools: [] },
    ] };
    const cliSource = { global: () => Promise.resolve([{ name: 'git', presetIds: ['base'] }]), workspace: () => Promise.resolve([]) };
    const payload = await createInsightsController(f.ctx, Date.now, { list: () => Promise.resolve(catalog) }, cliSource).read({ ...query, range: 'all' });
    const base = modeOf(payload, 'base');
    expect(base).toMatchObject({ label: '标准模式', available: true, sessions: 1, totals: { skills: 1, mcp: 1, tools: 2, cli: 1 } });
    expect(usageOf(payload, 'base', 'tools', 'read')?.removed).toBe(false);
    expect(usageOf(payload, 'base', 'tools', 'oldtool')?.removed).toBe(true);
    expect(usageOf(payload, 'base', 'mcp', 'mcp__m__old')?.removed).toBe(true);
    expect(usageOf(payload, 'base', 'skills', 'oldskill')?.removed).toBe(true);
    expect(usageOf(payload, 'base', 'cli', 'git')?.removed).toBe(false);
    expect(base?.inventory).toEqual({
      tools: ['read', 'disabled-tool'], mcp: ['mcp__m__t', 'mcp__m__disabled', 'mcp__off__t'],
      skills: ['loaded', 'disabled-skill'], cli: ['git'],
      enabled: { tools: ['read'], mcp: ['mcp__m__t'], skills: ['loaded'], cli: ['git'] },
    });
    expect(modeOf(payload, 'broken')).toMatchObject({ available: false, inventory: null, totals: { skills: 0, mcp: 0, tools: 0, cli: 0 } });
    expect(modeOf(payload, 'zero')).toMatchObject({ available: true, inventory: { tools: [], mcp: [], skills: [], cli: [] } });
    const goneHeader = { ...f.header, id: 'gone', agentPreset: 'gone' };
    const goneState = applyInsights(initInsights(goneHeader, 0), { type: 'tool/call', seq: 0, time: 10, data: { name: 'oldtool' } });
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: goneHeader }]) };
    withLive(f, { gone: goneState });
    const gone = await createInsightsController(f.ctx, Date.now, { list: () => Promise.resolve(catalog) }).read({ ...query, range: 'all' });
    expect(modeOf(gone, 'gone')).toMatchObject({ label: 'gone', available: false, inventory: null });
    expect(usageOf(gone, 'gone', 'tools', 'oldtool')?.removed).toBe(true);
  });

  it('treats legacy v2 stored records as complete checkpoints and renders their history', async () => {
    const f = fixture(0);
    const today = Date.UTC(2026, 11, 14);
    const day = Math.floor(today / UTC_DAY_MS);
    const values = new Map<string, unknown>([['one', {
      header: JSON.stringify(f.header), stateVersion: 4, next: 5,
      state: { inherited: 0, presetId: 'base', tools: { read: { count: 1, lastUsed: today }, bash: { count: 2, lastUsed: today } }, skills: {},
        pending: [], limited: false, daily: { [String(day)]: { tools: { read: { count: 1, lastUsed: today }, bash: { count: 2, lastUsed: today } }, skills: {} } },
        droppedThroughDay: null, undated: false },
    }]]);
    f.services['storageDomain'] = { open: () => Promise.resolve({ table: () => ({ get: (id: string) => values.get(id), put: () => Promise.resolve() }), close: () => Promise.resolve() }) };
    const controller = createInsightsController(f.ctx, () => today);
    const result = await controller.read(query);
    expect(result.coverage.complete).toBe(true);
    expect(usageOf(result, 'base', 'tools', 'read')?.count).toBe(1);
    expect(usageOf(result, 'base', 'tools', 'bash')?.count).toBe(2);
    expect(usageOf(result, 'base', 'cli', 'bash')).toBeUndefined();
    const all = await controller.read({ ...query, range: 'all' });
    expect(usageOf(all, 'base', 'tools', 'bash')?.count).toBe(2);
    expect(await controller.backfill(query)).toMatchObject({ processedSessions: 0, skippedSessions: 1 });
    expect(f.read).not.toHaveBeenCalled();
  });

  it('renders unlabeled and catalog-only modes with stable ordering', async () => {
    const f = fixture(0);
    const today = Date.UTC(2026, 11, 14);
    const unlabeledHeader = { id: 'one', cwd: '/work' };
    const unlabeled = applyInsights(initInsights(unlabeledHeader, 0), { type: 'tool/call', seq: 0, time: today, data: { name: 'read' } });
    const values = new Map<string, unknown>([['one', { header: JSON.stringify(unlabeledHeader), stateVersion: 4, next: 1, state: unlabeled }]]);
    f.services['storageDomain'] = {
      open: () => Promise.resolve({ table: () => ({ get: (id: string) => values.get(id), put: () => Promise.resolve() }), close: () => Promise.resolve() }),
    };
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: unlabeledHeader }]) };
    const catalog: PresetToolPayload = { writable: false, presets: [
      { id: 'empty', name: '', skills: [], mcp: [], systemTools: [] },
      { id: 'b', name: 'Same', skills: [], mcp: [], systemTools: [] },
      { id: 'a', name: 'Same', skills: [], mcp: [], systemTools: [] },
    ] };
    const controller = createInsightsController(f.ctx, () => today, { list: () => Promise.resolve(catalog) });
    const payload = await controller.read({ ...query, range: 'all' });
    expect(modeOf(payload, null)).toMatchObject({ label: '', available: true, inventory: null, sessions: 1, totals: { tools: 1 } });
    expect(modeOf(payload, 'a')).toMatchObject({ label: 'Same' });
    const order = payload.modes.map((mode) => mode.presetId);
    expect(order.indexOf('a')).toBeLessThan(order.indexOf('b'));
    expect(payload.coverage).toMatchObject({ knownSessions: 1, indexedSessions: 1, complete: true });
    const recent = await controller.read({ ...query, range: '7d', presetId: 'a' });
    expect(recent.modes).toHaveLength(1);
    expect(recent.days.some((day) => day.modes['a'] !== undefined)).toBe(false);
  });

  it('closes cleanly when the storage domain opens to nothing', async () => {
    const f = fixture(0);
    f.services['storageDomain'] = { open: () => Promise.resolve(undefined) };
    const controller = createInsightsController(f.ctx);
    const result = await controller.read({ ...query, range: 'all' });
    expect(result.coverage).toMatchObject({ complete: false, unknown: true });
    await expect(controller.dispose()).resolves.toBeUndefined();
  });

  it('keeps the newer candidate when an older stored checkpoint is also undated', async () => {
    const f = fixture(0);
    const storedLegacy = { tools: { read: { count: 5, lastUsed: 1 } }, skills: {}, inherited: 0, limited: false, presetId: 'base', pending: [] };
    const values = new Map<string, unknown>([['one', { header: JSON.stringify(f.header), stateVersion: 4, next: 10, state: storedLegacy }]]);
    f.services['storageDomain'] = {
      open: () => Promise.resolve({ table: () => ({ get: (id: string) => values.get(id), put: () => Promise.resolve() }), close: () => Promise.resolve() }),
    };
    withLive(f, { one: { ...storedLegacy, tools: { read: { count: 99, lastUsed: 1 } } } });
    const payload = await createInsightsController(f.ctx).read({ ...query, range: 'all' });
    expect(usageOf(payload, 'base', 'tools', 'read')?.count).toBe(99);
  });

  it('prefers dated candidates over undated live checkpoints for recent windows', async () => {
    const f = fixture(0);
    const today = Date.UTC(2026, 11, 14);
    const dated = applyInsights(initInsights(f.header, 0), { type: 'tool/call', seq: 0, time: today, data: { name: 'read' } });
    const values = new Map<string, unknown>([['one', { header: JSON.stringify(f.header), stateVersion: 4, next: 10, revision: 'r', complete: true, state: dated }]]);
    f.services['storageDomain'] = {
      open: () => Promise.resolve({ table: () => ({ get: (id: string) => values.get(id), put: () => Promise.resolve() }), close: () => Promise.resolve() }),
    };
    const legacy = { tools: { read: { count: 99, lastUsed: today } }, skills: {}, inherited: 0, limited: false, presetId: 'base', pending: [] };
    withLive(f, { one: legacy });
    const controller = createInsightsController(f.ctx, () => today);
    const payload = await controller.read({ ...query, range: '7d' });
    expect(usageOf(payload, 'base', 'tools', 'read')?.count).toBe(1);
    expect(payload.coverage).toMatchObject({ complete: true, indexedSessions: 1 });
    // All-time skips the dated-preference shortcut and still picks the dated
    // candidate when it ties the undated live checkpoint on `next`.
    const all = await controller.read({ ...query, range: 'all' });
    expect(usageOf(all, 'base', 'tools', 'read')?.count).toBe(1);
  });

  it('resumes stored incomplete revision records and separates legacy live v1 states', async () => {
    const f = fixture(2);
    const values = new Map<string, unknown>();
    f.services['storageDomain'] = { open: () => Promise.resolve({ table: () => ({ get: (id: string) => values.get(id), put: (id: string, value: unknown) => { values.set(id, value); return Promise.resolve(); } }), close: () => Promise.resolve() }) };
    const initial = initInsights(f.header, 0);
    values.set('one', { header: JSON.stringify(f.header), stateVersion: 4, state: initial, next: 2, revision: 'r', complete: false });
    const controller = createInsightsController(f.ctx);
    const incomplete = await controller.read({ ...query, range: 'all' });
    expect(incomplete.coverage.complete).toBe(false);
    expect(await controller.backfill(query)).toMatchObject({ processedSessions: 1, remainingSessions: 0 });
    expect(values.get('one')).toMatchObject({ revision: 'r', complete: true, next: 2 });

    const g = fixture(0);
    const v1 = { tools: { read: { count: 1, lastUsed: 5 } }, skills: {}, inherited: 0, limited: false, presetId: 'base', pending: [] };
    withLive(g, { one: v1 });
    const legacyController = createInsightsController(g.ctx);
    expect(usageOf(await legacyController.read({ ...query, range: 'all' }), 'base', 'tools', 'read')?.count).toBe(1);
    expect((await legacyController.read({ ...query, range: '7d' })).coverage.unknown).toBe(true);
  });
  it('attributes only registered CLI commands and keeps residual shell calls under tools', async () => {
    const f = fixture(0);
    const today = Date.UTC(2026, 11, 14);
    const commands = [
      'git status && pnpm test',
      "cd /repo && lark-cli docs get",
      "node <<'NODE'\nconst x = 1\nNODE",
      'lark-cli a; lark-cli b',
      'cli-beta i18n',
    ];
    const events: InsightsEvent[] = [
      { type: 'tool/call', seq: 0, time: today, data: { name: 'read' } },
      ...commands.map((command, index) => ({
        type: 'tool/call', seq: index + 1, time: today + index + 1,
        data: { name: 'bash', arguments: JSON.stringify({ command }) },
      })),
    ];
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: f.header }]) };
    withLive(f, { one: events.reduce(applyInsights, initInsights(f.header, 0)) });
    const catalog: PresetToolPayload = { writable: false, presets: [
      { id: 'base', name: 'Base', skills: [], mcp: [], systemTools: [
        { name: 'read', label: 'Read', enabled: true }, { name: 'bash', label: 'bash', enabled: true },
      ] },
      { id: 'zero', name: 'Zero', skills: [], mcp: [], systemTools: [] },
    ] };
    const cliSource = {
      global: vi.fn(() => Promise.resolve([
        { name: 'lark-cli', presetIds: ['base'] },
        { name: 'all-cli' },
        { name: 'other-cli', presetIds: ['other'] },
      ])),
      workspace: vi.fn((cwd: string | null | undefined) => Promise.resolve(cwd === '/work' ? [{ name: 'cli-beta', presetIds: ['base'] }] : [])),
    };
    const payload = await createInsightsController(f.ctx, () => today + 100, { list: () => Promise.resolve(catalog) }, cliSource).read({ ...query, range: 'all' });
    const base = modeOf(payload, 'base');
    expect(base).toMatchObject({ totals: { skills: 0, mcp: 0, tools: 3, cli: 3 } });
    expect(usageOf(payload, 'base', 'cli', 'lark-cli')).toMatchObject({ count: 2, removed: false });
    expect(usageOf(payload, 'base', 'cli', 'cli-beta')).toMatchObject({ count: 1, removed: false });
    expect(usageOf(payload, 'base', 'cli', 'git')).toBeUndefined();
    expect(usageOf(payload, 'base', 'cli', 'pnpm')).toBeUndefined();
    expect(usageOf(payload, 'base', 'cli', 'node')).toBeUndefined();
    expect(usageOf(payload, 'base', 'tools', 'bash')).toMatchObject({ count: 2, removed: false });
    expect(usageOf(payload, 'base', 'tools', 'read')?.count).toBe(1);
    expect(base?.inventory?.cli).toEqual(['all-cli', 'lark-cli']);
    expect(modeOf(payload, 'zero')?.inventory?.cli).toEqual(['all-cli']);
    const day = payload.days.find(item => item.day === Math.floor(today / UTC_DAY_MS));
    expect(day?.modes['base']).toEqual({ skills: 0, mcp: 0, tools: 3, cli: 3 });
    expect(cliSource.global).toHaveBeenCalledOnce();
    expect(cliSource.workspace).toHaveBeenCalledWith('/work');
  });

  it('caches workspace registries and reports registry failures without showing CLI data', async () => {
    const f = fixture(0);
    const second = { ...f.header, id: 'two' };
    const state = (events: InsightsEvent[]) => events.reduce(applyInsights, initInsights(f.header, 0));
    const one = state([{ type: 'tool/call', seq: 0, time: 10, data: { name: 'bash', arguments: JSON.stringify({ command: 'lark-cli x' }) } }]);
    const two = state([{ type: 'tool/call', seq: 0, time: 11, data: { name: 'bash', arguments: JSON.stringify({ command: 'git status' }) } }]);
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: f.header }, { header: second }]) };
    withLive(f, { one, two });
    const workspace = vi.fn(() => Promise.reject(new Error('workspace down')));
    const failingGlobal = { global: () => Promise.reject(new Error('global down')), workspace };
    const failed = await createInsightsController(f.ctx, () => 100, undefined, failingGlobal).read({ ...query, range: 'all' });
    expect(failed.warnings).toContain('CLI registry: Error: global down');
    expect(failed.warnings.filter(item => item === 'CLI registry for workspace: Error: workspace down')).toHaveLength(1);
    expect(workspace).toHaveBeenCalledOnce();
    expect(modeOf(failed, 'base')?.inventory).toBeNull();
    expect(usageOf(failed, 'base', 'tools', 'bash')?.count).toBe(2);
    expect(usageOf(failed, 'base', 'cli', 'lark-cli')).toBeUndefined();

    const cacheable = { global: () => Promise.resolve([{ name: 'lark-cli' }]), workspace: vi.fn(() => Promise.resolve([])) };
    const ok = await createInsightsController(f.ctx, () => 100, undefined, cacheable).read({ ...query, range: 'all' });
    expect(cacheable.workspace).toHaveBeenCalledOnce();
    expect(modeOf(ok, 'base')?.totals).toMatchObject({ tools: 1, cli: 1 });
    expect(modeOf(ok, 'base')?.inventory).toBeNull();

    const noCwd = { id: 'three', agentPreset: 'base' };
    const noCwdState = state([{ type: 'tool/call', seq: 0, time: 12, data: { name: 'read' } }]);
    f.services['sessionQuery'] = { listSessions: () => Promise.resolve([{ header: noCwd }]) };
    withLive(f, { three: noCwdState });
    const noCwdSource = { global: () => Promise.resolve([]), workspace: vi.fn(() => Promise.resolve([])) };
    const noCwdPayload = await createInsightsController(f.ctx, () => 100, undefined, noCwdSource).read({ ...query, range: 'all' });
    expect(noCwdSource.workspace).toHaveBeenCalledWith(undefined);
    expect(usageOf(noCwdPayload, 'base', 'tools', 'read')?.count).toBe(1);
  });

  it('ignores stored projection records written by older parser versions and reindexes them', async () => {
    const f = fixture(0);
    f.events.push({ type: 'tool/call', seq: 0, time: 10, data: { name: 'bash', arguments: JSON.stringify({ command: 'const lark-cli' }) } });
    const polluted = applyInsights(initInsights(f.header, 0), f.events[0]!);
    polluted.cli = { const: { count: 1, lastUsed: 10 } };
    const values = new Map<string, unknown>([['one', {
      header: JSON.stringify(f.header), state: polluted, next: 1, revision: 'r', complete: true,
    }]]);
    f.services['storageDomain'] = {
      open: () => Promise.resolve({ table: () => ({ get: (id: string) => values.get(id), put: (id: string, value: unknown) => { values.set(id, value); return Promise.resolve(); } }), close: () => Promise.resolve() }),
    };
    const controller = createInsightsController(f.ctx);
    const stale = await controller.read({ ...query, range: 'all' });
    expect(stale.coverage).toMatchObject({ indexedSessions: 0, complete: false });
    expect(await controller.backfill(query)).toMatchObject({ processedSessions: 1, remainingSessions: 0 });
    expect(values.get('one')).toMatchObject({ stateVersion: 4, complete: true });
    const refreshed = await controller.read({ ...query, range: 'all' });
    expect(refreshed.coverage).toMatchObject({ indexedSessions: 1, complete: true });
    expect(usageOf(refreshed, 'base', 'cli', 'const')).toBeUndefined();
    expect(usageOf(refreshed, 'base', 'tools', 'bash')?.count).toBe(1);
  });

  it('filters backfill by creation window, session type and mode', async () => {
    const now = Date.UTC(2026, 11, 29, 5);
    const headers = [
      { id: 'fresh', cwd: '/work', agentPreset: 'base', createdAt: now - 1000 },
      { id: 'other-mode', cwd: '/work', agentPreset: 'other', createdAt: now - 1000 },
      { id: 'subagent', cwd: '/work', agentPreset: 'base', createdAt: now - 1000, origin: 'subagent' },
      { id: 'side', cwd: '/work', agentPreset: 'base', createdAt: now - 1000, origin: 'side' },
      { id: 'rewind', cwd: '/work', agentPreset: 'base', createdAt: now - 1000, origin: 'rewind' },
      { id: 'old', cwd: '/work', agentPreset: 'base', createdAt: now - 7 * UTC_DAY_MS },
      { id: 'no-created', cwd: '/work', agentPreset: 'base' },
      { id: 'default', cwd: '/work', createdAt: now - 1000 },
    ];
    const run = async (filters: { days?: number; sessionKind?: 'all' | 'main'; presetId?: string }) => {
      const f = fixture(0);
      const open = vi.fn((id: string) => {
        const header = headers.find(item => item.id === id)!;
        const events: InsightsEvent[] = [{ type: 'tool/call', seq: 0, time: now, data: { name: 'read', callId: id } }];
        return Promise.resolve({
          header, inheritedEventCount: 0,
          read: (offset: number, length: number) => Promise.resolve({ events: events.slice(offset, offset + length) }),
          close: vi.fn(async () => {}),
        });
      });
      f.services['sessionQuery'] = { listSessions: vi.fn(() => Promise.resolve(headers.map(header => ({ header })))) };
      f.services['sessionPersistence'] = { stat: vi.fn(() => Promise.resolve({ revision: 'r' })), open };
      const result = await createInsightsController(f.ctx, () => now).backfill({ ...query, ...filters });
      return { result, opened: open.mock.calls.map(([id]) => id) };
    };

    expect(await run({ days: 7, sessionKind: 'main', presetId: 'base' })).toEqual({
      result: { processedSessions: 3, remainingSessions: 0, skippedSessions: 0, warnings: [] },
      opened: ['fresh', 'rewind', 'no-created'],
    });
    expect(await run({ sessionKind: 'main' })).toMatchObject({
      result: { processedSessions: 6, remainingSessions: 0 },
      opened: ['fresh', 'other-mode', 'rewind', 'old', 'no-created', 'default'],
    });
    expect(await run({ presetId: '' })).toMatchObject({
      result: { processedSessions: 1, remainingSessions: 0 }, opened: ['default'],
    });
    expect(await run({ days: 90, presetId: 'base' })).toMatchObject({
      result: { processedSessions: 6, remainingSessions: 0 },
      opened: ['fresh', 'subagent', 'side', 'rewind', 'old', 'no-created'],
    });
  });

});