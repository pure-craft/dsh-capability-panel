import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@deepseek-ai/dsh-client-ui-primitives', async () => ({
  ...(await import('./primitives-stub.js')).primitivesStub,
  Tooltip: () => null,
  Menu: () => null,
  Switch: () => null,
}));
vi.mock('@deepseek-ai/dsh-client-store', () => ({
  createSnapshotStore: (initial: unknown) => ({ getSnapshot: () => initial, subscribe: () => () => {}, set: vi.fn() }),
}));

import { apply } from '../../src/client/index.js';
import { CapabilityPage } from '../../src/client/capability-page.js';
import { IconSliders } from '../../src/client/icons.js';
import { zh } from '../../src/client/locale.js';

// Execute the real activation and slot callbacks. The fake records only the
// host registration boundary; it does not recreate navigation or rendering.
function activate() {
  const registrations: { spec: Record<string, unknown>; component: unknown }[] = [];
  const ctx: Parameters<typeof apply>[0] = {
    slots: {
      inject: (_name, callback) => { callback(); },
      register: (spec, component) => { registrations.push({ spec, component }); return () => {}; },
    },
    on: () => {},
    effect: () => {},
    get: () => undefined,
    locale: {
      register: () => () => {},
      bind: () => (key: string) => zh[key] ?? key,
      subscribe: () => () => {},
      getSnapshot: () => ({ active: 'zh-CN', revision: 0 }),
    },
  };
  apply(ctx);
  return registrations;
}

describe('capability panel navigation registration', () => {
  it('registers a sidebar entry with the matching global main panel', () => {
    const registrations = activate();
    const entry = registrations.find(({ spec }) => spec.name === 'sidebar.panellist' && spec.id === 'capability-panel-insights');
    expect(entry?.spec).toMatchObject({ order: 21 });
    expect((entry?.spec.label as () => string)()).toBe('能力面板');
    const icon = (entry?.component as (props: { size: number }) => React.ReactElement)({ size: 19 });
    expect(icon.type).toBe(IconSliders);
    expect(icon.props).toMatchObject({ size: 19 });

    const main = registrations.find(({ spec }) => spec.name === 'main' && spec.key === entry?.spec.id);
    expect(main).toBeDefined();
    const root = (main?.component as () => React.ReactElement)();
    expect(root.type).toBe(CapabilityPage);
    expect(root.props).not.toHaveProperty('sessionId');
  });

  it('does not register a duplicate settings page', () => {
    const settings = activate().filter(({ spec }) => spec.name === 'settings.section');
    expect(settings.map(({ spec }) => spec.id)).not.toContain('capability-panel');
    expect(settings.map(({ spec }) => spec.id)).not.toContain('capability-panel-insights');
  });

  it('defaults to configuration and defers statistics until its top-level tab is opened', () => {
    const props = {
      t: (key: string) => zh[key] ?? key,
      subscribeLocale: () => () => {},
      getLocaleSnapshot: () => ({ active: 'zh-CN', revision: 0 }),
    };
    const markup = renderToStaticMarkup(React.createElement(CapabilityPage, props));
    expect(markup).not.toContain('在会话面板显示使用统计入口');
    expect(markup).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>配置<\/button>/);
    expect(markup).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*>数据统计<\/button>/);
    expect(markup).toContain('ci-preset-section');
    expect(markup).not.toContain('补录历史会话');
  });
});
