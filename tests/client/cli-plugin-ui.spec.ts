import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PluginCliProvided } from '../../src/client/cli-section.js';
import type { Translate } from '../../src/client/locale.js';

const copy: Record<string, string> = {
  'cli.pluginProvidedTitle': 'Provided by plugins',
  'cli.pluginProvidedIntro': 'Read-only plugin CLIs.',
  'cli.pluginProvidedTag': 'Plugin',
  'cli.pluginOverridden': 'Local entry wins',
  'cli.pluginPresetAll': 'All presets',
};
const t: Translate = (key, params) => key === 'cli.pluginPresetList'
  ? `Presets: ${typeof params?.presets === 'string' ? params.presets : ''}`
  : copy[key] ?? key;

describe('plugin-provided CLI section', () => {
  it('renders command, source, preset scope and escaped usage without edit controls', () => {
    const markup = renderToStaticMarkup(React.createElement(PluginCliProvided, {
      entries: [
        { packageName: '@acme/dsh-jira', name: 'jira-cli', usage: 'Query <Jira> & inspect', presetIds: ['dev', 'ops'] },
        { packageName: '@acme/dsh-plain', name: 'plain-cli', usage: 'Plain usage' },
      ],
      localNames: new Set(['jira-cli']),
      t,
    }));
    expect(markup).toContain('Provided by plugins');
    expect(markup).toContain('Read-only plugin CLIs.');
    expect(markup).toContain('@acme/dsh-jira');
    expect(markup).toContain('Query &lt;Jira&gt; &amp; inspect');
    expect(markup).toContain('Presets: dev, ops');
    expect(markup).toContain('All presets');
    expect(markup).toContain('Local entry wins');
    expect(markup).toContain('class="ci-cli-usage" tabindex="0"');
    expect(markup).not.toContain('<button');
    expect(markup).not.toContain('<input');
    expect(markup).not.toContain('<textarea');
  });

  it('renders nothing when no plugin entries remain', () => {
    expect(renderToStaticMarkup(React.createElement(PluginCliProvided, { entries: [], localNames: new Set<string>(), t }))).toBe('');
  });
});
