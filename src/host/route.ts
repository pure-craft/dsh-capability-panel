import { StringDecoder } from 'node:string_decoder';
import { CLI_CONNECTORS_PATH, CLI_MAX_DOCUMENT_BYTES, CLI_PATH, CLI_PLUGINS_PATH } from '../cli-contract.js';
import { decodeCliDocument } from '../cli-wire.js';
import type { InsightsBackfillStatus, InsightsPayload, InsightsQuery } from '../insights-contract.js';
import { INSIGHTS_BACKFILL_LIMIT_MAX, isInsightsRange } from '../insights-contract.js';
import type { ToolkitSettingsAccess } from './settings-scope.js';
import { buildPayload, EMPTY_STATE, parentDir } from './catalog.js';
import type { CapabilityController } from './capabilities.js';
import { createCliRegistry, readCliConnectors } from './cli.js';
import { errorMessage, HttpError, redactDiagnostic } from './errors.js';
import { restartMcpServer } from './mcp-connections.js';
import { openSourceFolder } from './open-source-folder.js';
import type { PluginCliSource } from './plugin-cli.js';
import type { PresetToolController } from './preset-tools.js';
import type { SessionOverrideStore } from './session-overrides.js';
import type { StatsStore } from './stats-store.js';
import type { CapabilityKind, HostServices, IncomingLike, ServerResponseLike } from './types.js';

export const ROUTE = '/api/capability-panel';
const KINDS: readonly CapabilityKind[] = ['skill', 'mcp-server', 'mcp-tool', 'system-tool'];

class ClientRequestError extends HttpError {
  constructor(message: string, status: 400 | 413 = 400) {
    super(status, message);
  }
}

export function readRequestBody(req: IncomingLike, maxBytes?: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (req.on === undefined) {
      reject(new ClientRequestError('request body stream unavailable'));
      return;
    }
    let body = '';
    let bytes = 0;
    const decoder = new StringDecoder('utf8');
    let settled = false;
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      reject(error instanceof ClientRequestError ? error : new Error(String(error)));
    };
    req.on('data', (chunk) => {
      if (settled) return;
      if (maxBytes === undefined) {
        body += String(chunk);
        if (body.length > 16_384) fail(new ClientRequestError('request body too large', 413));
        return;
      }
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      bytes += buffer.length;
      if (bytes > maxBytes) {
        fail(new ClientRequestError('request body too large', 413));
        return;
      }
      body += decoder.write(buffer);
    });
    req.on('end', () => {
      if (settled) return;
      body += decoder.end();
      settled = true;
      try {
        resolve(body === '' ? {} : JSON.parse(body));
      } catch {
        reject(new ClientRequestError('invalid JSON body'));
      }
    });
    req.on('error', fail);
  });
}

/**
 * Every response here reflects live process state, so `no-store` is the
 * default and opting out is explicit. The flag reads as what it does: the
 * previous spelling was `cache = true` on the ERROR branch, which left a
 * transient 503 as the only cacheable response the route produced.
 */
