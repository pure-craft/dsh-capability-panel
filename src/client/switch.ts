import * as React from 'react';
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client';

export interface CapabilitySwitchOptions {
  readonly checked: boolean;
  readonly disabled: boolean;
  /** Dim the control while a write is in flight. */
  readonly busy: boolean;
  /** Accessible name; the caller translates it. */
  readonly label: string;
  readonly onCheckedChange: (checked: boolean) => void;
  /** Render at ~80% — the card foot's quieter size. */
  readonly small?: boolean;
  /** Main-row mobile target: expand the button's hit area, not its capsule. */
  readonly touchTarget?: boolean;
}

/**
 * The capability switch, in one place for both panels, built on the DSH
 * exported UI primitive so its track, thumb, focus ring and disabled
 * treatment stay identical to the host's own settings controls.
 */
export function capabilitySwitch(options: CapabilitySwitchOptions): React.ReactElement {
  const inert = options.disabled || options.busy;
  const small = options.small === true;
  const targetClass = options.touchTarget === true ? 'ci-switch-target' : '';
  // Inert controls must refuse writes even if an implementation invokes its
  // callback anyway.
  const onCheckedChange = (checked: boolean) => {
    if (!inert) options.onCheckedChange(checked);
  };
  const control = React.createElement(Switch, {
    checked: options.checked,
    onChange: onCheckedChange,
    label: options.label,
    disabled: inert,
    className: `ci-switch ${targetClass}`.trim(),
  });
  if (!small && !options.busy) return control;
  const style: React.CSSProperties | undefined = options.busy ? { opacity: 0.65, display: 'inline-flex' } : undefined;
  return React.createElement(
    'span',
    { className: small ? 'ci-switch-sm' : undefined, style },
    control,
  );
}
