import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStatsStore, statsDomainSpec, statsFilePath } from '../../src/host/stats-store.js';
import { domainFacility } from '../../src/host/domain.js';
import type { DomainHandleLike, DomainTableLike } from '../../src/host/domain.js';

const dirs: string[] = [];
function tempFile(contents?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'cap-stats-'));
  dirs.push(dir);
  const file = join(dir, 'stats.jsonl');
  if (contents !== undefined) writeFileSync(file, contents, 'utf8');
  return file;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface FakeDomain {
  domain: DomainHandleLike;
  values: Map<string, unknown>;
  state: { global: unknown; spec: unknown; closed: boolean };
  table: DomainTableLike;
}

function fakeDomain(options: { global?: unknown; globalSetThrows?: boolean } = {}): FakeDomain {
  const values = new Map<string, unknown>();
  const state: { global: unknown; spec: unknown; closed: boolean } = {
    global: 'global' in options ? options.global : { migrated: false },
    spec: undefined,
    closed: false,
  };
  const table: DomainTableLike = {
    get: (key) => values.get(key),
    entries: () => values.entries(),
    keys: () => values.keys(),
    get size() { return values.size; },
    put: (key, value) => { values.set(key, value); return Promise.resolve(); },
    delete: (key) => Promise.resolve(values.delete(key)),
    deleteMany: (keys) => {
      let removed = 0;
      for (const key of keys) if (values.delete(key)) removed += 1;
      return Promise.resolve(removed);
    },
  };
  const domain: DomainHandleLike = {
    global: {
      get: () => state.global,
      set: (value) => {
        if (options.globalSetThrows === true) return Promise.reject(new Error('global write failed'));
        state.global = value;
        return Promise.resolve();
      },
    },
    table: <T = unknown>() => table as unknown as DomainTableLike<T>,
    close: () => { state.closed = true; return Promise.resolve(); },
  };
  return { domain, values, state, table };
}

function facilityCtx(domain: FakeDomain | undefined, failOpen = false) {
  const open = vi.fn((spec: unknown) => {
    if (failOpen) return Promise.reject(new Error('storage offline'));
    if (domain !== undefined) domain.state.spec = spec;
    return Promise.resolve(domain!.domain);
  });
  return {
    open,
    ctx: { get: (name: string) => name === 'storageDomain' ? { open } : undefined } as never,
  };
}

describe('statsFilePath', () => {
  it('honours DSH_HOME and falls back to ~/.dsh', () => {
    expect(statsFilePath({ DSH_HOME: '/custom' }, '/home/u')).toBe('/custom/capability-panel/stats.jsonl');
    expect(statsFilePath({}, '/home/u')).toBe('/home/u/.dsh/capability-panel/stats.jsonl');
  });
});

