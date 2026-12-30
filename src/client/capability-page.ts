import * as React from 'react';
import { SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client';
import { InsightsSection } from './insights.js';
import { PresetToolSection } from './preset-section.js';
import { selectPreset } from './preset-store.js';
import type { PresetToolSectionProps } from './preset-section.js';

type PageTab = 'configuration' | 'usage';

/** Preset configuration is the primary view; usage data loads on demand. */
export function CapabilityPage(props: PresetToolSectionProps): React.ReactElement {
  const h = React.createElement;
  React.useSyncExternalStore(props.subscribeLocale, props.getLocaleSnapshot, props.getLocaleSnapshot);
  const [tab, setTab] = React.useState<PageTab>('configuration');
  const [visitedUsage, setVisitedUsage] = React.useState(false);
  const tabs = [
    { value: 'configuration' as const, label: props.t('page.configuration'), id: 'ci-capability-tab-configuration', panelId: 'ci-capability-panel-configuration' },
    { value: 'usage' as const, label: props.t('page.statistics'), id: 'ci-capability-tab-usage', panelId: 'ci-capability-panel-usage' },
  ] as const;
  return h('section', { className: 'ci-capability-page', 'aria-labelledby': 'ci-capability-title' },
    h('h1', { className: 'ci-settings-title', id: 'ci-capability-title' }, props.t('preset.title')),
    h('div', { className: 'ci-capability-tabs' },
      h(SegmentedTabs<PageTab>, {
        items: tabs,
        value: tab,
        label: props.t('preset.title'),
        size: 'sm',
        onChange: (value: PageTab) => {
          setTab(value);
          if (value === 'usage') setVisitedUsage(true);
        },
      })),
    h('div', {
      role: 'tabpanel',
      id: tabs[0].panelId,
      'aria-labelledby': tabs[0].id,
      className: 'ci-capability-content',
      hidden: tab !== 'configuration',
    }, h(PresetToolSection, { ...props, embedded: true })),
    h('div', {
      role: 'tabpanel',
      id: tabs[1].panelId,
      'aria-labelledby': tabs[1].id,
      className: 'ci-capability-content',
      hidden: tab !== 'usage',
    }, visitedUsage ? h(InsightsSection, {
      ...props, initialScope: 'global',
      onOpenConfiguration: (presetId: string) => { selectPreset(presetId); setTab('configuration'); },
    }) : null),
  );
}
