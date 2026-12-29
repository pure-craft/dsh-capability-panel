import { describe, expect, it } from 'vitest';

import { IconCordisPlugin, IconSkill, IconSparkle, IconTerminal } from '../../src/client/icons.js';
import { cliRowIcon, serverRowIcon, skillRowIcon, toolRowIcon } from '../../src/client/row-icon.js';

/**
 * A row's leading mark is a host icon, and which host icon it is cannot be read
 * off the rendered element (React elements are opaque). So each case asserts the
 * resolved COMPONENT identity, which is the thing that actually changed on
 * screen — e.g. an MCP server row must not silently go back to the trigger's
 * context-injection glyph.
 */
function iconOf(element: { readonly type: unknown }): unknown {
  return element.type;
}

describe('row icons', () => {
  // Each kind of row wears the glyph the host's own surface for that kind uses:
  // dsh-client-ui-skill's SkillRow for a skill, dsh-client-ui-cordis for a loaded
  // extension, and the host's `others` fallback for a tool.
  it('leads every kind of row with its host glyph', () => {
    expect(iconOf(skillRowIcon())).toBe(IconSkill);
    expect(iconOf(serverRowIcon())).toBe(IconCordisPlugin);
    expect(iconOf(toolRowIcon())).toBe(IconSparkle);
    expect(iconOf(cliRowIcon())).toBe(IconTerminal);
  });

  it('renders every glyph at the host rows\u2019 14px', () => {
    for (const element of [skillRowIcon(), serverRowIcon(), toolRowIcon(), cliRowIcon()]) {
      expect((element.props as { size?: number }).size).toBe(14);
    }
  });
});