/**
 * The panel's own SVG icon set. No runtime import of a Harness Client UI
 * package is allowed for a third-party plugin, so every glyph the panel uses
 * is a small local component that follows `currentColor` and size props.
 */
import * as React from 'react';

export interface IconProps {
  size?: number;
  className?: string;
}

export type IconComponent = React.ComponentType<IconProps>;

function makeIcon(name: string, shapes: readonly React.ReactNode[]): IconComponent {
  const Icon = ({ size = 16, className }: IconProps): React.ReactElement =>
    React.createElement(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className,
        'aria-hidden': true,
        'data-icon': name,
      },
      ...shapes,
    );
  Icon.displayName = name;
  return Icon;
}

const line = (key: string, x1: number, y1: number, x2: number, y2: number): React.ReactNode =>
  React.createElement('line', { key, x1, y1, x2, y2 });
const path = (key: string, d: string): React.ReactNode => React.createElement('path', { key, d });
const circle = (key: string, cx: number, cy: number, r: number): React.ReactNode =>
  React.createElement('circle', { key, cx, cy, r });
const rect = (key: string, x: number, y: number, width: number, height: number, rx = 1.5): React.ReactNode =>
  React.createElement('rect', { key, x, y, width, height, rx });

export const IconChevronDown = makeIcon('IconChevronDown', [path('p', 'M4 6l4 4 4-4')]);
export const IconChevronUp = makeIcon('IconChevronUp', [path('p', 'M4 10l4-4 4 4')]);
export const IconCordisPlugin = makeIcon('IconCordisPlugin', [
  path('p', 'M6 2.5h4v2a1.5 1.5 0 1 1 0 3v2h-2a1.5 1.5 0 1 0-3 0h-2v-4h2a1.5 1.5 0 1 0 0-3h1z'),
]);
export const IconFolderClose = makeIcon('IconFolderClose', [
  path('p', 'M2 4.5A1.5 1.5 0 0 1 3.5 3h2.2l1.3 1.5h5.5A1.5 1.5 0 0 1 14 6v5.5A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5v-7z'),
]);
export const IconPanelLeft = makeIcon('IconPanelLeft', [
  rect('r', 2, 3, 12, 10, 2),
  line('l', 6, 3, 6, 13),
]);
export const IconPlus = makeIcon('IconPlus', [line('h', 3, 8, 13, 8), line('v', 8, 3, 8, 13)]);
export const IconRefresh = makeIcon('IconRefresh', [
  path('p', 'M13 8a5 5 0 1 1-1.5-3.55'),
  path('a', 'M13 3v3h-3'),
]);
export const IconSearch = makeIcon('IconSearch', [circle('c', 7, 7, 4), line('l', 10, 10, 13.5, 13.5)]);
export const IconSettings = makeIcon('IconSettings', [
  circle('c', 8, 8, 2),
  path('p', 'M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2'),
]);
export const IconSkill = makeIcon('IconSkill', [
  path('p', 'M8 2l1.8 4.2L14 8l-4.2 1.8L8 14l-1.8-4.2L2 8l4.2-1.8L8 2z'),
]);
export const IconSliders = makeIcon('IconSliders', [
  line('l1', 2, 4, 14, 4),
  line('l2', 2, 8, 14, 8),
  line('l3', 2, 12, 14, 12),
  circle('k1', 5, 4, 1.5),
  circle('k2', 10.5, 8, 1.5),
  circle('k3', 6.5, 12, 1.5),
]);
export const IconSparkle = makeIcon('IconSparkle', [
  path('p', 'M8 2.5l1.1 3.9L13 8l-3.9 1.6L8 13.5l-1.1-3.9L3 8l3.9-1.6L8 2.5z'),
]);
export const IconTerminal = makeIcon('IconTerminal', [
  path('p', 'M3 4.5L7 8l-4 3.5'),
  line('l', 8, 11.5, 13, 11.5),
]);
export const IconTriangleRight = makeIcon('IconTriangleRight', [
  path('p', 'M5.5 3.5L12 8l-6.5 4.5v-9z'),
]);
export const IconAgentPreset = makeIcon('IconAgentPreset', [
  rect('r', 2, 2.5, 12, 11, 2.5),
  circle('c', 8, 6.5, 1.5),
  path('p', 'M5.2 11.5c.6-1.3 1.6-2 2.8-2s2.2.7 2.8 2'),
]);