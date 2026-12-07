import { describe, expect, it } from 'vitest';
import { PANEL_CSS, TOK } from '../../src/client/styles.js';

describe('panel theme contract', () => {
  it('keeps every semantic color on a host token with a concrete fallback', () => {
    for (const value of Object.values(TOK)) {
      expect(value).toMatch(/^var\(--ds[^,\s]+,\s*[^\s)]+.*\)$/);
    }
  });

  // A fixed 480px popup is wider than a phone screen, which pushed the switch
  // column outside the viewport and made every toggle unreachable.
  it('caps the panel to the viewport and enlarges phone touch targets', () => {
    expect(PANEL_CSS).toContain('.ci-panel{width:min(480px,calc(100vw - 16px))');
    expect(PANEL_CSS).toContain('@media (max-width:520px){.ci-panel{width:calc(100vw - 12px)');
    expect(PANEL_CSS).toContain('.ci-switch-cell{min-width:44px;min-height:44px');
    expect(PANEL_CSS).toContain('.ci-switch-target{position:relative;overflow:visible}');
    expect(PANEL_CSS).toContain('.ci-switch-target::after{content:"";position:absolute;width:44px;height:44px;left:50%;top:50%;transform:translate(-50%,-50%)}');
    expect(PANEL_CSS).toContain('.ci-row-head{min-height:44px');
  });

  it('includes focus and reduced-motion selectors as a static stylesheet smoke check', () => {
    expect(PANEL_CSS).toContain('.ci-trigger:focus-visible');
    expect(PANEL_CSS).toContain('.ci-filter:focus-visible');
    expect(PANEL_CSS).toContain('[aria-expanded="true"]');
    expect(PANEL_CSS).toContain('prefers-reduced-motion: reduce');
  });
});
