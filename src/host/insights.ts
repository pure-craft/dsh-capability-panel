import type {
  InsightCategory, InsightDay, InsightInventory, InsightMode, InsightModeTotals, InsightUsage,
  InsightsBackfillResult, InsightsBackfillStatus, InsightsPayload, InsightsQuery, InsightsRange,
} from '../insights-contract.js';
import { DEFAULT_INSIGHTS_RANGE, INSIGHT_CATEGORIES } from '../insights-contract.js';
import type { PresetToolPayload } from '../preset-contract.js';
import { applyInsights, createInsightsDefinition, initInsights,
  INSIGHTS_STATE_VERSION, normalizeValidatedInsightsState, readableInsightsStateSchema, SHELL_TOOL_NAMES, UTC_DAY_MS } from './insights-fold.js';
import type { InsightsEvent, InsightsHeader, InsightsState, ReadableInsightsState, UsageByKind } from './insights-fold.js';
import { createInsightsStore } from './insights-store.js';
import type { CliRegistrySource, RegisteredCli } from './cli-registry.js';
import { redactDiagnostic } from './errors.js';

interface SessionRecord { header: InsightsHeader; live?: boolean }
function headerIdentity(header: InsightsHeader): string { return JSON.stringify(header); }
interface LiveSession { header: InsightsHeader; seq: number }
interface ProjectionHandle {
  stateOf(session: LiveSession): unknown;
  dispose(): void | Promise<void>;
}
type ProjectionRegistration = PromiseLike<ProjectionHandle> & (() => void | Promise<void>);
interface StateEnv {
  agents: { get(id: string): { session?: LiveSession } | undefined } | undefined;
  persistence: Persistence | undefined;
  registration: RegisteredProjection | undefined;
  projectionError?: unknown;
}
interface Projections {
  register(definition: ReturnType<typeof createInsightsDefinition>): ProjectionRegistration;
}
interface Query { listSessions(signal?: AbortSignal): Promise<SessionRecord[]> }
interface Persistence {
  stat(id: string): Promise<{ revision: string; eventCount?: number } | undefined>;
  open(id: string, access: 'read', options: { signal?: AbortSignal | undefined }): Promise<{
    header: InsightsHeader; inheritedEventCount: number;
    read(offset: number, length: number, options: { signal?: AbortSignal | undefined }): Promise<{ events: readonly InsightsEvent[] }>;
    close(): Promise<void>;
  }>;
}
export interface InsightsContext { get(name: string, strict?: boolean): unknown }
export interface PresetCatalog { list(): Promise<PresetToolPayload> }
interface Cell { state: InsightsState; next: number; complete: boolean; revision: string; dated: boolean }
interface BackfillJob {
  abort: AbortController;
  limit: number | null;
  status: 'running' | 'done';
  processed: number;
  remaining: number;
  skipped: number;
  warnings: string[];
  promise: Promise<void>;
}
interface ModeWindow { firstDay: number; lastDay: number }
type Counter = Record<string, { count: number; lastUsed: number | null }>;
type SplitUsage = Record<InsightCategory, Counter>;

