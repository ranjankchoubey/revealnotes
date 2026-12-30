import { useRef, useState } from "react";
import { isNoteFileName } from "../../format/decode";
import {
  MAX_WATERMARK,
  REVEAL_STYLES,
  stepLabel,
  type BackgroundChoice,
  type Paper,
  type RevealStyle,
  type StepId,
  type UnplacedInk,
} from "../../lesson/model";
import type { Camera } from "../canvas/camera";
import { rememberDocument } from "../decode/cache";
import { SPEEDS, STYLE_LABELS } from "../present/PresentOptions";
import { decodeFile } from "../decode/client";
import { Button, IconButton } from "../ui/Button";
import { Segmented, Slider, TextField } from "../ui/controls";
import { Icon } from "../ui/Icon";
import { useUi } from "../ui/UiProvider";
import { plural } from "../util";
import styles from "./Studio.module.css";
import { useSession, useStudio } from "./useStudio";

export function Inspector({ camera, onClose }: { camera: Camera; onClose: () => void }) {
  const focus = useStudio((s) => s.focus);
  return (
    <aside className={styles.right} aria-label={focus?.kind === "step" ? "Step settings" : "Lesson settings"}>
      <IconButton className={styles.drawerClose} icon="close" label="Hide settings" size="s" tooltip={false} onClick={onClose} />
      {focus?.kind === "step" ? <StepInspector key={focus.id} id={focus.id} camera={camera} /> : <LessonInspector />}
    </aside>
  );
}

