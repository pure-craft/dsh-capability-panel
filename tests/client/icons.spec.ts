import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as icons from '../../src/client/icons.js';

const iconNames = Object.keys(icons).filter((key) => key.startsWith('Icon') && key !== 'IconProps');

describe('local SVG icons', () => {
  it('exports the panel glyph set as local components', () => {
    expect(iconNames).toEqual(expect.arrayContaining([
      'IconAgentPreset',
      'IconChevronDown',
      'IconChevronUp',
      'IconCordisPlugin',
      'IconFolderClose',
      'IconPanelLeft',
      'IconPlus',
      'IconRefresh',
      'IconSearch',
      'IconSettings',
      'IconSkill',
      'IconSliders',
      'IconSparkle',
      'IconTerminal',
      'IconTriangleRight',
    ]));
  });

  it('renders every icon as decorative currentColor SVG with a default size', () => {
    for (const name of iconNames) {
      const Icon = (icons as unknown as Record<string, icons.IconComponent>)[name]!;
      const markup = renderToStaticMarkup(React.createElement(Icon));
      expect(markup).toContain('<svg');
      expect(markup).toContain('width="16"');
      expect(markup).toContain('height="16"');
      expect(markup).toContain('aria-hidden="true"');
      expect(markup).toContain('stroke="currentColor"');
      expect(Icon.displayName).toBe(name);
    }
  });

  it('passes explicit size and className through', () => {
    const markup = renderToStaticMarkup(React.createElement(icons.IconSearch, { size: 14, className: 'ci-glyph' }));
    expect(markup).toContain('width="14"');
    expect(markup).toContain('height="14"');
    expect(markup).toContain('class="ci-glyph"');
    expect(markup).toContain('data-icon="IconSearch"');
  });
});