function parsedState(value: unknown): ReadableInsightsState | undefined {
  const result = readableInsightsStateSchema.safeParse(value);
  return result.success ? result.data : undefined;
}
function latest(a: number | null, b: number | null): number | null {
  return a === null ? b : b === null ? a : Math.max(a, b);
}
const BACKFILL_CONCURRENCY = 4;
// Session stat and projection lookups are I/O-bound; bounded parallelism keeps
// a cold insights read responsive without flooding the disk or event loop.
const INSIGHTS_READ_CONCURRENCY = 16;
const BACKFILL_READ_LENGTH = 100;
function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => { setImmediate(resolve); });
}
function emptyModeUsage(): UsageByKind { return { tools: {}, skills: {}, cli: {} }; }
function emptySplit(): SplitUsage { return { tools: {}, mcp: {}, skills: {}, cli: {} }; }
function combineSplit(target: SplitUsage, source: SplitUsage): void {
  combineCounter(target.tools, source.tools);
  combineCounter(target.mcp, source.mcp);
  combineCounter(target.skills, source.skills);
  combineCounter(target.cli, source.cli);
}
function emptyTotals(): InsightModeTotals { return { skills: 0, mcp: 0, tools: 0, cli: 0 }; }
function totalOf(totals: InsightModeTotals): number { return INSIGHT_CATEGORIES.reduce((sum, key) => sum + totals[key], 0); }
function sumCounter(values: Counter): number { return Object.values(values).reduce((sum, value) => sum + value.count, 0); }
function combineCounter(target: Counter, source: Counter): void {
  for (const [name, value] of Object.entries(source)) {
    const previous = Object.hasOwn(target, name) ? target[name] : undefined;
    Object.defineProperty(target, name, { enumerable: true, configurable: true,
      value: { count: (previous?.count ?? 0) + value.count, lastUsed: latest(previous?.lastUsed ?? null, value.lastUsed) } });
  }
}
function combineModeUsage(target: UsageByKind, source: UsageByKind): void {
  combineCounter(target.tools, source.tools);
  combineCounter(target.skills, source.skills);
  combineCounter(target.cli, source.cli);
}
function windowFor(range: InsightsRange, now: number): ModeWindow | undefined {
  if (range === 'all') return undefined;
  const lastDay = Math.floor(now / UTC_DAY_MS);
  return { firstDay: lastDay - (range === '7d' ? 6 : 29), lastDay };
}
function modeUsageFor(state: InsightsState, window: ModeWindow | undefined, dated: boolean): Record<string, UsageByKind> | undefined {
  if (window === undefined) return state.modes;
  if (!dated) return undefined;
  const result: Record<string, UsageByKind> = {};
  for (const [day, bucket] of Object.entries(state.daily)) {
    const number = Number(day);
    if (number < window.firstDay || number > window.lastDay) continue;
    for (const [key, usage] of Object.entries(bucket.modes)) {
      const target = result[key] ?? emptyModeUsage();
      result[key] = target;
      combineModeUsage(target, usage);
    }
  }
  return result;
}

/**
 * Split raw tool/CLI counters into user-facing capability categories.
 * Registered CLIs claim shell calls up to their recorded match count; the
 * remaining shell calls stay visible under their tool name. Raw system
 * commands never leave projection state for the CLI category.
 */
