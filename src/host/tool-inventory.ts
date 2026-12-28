import type { ToolsService, ToolSummaryLike } from './types.js';

export interface ToolSummary {
  readonly name: string;
  readonly description?: string;
}

/**
 * The tools the selected root exposes to `scope`, via the public
 * `ctx.tools.getAll(scope)` contract. A root may be mounting or absent during
 * startup/HMR; that degrades to an empty inventory rather than throwing.
 */
export function visibleToolInventory(tools: ToolsService, scope?: unknown): ReadonlyMap<string, ToolSummary> {
  const entries = new Map<string, ToolSummary>();
  const add = (row: ToolSummaryLike): void => {
    if (typeof row.name !== 'string' || row.name === '' || entries.has(row.name)) return;
    entries.set(row.name, {
      name: row.name,
      ...(typeof row.description === 'string' ? { description: row.description } : {}),
    });
  };
  let rows: readonly ToolSummaryLike[] | undefined;
  try {
    rows = tools.getAll?.(scope);
  } catch (error) {
    if (error instanceof Error && error.name === 'ToolRegistryUnavailableError') return entries;
    throw error;
  }
  if (rows === undefined) throw new Error('host exposes no tool inventory');
  for (const row of rows) add(row);
  return entries;
}