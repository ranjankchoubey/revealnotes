import { useMergeRefs, type Placement } from "@floating-ui/react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import styles from "./Button.module.css";
import { Icon, type IconName } from "./Icon";
import { ariaShortcut } from "./Kbd";
import { useTooltip } from "./Tooltip";

type Variant = "primary" | "secondary" | "ghost" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: "s" | "m";
  icon?: IconName;
  busy?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export const cx = (...names: (string | false | null | undefined)[]): string => names.filter(Boolean).join(" ");

export function Button({ variant = "secondary", size = "m", icon, busy, children, className, type, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? "button"}
      className={cx(styles.button, styles[variant], size === "s" && styles.small, className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <span className={styles.spinner} aria-hidden="true" /> : icon && <Icon name={icon} size="s" />}
      {children}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  /** Accessible name, also shown as the tooltip. */
  label: string;
  shortcut?: string;
  size?: "s" | "m";
  pressed?: boolean;
  tooltip?: Placement | false;
  ref?: Ref<HTMLButtonElement>;
  children?: ReactNode;
}

export function IconButton({
  icon,
  label,
  shortcut,
  size = "m",
  pressed,
  tooltip = "bottom",
  className,
  type,
  ref,
  children,
  ...rest
}: IconButtonProps) {
  const tip = useTooltip({ label, shortcut, placement: tooltip || "bottom", disabled: tooltip === false });
  const refs = useMergeRefs([ref, tip.setReference]);
  return (
    <>
      <button
        ref={refs}
        type={type ?? "button"}
        aria-label={label}
        aria-pressed={pressed}
        aria-keyshortcuts={shortcut ? ariaShortcut(shortcut) : undefined}
        className={cx(styles.button, styles.icon, size === "s" && styles.small, className)}
        {...tip.getReferenceProps(rest)}
      >
        <Icon name={icon} size={size === "s" ? "s" : "m"} />
        {children}
      </button>
      {tip.tooltip}
    </>
  );
}
