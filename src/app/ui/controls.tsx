import { useId, useRef, type KeyboardEvent, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cx } from "./Button";
import styles from "./controls.module.css";
import { Icon, type IconName } from "./Icon";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Show only the icon; the label becomes the accessible name. */
  iconOnly?: boolean;
}

/** A single choice among a few options, as a radio group with arrow-key navigation. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  stretch = false,
  className,
}: {
  label: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  stretch?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    const next = options[(i + step + options.length) % options.length];
    onChange(next.value);
    ref.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(next.value)}"]`)?.focus();
  };
  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label={label}
      className={cx(styles.segmented, stretch && styles.stretch, className)}
      onKeyDown={onKeyDown}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={o.iconOnly ? o.label : undefined}
          title={o.iconOnly ? o.label : undefined}
          tabIndex={o.value === value ? 0 : -1}
          data-value={o.value}
          className={cx(styles.segment, o.iconOnly && styles.iconOnly)}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} size={o.iconOnly ? "m" : "s"} />}
          {!o.iconOnly && o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label className={styles.switchRow} htmlFor={id}>
      <span className={styles.switchText}>
        <span className={styles.switchLabel}>{label}</span>
        {hint && <span className={styles.switchHint}>{hint}</span>}
      </span>
      <button id={id} type="button" role="switch" aria-checked={checked} className={styles.switch} onClick={() => onChange(!checked)} />
    </label>
  );
}

export function TextField({ label, className, ...rest }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={cx(styles.field, className)}>
      <label htmlFor={id} className={styles.fieldLabel}>
        {label}
      </label>
      <input id={id} className={styles.input} {...rest} />
    </div>
  );
}

export function TextArea({ label, className, ...rest }: { label: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className={cx(styles.field, className)}>
      <label htmlFor={id} className={styles.fieldLabel}>
        {label}
      </label>
      <textarea id={id} className={styles.input} {...rest} />
    </div>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  /** Called when the drag ends (pointer up / key up), for one history entry per adjustment. */
  onCommit?: (v: number) => void;
}) {
  const id = useId();
  const text = format ? format(value) : String(value);
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.fieldLabel}>
        {label}
      </label>
      <div className={styles.slider}>
        <input
          id={id}
          type="range"
          className={styles.range}
          min={min}
          max={max}
          step={step}
          value={value}
          aria-valuetext={text}
          onChange={(e) => onChange(Number(e.currentTarget.value))}
          onPointerUp={(e) => onCommit?.(Number(e.currentTarget.value))}
          onKeyUp={(e) => onCommit?.(Number(e.currentTarget.value))}
        />
        <span className={styles.value}>{text}</span>
      </div>
    </div>
  );
}

export const inputClass = styles.input;
