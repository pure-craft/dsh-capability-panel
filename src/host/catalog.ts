import type { InspectorPayload, McpServerEntry, McpToolEntry, SkillEntry, ToolEntry } from '../contract.js';
import { collectLoadRecords, decideStates, groupMcpTools, indexToolResultSeqs, prunedLoadSeqs, shadowedLoadSeqs } from '../load-state.js';
import type { RawEvent } from '../load-state.js';
import type { AgentLike, HostServices, SessionCapabilityState } from './types.js';
import { RESERVED_TOOL } from './reserved.js';
import { readConfiguredMcpServers } from './mcp-connections.js';
import { visibleToolInventory } from './tool-inventory.js';
import type { ToolSummary } from './tool-inventory.js';
import { loadFileAddressFor, previewAddressFor, resolveInstructionFile } from './skill-preview.js';
import { redactDiagnostic } from './errors.js';
import { readCliExposure } from './cli.js';
import type { PluginCliSource } from './plugin-cli.js';
import type { ToolkitSettingsAccess } from './settings-scope.js';

/** Coerce a skill summary field to a string, falling back when the runtime shape is wrong. */
export function coerceString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * The source ROOT a skill was discovered under. The skills service reports
 * each skill's own directory as resourceBase (`<root>/<name>`), so the group
 * folder is its parent.
 */
export function parentDir(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  if (trimmed === '') return '/';
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return slash > 0 ? trimmed.slice(0, slash) : trimmed;
}

/**
 * Abbreviate a host path for display: the session cwd becomes a relative
 * path, the user's home becomes `~`. Everything else stays absolute.
 */