function splitModeUsage(raw: UsageByKind, registered: ReadonlySet<string>): SplitUsage {
  const tools: Counter = {};
  const mcp: Counter = {};
  const cli: Counter = {};
  const skills: Counter = { ...raw.skills };
  for (const [name, value] of Object.entries(raw.cli)) {
    if (registered.has(name)) cli[name] = value;
  }
  let matched = sumCounter(cli);
  for (const [name, value] of Object.entries(raw.tools)) {
    if (name === 'skill') continue;
    if (name.startsWith('mcp__')) { mcp[name] = value; continue; }
    if (SHELL_TOOL_NAMES.has(name)) {
      const consumed = Math.min(value.count, matched);
      matched -= consumed;
      if (value.count > consumed) tools[name] = { count: value.count - consumed, lastUsed: value.lastUsed };
      continue;
    }
    tools[name] = value;
  }
  return { tools, mcp, cli, skills };
}
function categoryTotals(split: SplitUsage): InsightModeTotals {
  return { skills: sumCounter(split.skills), mcp: sumCounter(split.mcp), tools: sumCounter(split.tools), cli: sumCounter(split.cli) };
}
function usageRows(values: Counter, removed: (name: string) => boolean): InsightUsage[] {
  return Object.entries(values).map(([name, value]) => ({
    name, count: value.count, lastUsed: value.lastUsed, removed: removed(name),
  })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
function inventoryFor(entry: PresetToolPayload['presets'][number] | undefined, cli: readonly string[] | null): InsightInventory | null {
  if (entry === undefined || entry.broken !== undefined) return null;
  const toolNames = (rows: PresetToolPayload['presets'][number]['systemTools']): string[] => rows.map(tool => tool.name)
    .filter(name => name !== 'skill' && !name.startsWith('mcp__') && !SHELL_TOOL_NAMES.has(name));
  return {
    tools: toolNames(entry.systemTools),
    mcp: entry.mcp.flatMap(server => server.tools.map(tool => tool.name)),
    skills: entry.skills.map(skill => skill.name),
    cli,
    enabled: {
      tools: toolNames(entry.systemTools.filter(tool => tool.enabled)),
      mcp: entry.mcp.flatMap(server => server.enabled ? server.tools.filter(tool => tool.enabled).map(tool => tool.name) : []),
      skills: entry.skills.filter(skill => skill.enabled).map(skill => skill.name),
      cli,
    },
  };
}
function cliInventory(globalCli: readonly RegisteredCli[] | undefined, presetId: string): readonly string[] | null {
  if (globalCli === undefined) return null;
  const names = new Set<string>();
  for (const entry of globalCli) {
    if (entry.presetIds === undefined || entry.presetIds.includes(presetId)) names.add(entry.name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

type ProjectionReadiness = { handle?: ProjectionHandle } | { error: unknown };
interface RegisteredProjection {
  service: Projections;
  ready: Promise<ProjectionReadiness>;
  release(): Promise<void>;
}
function attachProjection(service: Projections): RegisteredProjection {
  // DSH 0.4 returns a callable thenable whose awaited value is the handle.
  // Calling the registration is deprecated; release via `handle.dispose()`.
  const registration = service.register(createInsightsDefinition());
  const ready: Promise<ProjectionReadiness> = Promise.resolve(registration).then(
    handle => ({ handle }), (error: unknown) => ({ error }),
  );
  return { service, ready, async release() {
    const result = await ready;
    if ('handle' in result) await result.handle.dispose();
  } };
}

export function createInsightsController(ctx: InsightsContext, now = Date.now, catalogSource?: PresetCatalog, cliSource?: CliRegistrySource) {
  const cells = new Map<string, Cell>();
  const store = createInsightsStore(ctx);
  let disposed = false;
  let backfillJob: BackfillJob | undefined;
  let registered: RegisteredProjection | undefined;

  function projections(): RegisteredProjection | undefined {
    if (disposed) return undefined;
    const service = ctx.get('sessionProjections', false) as Projections | undefined;
    if (service !== registered?.service) {
      const previous = registered;
      registered = undefined;
      void previous?.release().catch(() => {});
      if (service !== undefined) registered = attachProjection(service);
    }
    return registered;
  }
  try { projections(); } catch { /* Optional services can still be mounting. */ }

  function stateEnv(): StateEnv {
    const agents = ctx.get('agents', false) as StateEnv['agents'];
    const persistence = ctx.get('sessionPersistence', false) as Persistence | undefined;
    try {
      return { agents, persistence, registration: projections() };
    } catch (error) {
      return { agents, persistence, registration: undefined, projectionError: error };
    }
  }

  async function source(query: InsightsQuery, signal?: AbortSignal) {
    const service = ctx.get('sessionQuery', false) as Query | undefined;
    if (service === undefined) throw new Error('Session history listing is unavailable');
    const records = await service.listSessions(signal);
    const cwd = query.scope === 'workspace'
      ? records.find(row => row.header.id === query.sessionId)?.header.cwd ?? null : null;
    if (query.scope === 'workspace' && cwd === null) throw new Error('Workspace session directory is unknown');
    return { records: records.filter(row => query.scope === 'global' || row.header.cwd === cwd), cwd };
  }

  async function stateFor(header: InsightsHeader, warnings: string[], range: InsightsRange, env: StateEnv, listedLive?: boolean):
  Promise<{ state?: InsightsState; dated: boolean; complete: boolean }> {
    interface Candidate { state: InsightsState; dated: boolean; next: number; complete: boolean }
    let best: Candidate | undefined;
    function consider(candidate: Candidate): void {
      if (range !== 'all' && best !== undefined && candidate.dated !== best.dated) {
        if (candidate.dated) best = candidate;
        return;
      }
      if (best === undefined || candidate.next > best.next
        || (candidate.next === best.next && ((candidate.dated && !best.dated) || (candidate.complete && !best.complete)))) {
        best = candidate;
      }
    }

    const live = env.agents?.get(header.id)?.session;
    // The session listing marks currently active sessions. A closed session's
    // persistence file is immutable, so its stored revision cannot change;
    // only active sessions (or callers without that metadata) need a stat.
    const inactive = listedLive === false && live === undefined;
    try {
      if (env.projectionError !== undefined) throw env.projectionError;
      const registration = env.registration;
      if (registration !== undefined) {
        const ready = await registration.ready;
        if ('error' in ready) throw ready.error;
        if (registration === registered && live !== undefined && ready.handle !== undefined) {
          const readable = parsedState(ready.handle.stateOf(live));
          if (readable !== undefined) {
            const normalized = normalizeValidatedInsightsState(readable);
            if (normalized.dated) return { state: normalized.state, dated: true, complete: true };
            consider({ state: normalized.state, dated: false, next: live.seq, complete: true });
          }
        }
      }
    } catch (error) {
      warnings.push(`Session ${header.id}: ${redactDiagnostic(String(error))}`);
    }

    const persistence = env.persistence;
    const cell = cells.get(header.id);
    if (cell !== undefined) {
      if (inactive) {
        if (cell.complete) return { state: cell.state, dated: cell.dated, complete: true };
        consider({ state: cell.state, dated: cell.dated, next: cell.next, complete: false });
      } else {
        const stat = await persistence?.stat(header.id);
        if (stat?.revision === cell.revision) {
          if (cell.complete) return { state: cell.state, dated: cell.dated, complete: true };
          consider({ state: cell.state, dated: cell.dated, next: cell.next, complete: false });
        } else cells.delete(header.id);
      }
    }

    try {
      const stored = await store.get(header.id);
      if (stored?.header === headerIdentity(header)) {
        if (stored.revision === undefined) {
          // Stores written before revision tracking exist only for fully
          // replayed sessions; treat them as complete to avoid re-indexing.
          consider({ state: stored.state, dated: stored.dated, next: stored.next, complete: true });
        } else if (stored.complete === true) {
          if (inactive) {
            consider({ state: stored.state, dated: stored.dated, next: stored.next, complete: true });
          } else {
            const stat = await persistence?.stat(header.id);
            consider({ state: stored.state, dated: stored.dated, next: stored.next, complete: stat?.revision === stored.revision });
          }
        } else {
          consider({ state: stored.state, dated: stored.dated, next: stored.next, complete: false });
        }
      }
    } catch (error) { warnings.push(`Session ${header.id}: ${redactDiagnostic(String(error))}`); }
    return best ?? { dated: false, complete: false };
  }

  async function catalogModes(warnings: string[]): Promise<{ presets: PresetToolPayload['presets']; checked: boolean }> {
    if (catalogSource === undefined) return { presets: [], checked: false };
    try { return { presets: (await catalogSource.list()).presets, checked: true }; } catch (error) {
      warnings.push(`Preset catalog: ${redactDiagnostic(String(error))}`);
      return { presets: [], checked: false };
    }
  }

  async function read(query: InsightsQuery): Promise<InsightsPayload> {
    const warnings: string[] = [];
    const range = query.range ?? DEFAULT_INSIGHTS_RANGE;
    const window = windowFor(range, now());
    const totalsByMode = new Map<string, SplitUsage>();
    const sessionsByMode = new Map<string, number>();
    const lastUsedByMode = new Map<string, number | null>();
    const dayAgg = new Map<number, Record<string, InsightModeTotals>>();
    const workspaceCli = new Map<string, readonly RegisteredCli[]>();
    let globalCli: readonly RegisteredCli[] | undefined;
    if (cliSource !== undefined) {
      try { globalCli = await cliSource.global(); } catch (error) { warnings.push(`CLI registry: ${redactDiagnostic(String(error))}`); }
    }
    async function registeredFor(header: InsightsHeader): Promise<ReadonlySet<string>> {
      const names = new Set<string>();
      for (const entry of globalCli ?? []) names.add(entry.name);
      if (cliSource === undefined) return names;
      const key = header.cwd ?? '';
      let local = workspaceCli.get(key);
      if (local === undefined) {
        try { local = await cliSource.workspace(header.cwd); } catch (error) {
          warnings.push(`CLI registry for workspace: ${redactDiagnostic(String(error))}`);
          local = [];
        }
        workspaceCli.set(key, local);
      }
      for (const entry of local) names.add(entry.name);
      return names;
    }
    let knownSessions = 0;
    let indexedSessions = 0;
    let complete = true;
    let cwd: string | null = null;
    const env = stateEnv();
    try {
      const listing = await source(query);
      cwd = listing.cwd;
      knownSessions = listing.records.length;
      interface ResolvedState {
        index: number;
        header: InsightsHeader;
        result?: Awaited<ReturnType<typeof stateFor>>;
        failure?: unknown;
        warnings: string[];
      }
      const resolved: ResolvedState[] = [];
      let nextRecord = 0;
      const workers = Math.min(INSIGHTS_READ_CONCURRENCY, listing.records.length);
      await Promise.all(Array.from({ length: workers }, async () => {
        for (let index = nextRecord++; index < listing.records.length; index = nextRecord++) {
          const record = listing.records[index]!;
          const header = record.header;
          const localWarnings: string[] = [];
          try {
            const result = await stateFor(header, localWarnings, range, env, record.live);
            resolved.push({ index, header, result, warnings: localWarnings });
          } catch (failure) {
            resolved.push({ index, header, failure, warnings: localWarnings });
          }
        }
      }));
      resolved.sort((left, right) => left.index - right.index);
      for (const entry of resolved) {
        const { header } = entry;
        try {
          if (entry.failure !== undefined) throw entry.failure;
          warnings.push(...entry.warnings);
          const result = entry.result!;
          const state = result.state;
          complete &&= result.complete && state !== undefined && !state.limited;
          if (state === undefined) continue;
          const selected = modeUsageFor(state, window, result.dated);
          if (selected === undefined) { complete = false; continue; }
          if (window !== undefined) {
            complete &&= !state.undated && (state.droppedThroughDay === null || state.droppedThroughDay < window.firstDay);
          }
          const registered = await registeredFor(header);
          indexedSessions++;
          for (const [key, usage] of Object.entries(selected)) {
            const split = splitModeUsage(usage, registered);
            const target = totalsByMode.get(key) ?? emptySplit();
            totalsByMode.set(key, target);
            combineSplit(target, split);
            sessionsByMode.set(key, (sessionsByMode.get(key) ?? 0) + 1);
            let last: number | null = lastUsedByMode.get(key) ?? null;
            for (const counter of [split.tools, split.skills, split.cli, split.mcp]) {
              for (const value of Object.values(counter)) last = latest(last, value.lastUsed);
            }
            lastUsedByMode.set(key, last);
          }
          for (const [day, bucket] of Object.entries(state.daily)) {
            const dayNumber = Number(day);
            if (window !== undefined && (dayNumber < window.firstDay || dayNumber > window.lastDay)) continue;
            let modes = dayAgg.get(dayNumber);
            if (modes === undefined) { modes = {}; dayAgg.set(dayNumber, modes); }
            for (const [key, usage] of Object.entries(bucket.modes)) {
              const prior = modes[key] ?? emptyTotals();
              const add = categoryTotals(splitModeUsage(usage, registered));
              modes[key] = { skills: prior.skills + add.skills, mcp: prior.mcp + add.mcp, tools: prior.tools + add.tools, cli: prior.cli + add.cli };
            }
          }
        } catch (error) { complete = false; warnings.push(`Session ${header.id}: ${redactDiagnostic(String(error))}`); }
      }
    } catch (error) { complete = false; warnings.push(redactDiagnostic(String(error))); }

    const catalog = await catalogModes(warnings);
    const catalogById = new Map(catalog.presets.map(entry => [entry.id, entry]));
    const modeKeys = new Set<string>([...totalsByMode.keys(), ...catalogById.keys()]);
    const filterKey = query.presetId === undefined ? undefined : query.presetId;
    const modes: InsightMode[] = [];
    for (const key of modeKeys) {
      if (filterKey !== undefined && key !== filterKey) continue;
      const presetId = key === '' ? null : key;
      const entry = presetId === null ? undefined : catalogById.get(presetId);
      const split = totalsByMode.get(key) ?? emptySplit();
      const inventory = presetId === null ? null : inventoryFor(entry, cliInventory(globalCli, presetId));
      const missingPreset = catalog.checked && presetId !== null && entry === undefined;
      const categoryRows = (category: InsightCategory): InsightUsage[] => {
        const values = split[category];
        const allowed = inventory === null || category === 'cli' ? null : new Set(inventory[category]);
        if (allowed !== null && category === 'tools') for (const shell of SHELL_TOOL_NAMES) allowed.add(shell);
        return usageRows(values, name => missingPreset || (allowed !== null && !allowed.has(name)));
      };
      const usage = {
        skills: categoryRows('skills'), mcp: categoryRows('mcp'), tools: categoryRows('tools'), cli: categoryRows('cli'),
      };
      modes.push({
        presetId, label: entry?.name ?? presetId ?? '',
        available: presetId === null || (entry !== undefined && entry.broken === undefined),
        sessions: sessionsByMode.get(key) ?? 0,
        lastUsed: lastUsedByMode.get(key) ?? null,
        totals: { skills: sumCounter(split.skills), mcp: sumCounter(split.mcp), tools: sumCounter(split.tools), cli: sumCounter(split.cli) },
        usage, inventory,
      });
    }
    modes.sort((a, b) => (totalOf(b.totals) - totalOf(a.totals))
      || a.label.localeCompare(b.label) || String(a.presetId).localeCompare(String(b.presetId)));

    const days: InsightDay[] = [];
    if (window !== undefined) {
      for (let day = window.firstDay; day <= window.lastDay; day++) {
        const observed = dayAgg.get(day) ?? {};
        const modesForDay: Record<string, InsightModeTotals> = {};
        for (const [key, totals] of Object.entries(observed)) {
          if (filterKey === undefined || key === filterKey) modesForDay[key] = totals;
        }
        days.push({ day, modes: modesForDay });
      }
    } else {
      for (const day of [...dayAgg.keys()].sort((a, b) => a - b)) {
        const observed = dayAgg.get(day)!;
        const modesForDay: Record<string, InsightModeTotals> = {};
        for (const [key, totals] of Object.entries(observed)) {
          if (filterKey === undefined || key === filterKey) modesForDay[key] = totals;
        }
        days.push({ day, modes: modesForDay });
      }
    }

    complete &&= indexedSessions === knownSessions;
    return { scope: query.scope, cwd, presetId: query.presetId ?? null, range,
      coverage: { knownSessions, indexedSessions, complete, unknown: !complete },
      modes, days, warnings };
  }

  function backfillSnapshot(job: BackfillJob): InsightsBackfillStatus {
    return {
      status: job.status,
      processedSessions: job.processed,
      remainingSessions: job.remaining,
      skippedSessions: job.skipped,
      warnings: [...job.warnings],
    };
  }
  function backfillResult(job: BackfillJob): InsightsBackfillResult {
    return {
      processedSessions: job.processed,
      remainingSessions: job.remaining,
      skippedSessions: job.skipped,
      warnings: [...job.warnings],
    };
  }

  async function runBackfillJob(job: BackfillJob, query: InsightsQuery): Promise<void> {
    const signal = job.abort.signal;
    const warnings = job.warnings;
    try {
      const env = stateEnv();
      const persistence = env.persistence;
      if (persistence === undefined) throw new Error('Bounded history reads are unavailable');
      const { records } = await source(query, signal);
      const cutoff = query.days === undefined
        ? null
        : (Math.floor(now() / UTC_DAY_MS) - (query.days - 1)) * UTC_DAY_MS;
      const queue: InsightsHeader[] = [];
      for (const { header } of records) {
        if (query.presetId !== undefined && (header.agentPreset ?? '') !== query.presetId) continue;
        if (query.sessionKind === 'main' && (header.origin === 'subagent' || header.origin === 'side')) continue;
        if (cutoff !== null && header.createdAt !== undefined && header.createdAt < cutoff) continue;
        if (signal.aborted || disposed) { queue.push(header); continue; }
        const existing = await stateFor(header, warnings, 'all', env);
        if (existing.complete && existing.state !== undefined && existing.dated) { job.skipped++; continue; }
        queue.push(header);
      }
      job.remaining = queue.length;
      if (signal.aborted || disposed) return;
      const process = async (header: InsightsHeader): Promise<'done' | 'retry' | 'gone'> => {
        try {
          const stat = await persistence.stat(header.id);
          if (stat === undefined) return 'gone';
          const handle = await persistence.open(header.id, 'read', { signal });
          try {
            let cell = cells.get(header.id);
            if (cell?.revision !== stat.revision) cell = { state: initInsights(handle.header, handle.inheritedEventCount), next: 0, complete: false, revision: stat.revision, dated: true };
            while (!cell.complete && !signal.aborted && !disposed) {
              const { events } = await handle.read(cell.next, BACKFILL_READ_LENGTH, { signal });
              if (events.length > BACKFILL_READ_LENGTH) throw new Error('History backend exceeded bounded read');
              for (const event of events) {
                if (event.seq !== cell.next) throw new Error('History changed during backfill');
                cell = { ...cell, state: applyInsights(cell.state, event), next: cell.next + 1 };
              }
              cell = { ...cell, complete: events.length < BACKFILL_READ_LENGTH };
              cells.set(header.id, cell);
              await yieldToEventLoop();
            }
            const after = await persistence.stat(header.id);
            if (after?.revision !== stat.revision) { cells.delete(header.id); return 'retry'; }
            if (!cell.complete) return 'retry';
            await store.put(header.id, { header: headerIdentity(handle.header), stateVersion: INSIGHTS_STATE_VERSION, state: cell.state, next: cell.next, revision: stat.revision, complete: true });
            return 'done';
          } finally { await handle.close(); }
        } catch (error) { cells.delete(header.id); warnings.push(`Session ${header.id}: ${redactDiagnostic(String(error))}`); return 'retry'; }
      };
      let cursor = 0;
      let active = 0;
      const limit = job.limit;
      const worker = async (): Promise<void> => {
        while (!signal.aborted && !disposed) {
          if (limit !== null && job.processed + active >= limit) return;
          if (cursor >= queue.length) return;
          const header = queue[cursor++]!;
          active++;
          const outcome = await process(header);
          active--;
          if (outcome === 'done') { job.processed++; job.remaining--; }
          else if (outcome === 'gone') job.remaining--;
        }
      };
      const workerCount = limit === null ? BACKFILL_CONCURRENCY : Math.min(BACKFILL_CONCURRENCY, limit);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    } catch (error) { warnings.push(redactDiagnostic(String(error))); }
    finally { job.status = 'done'; }
  }

  function beginBackfill(query: InsightsQuery, signal?: AbortSignal): BackfillJob {
    const job: BackfillJob = {
      abort: new AbortController(), limit: query.limit ?? null, status: 'running',
      processed: 0, remaining: 0, skipped: 0, warnings: [], promise: Promise.resolve(),
    };
    if (signal !== undefined) {
      if (signal.aborted) job.abort.abort();
      else signal.addEventListener('abort', () => { job.abort.abort(); }, { once: true });
    }
    job.promise = runBackfillJob(job, query);
    return job;
  }

  function startBackfill(query: InsightsQuery): InsightsBackfillStatus {
    if (disposed) return { status: 'done', processedSessions: 0, remainingSessions: 0, skippedSessions: 0, warnings: ['Insights history is unavailable'] };
    if (backfillJob?.status === 'running') backfillJob.abort.abort();
    const job = beginBackfill(query);
    backfillJob = job;
    return backfillSnapshot(job);
  }

  function backfillStatus(): InsightsBackfillStatus {
    if (backfillJob === undefined) return { status: 'done', processedSessions: 0, remainingSessions: 0, skippedSessions: 0, warnings: [] };
    return backfillSnapshot(backfillJob);
  }

  function cancelBackfill(): void {
    if (backfillJob !== undefined) backfillJob.abort.abort();
  }

  async function backfill(query: InsightsQuery, signal?: AbortSignal): Promise<InsightsBackfillResult> {
    if (disposed) return { processedSessions: 0, remainingSessions: 0, skippedSessions: 0, warnings: ['Insights history is unavailable'] };
    if (backfillJob?.status === 'running') return { processedSessions: 0, remainingSessions: 0, skippedSessions: 0, warnings: ['Backfill is already active or disposed'] };
    const job = beginBackfill(query, signal);
    backfillJob = job;
    await job.promise;
    return backfillResult(job);
  }

  return { read, backfill, startBackfill, backfillStatus, cancelBackfill, connect() {
    try { projections(); } catch { /* A later read can retry a mounting service. */ }
  }, async dispose() {
    disposed = true;
    const previous = registered;
    registered = undefined;
    cells.clear();
    if (backfillJob?.status === 'running') backfillJob.abort.abort();
    backfillJob = undefined;
    try { await previous?.release(); } finally { await store.close(); }
  } };
}