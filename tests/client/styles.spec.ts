import { describe, expect, it } from 'vitest';
import { PANEL_CSS, TOK } from '../../src/client/styles.js';
import { INSIGHTS_CSS } from '../../src/client/insights-styles.js';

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

describe('standalone settings layout', () => {
  it('expands the page independently of the embedded section and adapts to local width', () => {
    expect(INSIGHTS_CSS).toContain('.ci-capability-page>*{width:100%;max-width:1440px');
    expect(PANEL_CSS).toContain('.ci-cap-cards,.ci-cli-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);align-items:start');
    expect(PANEL_CSS).toContain('@container ci-preset (width>=560px){.ci-cap-cards{grid-template-columns:repeat(2,minmax(0,1fr))}');
    expect(PANEL_CSS).toContain('@container ci-preset (width>=900px){.ci-cap-cards{grid-template-columns:repeat(3,minmax(0,1fr))}');
    expect(PANEL_CSS).toContain('.ci-cap-cards>.ci-source-divider{grid-column:1/-1}');
  });

  it('sizes CLI cards on the results pane and lets the category filter wrap', () => {
    expect(PANEL_CSS).toContain('.ci-cli-results{container:ci-cli-results/inline-size}');
    expect(PANEL_CSS).toContain('@container ci-cli-results (width>=560px){.ci-cli-list{grid-template-columns:repeat(2,minmax(0,1fr))}}');
    expect(PANEL_CSS).toContain('@container ci-cli-results (width>=900px){.ci-cli-list{grid-template-columns:repeat(3,minmax(0,1fr))}}');
    expect(PANEL_CSS).toContain('.ci-category-filter{display:flex;align-items:center;flex-wrap:wrap');
    expect(PANEL_CSS).toContain('.ci-preset-toolbar>.ci-search{flex:0 1 320px');
    expect(PANEL_CSS).toContain('.ci-preset-toolbar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:flex-start');
    expect(PANEL_CSS).toContain('@container ci-preset (width<680px){.ci-preset-toolbar>.ci-search{flex:1 1 100%}}');
    expect(PANEL_CSS).toContain('.ci-category-filter button[aria-pressed=true]');
  });
});
