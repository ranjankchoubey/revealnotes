import { useCallback, useMemo, useRef, useState } from "react";
import { writeBundle, bundleFileName, BUNDLE_MIME } from "../../storage/bundle";
import type { LessonSummary } from "../../storage/library";
import { navigate } from "../router";
import { setThemePref, useTheme } from "../theme";
import { Button, IconButton } from "../ui/Button";
import { TextField } from "../ui/controls";
import { Dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { TooltipGroup } from "../ui/Tooltip";
import { useUi } from "../ui/UiProvider";
import { askPersistentStorage, downloadBlob, plural, timeAgo, useFileDrop } from "../util";
import { IMPORT_ACCEPT, importFiles, type ImportOutcome } from "./importer";
import styles from "./LibraryPage.module.css";
import { useLibrary, useSummaries } from "./service";
import { APP_NAME } from "../version";

export function LibraryPage() {
  const service = useLibrary();
  const summaries = useSummaries();
  const ui = useUi();
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<LessonSummary | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const report = useCallback(
    (results: ImportOutcome[]) => {
      const ok = results.filter((r) => r.ok);
      const failed = results.filter((r) => !r.ok);
      for (const f of failed) ui.toast({ tone: "error", message: `${f.name}: ${f.error}` });
      if (!ok.length) return;
      void askPersistentStorage();
      const notes = ok.flatMap((r) => r.notes);
      if (ok.length === 1 && !failed.length) {
        navigate({ page: "studio", id: ok[0].id });
        if (notes.length) ui.toast({ message: notes.join("\n") });
        return;
      }
      ui.toast({ tone: "success", message: `Added ${plural(ok.length, "lesson")}.${notes.length ? `\n${notes.join("\n")}` : ""}` });
    },
    [ui],
  );

  const onFiles = useCallback(
    async (files: File[]) => {
      if (busy || !files.length) return;
      setBusy("Reading…");
      try {
        report(await importFiles(files, { service, ask: ui.ask, progress: setBusy }));
      } finally {
        setBusy(null);
      }
    },
    [busy, report, service, ui],
  );

  const dragging = useFileDrop((files) => void onFiles(files), !busy);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (summaries ?? []).filter((s) => !q || s.title.toLowerCase().includes(q) || s.sourceName.toLowerCase().includes(q));
  }, [summaries, query]);

  const exportLesson = async (s: LessonSummary) => {
    try {
      const loaded = await service.library.load(s.id);
      if (!loaded) return;
      downloadBlob(new Blob([writeBundle(loaded.lesson, loaded.source, APP_NAME) as BlobPart], { type: BUNDLE_MIME }), bundleFileName(loaded.lesson));
    } catch (e) {
      ui.toast({ tone: "error", message: `Could not export “${s.title}”: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  const remove = async (s: LessonSummary) => {
    const ok = await ui.confirm({
      title: `Delete “${s.title}”?`,
      message: "The lesson and its copy of the notes are removed from this browser. Your original notes file is not affected.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (ok) await service.remove(s.id);
  };

  const duplicate = async (s: LessonSummary) => {
    const id = await service.duplicate(s.id);
    if (id) ui.toast({ tone: "success", message: `Made a copy of “${s.title}”.` });
  };

  const pick = () => input.current?.click();
  const empty = summaries !== null && summaries.length === 0;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.logo} aria-hidden="true">
            <Icon name="layers" size="s" />
          </span>
          <span className={styles.name}>RevealNotes</span>
        </div>
        <div className={styles.headerActions}>
          <TooltipGroup>
            <ThemeMenu />
          </TooltipGroup>
          {!empty && (
            <Button variant="primary" icon="plus" onClick={pick} busy={!!busy}>
              New lesson
            </Button>
          )}
        </div>
      </header>

      <main className={styles.main}>
        {summaries === null ? null : empty ? (
          <EmptyLibrary onPick={pick} busy={busy} />
        ) : (
          <>
            <div className={styles.toolbar}>
              <h1 className={styles.heading}>Your lessons</h1>
              {summaries.length > 6 && (
                <label className={styles.search}>
                  <Icon name="search" size="s" />
                  <input
                    type="search"
                    placeholder="Search lessons"
                    aria-label="Search lessons"
                    value={query}
                    onChange={(e) => setQuery(e.currentTarget.value)}
                  />
                </label>
              )}
            </div>
            {busy && (
              <p className={styles.busy} role="status">
                {busy}
              </p>
            )}
            <ul className={styles.grid} aria-label="Lessons">
              {shown.map((s) => (
                <LessonCard
                  key={s.id}
                  summary={s}
                  onRename={() => setRenaming(s)}
                  onDuplicate={() => void duplicate(s)}
                  onExport={() => void exportLesson(s)}
                  onDelete={() => void remove(s)}
                />
              ))}
            </ul>
            {!shown.length && <p className={styles.none}>No lessons match “{query}”.</p>}
            <p className={styles.footnote}>
              Lessons are kept in this browser. To back one up or move it to another device, use <em>Export lesson file</em>{" "}
              and open that file here or anywhere RevealNotes runs.
            </p>
          </>
        )}
      </main>

      <input
        ref={input}
        type="file"
        accept={IMPORT_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          void onFiles(files);
        }}
      />

      {dragging && (
        <div className={styles.dropOverlay} aria-hidden="true">
          <div className={styles.dropCard}>
            <Icon name="upload" size="l" />
            <span>Drop notes or lesson files to add them</span>
          </div>
        </div>
      )}

      <RenameDialog
        summary={renaming}
        onClose={() => setRenaming(null)}
        onSave={async (title) => {
          if (renaming) await service.rename(renaming.id, title);
          setRenaming(null);
        }}
      />
    </div>
  );
}

function EmptyLibrary({ onPick, busy }: { onPick: () => void; busy: string | null }) {
  return (
    <section className={styles.empty} aria-labelledby="empty-title">
      <div className={styles.emptyIcon} aria-hidden="true">
        <Icon name="sparkle" size="l" />
      </div>
      <h1 id="empty-title" className={styles.emptyTitle}>
        Turn your handwritten notes into a lesson
      </h1>
      <p className={styles.emptyText}>
        Open a page from XNotes and decide what appears when. Then teach it one step at a time, as if you were writing
        it live.
      </p>
      <Button variant="primary" icon="upload" onClick={onPick} busy={!!busy}>
        {busy ?? "Open notes file"}
      </Button>
      <p className={styles.emptyHint}>or drop a .xcanvas, .xnote or .revealnotes file anywhere on this page</p>
      <ol className={styles.howto}>
        <li>
          <span className={styles.howtoNum}>1</span>
          <span>
            <strong>Open notes</strong> exported from XNotes. They stay on this device.
          </span>
        </li>
        <li>
          <span className={styles.howtoNum}>2</span>
          <span>
            <strong>Make steps:</strong> let RevealNotes suggest them, then select ink and move it between steps.
          </span>
        </li>
        <li>
          <span className={styles.howtoNum}>3</span>
          <span>
            <strong>Present</strong> and reveal each step with a tap, a click or a clicker.
          </span>
        </li>
      </ol>
    </section>
  );
}

function Thumbnail({ blob, title }: { blob: Blob | null; title: string }) {
  const attach = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img || !blob) return;
      const url = URL.createObjectURL(blob);
      img.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [blob],
  );
  return blob ? (
    <img ref={attach} className={styles.thumb} alt="" draggable={false} />
  ) : (
    <div className={styles.thumbEmpty} aria-hidden="true" title={title}>
      <Icon name="file" size="l" />
    </div>
  );
}

function LessonCard({
  summary: s,
  onRename,
  onDuplicate,
  onExport,
  onDelete,
}: {
  summary: LessonSummary;
  onRename: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onDelete: () => void;
}) {
  const open = () => navigate({ page: "studio", id: s.id });
  return (
    <li className={styles.card}>
      <a className={styles.cardLink} href={`#/lesson/${encodeURIComponent(s.id)}`} tabIndex={-1} aria-hidden="true">
        <Thumbnail blob={s.thumbnail} title={s.title} />
      </a>
      <div className={styles.cardBody}>
        <div className={styles.cardText}>
          <h2 className={styles.cardTitle}>
            <a href={`#/lesson/${encodeURIComponent(s.id)}`}>{s.title}</a>
          </h2>
          <p className={styles.cardMeta}>
            {s.steps ? plural(s.steps, "step") : "No steps yet"} · {timeAgo(s.updatedAt)}
          </p>
        </div>
        <Menu
          label={`${s.title} actions`}
          entries={[
            { label: "Open", icon: "edit", onSelect: open },
            { label: "Present", icon: "present", onSelect: () => navigate({ page: "present", id: s.id, step: null }), disabled: !s.steps },
            { kind: "separator" },
            { label: "Rename…", icon: "edit", onSelect: onRename },
            { label: "Duplicate", icon: "copy", onSelect: onDuplicate },
            { label: "Export lesson file", icon: "download", onSelect: onExport },
            { kind: "separator" },
            { label: "Delete…", icon: "trash", danger: true, onSelect: onDelete },
          ]}
        >
          {(props) => <IconButton icon="more" label="Lesson actions" size="s" tooltip={false} {...props} />}
        </Menu>
      </div>
      <p className={styles.cardSource} title={s.sourceName}>
        <Icon name="file" size="inline" /> {s.sourceName}
      </p>
    </li>
  );
}

function RenameDialog({
  summary,
  onClose,
  onSave,
}: {
  summary: LessonSummary | null;
  onClose: () => void;
  onSave: (title: string) => Promise<void>;
}) {
  return (
    <Dialog open={!!summary} onClose={onClose} title="Rename lesson">
      {summary && (
        <form
          id="rename-form"
          onSubmit={(e) => {
            e.preventDefault();
            const title = new FormData(e.currentTarget).get("title");
            void onSave(typeof title === "string" ? title : "");
          }}
        >
          <TextField label="Title" name="title" defaultValue={summary.title} data-autofocus required maxLength={200} />
          <div className={styles.dialogActions}>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit">
              Rename
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function ThemeMenu() {
  const { pref, theme } = useTheme();
  return (
    <Menu
      label="Appearance"
      entries={[
        { kind: "heading", label: "Appearance" },
        { label: "Match system", icon: "monitor", radio: true, checked: pref === "system", onSelect: () => setThemePref("system") },
        { label: "Light", icon: "sun", radio: true, checked: pref === "light", onSelect: () => setThemePref("light") },
        { label: "Dark", icon: "moon", radio: true, checked: pref === "dark", onSelect: () => setThemePref("dark") },
      ]}
    >
      {(props) => <IconButton icon={theme === "dark" ? "moon" : "sun"} label="Appearance" {...props} />}
    </Menu>
  );
}
