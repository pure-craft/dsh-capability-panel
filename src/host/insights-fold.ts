import { z } from 'zod';
import { extractShellCommands } from './shell-command.js';

export { extractShellCommands };
export const INSIGHTS_KEY = 'capabilityInsights';
export const INSIGHTS_STATE_VERSION = 4;
export const UTC_DAY_MS = 86_400_000;
// Keep the latest 60 distinct event days (the longest query needs 30).
// A discard watermark handles out-of-order history and clock skew honestly.
const MAX_BUCKET_DAYS = 60;
const MAX_NAMES = 2000;
const timestamp = z.number().nonnegative();
const usageSchema = z.object({ count: z.number().int().nonnegative(), lastUsed: timestamp.nullable() });
const usageMapSchema = z.record(z.string(), usageSchema);
const dayKeySchema = z.string().regex(/^(0|[1-9]\d*)$/);

export const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(['bash', 'pwsh']);

const modeUsageSchema = z.object({ tools: usageMapSchema, skills: usageMapSchema, cli: usageMapSchema });
const dayBucketSchema = z.object({ modes: z.record(z.string(), modeUsageSchema) });

export const legacyInsightsStateSchema = z.object({
  inherited: z.number().int().nonnegative(),
  presetId: z.string().nullable(),
  tools: usageMapSchema,
  skills: usageMapSchema,
  pending: z.array(z.string()),
  limited: z.boolean(),
});
export const insightsStateV2Schema = legacyInsightsStateSchema.extend({
  daily: z.record(dayKeySchema, z.object({ tools: usageMapSchema, skills: usageMapSchema })),
  droppedThroughDay: z.number().int().nonnegative().nullable(),
  undated: z.boolean(),
});
export const insightsStateSchema = legacyInsightsStateSchema.extend({
  cli: usageMapSchema,
  modes: z.record(z.string(), modeUsageSchema),
  daily: z.record(dayKeySchema, dayBucketSchema),
  droppedThroughDay: z.number().int().nonnegative().nullable(),
  undated: z.boolean(),
});
export const readableInsightsStateSchema = z.union([insightsStateSchema, insightsStateV2Schema, legacyInsightsStateSchema]);
export type InsightsState = z.infer<typeof insightsStateSchema>;
export type InsightsStateV2 = z.infer<typeof insightsStateV2Schema>;
export type ReadableInsightsState = z.infer<typeof readableInsightsStateSchema>;
export type UsageByKind = z.infer<typeof modeUsageSchema>;
export interface NormalizedInsightsState { readonly state: InsightsState; readonly dated: boolean }
export interface InsightsHeader {
  readonly id: string;
  readonly cwd?: string;
  readonly agentPreset?: string;
  readonly createdAt?: number;
  readonly origin?: string;
}
export interface InsightsEvent { readonly type: string; readonly seq: number; readonly time: number; readonly data: unknown }

export function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
}
export function insightsModeKey(presetId: string | null): string { return presetId ?? ''; }
function emptyModeUsage(): UsageByKind { return { tools: {}, skills: {}, cli: {} }; }

export function initInsights(header: InsightsHeader, inherited: number): InsightsState {
  return { inherited, presetId: header.agentPreset ?? null, tools: {}, skills: {}, cli: {}, modes: {}, pending: [],
    limited: false, daily: {}, droppedThroughDay: null, undated: false };
}

/**
 * Upgrade readable v1/v2 records on read. Legacy aggregate checkpoints have
 * no per-call mode information, so their counts are attributed to the last
 * stored preset; v1 has no dated buckets and is reported as undated.
 */
function upgradeV2State(legacy: InsightsStateV2): NormalizedInsightsState {
  const key = insightsModeKey(legacy.presetId);
  const mode = { tools: legacy.tools, skills: legacy.skills, cli: {} };
  const daily: InsightsState['daily'] = {};
  for (const [day, bucket] of Object.entries(legacy.daily)) {
    daily[day] = { modes: { [key]: { tools: bucket.tools, skills: bucket.skills, cli: {} } } };
  }
  return { dated: true, state: {
    inherited: legacy.inherited, presetId: legacy.presetId, tools: legacy.tools, skills: legacy.skills, cli: {},
    modes: { [key]: mode }, pending: legacy.pending, limited: legacy.limited, daily,
    droppedThroughDay: legacy.droppedThroughDay, undated: legacy.undated,
  } };
}
function upgradeV1State(v1: ReadableInsightsState & { tools: UsageByKind['tools'] }): NormalizedInsightsState {
  const key = insightsModeKey(v1.presetId);
  return { dated: false, state: {
    inherited: v1.inherited, presetId: v1.presetId, tools: v1.tools, skills: v1.skills, cli: {},
    modes: { [key]: { tools: v1.tools, skills: v1.skills, cli: {} } }, pending: v1.pending, limited: v1.limited,
    daily: {}, droppedThroughDay: null, undated: false,
  } };
}
/**
 * Normalize a state that has already been validated against
 * `readableInsightsStateSchema` (stored checkpoints and live projections),
 * without paying for a second deep schema pass on every read.
 */