function json(res: ServerResponseLike, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

/**
 * `kind` mirrors the session route's toggle shape: one tool, or a whole MCP
 * server in a single write.
 */
function validatePresetToggle(body: unknown): { presetId: string; kind: 'tool' | 'mcp-server' | 'skill'; name: string; enabled: boolean } {
  if (body === null || typeof body !== 'object') throw new ClientRequestError('invalid request body');
  const record = body as { presetId?: unknown; kind?: unknown; name?: unknown; enabled?: unknown };
  if (typeof record.presetId !== 'string' || record.presetId === '') throw new ClientRequestError('presetId is required');
  const kind = record.kind ?? 'tool';
  if (kind !== 'tool' && kind !== 'mcp-server' && kind !== 'skill') {
    throw new ClientRequestError('kind must be "tool", "mcp-server" or "skill"');
  }
  if (typeof record.name !== 'string' || record.name === '') throw new ClientRequestError('name is required');
  if (typeof record.enabled !== 'boolean') throw new ClientRequestError('enabled must be boolean');
  return { presetId: record.presetId, kind, name: record.name, enabled: record.enabled };
}

function validatePresetContentType(req: IncomingLike, res: ServerResponseLike): boolean {
  const contentType = req.headers['content-type'];
  if (typeof contentType === 'string' && contentType.startsWith('application/json')) return true;
  res.writeHead(415, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('expected application/json');
  return false;
}

function validateToggle(sessionId: string | null, body: unknown): { sessionId: string; kind: CapabilityKind; name: string; enabled: boolean } {
  if (sessionId === null) throw new ClientRequestError('session is required');
  if (body === null || typeof body !== 'object') throw new ClientRequestError('invalid request body');
  const record = body as { kind?: unknown; name?: unknown; enabled?: unknown };
  if (typeof record.kind !== 'string' || !KINDS.includes(record.kind as CapabilityKind) || typeof record.enabled !== 'boolean') {
    throw new ClientRequestError('kind must be skill, mcp-server, mcp-tool or system-tool and enabled must be boolean');
  }
  if (typeof record.name !== 'string' || record.name === '') throw new ClientRequestError('name is required');
  return { sessionId, kind: record.kind as CapabilityKind, name: record.name, enabled: record.enabled };
}

export interface InsightsRoutes {
  read(query: InsightsQuery): Promise<InsightsPayload>;
  startBackfill(query: InsightsQuery): InsightsBackfillStatus;
  backfillStatus(): InsightsBackfillStatus;
  cancelBackfill(): void;
}

export function createRouteHandler(
  services: HostServices,
  capabilities: CapabilityController,
  stats: StatsStore,
  blockedCounts: Record<string, number>,
  presetTools: PresetToolController,
  sessionOverrides: SessionOverrideStore,
  insights?: InsightsRoutes,
  settingsAccess?: ToolkitSettingsAccess,
  pluginCli?: PluginCliSource,
): (req: IncomingLike, res: ServerResponseLike) => Promise<void> {
  const cliRegistry = settingsAccess === undefined ? undefined : createCliRegistry(services, settingsAccess);
  return async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://dsh.local');
      if (url.pathname === CLI_PLUGINS_PATH) {
        if (req.method !== 'GET') {
          json(res, 405, { error: 'method not allowed' });
          return;
        }
        json(res, 200, { entries: pluginCli?.list() ?? [] });
        return;
      }
      if (url.pathname === CLI_CONNECTORS_PATH) {
        if (req.method !== 'GET') {
          json(res, 405, { error: 'method not allowed' });
          return;
        }
        json(res, 200, { connectors: await readCliConnectors(services) });
        return;
      }
      if (url.pathname === CLI_PATH) {
        if (req.method !== 'GET' && req.method !== 'PUT') {
          json(res, 405, { error: 'method not allowed' });
          return;
        }
        if (cliRegistry === undefined) throw new HttpError(503, 'CLI registry settings unavailable');
        if (req.method === 'GET') {
          json(res, 200, cliRegistry.read());
          return;
        }
        if (!validatePresetContentType(req, res)) return;
        const body = await readRequestBody(req, CLI_MAX_DOCUMENT_BYTES);
        let document: ReturnType<typeof decodeCliDocument>;
        try { document = decodeCliDocument(body, { allowLegacyUsage: true }); } catch (error) {
          throw new ClientRequestError(errorMessage(error));
        }
        json(res, 200, await cliRegistry.write(document));
        return;
      }
      if (url.pathname === `${ROUTE}/insights/preferences`) {
        if (req.method !== 'GET' && req.method !== 'POST') {
          json(res, 405, { error: 'method not allowed' });
          return;
        }
        const scope = settingsAccess?.scope();
        if (scope === undefined) throw new HttpError(503, 'insights settings unavailable');
        if (req.method === 'POST') {
          if (!validatePresetContentType(req, res)) return;
          const body = await readRequestBody(req);
          if (body === null || typeof body !== 'object' || typeof (body as { insightsEntry?: unknown }).insightsEntry !== 'boolean') {
            throw new ClientRequestError('insightsEntry must be boolean');
          }
          const enabled = (body as { insightsEntry: boolean }).insightsEntry;
          await settingsAccess!.serialize(() => scope.replace({ ...scope.get(), insightsEntry: enabled }));
        }
        json(res, 200, { insightsEntry: scope.get().insightsEntry ?? true });
        return;
      }
      if (url.pathname === `${ROUTE}/insights/backfill/status`) {
        if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return; }
        if (insights === undefined) throw new HttpError(503, 'insights unavailable');
        json(res, 200, insights.backfillStatus());
        return;
      }
      if (url.pathname === `${ROUTE}/insights/backfill/cancel`) {
        if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return; }
        if (!validatePresetContentType(req, res)) return;
        if (insights === undefined) throw new HttpError(503, 'insights unavailable');
        insights.cancelBackfill();
        json(res, 200, insights.backfillStatus());
        return;
      }
      if (url.pathname === `${ROUTE}/insights` || url.pathname === `${ROUTE}/insights/backfill`) {
        const backfill = url.pathname.endsWith('/backfill');
        if (req.method !== (backfill ? 'POST' : 'GET')) {
          json(res, 405, { error: 'method not allowed' });
          return;
        }
        if (backfill && !validatePresetContentType(req, res)) return;
        if (insights === undefined) throw new HttpError(503, 'insights unavailable');
        const requestedScope = url.searchParams.get('scope') ?? 'workspace';
        if (requestedScope !== 'workspace' && requestedScope !== 'global') throw new ClientRequestError('invalid insights scope');
        const ranges = url.searchParams.getAll('range');
        const range = ranges[0];
        if (ranges.length > 1 || (range !== undefined && !isInsightsRange(range))) throw new ClientRequestError('invalid insights range');
        const sessionId = url.searchParams.get('session');
        const presetId = url.searchParams.get('preset');
        const daysValues = url.searchParams.getAll('days');
        const daysRaw = daysValues[0];
        let days: number | undefined;
        if (daysValues.length > 1) throw new ClientRequestError('invalid backfill days');
        if (daysRaw !== undefined) {
          if (!backfill || !/^[1-9]\d*$/.test(daysRaw)) throw new ClientRequestError('invalid backfill days');
          const parsed = Number(daysRaw);
          if (!Number.isSafeInteger(parsed) || parsed > 3650) throw new ClientRequestError('invalid backfill days');
          days = parsed;
        }
        const sessionKinds = url.searchParams.getAll('sessionKind');
        const sessionKindRaw = sessionKinds[0];
        if (sessionKinds.length > 1 || (sessionKindRaw !== undefined && !backfill)
          || (sessionKindRaw !== undefined && sessionKindRaw !== 'all' && sessionKindRaw !== 'main')) {
          throw new ClientRequestError('invalid backfill sessionKind');
        }
        const limitValues = url.searchParams.getAll('limit');
        const limitRaw = limitValues[0];
        let limit: number | undefined;
        if (limitValues.length > 1) throw new ClientRequestError('invalid backfill limit');
        if (limitRaw !== undefined) {
          if (!backfill || !/^[1-9]\d*$/.test(limitRaw)) throw new ClientRequestError('invalid backfill limit');
          const parsed = Number(limitRaw);
          if (!Number.isSafeInteger(parsed) || parsed > INSIGHTS_BACKFILL_LIMIT_MAX) throw new ClientRequestError('invalid backfill limit');
          limit = parsed;
        }
        const query: InsightsQuery = { scope: requestedScope, ...(range === undefined ? {} : { range }),
          ...(sessionId ? { sessionId } : {}), ...(presetId === null ? {} : { presetId }),
          ...(days === undefined ? {} : { days }), ...(sessionKindRaw === undefined ? {} : { sessionKind: sessionKindRaw }),
          ...(limit === undefined ? {} : { limit }) };
        if (backfill) {
          json(res, 200, insights.startBackfill(query));
          return;
        }
        json(res, 200, await insights.read(query));
        return;
      }
      if (url.pathname === `${ROUTE}/presets`) {
        if (req.method !== 'GET' && req.method !== 'POST') {
          res.writeHead(405, { allow: 'GET, POST', 'content-type': 'text/plain; charset=utf-8' });
          res.end('method not allowed');
          return;
        }
        if (req.method === 'POST') {
          if (!validatePresetContentType(req, res)) return;
          const toggle = validatePresetToggle(await readRequestBody(req));
          json(res, 200, toggle.kind === 'skill'
            ? await presetTools.setSkill(toggle.presetId, toggle.name, toggle.enabled)
            : toggle.kind === 'mcp-server'
            ? await presetTools.setServer(toggle.presetId, toggle.name, toggle.enabled)
            : await presetTools.set(toggle.presetId, toggle.name, toggle.enabled));
          return;
        }
        json(res, 200, await presetTools.list());
        return;
      }
      if (url.pathname === `${ROUTE}/stats`) {
        if (req.method !== 'GET') {
          res.writeHead(405, { allow: 'GET', 'content-type': 'text/plain; charset=utf-8' });
          res.end('method not allowed');
          return;
        }
        const snapshot = await stats.read();
        json(res, 200, { blocked: blockedCounts, records: snapshot.records, ...(snapshot.warnings.length > 0 ? { warnings: snapshot.warnings } : {}) });
        return;
      }
      if (url.pathname === `${ROUTE}/reconnect`) {
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' });
          res.end('method not allowed');
          return;
        }
        if (!validatePresetContentType(req, res)) return;
        const body = await readRequestBody(req);
        if (body === null || typeof body !== 'object') {
          json(res, 400, { error: 'invalid request body' });
          return;
        }
        const record = body as { server?: unknown };
        if (typeof record.server !== 'string' || record.server === '') {
          json(res, 400, { error: 'server is required' });
          return;
        }
        // Restart the entry; tool registration lands asynchronously and the
        // registry's tools/change broadcast re-applies stored defaults.
        await restartMcpServer(services, record.server);
        json(res, 200, { ok: true, server: record.server });
        return;
      }
      if (url.pathname === `${ROUTE}/open-folder`) {
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' });
          res.end('method not allowed');
          return;
        }
        if (!validatePresetContentType(req, res)) return;
        const body = await readRequestBody(req);
        if (body === null || typeof body !== 'object') {
          json(res, 400, { error: 'invalid request body' });
          return;
        }
        const record = body as { sessionId?: unknown; source?: unknown };
        if (typeof record.source !== 'string' || record.source === '') {
          json(res, 400, { error: 'source is required' });
          return;
        }
        const source = record.source;
        const sessionId = typeof record.sessionId === 'string' ? record.sessionId : null;
        let folderPath: string | undefined;
        // Authoritative path first: re-list the session's skills and take the
        // resourceBase directory of the first entry carrying this source. This
        // covers every source the filesystem provider knows — including
        // 'custom' (customSkillDirs) — without guessing paths.
        if (sessionId !== null) {
          try {
            const skills = services.get('skills', false);
            const agent = services.get('agents', false)?.get(sessionId);
            if (skills !== undefined && agent !== undefined) {
              const cwd = agent.session?.header?.cwd;
              const list = await skills.list({ ...(cwd === undefined ? {} : { cwd }), scope: agent });
              for (const item of list) {
                if (item.source !== source) continue;
                const base = item.resourceBase;
                if (base !== null && typeof base === 'object' && (base as { kind?: unknown }).kind === 'directory') {
                  const path = (base as { path?: unknown }).path;
                  if (typeof path === 'string' && path !== '') {
                    // resourceBase is the skill's own folder; the group folder
                    // is its parent (the source root).
                    folderPath = parentDir(path);
                    break;
                  }
                }
              }
            }
          } catch { /* listing failed — fall through to the heuristic */ }
        }
        // A `path:<root>` group key names its discovery root verbatim and is
        // the ONLY source spelling that carries a client-supplied path. It
        // opens solely after a fresh runtime listing confirms a skill still
        // lives under that exact root — the string round-trips through the
        // client, so without this check the route would be an
        // arbitrary-folder opener.
        if (folderPath === undefined && source.startsWith('path:')) {
          const candidate = source.slice('path:'.length);
          try {
            const skills = services.get('skills', false);
            const agent = sessionId === null ? undefined : services.get('agents', false)?.get(sessionId);
            if (skills !== undefined) {
              // Sessionless callers (the settings page) validate against what
              // this workspace contributes, matching how that page lists.
              const cwd = agent?.session?.header?.cwd ?? (sessionId === null ? process.cwd() : undefined);
              const list = await skills.list({
                ...(cwd === undefined ? {} : { cwd }),
                ...(agent === undefined ? {} : { scope: agent }),
              });
              for (const item of list) {
                const base = item.resourceBase;
                if (base === null || typeof base !== 'object' || (base as { kind?: unknown }).kind !== 'directory') continue;
                const itemPath = (base as { path?: unknown }).path;
                if (typeof itemPath === 'string' && itemPath !== '' && parentDir(itemPath) === candidate) {
                  folderPath = candidate;
                  break;
                }
              }
            }
          } catch { /* validation listing failed — leave folderPath undefined */ }
        }
        // Heuristic fallbacks for sources with no live skill entry, and for
        // MCP sources (which are preset names or 'host').
        if (folderPath === undefined && (source === 'user-dsh' || source === 'user-agents')) {
          const dshHome = process.env['DSH_HOME'] ?? (process.env['HOME'] !== undefined ? `${process.env['HOME']}/.dsh` : undefined);
          if (dshHome !== undefined) {
            folderPath = source === 'user-dsh' ? `${dshHome}/skills` : `${process.env['DSH_AGENTS_HOME'] ?? `${process.env['HOME']}/.agents`}/skills`;
          }
        } else if (folderPath === undefined && (source === 'project-dsh' || source === 'project-agents')) {
          // Sessionless callers (the settings page) report project rows
          // against the dsh process's own cwd — resolve those the same way.
          const agent = sessionId === null ? undefined : services.get('agents', false)?.get(sessionId);
          const cwd = agent?.session?.header?.cwd ?? (sessionId === null ? process.cwd() : undefined);
          if (cwd !== undefined) {
            folderPath = source === 'project-dsh' ? `${cwd}/.dsh/skills` : `${cwd}/.agents/skills`;
          }
        } else if (folderPath === undefined && source === 'host') {
          // Host composition entries live under DSH_HOME — open the home.
          folderPath = process.env['DSH_HOME'] ?? (process.env['HOME'] !== undefined ? `${process.env['HOME']}/.dsh` : undefined);
        } else if (folderPath === undefined && source !== 'bundled' && source !== 'runtime') {
          // Anything else is a preset name — look up its path.
          try {
            await services.get('agentPresets', false)?.list();
          } catch { /* preset lookup failed — leave folderPath undefined */ }
        }
        if (folderPath === undefined) {
          json(res, 404, { error: `cannot open folder for source "${redactDiagnostic(source)}"` });
          return;
        }
        try {
          // Native opening is Host-owned: `desktopFiles` verifies the path
          // through the composed filesystem and enforces sandbox policy.
          // A refusal must stay a refusal (no local shell fallback).
          const outcome = await openSourceFolder(services.get('desktopFiles', false), folderPath);
          if (outcome === 'unsupported') {
            json(res, 503, { error: 'this deployment cannot open folders on a desktop' });
            return;
          }
          json(res, 200, { ok: true });
        } catch (error) {
          json(res, 500, { error: `failed to open folder: ${errorMessage(error)}` });
        }
        return;
      }
      // The catalogue answers the prefix itself, not everything beneath it.
      // Falling through meant /api/capability-panel/bogus returned the catalogue
      // with a 200, which hides a caller's typo and would silently change
      // meaning the day a real sub-path is added under that name. A request
      // whose url is absent is the degenerate case the prefix router can hand
      // down; it reads as the root, not as an unknown path.
      if (url.pathname !== ROUTE && url.pathname !== '/') {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end('not found');
        return;
      }
      if (req.method !== 'GET' && req.method !== 'POST') {
        res.writeHead(405, { allow: 'GET, POST', 'content-type': 'text/plain; charset=utf-8' });
        res.end('method not allowed');
        return;
      }
      const sessionId = url.searchParams.get('session');
      let persistNote: string | undefined;
      if (req.method === 'POST') {
        const contentType = req.headers['content-type'];
        if (typeof contentType !== 'string' || !contentType.startsWith('application/json')) {
          res.writeHead(415, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('expected application/json');
          return;
        }
        const toggle = validateToggle(sessionId, await readRequestBody(req));
        await capabilities.set(toggle.sessionId, toggle.kind, toggle.name, toggle.enabled);
        // The mask is live; persisting it for the session's next agent is
        // best-effort. A failed write must degrade the payload, not the
        // toggle the user already made.
        try {
          await sessionOverrides.record(toggle.sessionId, toggle.kind, toggle.name, toggle.enabled);
        } catch (error) {
          persistNote = `switch applied for this session but could not be persisted across a restart: ${errorMessage(error)}`;
        }
      }
      const payload = await buildPayload(
        services,
        sessionId,
        sessionId === null ? EMPTY_STATE : (capabilities.state(sessionId) ?? EMPTY_STATE),
        blockedCounts,
        { settingsAccess, pluginCli },
      );
      json(res, 200, persistNote === undefined
        ? payload
        : { ...payload, degraded: [...(payload.degraded ?? []), persistNote] });
    } catch (error) {
      json(res, error instanceof HttpError ? error.status : 500, { error: errorMessage(error) });
    }
  };
}
