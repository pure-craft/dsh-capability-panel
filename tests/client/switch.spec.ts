import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { capabilitySwitch } from '../../src/client/switch.js';

const base = { checked: true, disabled: false, busy: false, label: 'Disable bash', onCheckedChange: () => {} };

describe('capabilitySwitch (DSH exported UI Switch)', () => {
  it('renders one host switch with checked state and accessible name', () => {
    const markup = renderToStaticMarkup(capabilitySwitch(base));
    expect(markup.match(/<button\b/g)).toHaveLength(1);
    expect(markup).toContain('role="switch"');
    expect(markup).toContain('aria-checked="true"');
    expect(markup).toContain('aria-label="Disable bash"');
    expect(markup).toContain('class="ci-switch"');
  });

  it('keeps disabled and busy controls inert', () => {
    expect(renderToStaticMarkup(capabilitySwitch({ ...base, disabled: true }))).toContain('disabled=""');
    expect(renderToStaticMarkup(capabilitySwitch({ ...base, busy: true }))).toContain('disabled=""');
  });

  it('wraps only the small or busy renditions and dims only busy writes', () => {
    const small = renderToStaticMarkup(capabilitySwitch({ ...base, small: true }));
    expect(small).toContain('class="ci-switch-sm"');
    const busy = renderToStaticMarkup(capabilitySwitch({ ...base, busy: true }));
    expect(busy).toContain('opacity:0.65');
    const disabled = renderToStaticMarkup(capabilitySwitch({ ...base, disabled: true }));
    expect(disabled).not.toContain('opacity:0.65');
  });

  it('makes the touch target opt-in', () => {
    expect(renderToStaticMarkup(capabilitySwitch(base))).not.toContain('ci-switch-target');
    expect(renderToStaticMarkup(capabilitySwitch({ ...base, touchTarget: true }))).toContain('ci-switch-target');
  });

  it('forwards a requested transition and refuses writes while inert', () => {
    const changed = vi.fn();
    const live = capabilitySwitch({ ...base, onCheckedChange: changed });
    (live.props as { onChange: (checked: boolean) => void }).onChange(false);
    expect(changed).toHaveBeenCalledExactlyOnceWith(false);

    const inert = vi.fn();
    const element = capabilitySwitch({ ...base, disabled: true, onCheckedChange: inert });
    expect((element.props as { disabled: boolean }).disabled).toBe(true);
    (element.props as { onChange: (checked: boolean) => void }).onChange(false);
    expect(inert).not.toHaveBeenCalled();
  });
});
