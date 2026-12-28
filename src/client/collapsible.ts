import * as React from 'react';

interface DisclosureState {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

const DisclosureContext = React.createContext<DisclosureState | null>(null);

function Root(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly className?: string;
  readonly style?: React.CSSProperties;
  readonly children?: React.ReactNode;
}): React.ReactElement {
  const { open, onOpenChange, className, style, children } = props;
  return React.createElement(
    DisclosureContext.Provider,
    { value: { open, onOpenChange } },
    React.createElement(
      'div',
      { className, style, ...(open ? { 'data-open': 'true' } : {}) },
      children,
    ),
  );
}

function Trigger(props: {
  readonly className?: string;
  readonly disabled?: boolean;
  readonly 'aria-label'?: string;
  readonly 'aria-controls'?: string;
  readonly children?: React.ReactNode;
}): React.ReactElement {
  const state = React.useContext(DisclosureContext);
  const { className, disabled = false, children, ...rest } = props;
  const open = state?.open ?? false;
  return React.createElement(
    'button',
    {
      type: 'button',
      className,
      disabled,
      'aria-expanded': open,
      ...rest,
      onClick: () => {
        if (!disabled && state !== null) state.onOpenChange(!open);
      },
    },
    children,
  );
}

function Panel(props: {
  readonly className?: string;
  readonly id?: string;
  readonly children?: React.ReactNode;
}): React.ReactElement {
  const state = React.useContext(DisclosureContext);
  const { className, id, children } = props;
  const open = state?.open ?? false;
  return React.createElement(
    'div',
    {
      className,
      id,
      'data-open': open ? 'true' : 'false',
      // Collapsed detail stays mounted for height animation but must not
      // receive focus or be exposed to assistive technology.
      ...(open ? {} : { inert: true, 'aria-hidden': true }),
    },
    React.createElement('div', { className: 'ci-collapse-inner' }, children),
  );
}

/** Minimal accessible disclosure built on native button semantics for shapes the host UI package does not expose. */
export const Collapsible = { Root, Trigger, Panel } as const;
