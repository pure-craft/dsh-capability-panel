import type { InsightDay, InsightInventory, InsightInventoryLists, InsightMode, InsightModeTotals, InsightUsage, InsightsPayload } from './insights-contract.js';
import { DEFAULT_INSIGHTS_RANGE, isInsightsRange } from './insights-contract.js';

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid insights response');
  return value as Record<string, unknown>;
}
function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid insights count');
  return value;
}
function nullableString(value: unknown): string | null {
  if (value !== null && typeof value !== 'string') throw new Error('Invalid insights name');
  return value;
}
function time(value: unknown): number | null {
  if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) throw new Error('Invalid insights time');
  return value;
}
function rows<T>(value: unknown, parse: (row: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new Error('Invalid insights rows');
  return value.map(parse);
}
function strings(value: unknown): string[] {
  return rows(value, item => {
    if (typeof item !== 'string' || item === '') throw new Error('Invalid insights capability');
    return item;
  });
}
function usage(value: unknown): InsightUsage {
  const row = record(value);
  if (typeof row.name !== 'string' || row.name === '') throw new Error('Invalid insights capability');
  let removed = false;
  if (row.removed !== undefined) {
    if (typeof row.removed !== 'boolean') throw new Error('Invalid insights removed flag');
    removed = row.removed;
  }
  return { name: row.name, count: count(row.count), lastUsed: time(row.lastUsed), removed };
}
function totals(value: unknown): InsightModeTotals {
  const row = record(value);
  return { skills: count(row.skills), mcp: count(row.mcp), tools: count(row.tools), cli: count(row.cli) };
}
function inventoryLists(value: unknown): InsightInventoryLists {
  const row = record(value);
  return { tools: strings(row.tools), mcp: strings(row.mcp), skills: strings(row.skills),
    cli: row.cli === null ? null : strings(row.cli) };
}
function inventory(value: unknown): InsightInventory | null {
  if (value === null) return null;
  const row = record(value);
  const base = inventoryLists(row);
  return row.enabled === undefined ? base : { ...base, enabled: inventoryLists(row.enabled) };
}
function mode(value: unknown): InsightMode {
  const row = record(value);
  const usageRow = record(row.usage);
  if (typeof row.label !== 'string' || typeof row.available !== 'boolean') throw new Error('Invalid insights mode');
  return {
    presetId: nullableString(row.presetId), label: row.label, available: row.available,
    sessions: count(row.sessions), lastUsed: time(row.lastUsed), totals: totals(row.totals),
    usage: {
      skills: rows(usageRow.skills, usage), mcp: rows(usageRow.mcp, usage),
      tools: rows(usageRow.tools, usage), cli: rows(usageRow.cli, usage),
    },
    inventory: inventory(row.inventory),
  };
}
function day(value: unknown): InsightDay {
  const row = record(value);
  const modes = record(row.modes);
  const parsed: Record<string, InsightModeTotals> = {};
  for (const [key, item] of Object.entries(modes)) parsed[key] = totals(item);
  return { day: count(row.day), modes: parsed };
}
export function parseInsightsPayload(value: unknown): InsightsPayload {
  const row = record(value);
  const coverage = record(row.coverage);
  if (row.scope !== 'workspace' && row.scope !== 'global') throw new Error('Invalid insights scope');
  const range = row.range === undefined ? DEFAULT_INSIGHTS_RANGE : row.range;
  if (!isInsightsRange(range)) throw new Error('Invalid insights range');
  if (typeof coverage.complete !== 'boolean' || typeof coverage.unknown !== 'boolean') throw new Error('Invalid insights coverage');
  return {
    scope: row.scope, range, cwd: nullableString(row.cwd), presetId: nullableString(row.presetId),
    coverage: { knownSessions: count(coverage.knownSessions), indexedSessions: count(coverage.indexedSessions), complete: coverage.complete, unknown: coverage.unknown },
    modes: rows(row.modes, mode), days: rows(row.days, day),
    warnings: rows(row.warnings, value => { if (typeof value !== 'string') throw new Error('Invalid insights warning'); return value; }),
  };
}