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
      const rect = anchorRef.current?.getBoundingClientRect();
      if (rect === undefined) return;
      const viewportHeight = window.innerHeight;
      setPosition({
        right: Math.max(8, window.innerWidth - rect.right),
        bottom: Math.max(8, viewportHeight - rect.top + 8),
        maxHeight: Math.max(180, Math.min(viewportHeight * 0.6, rect.top - 16)),
      });
    };
    update();
    window.addEventListener('resize', update);
    return () => { window.removeEventListener('resize', update); };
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
