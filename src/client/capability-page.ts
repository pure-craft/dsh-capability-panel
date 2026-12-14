import * as React from 'react';
import { Tabs } from '@base-ui/react/tabs';
import { InsightsSection } from './insights.js';
import { PresetToolSection } from './preset-section.js';
import type { PresetToolSectionProps } from './preset-section.js';

/** Preset configuration is the primary view; usage data loads on demand. */
export function CapabilityPage(props: PresetToolSectionProps): React.ReactElement {
  const h = React.createElement;
  React.useSyncExternalStore(props.subscribeLocale, props.getLocaleSnapshot, props.getLocaleSnapshot);
  const [visitedUsage, setVisitedUsage] = React.useState(false);
  return h('section', { className: 'ci-capability-page', 'aria-labelledby': 'ci-capability-title' },
    h('h1', { className: 'ci-settings-title', id: 'ci-capability-title' }, props.t('preset.title')),
    h(Tabs.Root, { defaultValue: 'configuration', onValueChange: (value: unknown) => { if (value === 'usage') setVisitedUsage(true); } },
      h(Tabs.List, { className: 'ci-tabs ci-capability-tabs', 'aria-labelledby': 'ci-capability-title' },
        h(Tabs.Tab, { value: 'configuration', className: 'ci-tab' }, props.t('page.configuration')),
        h(Tabs.Tab, { value: 'usage', className: 'ci-tab' }, props.t('page.statistics'))),
      h(Tabs.Panel, { value: 'configuration', keepMounted: true, className: 'ci-capability-content' },
        h(PresetToolSection, { ...props, embedded: true })),
      h(Tabs.Panel, { value: 'usage', keepMounted: true, className: 'ci-capability-content' },
        visitedUsage ? h(InsightsSection, { ...props, initialScope: 'global' }) : null)),
  );
}
