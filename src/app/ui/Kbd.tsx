import styles from "./Kbd.module.css";

const APPLE = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

const SYMBOLS: Record<string, string> = APPLE
  ? { Mod: "⌘", Alt: "⌥", Shift: "⇧", Ctrl: "⌃", Enter: "↩", Backspace: "⌫", Delete: "⌦", Escape: "Esc" }
  : { Mod: "Ctrl", Alt: "Alt", Shift: "Shift", Ctrl: "Ctrl", Enter: "Enter", Backspace: "Backspace", Delete: "Del", Escape: "Esc" };

const ARROWS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Space: "Space" };

/** "Mod+Shift+Z" → the keys as this platform names them. */
export function keyParts(shortcut: string): string[] {
  return shortcut.split("+").map((k) => SYMBOLS[k] ?? ARROWS[k] ?? (k.length === 1 ? k.toUpperCase() : k));
}

export function shortcutText(shortcut: string): string {
  return keyParts(shortcut).join(APPLE ? "" : "+");
}

export function Kbd({ shortcut, className }: { shortcut: string; className?: string }) {
  return (
    <span className={[styles.keys, className].filter(Boolean).join(" ")} aria-label={shortcutText(shortcut)}>
      {keyParts(shortcut).map((k, i) => (
        <kbd key={i} className={styles.key}>
          {k}
        </kbd>
      ))}
    </span>
  );
}

export const isApple = APPLE;

/** "Mod+Shift+Z" in the aria-keyshortcuts format, e.g. "Meta+Shift+Z". */
export function ariaShortcut(shortcut: string): string {
  const names: Record<string, string> = { Mod: APPLE ? "Meta" : "Control", Ctrl: "Control" };
  return shortcut
    .split("+")
    .map((k) => names[k] ?? (k.length === 1 ? k.toUpperCase() : k))
    .join("+");
}
