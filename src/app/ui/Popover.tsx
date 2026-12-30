import {
  FloatingFocusManager,
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  shift,
  useClick,
  useDismiss,
  useInteractions,
  useRole,
  type Placement,
} from "@floating-ui/react";
import { useState, type ReactNode } from "react";
import { cx } from "./Button";
import { useFloating } from "./floating";
import styles from "./Menu.module.css";
import type { TriggerProps } from "./Menu";

/** A small non-modal panel anchored to the element [children] renders (pickers, quick settings). */
export function Popover({
  label,
  content,
  placement = "bottom",
  className,
  children,
}: {
  label: string;
  content: (close: () => void) => ReactNode;
  placement?: Placement;
  className?: string;
  children: (props: TriggerProps) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { setReference, setFloating, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useClick(context),
    useDismiss(context),
    useRole(context, { role: "dialog" }),
  ]);
  return (
    <>
      {children({ ref: setReference, ...getReferenceProps() })}
      {open && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false}>
            <div
              ref={setFloating}
              style={floatingStyles}
              className={cx(styles.popover, className)}
              aria-label={label}
              {...getFloatingProps()}
            >
              {content(() => setOpen(false))}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}
