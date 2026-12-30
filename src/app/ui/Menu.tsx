import {
  FloatingFocusManager,
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useClick,
  useDismiss,
  useInteractions,
  useListNavigation,
  useRole,
  useTypeahead,
  type Placement,
} from "@floating-ui/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "./Button";
import { useFloating } from "./floating";
import { Icon, type IconName } from "./Icon";
import { shortcutText } from "./Kbd";
import styles from "./Menu.module.css";

export type MenuEntry =
  | {
      kind?: "item";
      label: string;
      icon?: IconName;
      shortcut?: string;
      /** Small text on the right, e.g. a count. */
      hint?: string;
      danger?: boolean;
      disabled?: boolean;
      /** Shows a check mark; with [radio], the item is one choice of a group. */
      checked?: boolean;
      radio?: boolean;
      onSelect: () => void;
    }
  | { kind: "separator" }
  | { kind: "heading"; label: string };

/** Props to spread on the element that opens a menu or popover. */
export type TriggerProps = Record<string, unknown> & { ref: (node: HTMLElement | null) => void };

const sizeToViewport = size({
  padding: 8,
  apply({ availableHeight, elements }) {
    elements.floating.style.maxHeight = `${Math.max(140, availableHeight)}px`;
  },
});

function useMenu(open: boolean, setOpen: (open: boolean) => void, placement: Placement) {
  const [active, setActive] = useState<number | null>(null);
  const listRef = useRef<(HTMLElement | null)[]>([]);
  const labelsRef = useRef<(string | null)[]>([]);
  const { setReference, setFloating, setPositionReference, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 }), sizeToViewport],
    whileElementsMounted: autoUpdate,
  });
  const nav = useListNavigation(context, { listRef, activeIndex: active, onNavigate: setActive, loop: true });
  const typeahead = useTypeahead(context, { listRef: labelsRef, activeIndex: active, onMatch: open ? setActive : undefined });
  return { setReference, setFloating, setPositionReference, floatingStyles, context, active, listRef, labelsRef, nav, typeahead };
}

type MenuState = ReturnType<typeof useMenu>;

function MenuBody({
  state,
  label,
  entries,
  close,
  getFloatingProps,
  getItemProps,
}: {
  state: MenuState;
  label: string;
  entries: readonly MenuEntry[];
  close: () => void;
  getFloatingProps: (p?: Record<string, unknown>) => Record<string, unknown>;
  getItemProps: (p?: Record<string, unknown>) => Record<string, unknown>;
}) {
  const { setFloating, floatingStyles, context, active, listRef, labelsRef } = state;
  const hasChecks = entries.some((e) => (e.kind ?? "item") === "item" && (e as { checked?: boolean }).checked !== undefined);
  let n = 0;
  return (
    <FloatingPortal>
      <FloatingFocusManager context={context} modal={false}>
        <div ref={setFloating} style={floatingStyles} className={styles.menu} aria-label={label} {...getFloatingProps()}>
          {entries.map((entry, i) => {
            if (entry.kind === "separator") return <div key={i} className={styles.separator} role="separator" />;
            if (entry.kind === "heading")
              return (
                <div key={i} className={styles.heading} role="presentation">
                  {entry.label}
                </div>
              );
            const at = n++;
            const role = entry.checked === undefined ? "menuitem" : entry.radio ? "menuitemradio" : "menuitemcheckbox";
            return (
              <button
                key={i}
                type="button"
                role={role}
                aria-checked={entry.checked}
                disabled={entry.disabled}
                tabIndex={active === at ? 0 : -1}
                data-active={active === at || undefined}
                className={cx(styles.item, entry.danger && styles.danger)}
                ref={(node) => {
                  listRef.current[at] = node;
                  labelsRef.current[at] = entry.label;
                }}
                {...getItemProps({
                  onClick() {
                    close();
                    entry.onSelect();
                  },
                })}
              >
                {hasChecks && (
                  <span className={styles.check}>{entry.checked && <Icon name="check" size="s" />}</span>
                )}
                {entry.icon && <Icon name={entry.icon} size="s" className={styles.icon} />}
                <span className={styles.label}>{entry.label}</span>
                {entry.hint && <span className={styles.hint}>{entry.hint}</span>}
                {entry.shortcut && <span className={styles.hint}>{shortcutText(entry.shortcut)}</span>}
              </button>
            );
          })}
        </div>
      </FloatingFocusManager>
    </FloatingPortal>
  );
}

/** A dropdown menu opened by the element [children] renders with the given props. */
export function Menu({
  label,
  entries,
  placement = "bottom-end",
  children,
}: {
  label: string;
  entries: readonly MenuEntry[];
  placement?: Placement;
  children: (props: TriggerProps) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const state = useMenu(open, setOpen, placement);
  const click = useClick(state.context);
  const dismiss = useDismiss(state.context);
  const role = useRole(state.context, { role: "menu" });
  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([click, dismiss, role, state.nav, state.typeahead]);
  return (
    <>
      {children({ ref: state.setReference, ...getReferenceProps() })}
      {open && (
        <MenuBody
          state={state}
          label={label}
          entries={entries}
          close={() => setOpen(false)}
          getFloatingProps={getFloatingProps}
          getItemProps={getItemProps}
        />
      )}
    </>
  );
}

/** A menu at a screen point (right-click, long-press); [at] = null closes it. */
export function ContextMenu({
  label,
  entries,
  at,
  onClose,
}: {
  label: string;
  entries: readonly MenuEntry[];
  at: { x: number; y: number } | null;
  onClose: () => void;
}) {
  const state = useMenu(at !== null, (o) => !o && onClose(), "bottom-start");
  const dismiss = useDismiss(state.context);
  const role = useRole(state.context, { role: "menu" });
  const { getFloatingProps, getItemProps } = useInteractions([dismiss, role, state.nav, state.typeahead]);
  const { setPositionReference } = state;
  useLayoutEffect(() => {
    if (!at) return;
    setPositionReference({
      getBoundingClientRect: () => ({ x: at.x, y: at.y, left: at.x, top: at.y, right: at.x, bottom: at.y, width: 0, height: 0 }),
    });
  }, [at, setPositionReference]);
  if (!at) return null;
  return (
    <MenuBody
      state={state}
      label={label}
      entries={entries}
      close={onClose}
      getFloatingProps={getFloatingProps}
      getItemProps={getItemProps}
    />
  );
}
