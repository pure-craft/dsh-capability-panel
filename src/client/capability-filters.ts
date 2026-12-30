import * as React from 'react';
import { Input, Menu, Pill } from '@deepseek-ai/dsh-client-ui-primitives/client';
import { IconSearch } from './icons.js';

/**
 * Owner-controlled preset menu backed by the DSH exported Menu primitive.
 * Filtering and selection stay with the caller; the primitive owns the popup,
 * keyboard walk, outside dismissal and focus return.
 */
export function FilterPicker({ open, onOpenChange, anchor, items, selectedId, onSelect, listClassName }: {
  open: boolean; onOpenChange: (open: boolean) => void; anchor: React.ReactElement;
  items: { id: string; label: React.ReactNode }[]; selectedId?: string; onSelect: (id: string) => void;
  listClassName?: string;
}): React.ReactElement {
  return React.createElement(Menu, {
    open,
    anchor,
    items: items.map(({ id, label }) => ({ id, label })),
    ...(selectedId === undefined ? {} : { selectedId }),
    onSelect: (id: string) => {
      onSelect(id);
      onOpenChange(false);
    },
    onClose: () => { onOpenChange(false); },
    align: 'start',
    side: 'bottom',
    autoFocus: true,
    className: 'ci-menu-anchor',
    ...(listClassName === undefined ? {} : { listClassName }),
  });
}

export function CategoryFilter<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly { id: T; label: string; count?: number }[]; onChange: (value: T) => void;
}): React.ReactElement {
  return React.createElement('div', { className: 'ci-category-filter', role: 'group', 'aria-label': label },
    ...options.map(({ id, label, count }) => React.createElement(
      Pill,
      {
        key: id,
        active: value === id,
        'aria-pressed': value === id,
        className: 'ci-category-pill',
        onClick: () => { onChange(id); },
      },
      label,
      count === undefined ? null : React.createElement('span', { className: 'ci-category-count' }, count),
    )));
}

export function CapabilitySearch({ label, placeholder, name, value, onChange }: {
  label: string; placeholder: string; name: string; value: string; onChange: (value: string) => void;
}): React.ReactElement {
  return React.createElement('div', { className: 'ci-search' },
    React.createElement(Input, {
      icon: React.createElement(IconSearch, { size: 14 }),
      className: 'ci-filter ci-preset-filter', value, placeholder, 'aria-label': label, name,
      autoComplete: 'off', spellCheck: false,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => { onChange(event.currentTarget.value); },
      onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Escape' && value !== '') onChange(''); },
    }));
}
