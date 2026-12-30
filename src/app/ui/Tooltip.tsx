import {
  FloatingPortal,
  NextFloatingDelayGroup,
  autoUpdate,
  flip,
  offset,
  shift,
  useDismiss,
  useFocus,
  useHover,
  useInteractions,
  useNextDelayGroup,
  useTransitionStyles,
  type Placement,
} from "@floating-ui/react";
import { useState, type HTMLProps, type ReactNode } from "react";
import { useFloating } from "./floating";
import { keyParts } from "./Kbd";
import styles from "./Tooltip.module.css";

export interface TooltipOptions {
  label: ReactNode;
  /** Shown after the label, e.g. "Mod+Z". */
  shortcut?: string;
  placement?: Placement;
  disabled?: boolean;
}

/**
 * Hover/focus tooltip for a reference element. The reference keeps its own accessible name (aria-label); the
 * tooltip is a visual hint and is hidden from assistive technology.
 */
export function useTooltip({ label, shortcut, placement = "bottom", disabled = false }: TooltipOptions): {
  setReference: (node: HTMLElement | null) => void;
  getReferenceProps: (props?: HTMLProps<Element>) => Record<string, unknown>;
  tooltip: ReactNode;
} {
  const [open, setOpen] = useState(false);
  const { setReference, setFloating, floatingStyles, context } = useFloating({
    open: open && !disabled,
    onOpenChange: setOpen,
    placement,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const { delayRef } = useNextDelayGroup(context);
  const hover = useHover(context, { delay: () => delayRef.current, move: false });
  const focus = useFocus(context, { visibleOnly: true });
  const dismiss = useDismiss(context, { referencePress: true });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss]);
  const { isMounted, styles: motion } = useTransitionStyles(context, {
    duration: { open: 110, close: 60 },
    initial: { opacity: 0, transform: "scale(0.96)" },
  });

  const tooltip =
    isMounted && !disabled ? (
      <FloatingPortal>
        <div ref={setFloating} style={floatingStyles} aria-hidden="true" {...getFloatingProps()}>
          <div className={styles.tooltip} style={motion}>
            <span>{label}</span>
            {shortcut && (
              <span className={styles.keys}>
                {keyParts(shortcut).map((k, i) => (
                  <span key={i}>{k}</span>
                ))}
              </span>
            )}
          </div>
        </div>
      </FloatingPortal>
    ) : null;

  return { setReference, getReferenceProps, tooltip };
}

/** Tooltips inside open instantly once one of them is showing (toolbars). */
export function TooltipGroup({ children }: { children: ReactNode }) {
  return <NextFloatingDelayGroup delay={{ open: 500, close: 120 }}>{children}</NextFloatingDelayGroup>;
}
