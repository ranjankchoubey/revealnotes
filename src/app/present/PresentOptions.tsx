/**
 * The presenting options, as one form: how steps appear and how fast, the paper and its ruling, how the camera
 * frames the lesson, and the laser, pen and highlighter colours. The export dialog edits the lesson's own (they
 * travel inside the exported page); the presenter's settings panel changes them for the session.
 */
import type { ReactNode } from "react";
import {
  REVEAL_STYLES,
  type BackgroundChoice,
  type Fit,
  type Paper,
  type PresentSettings,
  type RevealStyle,
} from "../../lesson/model";
import { cx } from "../ui/Button";
import { Segmented } from "../ui/controls";
import styles from "./PresentOptions.module.css";
import { HIGHLIGHTER_COLORS, LASER_COLORS, PEN_COLORS } from "./tools";

export const STYLE_LABELS: Record<RevealStyle, string> = {
  fade: "Fade in",
  write: "Write it out",
  rise: "Rise",
  pop: "Pop",
  wipe: "Wipe",
  roll: "Roll down",
  instant: "Instant",
};

export interface PresentChoices {
  /** null: each step as set in the lesson. */
  readonly style: RevealStyle | null;
  readonly speed: number;
  readonly paper: Paper;
  readonly background: BackgroundChoice;
  readonly present: PresentSettings;
}

/** Animation speeds offered, slowest first. */
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const LASER_SECONDS = [1, 2, 3, 5];

const speedLabel = (v: number) => (v === 1 ? "1× (normal)" : `${v}×`);

const COLOR_NAMES: Record<string, string> = {
  "#ff3b3b": "Red",
  "#2ee66b": "Green",
  "#2e9bff": "Blue",
  "#ffd400": "Yellow",
  "#ff3bd8": "Pink",
  "#e5353b": "Red",
  "#1e66f5": "Blue",
  "#1b1b1f": "Black",
  "#16a34a": "Green",
  "#ffffff": "White",
  "#7cfc00": "Lime",
  "#00e5ff": "Cyan",
  "#ff6ec7": "Pink",
};

/** A row of colour dots; [value] is "#rrggbb". */
export function Swatches({
  label,
  colors,
  value,
  onChange,
}: {
  label: string;
  colors: readonly string[];
  value: string;
  onChange: (c: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={styles.swatches}>
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={c === value}
          aria-label={COLOR_NAMES[c] ?? c}
          title={COLOR_NAMES[c] ?? c}
          className={cx(styles.swatch, c === value && styles.on)}
          style={{ background: c }}
          onClick={() => onChange(c)}
        />
      ))}
    </div>
  );
}

/** One labelled row of the form; also for rows a screen adds of its own. */
export function OptionRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <div className={styles.control}>{children}</div>
    </div>
  );
}

export function PresentOptions({
  value,
  onChange,
  authored,
  columns,
  inkColors = true,
  children,
}: {
  value: PresentChoices;
  onChange: (patch: Partial<PresentChoices>) => void;
  /** Offer "As set" for the style: steps keep their own (the presenter). */
  authored?: boolean;
  /** Two columns where there is room. */
  columns?: boolean;
  /** Offer the pen's and highlighter's colours (the presenter picks them in its drawing tray instead). */
  inkColors?: boolean;
  /** More rows, after these. */
  children?: ReactNode;
}) {
  const p = value.present;
  const setPresent = (patch: Partial<PresentSettings>) => onChange({ present: { ...p, ...patch } });
  return (
    <div className={cx(styles.options, columns && styles.columns)}>
      <OptionRow label="Steps appear by">
        <select
          className={styles.select}
          aria-label="Steps appear by"
          value={value.style ?? ""}
          onChange={(e) => onChange({ style: (e.currentTarget.value || null) as RevealStyle | null })}
        >
          {authored && <option value="">As set for each step</option>}
          {REVEAL_STYLES.map((s) => (
            <option key={s} value={s}>
              {STYLE_LABELS[s]}
            </option>
          ))}
        </select>
      </OptionRow>
      <OptionRow label="Speed">
        <select
          className={styles.select}
          aria-label="Speed"
          value={String(value.speed)}
          onChange={(e) => onChange({ speed: Number(e.currentTarget.value) })}
        >
          {(SPEEDS.includes(value.speed) ? SPEEDS : [...SPEEDS, value.speed].sort((a, b) => a - b)).map((v) => (
            <option key={v} value={String(v)}>
              {speedLabel(v)}
            </option>
          ))}
        </select>
      </OptionRow>
      <OptionRow label="Paper">
        <Segmented<Paper>
          label="Paper"
          value={value.paper}
          onChange={(paper) => onChange({ paper })}
          options={[
            { value: "auto", label: "As written" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
      </OptionRow>
      <OptionRow label="Background">
        <Segmented<BackgroundChoice>
          label="Background"
          value={value.background}
          onChange={(background) => onChange({ background })}
          options={[
            { value: "dots", label: "Dots" },
            { value: "grid", label: "Grid" },
            { value: "lines", label: "Lines" },
            { value: "plain", label: "Plain" },
          ]}
        />
      </OptionRow>
      <OptionRow label="Fit">
        <Segmented<Fit>
          label="Fit"
          value={p.fit}
          onChange={(fit) => setPresent({ fit })}
          options={[
            { value: "width", label: "Fit width" },
            { value: "page", label: "Whole step" },
          ]}
        />
      </OptionRow>
      <OptionRow label="Camera">
        <Segmented<"follow" | "stay">
          label="Camera"
          value={p.follow ? "follow" : "stay"}
          onChange={(v) => setPresent({ follow: v === "follow" })}
          options={[
            { value: "follow", label: "Goes to each step" },
            { value: "stay", label: "Stays put" },
          ]}
        />
      </OptionRow>
      <OptionRow label="Laser">
        <Swatches label="Laser colour" colors={LASER_COLORS} value={p.laserColor} onChange={(laserColor) => setPresent({ laserColor })} />
      </OptionRow>
      <OptionRow label="Laser stays">
        <Segmented<string>
          label="Laser stays for"
          value={String(p.laserSeconds)}
          onChange={(v) => setPresent({ laserSeconds: Number(v) })}
          options={LASER_SECONDS.map((v) => ({ value: String(v), label: `${v}s` }))}
        />
      </OptionRow>
      {inkColors && (
        <>
          <OptionRow label="Pen">
            <Swatches label="Pen colour" colors={PEN_COLORS} value={p.penColor} onChange={(penColor) => setPresent({ penColor })} />
          </OptionRow>
          <OptionRow label="Highlighter">
            <Swatches
              label="Highlighter colour"
              colors={HIGHLIGHTER_COLORS}
              value={p.highlighterColor}
              onChange={(highlighterColor) => setPresent({ highlighterColor })}
            />
          </OptionRow>
        </>
      )}
      {children}
    </div>
  );
}
