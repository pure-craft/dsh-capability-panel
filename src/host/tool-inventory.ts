import type { ToolsService, ToolSummaryLike } from './types.js';

export interface ToolSummary {
  readonly name: string;
  readonly description?: string;
}

export function hasContributionInventory(tools: ToolsService): boolean {
  return typeof tools.visible === 'function' && typeof tools.registered === 'function';
}

/** Visible scoped contributions plus any root-only declarations (e.g. run_code). */
export function visibleToolInventory(tools: ToolsService, scope?: unknown): ReadonlyMap<string, ToolSummary> {
  const entries = new Map<string, ToolSummary>();
  const add = (row: ToolSummaryLike): void => {
    if (typeof row.name !== 'string' || row.name === '' || entries.has(row.name)) return;
    entries.set(row.name, {
      name: row.name,
      ...(typeof row.description === 'string' ? { description: row.description } : {}),
    });
  };
  if (typeof tools.visible === 'function' && typeof tools.registered === 'function') {
    for (const [name, candidate] of tools.visible(scope)) {
      // Most candidates are definitions. Resolve conflicts through the host,
      // rather than picking one of several definitions arbitrarily.
      const row = candidate !== null && typeof candidate === 'object' && 'name' in candidate
        ? candidate as ToolSummaryLike
        : tools.registered(name, scope);
      if (row !== undefined) add(row);
    }
    try {
      for (const row of tools.getAll?.(scope) ?? []) add(row);
    } catch (error) {
      // A root may be mounting, or there may be no unscoped root at all.
      // The contribution inventory still answers without a selected root.
      if (!(error instanceof Error) || error.name !== 'ToolRegistryUnavailableError') throw error;
    }
  } else {
    const rows = tools.schemas?.(scope) ?? tools.getAll?.(scope);
    if (rows === undefined) throw new Error('host exposes no tool inventory');
    for (const row of rows) add(row);
  }
  return entries;
}