describe('stats store storageDomain persistence', () => {
  it('opens the stats domain, persists appended records, blocks counts, and closes', async () => {
    const fake = fakeDomain({ global: { migrated: true } });
    const { ctx, open } = facilityCtx(fake);
    const store = createStatsStore(ctx, tempFile(), 10);
    const record = { ts: '2026-01-02T00:00:00.000Z', sessionId: 's', kind: 'blocked-tool' as const, name: 'bash' };
    store.append({ ts: '2026-01-01T00:00:00.000Z', sessionId: null, kind: 'disable' as const, name: 'skill:a' });
    store.append(record);
    store.append({ ts: '2026-01-03T00:00:00.000Z', sessionId: 's', kind: 'enable' as const, name: 'skill:a' });
    await store.close();
    expect(open).toHaveBeenCalledWith(statsDomainSpec);
    expect(fake.state.spec).toBe(statsDomainSpec);
    expect(store.blocked).toEqual({ bash: 1 });
    expect(fake.state.closed).toBe(true);
    const snapshot = await store.read();
    expect(snapshot.records.map((r) => r.ts)).toEqual([
      '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z',
    ]);
    expect(snapshot.blocked).toEqual({ bash: 1 });
    expect(snapshot.warnings).toEqual([]);
  });

  it('orders equal timestamps by stored key', async () => {
    const fake = fakeDomain({ global: { migrated: true } });
    const store = createStatsStore(facilityCtx(fake).ctx, tempFile(), 10);
    for (const name of ['first', 'second']) {
      store.append({ ts: '2026-01-01T00:00:00.000Z', sessionId: null, kind: 'disable', name });
    }
    await store.close();
    const snapshot = await store.read();
    expect(snapshot.records.map((record) => record.name)).toEqual(['first', 'second']);
  });

  it('prunes oldest records beyond the configured limit', async () => {
    const fake = fakeDomain({ global: { migrated: true } });
    const store = createStatsStore(facilityCtx(fake).ctx, tempFile(), 2);
    for (const ts of ['2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z']) {
      store.append({ ts, sessionId: null, kind: 'disable', name: 'x' });
    }
    await store.close();
    expect([...fake.values.values()].map((r) => (r as { ts: string }).ts)).toEqual([
      '2026-01-02T00:00:00.000Z', '2026-01-03T00:00:00.000Z',
    ]);
  });

  it('imports and renames the legacy stats.jsonl once, seeding blocked counts', async () => {
    const file = tempFile([
      JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', sessionId: null, kind: 'blocked-skill', name: 'old', detail: 'denied' }),
      'not json',
      '',
      JSON.stringify({ ts: '2026-01-02T00:00:00.000Z', sessionId: 's', kind: 'disable', name: 'skill:x' }),
    ].join('\n'));
    const fake = fakeDomain({ global: { migrated: false } });
    const store = createStatsStore(facilityCtx(fake).ctx, file);
    const snapshot = await store.read();
    expect(snapshot.records).toHaveLength(2);
    expect(snapshot.blocked).toEqual({ old: 1 });
    expect(store.blocked).toEqual({ old: 1 });
    expect(snapshot.warnings.some((w) => w.includes('stats line 2 skipped'))).toBe(true);
    expect(fake.state.global).toEqual({ migrated: true });
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(`${file}.migrated`, 'utf8')).toContain('blocked-skill');
  });

  it('migrates when global state is malformed and skips migration when already done', async () => {
    const missing = tempFile();
    const fake = fakeDomain({ global: null });
    const first = createStatsStore(facilityCtx(fake).ctx, missing);
    await expect(first.read()).resolves.toMatchObject({ records: [] });
    expect(fake.state.global).toEqual({ migrated: true });

    const legacy = tempFile(JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', sessionId: null, kind: 'disable', name: 'a' }));
    const done = fakeDomain({ global: { migrated: true } });
    const second = createStatsStore(facilityCtx(done).ctx, legacy);
    await expect(second.read()).resolves.toMatchObject({ records: [] });
    expect(existsSync(legacy)).toBe(true);
  });

  it('warns on non-ENOENT legacy read failure and global write failure', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cap-stats-dir-'));
    dirs.push(dir);
    const brokenRead = createStatsStore(facilityCtx(fakeDomain()).ctx, dir);
    const readSnapshot = await brokenRead.read();
    expect(readSnapshot.warnings.some((w) => w.includes('stats legacy read failed'))).toBe(true);

    const file = tempFile(JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', sessionId: null, kind: 'disable', name: 'a' }));
    const fake = fakeDomain({ globalSetThrows: true });
    const store = createStatsStore(facilityCtx(fake).ctx, file);
    // Global set failure surfaces as an open failure warning, never a crash.
    const snapshot = await store.read();
    expect(snapshot.warnings.some((w) => w.includes('stats storage open failed'))).toBe(true);
  });

  it('still migrates when renaming the legacy file fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cap-stats-ro-'));
    dirs.push(dir);
    const file = join(dir, 'stats.jsonl');
    writeFileSync(file, JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', sessionId: null, kind: 'disable', name: 'a' }));
    chmodSync(dir, 0o555);
    try {
      const fake = fakeDomain();
      const store = createStatsStore(facilityCtx(fake).ctx, file);
      const snapshot = await store.read();
      expect(snapshot.records).toHaveLength(1);
      expect(fake.state.global).toEqual({ migrated: true });
      expect(existsSync(file)).toBe(true);
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  it('degrades to memory when storageDomain is unavailable or open fails', async () => {
    const noService = createStatsStore({ get: () => undefined }, tempFile());
    noService.append({ ts: '2026-01-01T00:00:00.000Z', sessionId: null, kind: 'blocked-tool', name: 'bash' });
    await noService.close();
    const memory = await noService.read();
    expect(memory.records).toEqual([]);
    expect(memory.blocked).toEqual({ bash: 1 });
    expect(memory.warnings).toContain('stats storage domain unavailable; records are kept in memory');
    expect(memory.warnings.some((w) => w.includes('stats record dropped'))).toBe(true);

    const failing = createStatsStore(facilityCtx(fakeDomain(), true).ctx, tempFile());
    const failed = await failing.read();
    expect(failed.warnings.some((w) => w.includes('stats storage open failed'))).toBe(true);
  });

  it('reports append failures without rejecting and can close before open', async () => {
    const fake = fakeDomain({ global: { migrated: true } });
    vi.spyOn(fake.domain, 'table').mockReturnValue({
      ...fake.table,
      put: () => Promise.reject(new Error('disk full')),
    });
    const store = createStatsStore(facilityCtx(fake).ctx, tempFile());
    store.append({ ts: '2026-01-01T00:00:00.000Z', sessionId: null, kind: 'disable', name: 'a' });
    await store.close();
    const snapshot = await store.read();
    expect(snapshot.warnings.some((w) => w.includes('stats append failed'))).toBe(true);

    const untouched = createStatsStore({ get: () => undefined }, tempFile());
    await expect(untouched.close()).resolves.toBeUndefined();
  });
});

describe('domainFacility', () => {
  it('returns only objects exposing a callable open()', () => {
    const facility = { open: () => Promise.resolve(undefined) };
    expect(domainFacility({ get: () => undefined })).toBeUndefined();
    expect(domainFacility({ get: () => null })).toBeUndefined();
    expect(domainFacility({ get: () => ({}) })).toBeUndefined();
    expect(domainFacility({ get: () => facility })).toBe(facility);
  });
});
