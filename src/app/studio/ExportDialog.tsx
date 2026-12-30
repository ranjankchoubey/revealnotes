/**
 * Export: the teaching page (.html: the steps one key press at a time, in any browser, nothing to install) and the
 * PDF for students (all the notes at once, no steps). Each has its own button, so both downloads start from a click.
 * The lesson file is a backup to open in RevealNotes elsewhere.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_WATERMARK, type LessonSettings } from "../../lesson/model";
import type { SheetName } from "../../share/pages";
import { BUNDLE_MIME, bundleFileName, fileStem, writeBundle } from "../../storage/bundle";
import { useSummaries } from "../library/service";
import { buildHandout, estimateHandout, planHandout } from "../share/handout";
import { PresentOptions, type PresentChoices } from "../present/PresentOptions";
import { buildWebPage, estimateWebPage } from "../share/webpage";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Kbd } from "../ui/Kbd";
import { Segmented, TextField } from "../ui/controls";
import { useUi } from "../ui/UiProvider";
import { downloadBlob, plural } from "../util";
import { APP_NAME } from "../version";
import styles from "./ExportDialog.module.css";
import { useSession, useStudio } from "./useStudio";

type Kind = "page" | "pdf";

interface Job {
  kind: Kind;
  done: number;
  total: number;
  abort: AbortController;
}

const SHEET_KEY = "revealnotes.pdf-sheet";

/** Letter where the browser's language suggests North America, else A4. */
function defaultSheet(): SheetName {
  try {
    const saved = localStorage.getItem(SHEET_KEY);
    if (saved === "a4" || saved === "letter") return saved;
  } catch {
    // Storage blocked.
  }
  return /-(US|CA|MX|PH)\b/i.test(navigator.language) ? "letter" : "a4";
}

function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice lasts for this visit.
  }
}

