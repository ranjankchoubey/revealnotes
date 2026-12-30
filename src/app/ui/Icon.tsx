// Line icons, 24×24 with a 2 px round stroke. Shapes follow Lucide/Feather (ISC/MIT) and XNotes' XnotesIcons (MIT).
const circle = (cx: number, cy: number, r: number) =>
  `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0`;
const rect = (x: number, y: number, w: number, h: number, r = 0) =>
  r
    ? `M ${x + r} ${y} h ${w - 2 * r} a ${r} ${r} 0 0 1 ${r} ${r} v ${h - 2 * r} a ${r} ${r} 0 0 1 ${-r} ${r} h ${-(w - 2 * r)} a ${r} ${r} 0 0 1 ${-r} ${-r} v ${-(h - 2 * r)} a ${r} ${r} 0 0 1 ${r} ${-r} Z`
    : `M ${x} ${y} h ${w} v ${h} h ${-w} Z`;

const PATHS = {
  back: ["M15 18l-6-6 6-6"],
  chevronLeft: ["M15 18l-6-6 6-6"],
  chevronRight: ["M9 18l6-6-6-6"],
  chevronDown: ["M6 9l6 6 6-6"],
  chevronUp: ["M18 15l-6-6-6 6"],
  undo: ["M9 14 4 9l5-5", "M20 20v-7a4 4 0 0 0-4-4H4"],
  redo: ["M15 14l5-5-5-5", "M4 20v-7a4 4 0 0 1 4-4h12"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  close: ["M18 6 6 18", "M6 6l12 12"],
  check: ["M20 6 9 17l-5-5"],
  more: [circle(5, 12, 1), circle(12, 12, 1), circle(19, 12, 1)],
  grip: [circle(9, 6, 1), circle(15, 6, 1), circle(9, 12, 1), circle(15, 12, 1), circle(9, 18, 1), circle(15, 18, 1)],
  search: [circle(11, 11, 7), "M21 21l-4.3-4.3"],
  zoomIn: [circle(11, 11, 8), "M21 21l-4.35-4.35", "M11 8v6", "M8 11h6"],
  zoomOut: [circle(11, 11, 8), "M21 21l-4.35-4.35", "M8 11h6"],
  fitWidth: ["M3 4v16", "M21 4v16", "M7 12h10", "M10 9l-3 3 3 3", "M14 9l3 3-3 3"],
  fit: ["M8 3H5a2 2 0 0 0-2 2v3", "M21 8V5a2 2 0 0 0-2-2h-3", "M3 16v3a2 2 0 0 0 2 2h3", "M16 21h3a2 2 0 0 0 2-2v-3"],
  fullscreen: ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"],
  play: ["M7 4l13 8-13 8Z"],
  pause: ["M8 5v14", "M16 5v14"],
  present: [rect(2, 3, 20, 14, 2), "M8 21h8", "M12 17v4", "M10 7.5l4.5 2.5-4.5 2.5Z"],
  restart: ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"],
  skipEnd: ["M13 17l5-5-5-5", "M6 17l5-5-5-5"],
  library: [rect(3, 3, 7, 7, 1.5), rect(14, 3, 7, 7, 1.5), rect(3, 14, 7, 7, 1.5), rect(14, 14, 7, 7, 1.5)],
  steps: ["M9 6h11", "M9 12h11", "M9 18h11", circle(4.5, 6, 1.5), circle(4.5, 12, 1.5), circle(4.5, 18, 1.5)],
  layers: ["M12 2 2 7l10 5 10-5-10-5Z", "M2 17l10 5 10-5", "M2 12l10 5 10-5"],
  eye: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z", circle(12, 12, 3)],
  eyeOff: [
    "M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19",
    "M6.61 6.61A13.5 13.5 0 0 0 2 12s3.5 8 10 8a9.7 9.7 0 0 0 5.39-1.61",
    "M14.12 14.12a3 3 0 1 1-4.24-4.24",
    "M2 2l20 20",
  ],
  trash: ["M3 6h18", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"],
  copy: [rect(9, 9, 13, 13, 2), "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"],
  edit: ["M12 20h9", "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"],
  download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"],
  upload: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M17 8l-5-5-5 5", "M12 3v12"],
  file: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z", "M14 2v6h6"],
  refresh: ["M21 12a9 9 0 0 1-15.5 6.2L3 16", "M3 21v-5h5", "M3 12a9 9 0 0 1 15.5-6.2L21 8", "M21 3v5h-5"],
  settings: [
    "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z",
    circle(12, 12, 3),
  ],
  sun: [
    circle(12, 12, 4),
    "M12 2v2",
    "M12 20v2",
    "M4.93 4.93l1.41 1.41",
    "M17.66 17.66l1.41 1.41",
    "M2 12h2",
    "M20 12h2",
    "M6.34 17.66l-1.41 1.41",
    "M19.07 4.93l-1.41 1.41",
  ],
  moon: ["M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"],
  monitor: [rect(2, 3, 20, 14, 2), "M8 21h8", "M12 17v4"],
  sparkle: [
    "m12 3 1.9 5.7a2 2 0 0 0 1.4 1.4L21 12l-5.7 1.9a2 2 0 0 0-1.4 1.4L12 21l-1.9-5.7a2 2 0 0 0-1.4-1.4L3 12l5.7-1.9a2 2 0 0 0 1.4-1.4Z",
  ],
  info: [circle(12, 12, 10), "M12 16v-4", "M12 8h.01"],
  alert: ["M10.3 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.7 3.86a2 2 0 0 0-3.4 0Z", "M12 9v4", "M12 17h.01"],
  help: [circle(12, 12, 10), "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3", "M12 17h.01"],
  keyboard: [rect(2, 5, 20, 14, 2), "M6 9h.01", "M10 9h.01", "M14 9h.01", "M18 9h.01", "M6 13h.01", "M18 13h.01", "M8 16h8"],
  notes: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Z", "M14 2v6h6", "M8 13h8", "M8 17h5"],
  timer: [circle(12, 13, 8), "M12 9v4l2 2", "M10 2h4"],
  // XNotes' lasso: a freehand loop in marching ants.
  lasso: [
    "M21.4 8.3Q22.9 10.4 21.7 12.8",
    "M19.7 14.9Q17.6 16.1 15.5 17.3",
    "M13 18.8Q10.8 19.9 8.4 19.6",
    "M5.7 18.5Q3.7 16.9 3.6 14.4",
    "M3.6 11.4Q3.7 9 4.9 6.9",
    "M7.1 4.9Q9.3 3.9 11.7 4.3",
    "M14.6 4.8Q17 5.4 19.1 6.4",
  ],
  hand: [
    "M18 11V6a2 2 0 0 0-4 0v5",
    "M14 10V4a2 2 0 0 0-4 0v6",
    "M10 10.5V6a2 2 0 0 0-4 0v8",
    "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15",
  ],
  pen: ["M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z", "M15 5l4 4"],
  highlighter: ["m9 11-6 6v3h9l3-3", "m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"],
  eraser: [
    "m7 21-4.3-4.3a2.4 2.4 0 0 1 0-3.4l9.2-9.2a2.4 2.4 0 0 1 3.4 0l4.6 4.6a2.4 2.4 0 0 1 0 3.4L11 21",
    "M22 21H7",
    "m5 12 7 7",
  ],
  laser: [circle(12, 12, 3), "M12 2v3", "M12 19v3", "M2 12h3", "M19 12h3", "M5 5l2 2", "M17 17l2 2", "M5 19l2-2", "M17 7l2-2"],
  palette: [
    "M12 2a10 10 0 1 0 10 10c0-1.66-1.34-3-3-3h-2.5a1.5 1.5 0 0 1-1.5-1.5c0-.4.15-.75.39-1.02.24-.26.39-.62.39-1.02 0-1.66-1.34-3-3-3Z",
    circle(7.5, 7.5, 1.2),
    circle(12, 5.5, 1.2),
    circle(16.5, 7.5, 1.2),
    circle(18.5, 12, 1.2),
  ],
  image: [rect(3, 3, 18, 18, 2), circle(9, 9, 2), "M21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21"],
  link: ["M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"],
  merge: ["M8 6l4-4 4 4", "M12 2v10.3a4 4 0 0 1-1.17 2.87L4 22", "M20 22l-5-5"],
  split: ["M16 3h5v5", "M8 3H3v5", "M12 22v-8.3a4 4 0 0 0-1.17-2.87L3 3", "M15 9l6-6"],
  target: [circle(12, 12, 10), circle(12, 12, 6), circle(12, 12, 2)],
  blackout: [rect(3, 3, 18, 18, 2), "M3 3l18 18"],
  flag: ["M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1Z", "M4 22v-7"],
} as const;

export type IconName = keyof typeof PATHS;

/** [size]: "m" a toolbar icon, "s" a secondary one (both from the theme, larger on touch screens), or px. */
/**
 * Icon sizes, one scale for the whole app: "m" in controls, "s" in small controls and lists, "inline" in a line of
 * text (it follows the text's size), "l" for the large icon of an empty screen. "m" and "s" grow on touch screens.
 */
export type IconSize = "inline" | "s" | "m" | "l";
const ICON_CSS: Record<IconSize, string> = { inline: "1.15em", s: "var(--icon-s)", m: "var(--icon)", l: "var(--icon-l)" };

export function Icon({ name, size = "m", className }: { name: IconName; size?: IconSize; className?: string }) {
  const css = ICON_CSS[size];
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ width: css, height: css, flex: "none", verticalAlign: size === "inline" ? "-0.2em" : undefined }}
    >
      <path d={PATHS[name].join(" ")} />
    </svg>
  );
}
