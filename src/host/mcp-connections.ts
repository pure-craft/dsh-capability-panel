/**
 * The connection half of MCP visibility: which servers this host DECLARES,
 * and how to restart one on demand.
 *
 * DSH 0.4 exposes both answers through `ctx.mcpManager`: `list()` reports every
 * declared server (configured or retained after removal), and `restart(name)`
 * hot-reloads one through the owning manager. The plugin never reaches into
 * the Loader's private entry lifecycle.
 */
import { HttpError } from './errors.js';
import type { HostServices, McpManagerLike } from './types.js';

function managerOf(ctx: HostServices): McpManagerLike | undefined {
  try {
    return ctx.get('mcpManager', false);
  } catch {
    // A read during Host reload degrades to "nothing declared yet".
    return undefined;
  }
}

/**
 * Declared servers that are not switched off in MCP settings. A disabled
 * server is "no tools registered" by configuration; listing it would promise a
 * reload that only answers 409.
 */
export function readConfiguredMcpServers(ctx: HostServices): Set<string> {
  const servers = new Set<string>();
  for (const entry of managerOf(ctx)?.list() ?? []) {
    if (!entry.configured) continue;
    if (entry.status.state !== 'disabled') servers.add(entry.name);
  }
  return servers;
}

/**
 * Restart one declared MCP server through `mcpManager`. Restart is not a
 * guarantee that tools are ready; tool registration lands asynchronously and
 * the registry's `tools/change` event re-applies stored defaults.
 */
export async function restartMcpServer(ctx: HostServices, server: string): Promise<void> {
  const manager = managerOf(ctx);
  if (manager === undefined) {
    throw new HttpError(503, 'MCP manager is unavailable on this host');
  }
  const managed = manager.list().find((entry) => entry.configured && entry.name === server);
  if (managed === undefined) {
    throw new HttpError(404, `MCP server "${server}" is not configured on this host`);
  }
  if (managed.status.state === 'disabled') {
    throw new HttpError(409, `MCP server "${server}" is disabled in MCP settings; enable it there instead of reloading it`);
  }
  await manager.restart(server);
}
