import type { PresetToolEntry } from '../preset-contract.js';
import type { Translate } from './locale.js';

const modes = new Map([
  ['standard', 'Standard'], ['chat', 'Chat'], ['ptc', 'Ptc'],
  ['minimal', 'Minimal'], ['cordis', 'Cordis'],
]);

/** Match how DSH distinguishes built-ins from declarations that provide their own copy. */
export function presetDisplay(preset: Pick<PresetToolEntry, 'id' | 'name' | 'unnamed' | 'description'>, t: Translate): { name: string; description?: string } {
  const mode = preset.unnamed === true ? modes.get(preset.id) : undefined;
  if (mode !== undefined) return { name: t(`preset${mode}Name`), description: t(`preset${mode}Description`) };
  return { name: preset.name, ...(preset.description === undefined ? {} : { description: preset.description }) };
}
