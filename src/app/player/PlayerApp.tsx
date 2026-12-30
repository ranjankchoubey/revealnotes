/** Presents the lesson an exported page carries. Nothing is saved and nothing leaves the page. */
import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { decodeDocument } from "../../format/decode";
import type { XDocument } from "../../format/types";
import type { Lesson } from "../../lesson/model";
import { picturePages } from "../../render/pictures";
import { EMBED_ID, readEmbed, type Embedded } from "../../share/embed";
import { PageSourceContext } from "../canvas/pages";
import { Presenter } from "../present/Presenter";
import { Splash } from "../Splash";

type Load = { embedded: Embedded; lesson: Lesson; doc: XDocument } | { error: string } | null;

function open(): { embedded: Embedded; lesson: Lesson; doc: XDocument } {
  const text = document.getElementById(EMBED_ID)?.textContent;
  if (!text) throw new Error("This page has no lesson in it.");
  const embedded = readEmbed(JSON.parse(text));
  const doc = decodeDocument(embedded.source.name, embedded.source.bytes);
  return { embedded, lesson: embedded.lesson, doc };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function PlayerApp() {
  const [load, setLoad] = useState<Load>(null);

  useEffect(() => {
    // After the first paint, so the loading screen shows while a large lesson is read.
    const t = setTimeout(() => {
      try {
        setLoad(open());
      } catch (e) {
        setLoad({ error: message(e) });
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const pages = useMemo(() => (load && "embedded" in load ? picturePages(load.embedded.pages) : null), [load]);

  if (!load) return <Splash />;
  if ("error" in load) return <Splash title="This lesson could not be opened" message={load.error} />;
  if (!load.lesson.steps.length) return <Splash title={load.lesson.title} message="This lesson has no steps." />;
  return (
    <Crash>
      <PageSourceContext value={pages}>
        <Presenter
          lesson={load.lesson}
          doc={load.doc}
          startStep={0}
          watermark={load.lesson.settings.watermark}
        />
      </PageSourceContext>
    </Crash>
  );
}

/** A crash shows a message instead of a blank page. */
class Crash extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: message(error) };
  }

  override render() {
    if (this.state.error) {
      return <Splash title="Something went wrong" message={`The lesson stopped playing: ${this.state.error}. Reload the page to start again.`} />;
    }
    return this.props.children;
  }
}
