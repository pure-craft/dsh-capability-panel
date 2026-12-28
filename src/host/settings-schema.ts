import z from '@deepseek-ai/schemastery';
import type Schema from '@deepseek-ai/schemastery';
import { decodeCliDocument } from '../cli-wire.js';
import type { ToolkitSettings } from './types.js';

const SessionOverrideSchema = z.object({
  skills: z.dict(z.boolean()).default({}),
  mcpServers: z.dict(z.boolean()).default({}),
  mcpTools: z.dict(z.boolean()).default({}),
  systemTools: z.dict(z.boolean()).default({}),
});

const CliDocumentSchema = z.object({
  entries: z.array(z.object({
    id: z.string().required(),
    name: z.string().required(),
    usage: z.string().required(),
    presetIds: z.array(z.string()).required(),
  })).default([]),
  revision: z.string().default('0'),
});

/**
 * This plugin's Config. Every field is volatile: the panel's settings edits
 * apply live through the Host's config editor without remounting the plugin.
 * The plugin owns its own settings UI, so apply() also turns off DSH's
 * auto-generated settings form for this entry.
 */
export const ToolkitSettingsSchema: Schema = z.object({
  cli: CliDocumentSchema.volatile(),
  insightsEntry: z.boolean().default(true).volatile(),
  presets: z.dict(z.array(z.string())).default({}).volatile(),
  presetSkills: z.dict(z.array(z.string())).default({}).volatile(),
  sessions: z.dict(SessionOverrideSchema).default({}).volatile(),
});

/** Fill in the schema defaults, so no reader has to guard five maps. */
export function normalizeToolkitSettings(value: unknown): ToolkitSettings {
  const section = (value ?? {}) as Partial<ToolkitSettings>;
  const presets = section.presets ?? {};
  const presetSkills = section.presetSkills ?? {};
  const sessions = section.sessions ?? {};
  const insightsEntry = section.insightsEntry;
  // Validate stored documents, including older notes that are still readable
  // but may only be carried forward unchanged by registry writes.
  let cli: ToolkitSettings['cli'];
  if (section.cli !== undefined) {
    try {
      const candidate = decodeCliDocument(section.cli, { allowLegacyUsage: true });
      if (candidate.revision !== '0' || candidate.entries.length > 0) cli = candidate;
    } catch { /* Invalid config. */ }
  }
  return {
    presets,
    presetSkills,
    sessions,
    ...(typeof insightsEntry === 'boolean' ? { insightsEntry } : {}),
    ...(cli === undefined ? {} : { cli }),
  };
}