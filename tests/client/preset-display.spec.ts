import { describe, expect, it } from 'vitest';
import { en, zh } from '../../src/client/locale.js';
import { presetDisplay } from '../../src/client/preset-display.js';

describe('preset picker display', () => {
  it.each([
    ['standard', '标准模式'], ['chat', '聊天模式'], ['ptc', 'PTC 模式'],
    ['minimal', '极简模式'], ['cordis', '创造模式'],
  ])('uses localized name and description for the unnamed %s preset', (id, name) => {
    const text = presetDisplay({ id, name: id, unnamed: true }, (key) => zh[key]!);
    expect(text.name).toBe(name);
    expect(text.description).toMatch(/[。]/);
  });

  it('preserves custom metadata, even when the id belongs to a built-in', () => {
    expect(presetDisplay({ id: 'standard', name: 'My Standard', description: 'Local copy' }, (key) => en[key]!))
      .toEqual({ name: 'My Standard', description: 'Local copy' });
    expect(presetDisplay({ id: 'custom', name: 'custom', unnamed: true }, (key) => en[key]!)).toEqual({ name: 'custom' });
  });
});