function megabytes(bytes: number): string {
  const mb = bytes / 1e6;
  return mb < 0.1 ? "under 0.1 MB" : `about ${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const aborted = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

export function ExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useSession();
  const ui = useUi();
  const lesson = useStudio((s) => s.lesson);
  const doc = useStudio((s) => s.doc);
  const scene = useStudio((s) => s.scene);
  const index = useStudio((s) => s.index);
  const source = useStudio((s) => s.source);
  const summaries = useSummaries();
  const thumbnail = summaries?.find((s) => s.id === lesson.id)?.thumbnail ?? null;
  const [sheet, setSheet] = useState<SheetName>(defaultSheet);
  const [job, setJob] = useState<Job | null>(null);
  const [saved, setSaved] = useState<ReadonlySet<Kind>>(new Set());
  /** What is being made now, if anything (set and cleared by [run]). */
  const running = useRef<AbortController | null>(null);

  // Closing the dialog (or leaving the lesson) stops what is being made.
  useEffect(() => {
    if (!open) running.current?.abort();
  }, [open]);
  useEffect(() => () => running.current?.abort(), []);

  const steps = lesson.steps.length;
  const unplaced = index.unplaced.length;
  const pdfPages = useMemo(() => (open ? planHandout(lesson, doc, scene, { sheet }).pages.length : 0), [open, lesson, doc, scene, sheet]);
  // Paper size matters only for a canvas, which is cut into pages; a note's pages keep their own shape.
  const paged = !!doc.pages?.length;

  const run = async (kind: Kind) => {
    if (running.current) return;
    const abort = new AbortController();
    running.current = abort;
    const progress = (done: number, total: number) => setJob((j) => (j && j.abort === abort ? { ...j, done, total } : j));
    setJob({ kind, done: 0, total: 0, abort });
    const stem = fileStem(lesson.title);
    try {
      if (kind === "page") {
        const html = await buildWebPage(lesson, doc, source, { thumbnail, signal: abort.signal, onProgress: progress });
        abort.signal.throwIfAborted();
        downloadBlob(new Blob([html], { type: "text/html" }), `${stem}.html`);
        ui.toast({ tone: "success", message: `Saved “${stem}.html”. Open it in any browser and press → or Space for each step.` });
      } else {
        const pdf = await buildHandout(lesson, doc, scene, { sheet }, { signal: abort.signal, onProgress: progress });
        abort.signal.throwIfAborted();
        downloadBlob(new Blob([pdf as BlobPart], { type: "application/pdf" }), `${stem}.pdf`);
        ui.toast({ tone: "success", message: `Saved “${stem}.pdf”, ${plural(pdfPages, "page")} for your students.` });
      }
      setSaved((s) => new Set(s).add(kind));
    } catch (e) {
      if (!aborted(e)) ui.toast({ tone: "error", message: `Could not export: ${message(e)}` });
    } finally {
      if (running.current === abort) running.current = null;
      setJob((j) => (j?.abort === abort ? null : j));
    }
  };

  const saveBundle = () => {
    void session
      .flush()
      .then(() => downloadBlob(new Blob([writeBundle(lesson, source, APP_NAME) as BlobPart], { type: BUNDLE_MIME }), bundleFileName(lesson)))
      .catch((e: unknown) => ui.toast({ tone: "error", message: `Could not export: ${message(e)}` }));
  };

  const settings = lesson.settings;
  const choices: PresentChoices = {
    style: settings.style,
    speed: settings.speed,
    paper: settings.paper,
    background: settings.background,
    present: settings.present,
  };
  const choose = ({ style, ...rest }: Partial<PresentChoices>) => {
    const patch: Partial<LessonSettings> = style ? { ...rest, style } : rest;
    session.updateSettings(patch);
  };

  const busy = (kind: Kind) => job?.kind === kind;
  const progressText = (kind: Kind) => {
    if (!job || job.kind !== kind) return null;
    if (!job.total) return "Preparing…";
    return kind === "pdf" ? `Page ${Math.min(job.done + 1, job.total)} of ${job.total}…` : `Picture ${Math.min(job.done + 1, job.total)} of ${job.total}…`;
  };

  return (
    <Dialog open={open} onClose={onClose} title="Export" wide>
      <div className={styles.cards}>
        <section className={styles.card} aria-labelledby="export-page">
          <div className={styles.cardHead}>
            <span className={styles.cardIcon} aria-hidden="true">
              <Icon name="present" />
            </span>
            <div>
              <h3 id="export-page" className={styles.cardTitle}>
                Teaching page <span className={styles.ext}>.html</span>
              </h3>
              <p className={styles.cardText}>
                The {plural(steps, "step")} one key press at a time, for teaching or recording a lesson. Opens in any browser, offline.
              </p>
            </div>
          </div>
          <ul className={styles.keys}>
            <li>
              <Kbd shortcut="ArrowRight" /> or <Kbd shortcut="Space" /> next step
            </li>
            <li>
              <Kbd shortcut="ArrowLeft" /> back
            </li>
            <li>
              <Kbd shortcut="F" /> full screen
            </li>
            <li>
              <Kbd shortcut="H" /> hide the controls
            </li>
            <li>On a tablet: tap for the next step, long-press to hide the controls</li>
          </ul>

          {steps === 0 ? (
            <p className={styles.warn} role="status">
              <Icon name="alert" size="inline" /> There are no steps yet. Make some first, so there is something to reveal.
            </p>
          ) : (
            unplaced > 0 && (
              <div className={styles.warn} role="status">
                <Icon name="alert" size="s" />
                <span>
                  <strong>{plural(unplaced, "stroke")}</strong> {unplaced === 1 ? "isn’t" : "aren’t"} in a step, so the page never shows{" "}
                  {unplaced === 1 ? "it" : "them"}.
                </span>
                <span className={styles.warnActions}>
                  <Button size="s" onClick={() => session.placeRestAsStep()} disabled={!!job}>
                    Make {unplaced === 1 ? "it" : "them"} the last step
                  </Button>
                  <Button
                    size="s"
                    variant="ghost"
                    onClick={() => {
                      session.selectUnplaced();
                      onClose();
                    }}
                  >
                    Show me
                  </Button>
                </span>
              </div>
            )
          )}

          <div className={styles.action}>
            <Button variant="primary" icon={saved.has("page") ? "check" : "download"} busy={busy("page")} disabled={!steps || (!!job && !busy("page"))} onClick={() => void run("page")} data-autofocus>
              {busy("page") ? "Making the page…" : saved.has("page") ? "Download again" : "Download teaching page"}
            </Button>
            <span className={styles.meta} aria-live="polite">
              {progressText("page") ?? megabytes(estimateWebPage(source, doc))}
            </span>
            {busy("page") && (
              <Button size="s" variant="ghost" onClick={() => job?.abort.abort()}>
                Cancel
              </Button>
            )}
          </div>
        </section>

        <section className={styles.card} aria-labelledby="export-pdf">
          <div className={styles.cardHead}>
            <span className={styles.cardIcon} aria-hidden="true">
              <Icon name="file" />
            </span>
            <div>
              <h3 id="export-pdf" className={styles.cardTitle}>
                Notes for students <span className={styles.ext}>.pdf</span>
              </h3>
              <p className={styles.cardText}>All the notes on {plural(pdfPages, "page")}, with everything showing at once: no steps. Ink you hid stays out.</p>
            </div>
          </div>

          {!paged && (
            <div className={styles.options}>
              <span className={styles.optionLabel}>Paper size</span>
              <Segmented<SheetName>
                label="Paper size"
                value={sheet}
                onChange={(v) => {
                  setSheet(v);
                  remember(SHEET_KEY, v);
                }}
                options={[
                  { value: "a4", label: "A4" },
                  { value: "letter", label: "Letter" },
                ]}
              />
            </div>
          )}

          <div className={styles.action}>
            <Button variant={saved.has("page") && !saved.has("pdf") ? "primary" : "secondary"} icon={saved.has("pdf") ? "check" : "download"} busy={busy("pdf")} disabled={!pdfPages || (!!job && !busy("pdf"))} onClick={() => void run("pdf")}>
              {busy("pdf") ? "Making the PDF…" : saved.has("pdf") ? "Download again" : "Download PDF"}
            </Button>
            <span className={styles.meta} aria-live="polite">
              {progressText("pdf") ?? (pdfPages ? megabytes(estimateHandout(pdfPages)) : "Nothing to print yet")}
            </span>
            {busy("pdf") && (
              <Button size="s" variant="ghost" onClick={() => job?.abort.abort()}>
                Cancel
              </Button>
            )}
          </div>
        </section>
      </div>

      <section className={styles.present} aria-labelledby="export-present">
        <h3 id="export-present" className={styles.cardTitle}>
          How the teaching page presents
        </h3>
        <p className={styles.cardText}>
          The page opens with these and keeps them wherever it goes. Whoever presents it can still change them, for that
          time only, with its <Icon name="settings" size="inline" /> button.
        </p>
        <PresentOptions columns value={choices} onChange={choose} />
      </section>

      <div className={styles.shared}>
        <TextField
          label="Corner text, on the page and the PDF"
          placeholder="e.g. Ms Rivera · Algebra 1 (optional)"
          value={lesson.settings.watermark}
          maxLength={MAX_WATERMARK}
          disabled={!!job}
          onChange={(e) => session.updateSettings({ watermark: e.currentTarget.value }, "watermark")}
        />
      </div>

      <div className={styles.backup}>
        <span>
          <strong>Lesson file</strong> (.revealnotes): a backup of this lesson and its notes, to open in RevealNotes on another device.
        </span>
        <Button size="s" variant="ghost" icon="download" onClick={saveBundle}>
          Save lesson file
        </Button>
      </div>
    </Dialog>
  );
}