export function displayPath(path: string, cwd?: string): string {
  if (cwd !== undefined && cwd !== '' && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  const home = process.env['HOME'];
  // Require a path boundary: /home/user2 must not abbreviate against /home/user.
  if (home !== undefined && home !== '' && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`;
  return path;
}

/** The DSH home, matching the runtime's own resolution order. */
export function dshHome(): string | undefined {
  return process.env['DSH_HOME'] ?? (process.env['HOME'] !== undefined ? `${process.env['HOME']}/.dsh` : undefined);
}

// Shared singleton for "no switches on this session". Never mutate it: every
// reader treats the maps as read-only, and a write here would leak into every
// session that has no state of its own.
export const EMPTY_STATE: SessionCapabilityState = {
  skills: new Map(),
  mcpServers: new Map(),
  mcpTools: new Map(),
  systemTools: new Map(),
  userToggled: new Set(),
};

async function readAvailable(
  services: HostServices,
  sessionId: string,
  degraded: string[],
): Promise<{ name: string; description?: string; masked?: boolean; source: string; provider: string; path?: string; group?: string }[]> {
  const skills = services.get('skills');
  if (skills === undefined) {
    degraded.push('skills service unavailable');
    return [];
  }
  try {
    const agents = services.get('agents');
    if (agents === undefined) {
      degraded.push('agents service unavailable: session skill view cannot be determined');
      return [];
    }
    const agent = agents.get(sessionId);
    if (agent === undefined) {
      degraded.push(`session agent "${sessionId}" unavailable: session skill view cannot be determined`);
      return [];
    }
    const cwd = agent.session?.header?.cwd;
    const list = await skills.list({ ...(cwd === undefined ? {} : { cwd }), scope: agent });
    // Resolved once per read rather than per skill: the probe cannot change
    // while the process lives. `undefined` means this Host ships no right-sidebar
    // addressing, and then no row carries a preview entry at all.
    const forFile = await loadFileAddressFor();
    // A masked skill is listed twice: the original entry and the same-name
    // shadow that withdrew model invocation. Both this panel's own switches and
    // the preset panel's produce such a shadow, so a shadow is recorded as
    // "off" rather than skipped -- skipping it made a preset-disabled skill
    // vanish from this panel entirely, leaving the user unable to see it, and
    // unable to switch it back on. Keeping the first entry per name preserves
    // the richer original description.
    const out: { name: string; description?: string; masked?: boolean; source: string; provider: string; path?: string; fileAddress?: string; group?: string }[] = [];
    const seen = new Map<string, { name: string; description?: string; masked?: boolean; source: string; provider: string; path?: string; fileAddress?: string; group?: string }>();
    // Directory-backed skills group by their raw discovery root. `source`
    // alone is too coarse a key: a plugin's packaged skill and the Host's
    // bundled Office skills BOTH report source "bundled", so merging by
    // source labeled one group's header with the other's directory (and the
    // open-folder route resolved the same wrong first match). The raw root —
    // never the abbreviated display path — keeps the key stable and lets the
    // route validate it against a fresh listing before opening.
    // Mirrors the preset settings view (preset-tools.ts).
    const groupFor = (rawRoot: string): string | undefined => rawRoot === '' ? undefined : `path:${rawRoot}`;
    for (const item of list) {
      if (typeof item.name !== 'string' || item.name === '') continue;
      const masked = item.invocation?.modelInvocable === false;
      const source = coerceString(item.source, 'unknown');
      const provider = coerceString(item.provider, 'unknown');
      // resourceBase carries the skill's own directory — the group folder is
      // its parent, abbreviated for display (~/…, cwd-relative).
      const base = item.resourceBase;
      const rawPath = base !== null && typeof base === 'object' && (base as { kind?: unknown }).kind === 'directory'
        ? coerceString((base as { path?: unknown }).path, '')
        : '';
      const rawRoot = rawPath === '' ? '' : parentDir(rawPath);
      const path = rawRoot === '' ? '' : displayPath(rawRoot, cwd);
      const group = groupFor(rawRoot);
      // The skill's instruction file, when the provider has one: what the
      // panel's preview entry shows in the Host's right sidebar. A virtual
      // skill reports no path, and then the entry is absent rather than
      // broken. A provider-registered skill may also omit `path` while its
      // directory bundle keeps the canonical SKILL.md (the Host's bundled
      // Office provider does exactly this) — resolveInstructionFile probes
      // that one location so such rows keep their preview entry.
      const file = resolveInstructionFile(coerceString(item.path, ''), rawPath);
      const fileAddress = file === '' ? undefined : previewAddressFor(forFile, sessionId, cwd, file);
      const existing = seen.get(item.name);
      if (existing !== undefined) {
        if (masked) existing.masked = true;
        // The shadow registered by the panel has provider 'capability-panel'.
        // When the shadow appears before the original in the listing, keep
        // the original's meaningful provenance.
        if (existing.provider === 'capability-panel' && provider !== 'capability-panel') {
          existing.source = source;
          existing.provider = provider;
          if (path !== '') existing.path = path;
          if (fileAddress !== undefined) existing.fileAddress = fileAddress;
          if (group !== undefined) existing.group = group;
        }
        continue;
      }
      const description = typeof item.description === 'string' ? item.description : undefined;
      const row = {
        name: item.name,
        ...(description === undefined ? {} : { description }),
        ...(masked ? { masked: true } : {}),
        source,
        provider,
        ...(path === '' ? {} : { path }),
        ...(fileAddress === undefined ? {} : { fileAddress }),
        ...(group === undefined ? {} : { group }),
      };
      seen.set(item.name, row);
      out.push(row);
    }
    return out;
  } catch (error) {
    degraded.push(`skills read failed: ${redactDiagnostic(error instanceof Error ? error.message : String(error))}`);
    return [];
  }
}

/**
 * Read load facts off the LIVE session's in-memory log — the same object the
 * agent loop itself reads to assemble the next request.
 *
 * This used to go through `sessionQuery.readSession` + `listEvents`, which are
 * built for cross-session/cold reads: each call structuredClones the ENTIRE
 * event log, `readSession` additionally replay-validates it via Session.create,
 * and a write landing between the two parallel reads forced a whole second
 * round. On a long session (60k events / tens of MB) that meant four full-log
 * clones plus two full replays of synchronous CPU work on every panel open —
 * blocking the Node event loop and freezing the GUI served by the same process.
 *
 * The live session needs none of that: `snapshotEvents()` hands back borrowed
 * references (zero-copy), and `surface.nodes` is maintained incrementally as
 * events land, so "what the model sees right now" is an O(1) membership test.
 * Scanning references for the few `skill` tool calls costs microseconds even
 * on the longest log. Both reads happen in one synchronous tick, so the view
 * is always self-consistent — no cross-read race, no retry loop.
 *
 * A session without a live in-memory view (e.g. restored but not yet attached)
 * degrades honestly instead of paying for a cold-log read the panel never
 * asked for.
 */
function readLogFacts(
  services: HostServices,
  sessionId: string,
  degraded: string[],
): { loads: ReturnType<typeof collectLoadRecords>; shadowed: Set<number>; pruned: Set<number> } {
  const empty = { loads: [], shadowed: new Set<number>(), pruned: new Set<number>() };
  try {
    const session = services.get('agents')?.get(sessionId)?.session;
    const nodes = session?.surface?.nodes;
    if (session === undefined || typeof session.snapshotEvents !== 'function' || !Array.isArray(nodes)) {
      degraded.push('live session view unavailable: load states cannot be determined');
      return empty;
    }
    // snapshotEvents must stay BOUND to the session: the real Session's
    // signature is snapshotEvents(fromSeq = 0, toSeqExclusive = this.seq),
    // so a detached call crashes on `this.seq`.
    const events = session.snapshotEvents();
    // A wrong shape must surface as degraded, never read as "no loads".
    if (!Array.isArray(events)) {
      degraded.push('snapshotEvents() returned an unexpected shape; cannot read skill loads');
      return empty;
    }
    const surfaceSeqs = new Set<number>();
    for (const seq of nodes) if (typeof seq === 'number') surfaceSeqs.add(seq);
    const loads = collectLoadRecords(events as readonly RawEvent[]);
    const resultSeqs = indexToolResultSeqs(events);
    return {
      loads,
      shadowed: shadowedLoadSeqs(loads, resultSeqs, surfaceSeqs),
      pruned: prunedLoadSeqs(loads, resultSeqs, surfaceSeqs, events),
    };
  } catch (error) {
    degraded.push(`event read failed: ${redactDiagnostic(error instanceof Error ? error.message : String(error))}`);
    return empty;
  }
}

export function readMcp(
  services: HostServices,
  degraded: string[],
  disabledServers: ReadonlySet<string>,
  disabledTools: ReadonlySet<string>,
  agent?: AgentLike,
  presetName?: string,
  presetPath?: string,
  maskedServerNames?: ReadonlyMap<string, readonly string[]>,
): McpServerEntry[] {
  const tools = services.get('tools');
  if (tools === undefined) {
    degraded.push('tools service unavailable');
    return [];
  }
  try {
    const names: string[] = [];
    const descriptions = new Map<string, string>();
    const add = (name: string, description?: string): void => {
      if (!name.startsWith('mcp__') || names.includes(name)) return;
      names.push(name);
      if (description !== undefined && description !== '') descriptions.set(name, description);
    };
    const collect = (inventory: ReadonlyMap<string, ToolSummary>): void => {
      for (const row of inventory.values()) {
        add(row.name, row.description);
      }
    };
    const globalNames = visibleToolInventory(tools);
    const sessionNames = agent === undefined ? undefined : visibleToolInventory(tools, agent);
    const liveNames = new Set<string>([...globalNames.keys(), ...(sessionNames?.keys() ?? [])]);
    collect(globalNames);
    if (sessionNames !== undefined) collect(sessionNames);
    // A masked preset contribution disappears even from scoped visibility;
    // retain its switch so the panel can still turn it back on.
    for (const name of disabledTools) add(name);
    for (const roster of maskedServerNames?.values() ?? []) {
      for (const name of roster) add(name);
    }
    // The session's own view is the reachability truth: a name absent from it
    // is not callable by the model right now, whoever masked it (this panel's
    // switch, or another plugin's session-scoped restrict — e.g. a lazy-load
    // manager). The list still shows the name (merged from the global view so
    // a masked row can be re-enabled), but it must not read as "on".
    const reachable = (name: string): boolean => sessionNames === undefined || sessionNames.has(name);
    const configuredServers = readConfiguredMcpServers(services);
    const groups: McpServerEntry[] = groupMcpTools(names).map((group) => {
      const enabled = !disabledServers.has(group.server);
      const entries: McpToolEntry[] = group.tools.map((tool) => {
        const name = `mcp__${group.server}__${tool}`;
        const description = descriptions.get(name);
        return {
          name,
          label: tool,
          ...(description === undefined ? {} : { description }),
          enabled: enabled && !disabledTools.has(name) && reachable(name),
        };
      });
      const allGlobal = group.tools.every((tool) => globalNames.has(`mcp__${group.server}__${tool}`));
      const source = allGlobal ? 'host' : (presetName ?? 'preset');
      const rawPath = allGlobal ? dshHome() : presetPath;
      return { server: group.server, tools: entries, enabled, ...(configuredServers.has(group.server) ? { reconnectable: true } : {}), source, ...(rawPath === undefined ? {} : { path: displayPath(rawPath) }) };
    });
    // A declared server that currently registers no tools would vanish with
    // every mask the session holds for it. The row stays: marked "no tools
    // registered" (a proven fact — NOT a claim the service is down, which the
    // panel cannot observe), listing exactly the names this session already
    // stores off (the server mask's recorded roster first, then per-tool names).
    const hostPath = dshHome();
    for (const server of configuredServers) {
      const existingIndex = groups.findIndex((group) => group.server === server);
      const existing = existingIndex === -1 ? undefined : groups[existingIndex];
      // A declared server with stored masks but no live tool is offline: its
      // retained switch names must not make the row look connected.
      if (existing !== undefined && existing.tools.some((tool) => liveNames.has(tool.name))) continue;
      const prefix = `mcp__${server}__`;
      const roster = maskedServerNames?.get(server) ?? [...disabledTools].filter((name) => name.startsWith(prefix)).sort();
      const unavailable = {
        server,
        tools: roster.map((name) => ({ name, label: name.slice(prefix.length), enabled: false })),
        enabled: false,
        unavailable: true,
        reconnectable: true,
        source: 'host' as const,
        ...(hostPath === undefined ? {} : { path: displayPath(hostPath) }),
      };
      if (existingIndex === -1) groups.push(unavailable);
      else groups[existingIndex] = unavailable;
    }
    groups.sort((a, b) => a.server.localeCompare(b.server));
    return groups;
  } catch (error) {
    degraded.push(`tool read failed: ${redactDiagnostic(error instanceof Error ? error.message : String(error))}`);
    return [];
  }
}

export function readSystemTools(
  services: HostServices,
  degraded: string[],
  disabledTools: ReadonlySet<string>,
  agent?: AgentLike,
): ToolEntry[] {
  const tools = services.get('tools');
  if (tools === undefined) {
    // Each reader owns its diagnostic, while the combined payload emits it once.
    if (!degraded.includes('tools service unavailable')) degraded.push('tools service unavailable');
    return [];
  }
  try {
    // What the agent can actually call right now. A tool the preset denied is
    // absent here while still present globally, and the panel has to tell
    // those apart: the row stays listed, because the session may switch it
    // back on, but reporting it as enabled would claim the model can reach
    // something it cannot.
    const reachable = agent === undefined ? undefined : visibleToolInventory(tools, agent);
    const byName = new Map<string, ToolEntry>();
    const collect = (inventory: Iterable<ToolSummary>): void => {
      for (const schema of inventory) {
        if (schema.name.startsWith('mcp__') || byName.has(schema.name)) continue;
        const description = schema.description === '' ? undefined : schema.description;
        byName.set(schema.name, {
          name: schema.name,
          label: schema.name,
          ...(description === undefined ? {} : { description }),
          enabled:
            !disabledTools.has(schema.name) && (reachable === undefined || reachable.has(schema.name)),
          ...(schema.name === RESERVED_TOOL ? { reserved: true } : {}),
        });
      }
    };
    collect(visibleToolInventory(tools).values());
    if (reachable !== undefined) collect(reachable.values());
    collect([...disabledTools].map((name) => ({ name })));
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    degraded.push(`tool read failed: ${redactDiagnostic(error instanceof Error ? error.message : String(error))}`);
    return [];
  }
}

export interface CliExposureSources {
  readonly settingsAccess?: ToolkitSettingsAccess | undefined;
  readonly pluginCli?: PluginCliSource | undefined;
}

export async function buildPayload(
  services: HostServices,
  sessionId: string | null,
  capabilityState: SessionCapabilityState = EMPTY_STATE,
  blocked: Record<string, number> = {},
  cliSources: CliExposureSources = {},
): Promise<InspectorPayload> {
  const degraded: string[] = [];
  const disabledSkills = new Set(capabilityState.skills.keys());
  const disabledServers = new Set(capabilityState.mcpServers.keys());
  const disabledTools = new Set(capabilityState.mcpTools.keys());
  const disabledSystem = new Set(capabilityState.systemTools.keys());
  if (sessionId === null) {
    return {
      sessionId: null,
      skills: [],
      mcp: readMcp(services, degraded, disabledServers, disabledTools),
      systemTools: readSystemTools(services, degraded, disabledSystem),
      cli: [],
      blocked,
      ...(degraded.length > 0 ? { degraded } : {}),
    };
  }
  const agent = services.get('agents')?.get(sessionId);
  let presetId: string | undefined;
  let presetName: string | undefined;
  const presetPath: string | undefined = undefined;
  if (agent !== undefined) {
    presetId = services.get('agentPresets')?.composedPreset(agent.ctx);
    try {
      // DSH 0.4 roster rows carry no filesystem path; the preset's skill
      // roster is read through its scoped registry instead.
      const presets = await services.get('agentPresets')?.list();
      if (presetId !== undefined) {
        const preset = presets?.find((p) => p.id === presetId);
        presetName = preset?.name ?? presetId;
      }
    } catch {
      presetName = presetId;
    }
  }
  const available = await readAvailable(services, sessionId, degraded);
  const logFacts = readLogFacts(services, sessionId, degraded);
  const skills: SkillEntry[] = decideStates(available, logFacts.loads, logFacts.shadowed, disabledSkills, logFacts.pruned);
  return {
    sessionId,
    ...(presetId === undefined ? {} : { presetId }),
    skills,
    mcp: readMcp(
      services,
      degraded,
      disabledServers,
      disabledTools,
      agent,
      presetName,
      presetPath,
      new Map([...capabilityState.mcpServers].map(([server, mask]) => [server, mask.names])),
    ),
    systemTools: readSystemTools(services, degraded, disabledSystem, agent),
    cli: readCliExposure(cliSources.settingsAccess, cliSources.pluginCli, presetId, degraded),
    blocked,
    ...(degraded.length > 0 ? { degraded } : {}),
  };
}