function StepInspector({ id, camera }: { id: StepId; camera: Camera }) {
  const session = useSession();
  const lesson = useStudio((s) => s.lesson);
  const index = useStudio((s) => s.index);
  const i = index.stepIndex.get(id) ?? -1;
  const step = lesson.steps[i];
  if (!step) return null;
  const count = index.byStep[i]?.length ?? 0;

  return (
    <div className={styles.inspector}>
      <div className={styles.inspectorHead}>
        <p className={styles.eyebrow}>
          Step {i + 1} of {lesson.steps.length}
        </p>
        <h2 className={styles.inspectorTitle}>{stepLabel(step, i)}</h2>
      </div>

      <TextField
        label="Title"
        placeholder={`Step ${i + 1}`}
        value={step.title}
        maxLength={120}
        onChange={(e) => session.updateStep(id, { title: e.currentTarget.value }, `title:${id}`)}
      />

      <label className={styles.field}>
        <span className={styles.fieldLabel}>How it appears</span>
        <select
          className={styles.select}
          value={step.style ?? ""}
          onChange={(e) => session.updateStep(id, { style: (e.currentTarget.value || null) as RevealStyle | null })}
        >
          <option value="">Lesson default ({STYLE_LABELS[lesson.settings.style].toLowerCase()})</option>
          {REVEAL_STYLES.map((s) => (
            <option key={s} value={s}>
              {STYLE_LABELS[s]}
            </option>
          ))}
        </select>
      </label>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>Camera</span>
        <p className={styles.help}>
          {step.view
            ? "Moves to the saved view when this step appears."
            : "Automatic: follows the new ink when it would appear off screen."}
        </p>
        <div className={styles.row}>
          <Button size="s" icon="target" onClick={() => session.setStepView(id, camera.visible())}>
            {step.view ? "Save current view" : "Use current view"}
          </Button>
          {step.view && (
            <>
              <Button size="s" variant="ghost" onClick={() => void camera.fit(step.view!, { animate: 320, margin: 0 })}>
                Show
              </Button>
              <Button size="s" variant="ghost" onClick={() => session.setStepView(id, null)}>
                Automatic
              </Button>
            </>
          )}
        </div>
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>Ink</span>
        <p className={styles.help}>{count ? `${plural(count, "item")} appear in this step.` : "Nothing appears yet: select ink and press + next to this step."}</p>
        {count > 0 && (
          <div className={styles.row}>
            <Button size="s" icon="lasso" onClick={() => session.select(session.keysOf({ kind: "step", id }))}>
              Select ink
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function LessonInspector() {
  const session = useSession();
  const ui = useUi();
  const lesson = useStudio((s) => s.lesson);
  const doc = useStudio((s) => s.doc);
  const index = useStudio((s) => s.index);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { settings } = lesson;
  const speedAt = Math.max(0, SPEEDS.findIndex((v) => v >= settings.speed - 1e-9));

  const replace = async (file: File) => {
    if (!isNoteFileName(file.name)) {
      ui.toast({ tone: "error", message: "Choose an XNotes notes file (.xcanvas or .xnote)." });
      return;
    }
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const next = await decodeFile(file.name, bytes);
      const source = { name: file.name, format: next.format, bytes };
      const plan = session.planReplace(next, source);
      const r = plan.report;
      const found = r.kept + r.moved;
      const ok = await ui.confirm({
        title: r.doubtful ? "These look like different notes" : "Update the notes?",
        message: (
          <>
            <p>
              {plural(found, "item")} of the lesson {found === 1 ? "was" : "were"} found in {file.name}
              {r.moved ? ` (${r.moved} moved or touched up)` : ""}. {r.removed ? `${plural(r.removed, "item")} no longer exist. ` : ""}
              {r.added.length ? `${plural(r.added.length, "new item")} will wait for you to place them.` : ""}
            </p>
            {r.doubtful && <p>Most of the lesson’s ink is missing from this file. Updating would lose most of your steps’ content.</p>}
            <p>Undo history starts over after updating.</p>
          </>
        ),
        confirmLabel: "Update notes",
        danger: r.doubtful,
      });
      if (!ok) return;
      await plan.apply();
      rememberDocument(lesson.id, source, next);
      ui.toast({ tone: "success", message: `Notes updated from ${file.name}.` });
    } catch (e) {
      ui.toast({ tone: "error", message: `Could not update the notes: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.inspector}>
      <div className={styles.inspectorHead}>
        <p className={styles.eyebrow}>Lesson</p>
        <h2 className={styles.inspectorTitle}>{lesson.title}</h2>
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>Paper</span>
        <Segmented<Paper>
          label="Paper"
          stretch
          value={settings.paper}
          onChange={(paper) => session.updateSettings({ paper })}
          options={[
            { value: "auto", label: "As written" },
            { value: "light", label: "Light", icon: "sun" },
            { value: "dark", label: "Dark", icon: "moon" },
          ]}
        />
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>Background</span>
        <Segmented<BackgroundChoice>
          label="Background"
          stretch
          value={settings.background}
          onChange={(background) => session.updateSettings({ background })}
          options={[
            { value: "dots", label: "Dots" },
            { value: "grid", label: "Grid" },
            { value: "lines", label: "Lines" },
            { value: "plain", label: "Plain" },
          ]}
        />
      </div>

      <label className={styles.field}>
        <span className={styles.fieldLabel}>Steps appear by</span>
        <select
          className={styles.select}
          value={settings.style}
          onChange={(e) => session.updateSettings({ style: e.currentTarget.value as RevealStyle })}
        >
          {REVEAL_STYLES.map((s) => (
            <option key={s} value={s}>
              {STYLE_LABELS[s]}
            </option>
          ))}
        </select>
      </label>

      <Slider
        label="Speed"
        value={speedAt}
        min={0}
        max={SPEEDS.length - 1}
        step={1}
        format={(v) => `${SPEEDS[v]}×`}
        onChange={(v) => session.updateSettings({ speed: SPEEDS[v] }, "speed")}
      />

      <div className={styles.field}>
        <span className={styles.fieldLabel}>Ink not in a step</span>
        <Segmented<UnplacedInk>
          label="Ink not in a step"
          stretch
          value={settings.unplaced}
          onChange={(unplaced) => session.updateSettings({ unplaced })}
          options={[
            { value: "show", label: "Show", icon: "eye" },
            { value: "hide", label: "Hide", icon: "eyeOff" },
          ]}
        />
        <p className={styles.help}>
          {settings.unplaced === "show"
            ? "Shown from the start when presenting, so nothing you forgot to put in a step goes missing."
            : "Not shown when presenting until you put it in a step."}
        </p>
      </div>

      <div>
        <TextField
          label="Corner text"
          placeholder="e.g. Ms Rivera · Algebra 1"
          value={settings.watermark}
          maxLength={MAX_WATERMARK}
          onChange={(e) => session.updateSettings({ watermark: e.currentTarget.value }, "watermark")}
        />
        <p className={styles.help}>Shown small in a corner while presenting and in exports. Leave empty for none.</p>
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>Overview</span>
        <dl className={styles.stats}>
          <dt>Steps</dt>
          <dd>{lesson.steps.length}</dd>
          <dt>From the start</dt>
          <dd>{index.always.length}</dd>
          <dt>Hidden</dt>
          <dd>{index.hidden.length}</dd>
          {index.unplaced.length > 0 && (
            <>
              <dt>Not in a step</dt>
              <dd className={styles.warnText}>{index.unplaced.length}</dd>
            </>
          )}
        </dl>
      </div>

      <div className={styles.field}>
        <span className={styles.fieldLabel}>Notes file</span>
        <p className={styles.fileName}>
          <Icon name="file" size="inline" /> {lesson.source.name}
        </p>
        <p className={styles.help}>
          {doc.format === "xnote" ? `Notebook, ${plural(doc.pages?.length ?? 0, "page")}` : "Infinite canvas"} ·{" "}
          {plural(doc.items.length, "item")}
        </p>
        {doc.warnings.length > 0 && (
          <ul className={styles.warnings}>
            {doc.warnings.map((w) => (
              <li key={w.code + w.message}>{w.message}</li>
            ))}
          </ul>
        )}
        <div className={styles.row}>
          <Button size="s" icon="refresh" busy={busy} onClick={() => input.current?.click()}>
            Update from a newer file…
          </Button>
        </div>
        <p className={styles.help}>Wrote more in XNotes? Open the new version: your steps are kept.</p>
        <input
          ref={input}
          type="file"
          accept=".xcanvas,.xnote"
          hidden
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (f) void replace(f);
          }}
        />
      </div>
    </div>
  );
}
