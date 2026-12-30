import { z } from 'zod';
import { INSIGHTS_STATE_VERSION, normalizeValidatedInsightsState, readableInsightsStateSchema } from './insights-fold.js';
import type { InsightsState } from './insights-fold.js';
import { domainFacility } from './domain.js';
import type { InsightsContext } from './insights.js';
// Keep v1/v2 records readable as checkpoints, never as dated data. New writes
// include the parser version and log revision so stale shell-command
// projections are re-indexed and unchanged sessions can be skipped on backfill.
const storedSchema = z.object({
  header: z.string(),
  stateVersion: z.literal(INSIGHTS_STATE_VERSION),
  state: readableInsightsStateSchema,
  next: z.number().int().nonnegative(),
  revision: z.string().optional(),
  complete: z.boolean().optional(),
});
export type StoredInsights = z.infer<typeof storedSchema>;
export interface LoadedInsights extends Omit<StoredInsights, 'state'> {
  state: InsightsState;
  dated: boolean;
}

/** Matches `defineDomain({ name, version, layout, invalidRecords, tables })`. */
export const insightsDomainSpec = {
  name: 'capability_panel_insights',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  tables: { sessions: { valueSchema: storedSchema } },
} as const;

export function createInsightsStore(ctx: InsightsContext) {
  let opening: ReturnType<NonNullable<ReturnType<typeof domainFacility>>['open']> | undefined;
  // Parsed records are immutable until this store writes them again; caching
  // avoids re-validating and re-upgrading hundreds of large checkpoints on
  // every insights read.
  const cache = new Map<string, LoadedInsights | undefined>();
  const open = () => {
    const facility = domainFacility(ctx);
    if (facility === undefined) return Promise.resolve(undefined);
    opening ??= facility.open(insightsDomainSpec);
    return opening;
  };
  return {
    async get(id: string): Promise<LoadedInsights | undefined> {
      if (cache.has(id)) return cache.get(id);
      const domain = await open();
      if (domain === undefined) return undefined;
      const parsed = storedSchema.safeParse(domain.table('sessions').get(id));
      const loaded = parsed.success
        ? { ...parsed.data, ...normalizeValidatedInsightsState(parsed.data.state) }
        : undefined;
      cache.set(id, loaded);
      return loaded;
    },
    async put(id: string, value: StoredInsights): Promise<void> {
      cache.delete(id);
      const domain = await open();
      if (domain === undefined) return;
      await domain.table('sessions').put(id, value);
    },
    async close(): Promise<void> {
      if (opening === undefined) return;
      const domain = await opening;
      if (domain !== undefined) await domain.close();
    },
  };
}