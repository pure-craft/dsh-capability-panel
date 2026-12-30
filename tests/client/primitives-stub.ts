import * as React from 'react';

/**
 * Node-safe stand-ins for the DSH exported UI primitives. The real client
 * module registers itself on the browser module loader and pulls CSS modules,
 * so Vitest aliases the `/client` subpath to these minimal semantic components.
 * They keep the exported contracts (roles, labels, disabled/checked state,
 * card/chip controls) that DOM tests assert, without duplicating host styling.
 */
export function Switch(props: {
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}): React.ReactElement {
  return React.createElement('button', {
    type: 'button',
    role: 'switch',
    'aria-checked': props.checked ?? false,
    'aria-label': props.label,
    disabled: props.disabled ?? false,
    ...(props.className === undefined ? {} : { className: props.className }),
    onClick: () => { if (props.disabled !== true) props.onChange?.(!(props.checked ?? false)); },
  });
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement> & {
  icon?: React.ReactNode;
  className?: string;
}): React.ReactElement {
  const { icon, className, ...rest } = props;
  return React.createElement('span', { className },
    icon ?? null,
    React.createElement('input', rest));
}

export function Pill(props: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  className?: string;
}): React.ReactElement {
  const { active, className, children, ...rest } = props;
  return React.createElement('button', {
    type: 'button',
    className,
    ...(active ? { 'data-active': 'true' } : {}),
    ...rest,
  }, children);
}

export function SegmentedTabs<T extends string>(props: {
  items: readonly { value: T; label: React.ReactNode; id?: string; panelId?: string }[];
  value: T;
  label?: string;
  onChange?: (value: T) => void;
  size?: string;
  className?: string;
}): React.ReactElement {
  return React.createElement('div', { role: 'tablist', 'aria-label': props.label, className: props.className },
    props.items.map((item) => React.createElement('button', {
      key: item.value,
      type: 'button',
      role: 'tab',
      ...(item.id === undefined ? {} : { id: item.id }),
      ...(item.panelId === undefined ? {} : { 'aria-controls': item.panelId }),
      'aria-selected': item.value === props.value,
      tabIndex: item.value === props.value ? 0 : -1,
      onClick: () => { props.onChange?.(item.value); },
    }, item.label)));
}

export function Menu(props: {
  open: boolean;
  anchor: React.ReactNode;
  items?: readonly { id: string; label: React.ReactNode }[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  onClose?: () => void;
  align?: string;
  side?: string;
  autoFocus?: boolean;
  className?: string;
  listClassName?: string;
}): React.ReactElement {
  return React.createElement('span', { className: props.className },
    props.anchor,
    props.open
      ? React.createElement('div', { role: 'menu', className: props.listClassName },
        (props.items ?? []).map((item) => React.createElement('button', {
          key: item.id,
          type: 'button',
          role: 'menuitem',
          'aria-checked': item.id === props.selectedId,
          onClick: () => { props.onSelect?.(item.id); },
        }, item.label)))
      : null);
}

export function Tooltip(props: { children?: React.ReactNode; label?: string; side?: string; delayMs?: number; disabled?: boolean }): React.ReactElement {
  return React.createElement(React.Fragment, null, props.children);
}
