import { randomUUID } from 'node:crypto';
import { readFile, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { StatsRecord } from '../stats.js';
import { domainFacility } from './domain.js';
import type { DomainHandleLike, DomainTableLike } from './domain.js';
import type { HostServices } from './types.js';
import { redactDiagnostic } from './errors.js';

export interface StatsSnapshot {
  readonly records: StatsRecord[];
  readonly blocked: Record<string, number>;
  readonly warnings: string[];
}

export interface StatsStore {
  /** Live blocked-attempt totals, seeded from stored records and updated on append. */
  readonly blocked: Record<string, number>;
  read(): Promise<StatsSnapshot>;
  append(record: StatsRecord): void;
  close(): Promise<void>;
}

const statsRecordSchema = z.object({
  ts: z.string(),
  sessionId: z.string().nullable(),
  kind: z.enum(['disable', 'enable', 'blocked-skill', 'blocked-tool']),
  name: z.string(),
  detail: z.string().optional(),
});

const statsGlobalSchema = z.object({ migrated: z.boolean() });

/** Matches `defineDomain({ name, version, layout, global, tables })`. */
export const statsDomainSpec = {
  name: 'capability_panel_stats',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  global: { schema: statsGlobalSchema, initial: { migrated: false } },
  tables: { records: { valueSchema: statsRecordSchema } },
} as const;

export function statsFilePath(environment: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return join(environment['DSH_HOME'] ?? join(home, '.dsh'), 'capability-panel', 'stats.jsonl');
}

const DEFAULT_MAX_RECORDS = 20_000;

function isEnoent(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function isBlockedKind(kind: StatsRecord['kind']): boolean {
  return kind === 'blocked-skill' || kind === 'blocked-tool';
}

/**
 * Durable tool-usage statistics stored through `ctx.storageDomain`. The old
 * `stats.jsonl` append-only file is read once during migration and renamed to
 * `stats.jsonl.migrated`; no tool event blocks the event loop on a sync write.
 */
export function createStatsStore(
  ctx: Pick<HostServices, 'get'>,
  file = statsFilePath(),
  limit = DEFAULT_MAX_RECORDS,
): StatsStore {
  const warnings: string[] = [];
  const blocked: Record<string, number> = {};
  let opening: Promise<DomainHandleLike | undefined> | undefined;
  let writing: Promise<void> = Promise.resolve();
  let sequence = 0;

  const nextKey = (): string =>
    `${String(Date.now()).padStart(13, '0')}-${String(sequence++).padStart(6, '0')}-${randomUUID().slice(0, 8)}`;

  const recordBlocked = (record: StatsRecord): void => {
    if (!isBlockedKind(record.kind)) return;
    blocked[record.name] = (blocked[record.name] ?? 0) + 1;
  };

  const seedBlocked = (domain: DomainHandleLike): void => {
    const counts: Record<string, number> = {};
    for (const [, record] of domain.table<StatsRecord>('records').entries()) {
      if (!isBlockedKind(record.kind)) continue;
      counts[record.name] = (counts[record.name] ?? 0) + 1;
    }
    for (const [name, count] of Object.entries(counts)) blocked[name] = Math.max(blocked[name] ?? 0, count);
  };

  const migrateLegacy = async (domain: DomainHandleLike): Promise<void> => {
    const global = domain.global;
    const state = global.get();
    if (state !== null && typeof state === 'object' && (state as { migrated?: unknown }).migrated === true) return;
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if (!isEnoent(error)) warnings.push(`stats legacy read failed: ${redactDiagnostic(String(error))}`);
      await global.set({ migrated: true });
      return;
    }
    const table = domain.table<StatsRecord>('records');
    for (const [index, line] of text.split('\n').entries()) {
      if (line.trim() === '') continue;
      try {
        const parsed = statsRecordSchema.parse(JSON.parse(line) as unknown);
        const record: StatsRecord = {
          ts: parsed.ts, sessionId: parsed.sessionId, kind: parsed.kind, name: parsed.name,
          ...(parsed.detail === undefined ? {} : { detail: parsed.detail }),
        };
        await table.put(nextKey(), record);
      } catch (error) {
        warnings.push(`stats line ${index + 1} skipped: ${redactDiagnostic(String(error))}`);
      }
    }
    await rename(file, `${file}.migrated`).catch(() => {});
    await global.set({ migrated: true });
  };

  const open = (): Promise<DomainHandleLike | undefined> => {
    opening ??= (async () => {
      const facility = domainFacility(ctx);
      if (facility === undefined) {
        warnings.push('stats storage domain unavailable; records are kept in memory');
        return undefined;
      }
      const domain = await facility.open(statsDomainSpec);
      await migrateLegacy(domain);
      seedBlocked(domain);
      return domain;
    })().catch((error: unknown) => {
      warnings.push(`stats storage open failed: ${redactDiagnostic(String(error))}`);
      return undefined;
    });
    return opening;
  };

  const prune = async (table: DomainTableLike): Promise<void> => {
    if (table.size <= limit) return;
    const removeCount = table.size - limit;
    const keys = [...table.keys()].slice(0, removeCount);
    await table.deleteMany(keys);
  };

  return {
    blocked,
    async read() {
      const domain = await open();
      if (domain === undefined) return { records: [], blocked: { ...blocked }, warnings: [...warnings] };
      const rows = [...domain.table<StatsRecord>('records').entries()]
        .map(([key, record]) => ({ key, record }))
        .sort((a, b) => a.record.ts.localeCompare(b.record.ts) || a.key.localeCompare(b.key))
        .map(({ record }) => record);
      return { records: rows, blocked: { ...blocked }, warnings: [...warnings] };
    },
    append(record) {
      recordBlocked(record);
      writing = writing.then(async () => {
        const domain = await open();
        if (domain === undefined) {
          warnings.push('stats record dropped: storage domain unavailable');
          return;
        }
        const table = domain.table<StatsRecord>('records');
        await table.put(nextKey(), record);
        await prune(table);
      }).catch((error: unknown) => {
        warnings.push(`stats append failed: ${redactDiagnostic(String(error))}`);
      });
    },
    async close() {
      await writing;
      if (opening === undefined) return;
      const domain = await opening;
      if (domain !== undefined) await domain.close();
    },
  };
}