export function normalizeValidatedInsightsState(input: ReadableInsightsState): NormalizedInsightsState {
  if ('modes' in input) return { state: input, dated: true };
  if ('daily' in input) return upgradeV2State(input);
  return upgradeV1State(input);
}
export function normalizeInsightsState(input: ReadableInsightsState): NormalizedInsightsState {
  const current = insightsStateSchema.safeParse(input);
  if (current.success) return { state: current.data, dated: true };
  const v2 = insightsStateV2Schema.safeParse(input);
  if (v2.success) return upgradeV2State(v2.data);
  const v1 = legacyInsightsStateSchema.parse(input);
  return upgradeV1State(v1);
}

function bookUsage(usage: UsageByKind['tools'], name: string, time: number | null): UsageByKind['tools'] {
  const old = Object.hasOwn(usage, name) ? usage[name] : undefined;
  return { ...usage, [name]: {
    count: (old?.count ?? 0) + 1,
    lastUsed: time === null ? old?.lastUsed ?? null : Math.max(old?.lastUsed ?? time, time),
  } };
}

function book(state: InsightsState, kind: keyof UsageByKind, name: string, time: number): InsightsState {
  if (!Object.hasOwn(state[kind], name) && Object.keys(state[kind]).length >= MAX_NAMES) return { ...state, limited: true };
  const dateable = Number.isFinite(time) && time >= 0 && time <= 8.64e15;
  const loggedAt = dateable ? time : null;
  const key = insightsModeKey(state.presetId);
  const oldMode = state.modes[key] ?? emptyModeUsage();
  const modes = { ...state.modes, [key]: { ...oldMode, [kind]: bookUsage(oldMode[kind], name, loggedAt) } };
  const next: InsightsState = { ...state, [kind]: bookUsage(state[kind], name, loggedAt), modes };
  if (!dateable) return { ...next, undated: true };
  const day = Math.floor(time / UTC_DAY_MS);
  if (state.droppedThroughDay !== null && day <= state.droppedThroughDay) return next;
  const dayKey = String(day);
  const oldBucket = state.daily[dayKey];
  const bucket = oldBucket ?? { modes: {} };
  const oldDayMode = bucket.modes[key] ?? emptyModeUsage();
  const daily = { ...state.daily, [dayKey]: { modes: {
    ...bucket.modes, [key]: { ...oldDayMode, [kind]: bookUsage(oldDayMode[kind], name, time) },
  } } };
  if (oldBucket !== undefined) return { ...next, daily };
  const days = Object.keys(daily);
  if (days.length <= MAX_BUCKET_DAYS) return { ...next, daily };
  const droppedThroughDay = Math.min(...days.map(Number));
  const { [String(droppedThroughDay)]: _dropped, ...retained } = daily;
  return { ...next, daily: retained, droppedThroughDay };
}

function skillContentName(message: Record<string, unknown>): string | null {
  if (message['isError'] === true || !Array.isArray(message['content'])) return null;
  for (const block of message['content']) {
    const text = recordOf(block)['text'];
    if (typeof text !== 'string') continue;
    const match = /<skill_content\s+name="([^"]+)"/.exec(text);
    if (match !== null) return match[1]!;
  }
  return null;
}

export function applyInsights(state: InsightsState, event: InsightsEvent): InsightsState {
  const data = recordOf(event.data);
  if (event.type === 'agent-preset/selected' && typeof data['agentPreset'] === 'string') {
    return data['agentPreset'] === state.presetId ? state : { ...state, presetId: data['agentPreset'] };
  }
  if (event.seq < state.inherited) return state;
  if (event.type === 'user/message' || event.type === 'developer/message') {
    const message = event.type === 'developer/message' ? recordOf(data['message']) : data;
    const source = recordOf(message['source']);
    return source['kind'] === 'skill-invocation' && typeof source['name'] === 'string' && source['name'] !== ''
      ? book(state, 'skills', source['name'], event.time) : state;
  }
  if (event.type === 'tool/call') {
    const name = data['name'];
    if (typeof name !== 'string' || name === '') return state;
    let next = book(state, 'tools', name, event.time);
    if (SHELL_TOOL_NAMES.has(name)) {
      for (const cli of extractShellCommands(data['arguments'])) next = book(next, 'cli', cli, event.time);
    }
    const id = data['callId'];
    if (name !== 'skill' || typeof id !== 'string' || id === '' || next.pending.includes(id)) return next;
    return { ...next, pending: [...next.pending, id].slice(-200), limited: next.limited || next.pending.length >= 200 };
  }
  if (event.type !== 'tool/result') return state;
  const message = recordOf(data['message']);
  const id = message['toolCallId'] ?? recordOf(message['source'])['callId'];
  if (typeof id !== 'string' || !state.pending.includes(id)) return state;
  const next = { ...state, pending: state.pending.filter(value => value !== id) };
  const name = data['error'] === undefined ? skillContentName(message) : null;
  return name === null ? next : book(next, 'skills', name, event.time);
}

export function createInsightsDefinition() {
  return {
    key: INSIGHTS_KEY,
    stateVersion: INSIGHTS_STATE_VERSION,
    stateSchema: insightsStateSchema,
    init: initInsights,
    apply: applyInsights,
    wire: { viewSchema: insightsStateSchema, view: (state: InsightsState) => state, summary: false },
  };
}