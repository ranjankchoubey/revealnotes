/**
 * App-wide feedback: toasts and promise-based dialogs (confirm/ask), so any component or command can report or
 * ask without owning dialog state.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, cx } from "./Button";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import styles from "./Toast.module.css";

export type ToastTone = "info" | "success" | "error";

export interface ToastInput {
  message: ReactNode;
  tone?: ToastTone;
  action?: { label: string; run: () => void };
  /** ms; Infinity keeps it until closed. Default 5 s, errors 9 s. */
  duration?: number;
}

interface Toast extends ToastInput {
  id: number;
}

export interface AskAction<T> {
  label: string;
  value: T;
  variant?: "primary" | "secondary" | "danger" | "ghost";
}

export interface AskOptions<T> {
  title: ReactNode;
  message?: ReactNode;
  /** Buttons left to right; the last one gets focus. */
  actions: AskAction<T>[];
}

export interface ConfirmOptions {
  title: ReactNode;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface Ui {
  readonly toast: (t: ToastInput) => number;
  readonly dismissToast: (id: number) => void;
  /** Resolves with the chosen action's value, or null when dismissed. */
  readonly ask: <T>(options: AskOptions<T>) => Promise<T | null>;
  readonly confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const UiContext = createContext<Ui | null>(null);

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error("useUi() needs <UiProvider>.");
  return ui;
}

interface Pending {
  id: number;
  options: AskOptions<unknown>;
  resolve: (v: unknown) => void;
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dialogs, setDialogs] = useState<Pending[]>([]);
  const nextId = useRef(1);

  const dismissToast = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);

  const toast = useCallback((t: ToastInput) => {
    const id = nextId.current++;
    setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
    return id;
  }, []);

  const ask = useCallback(
    <T,>(options: AskOptions<T>) =>
      new Promise<T | null>((resolve) => {
        const id = nextId.current++;
        setDialogs((ds) => [...ds, { id, options, resolve: resolve as (v: unknown) => void }]);
      }),
    [],
  );

  const confirm = useCallback(
    async ({ title, message, confirmLabel = "OK", cancelLabel = "Cancel", danger = false }: ConfirmOptions) =>
      (await ask({
        title,
        message,
        actions: [
          { label: cancelLabel, value: false, variant: "secondary" },
          { label: confirmLabel, value: true, variant: danger ? "danger" : "primary" },
        ],
      })) === true,
    [ask],
  );

  const ui = useMemo<Ui>(() => ({ toast, dismissToast, ask, confirm }), [toast, dismissToast, ask, confirm]);
  const current = dialogs[0];
  const settle = (value: unknown) => {
    current?.resolve(value);
    setDialogs((ds) => ds.slice(1));
  };

  return (
    <UiContext.Provider value={ui}>
      {children}
      {current && (
        <Dialog
          key={current.id}
          open
          onClose={() => settle(null)}
          title={current.options.title}
          footer={current.options.actions.map((a, i, all) => (
            <Button
              key={i}
              variant={a.variant ?? "secondary"}
              data-autofocus={i === all.length - 1 || undefined}
              onClick={() => settle(a.value)}
            >
              {a.label}
            </Button>
          ))}
        >
          {current.options.message}
        </Dialog>
      )}
      <div className={styles.region}>
        {toasts.map((t) => (
          <ToastView key={t.id} toast={t} onClose={() => dismissToast(t.id)} />
        ))}
      </div>
    </UiContext.Provider>
  );
}

function ToastView({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  const tone = toast.tone ?? "info";
  const duration = toast.duration ?? (tone === "error" ? 9000 : 5000);
  const [hover, setHover] = useState(false);
  useEffect(() => {
    if (!Number.isFinite(duration) || hover) return;
    const t = setTimeout(onClose, duration);
    return () => clearTimeout(t);
  }, [duration, hover, onClose]);
  return (
    <div
      className={cx(styles.toast, styles[tone])}
      role={tone === "error" ? "alert" : "status"}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      {tone !== "info" && <Icon name={tone === "error" ? "alert" : "check"} size="s" className={styles.icon} />}
      <div className={styles.message}>{toast.message}</div>
      {toast.action && (
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            toast.action?.run();
            onClose();
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" className={styles.close} aria-label="Dismiss" onClick={onClose}>
        <Icon name="close" size="s" />
      </button>
    </div>
  );
}
