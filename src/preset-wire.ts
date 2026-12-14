/**
 * Runtime guards for the preset payload contract, shared so the client parser
 * and the composition tests exercise the exact same code. A rejected payload
 * must read as an error in the panel, not as an empty preset list -- the
 * host/client version skew that produces one (client hot-reloads, host needs
 * a restart) is exactly when shapes diverge.
 */
import type {
  PresetMcpServer,
  PresetSkillRow,
  PresetToolEntry,
  PresetToolPayload,
  PresetToolRow,
} from './preset-contract.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function parseTools(raw: readonly unknown[]): PresetToolRow[] | null {
  const tools: PresetToolRow[] = [];
  for (const rawTool of raw) {
    if (!isRecord(rawTool)) return null;
    const { name, label, description, enabled, reserved } = rawTool;
    if (typeof name !== 'string' || typeof label !== 'string' || typeof enabled !== 'boolean') return null;
    if (description !== undefined && typeof description !== 'string') return null;
    if (reserved !== undefined && typeof reserved !== 'boolean') return null;
    tools.push({
      name,
      label,
      ...(description === undefined ? {} : { description }),
      enabled,
      ...(reserved === undefined ? {} : { reserved }),
    });
  }
  return tools;
}

function parseSkills(raw: readonly unknown[]): PresetSkillRow[] | null {
  const skills: PresetSkillRow[] = [];
  for (const rawSkill of raw) {
    if (!isRecord(rawSkill)) return null;
    const { name, description, enabled, project, source, path, group } = rawSkill;
    if (typeof name !== 'string' || typeof enabled !== 'boolean') return null;
    if (description !== undefined && typeof description !== 'string') return null;
    if (project !== undefined && typeof project !== 'boolean') return null;
    if (source !== undefined && typeof source !== 'string') return null;
    if (path !== undefined && typeof path !== 'string') return null;
    if (group !== undefined && typeof group !== 'string') return null;
    skills.push({
      name,
      ...(description === undefined ? {} : { description }),
      enabled,
      ...(project === undefined ? {} : { project }),
      ...(source === undefined ? {} : { source }),
      ...(path === undefined ? {} : { path }),
      ...(group === undefined ? {} : { group }),
    });
  }
  return skills;
}

/** Parse one payload, returning null for anything that is not the contract. */
export function parsePresetToolPayload(value: unknown): PresetToolPayload | null {
  if (!isRecord(value)) return null;
  const { presets: rawPresets, writable } = value;
  if (!Array.isArray(rawPresets) || typeof writable !== 'boolean') return null;
  const presets: PresetToolEntry[] = [];
  for (const raw of rawPresets) {
    if (!isRecord(raw)) return null;
    const { id, name, unnamed, description, broken, trust, skills: rawSkills, mcp: rawMcp, systemTools: rawSystem } = raw;
    if (typeof id !== 'string' || typeof name !== 'string') return null;
    // Optional since dsh 0.1.7 dropped it from the roster; when present it is
    // still a closed enum — an unexpected value means a different payload.
    if (trust !== undefined && trust !== 'system' && trust !== 'user') return null;
    if (!Array.isArray(rawMcp) || !Array.isArray(rawSystem) || !Array.isArray(rawSkills)) return null;
    if (description !== undefined && typeof description !== 'string') return null;
    if (broken !== undefined && typeof broken !== 'string') return null;
    const systemTools = parseTools(rawSystem);
    if (systemTools === null) return null;
    const skills = parseSkills(rawSkills);
    if (skills === null) return null;
    const mcp: PresetMcpServer[] = [];
    for (const rawServer of rawMcp) {
      if (!isRecord(rawServer)) return null;
      const { server, tools: rawTools, enabled, source, path, unavailable, reconnectable } = rawServer;
      if (typeof server !== 'string' || typeof enabled !== 'boolean' || !Array.isArray(rawTools)) return null;
      if (source !== undefined && typeof source !== 'string') return null;
      if (path !== undefined && typeof path !== 'string') return null;
      if (unavailable !== undefined && typeof unavailable !== 'boolean') return null;
      if (reconnectable !== undefined && typeof reconnectable !== 'boolean') return null;
      const tools = parseTools(rawTools);
      if (tools === null) return null;
      mcp.push({
        server,
        tools,
        enabled,
        ...(source === undefined ? {} : { source }),
        ...(path === undefined ? {} : { path }),
        ...(unavailable === undefined ? {} : { unavailable }),
        ...(reconnectable === undefined ? {} : { reconnectable }),
      });
    }
    presets.push({
      id,
      name,
      ...(typeof unnamed === 'boolean' ? { unnamed } : {}),
      ...(description === undefined ? {} : { description }),
      ...(broken === undefined ? {} : { broken }),
      ...(trust === undefined ? {} : { trust }),
      skills,
      mcp,
      systemTools,
    });
  }
  return { presets, writable };
}
