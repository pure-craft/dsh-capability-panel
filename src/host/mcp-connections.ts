/**
 * The connection half of MCP visibility: which servers this host DECLARES,
 * and how to restart one on demand.
 *
 * The tool registry answers "which tools can the model call right now" — the
 * only truth the switches act on — but it says nothing about a server whose
 * local process is down. Read declarations from the MCP manager or, for
 * directly mounted clients, from the Loader.
 *
 * Nothing here polls. The MCP client already owns connection state and
 * retries on its own schedule; the panel only reads the declaration on demand
 * and restarts an entry when the user asks.
 */
import { HttpError } from './errors.js';
import type { HostServices, LoaderEntryLike } from './types.js';

const MCP_CLIENT_NAME = '@deepseek-ai/dsh-mcp-client';

function entryConfig(entry: LoaderEntryLike): Record<string, unknown> | undefined {
  const config = entry.options?.config;
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return undefined;
  return config as Record<string, unknown>;
}

function declaredServerName(entry: LoaderEntryLike): string | undefined {
  // The loader stores the plugin package name on `options.name` (the field it
  // imports and logs), NOT a top-level `name`. Reading the wrong one silently
  // matches nothing.
  if (entry.options?.name !== MCP_CLIENT_NAME) return undefined;
  const serverName = entryConfig(entry)?.['serverName'];
  return typeof serverName === 'string' && serverName !== '' ? serverName : undefined;
}

/**
 * Declared or registered servers, connected or not. Manager entries take
 * precedence over legacy Loader rows with the same name.
 */
export function readConfiguredMcpServers(ctx: HostServices): Set<string> {
  const servers = new Set<string>();
  const managed = new Set<string>();
  try {
    for (const entry of ctx.get?.('mcpManager', false)?.list() ?? []) {
      // The manager also retains runtime records after a declaration is removed.
      if (!entry.configured) continue;
      managed.add(entry.name);
      if (entry.status.state !== 'disabled') servers.add(entry.name);
    }
  } catch {
    // A read during Host reload can still show directly mounted clients.
  }
  // Non-strict: the loader may be mid-reload while the panel reads; a strict
  // get would report "nothing declared" for a tree that exists.
  const loader = ctx.get?.('loader', false);
  if (loader === undefined) return servers;
  try {
    for (const entry of loader.entries()) {
      // A deliberately disabled entry is not "no tools registered" — it is
      // off by config. Listing it would promise a reload that can only 409.
      if (entry.disabled === true) continue;
      const name = declaredServerName(entry);
      if (name !== undefined && !managed.has(name)) servers.add(name);
    }
  } catch {
    // A tree mid-reload reports what it could walk; the panel degrades by
    // showing fewer servers rather than failing the page.
  }
  return servers;
}

function entryFor(ctx: HostServices, server: string): LoaderEntryLike | undefined {
  const loader = ctx.get?.('loader', false);
  if (loader === undefined) return undefined;
  try {
    for (const entry of loader.entries()) {
      if (declaredServerName(entry) === server) return entry;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Restart through the owning manager when available, otherwise hot-reload the
 * directly mounted client. Restart is not a guarantee that tools are ready.
 */
export async function restartMcpServer(ctx: HostServices, server: string): Promise<void> {
  const manager = ctx.get?.('mcpManager', false);
  const managed = manager?.list().find((entry) => entry.configured && entry.name === server);
  if (manager !== undefined && managed !== undefined) {
    if (managed.status.state === 'disabled') {
      throw new HttpError(409, `MCP server "${server}" is disabled in MCP settings; enable it there instead of reloading it`);
    }
    await manager.restart(server);
    return;
  }
  const entry = entryFor(ctx, server);
  if (entry === undefined) throw new HttpError(404, `MCP server "${server}" is not configured on this host`);
  if (entry.disabled === true) {
    throw new HttpError(409, `MCP server "${server}" is disabled in the host composition; enable it there instead of reloading it`);
  }
  await entry._dispose();
  await entry.refresh();
}
