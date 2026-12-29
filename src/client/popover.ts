import * as React from 'react';
import { createPortal } from 'react-dom';

/**
 * Owner-controlled anchored panel used by the composer shortcut. It keeps the
 * trigger and panel in the host document flow, positions the panel above the
 * trigger's end edge, and implements outside-dismiss, Escape, and initial
 * focus without pulling in a separate popover dependency.
 */
export function AnchoredPopover(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly anchor: React.ReactElement;
  readonly label: string;
  readonly className: string;
  readonly style?: React.CSSProperties;
  readonly children?: React.ReactNode;
}): React.ReactElement {
  const { open, onOpenChange, anchor, label, className, style, children } = props;
  const anchorRef = React.useRef<HTMLSpanElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState<{ right: number; bottom: number; maxHeight: number } | null>(null);
  const onOpenChangeRef = React.useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  React.useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const update = (): void => {
      const anchor = anchorRef.current;
      // Measure the actual trigger button, not the wrapper: host flex layouts
      // may stretch the wrapper while the button sits centred, which made the
      // panel float far above the trigger.
      const trigger = anchor?.querySelector<HTMLElement>('button') ?? anchor;
      const rect = trigger?.getBoundingClientRect();
      if (rect === undefined) return;
      const viewportHeight = window.innerHeight;
      // Keep the trigger's right edge when it fits; on narrow screens clamp
      // the panel back inside the viewport instead of letting it hang off the
      // left edge (the trigger sits inset from the composer's right edge).
      const alignedRight = Math.max(8, window.innerWidth - rect.right);
      const panelWidth = panelRef.current?.offsetWidth ?? 0;
      const maxRight = Math.max(6, window.innerWidth - panelWidth - 6);
      setPosition({
        right: Math.min(alignedRight, maxRight),
        bottom: Math.max(8, viewportHeight - rect.top + 8),
        maxHeight: Math.max(180, Math.min(viewportHeight * 0.6, rect.top - 16)),
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update);
      const anchor = anchorRef.current;
      if (anchor !== null) {
        observer.observe(anchor);
        if (anchor.parentElement !== null) observer.observe(anchor.parentElement);
      }
    }
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
      observer?.disconnect();
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) === true || anchorRef.current?.contains(target) === true) return;
      onOpenChangeRef.current(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      onOpenChangeRef.current(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Focus after the panel has been positioned and is no longer visibility:
  // hidden — a hidden subtree cannot receive focus.
  const positioned = position !== null;
  React.useEffect(() => {
    if (!open || !positioned) return;
    const panel = panelRef.current;
    if (panel === null) return;
    const first = panel.querySelector<HTMLElement>('input:not([disabled]),textarea:not([disabled]),button:not([disabled]),[tabindex]:not([tabindex="-1"])');
    (first ?? panel).focus({ preventScroll: true });
  }, [open, positioned]);

  return React.createElement(
    React.Fragment,
    null,
    React.createElement('span', { ref: anchorRef, className: 'ci-popover-anchor' }, anchor),
    open && typeof document !== 'undefined'
      ? createPortal(
        React.createElement(
          'div',
          {
            ref: panelRef,
            className,
            role: 'dialog',
            'aria-label': label,
            tabIndex: -1,
            style: {
              position: 'fixed',
              right: position?.right ?? 8,
              bottom: position?.bottom ?? 8,
              maxHeight: position?.maxHeight,
              // The host composer sits in a sticky stacking context (z-index 9);
              // keep the portal above it so the panel is not covered.
              zIndex: 100,
              visibility: position === null ? 'hidden' : undefined,
              ...style,
            },
          },
          children,
        ),
        document.body,
      )
      : null,
  );
}
