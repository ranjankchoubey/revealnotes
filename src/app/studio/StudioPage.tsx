import { useEffect, useState } from "react";
import { forgetDocument, documentFor } from "../decode/cache";
import { makeThumbnail } from "../library/thumbnail";
import { useLibrary } from "../library/service";
import { navigate } from "../router";
import { Splash } from "../Splash";
import { Button } from "../ui/Button";
import { useUi } from "../ui/UiProvider";
import { StudioSession } from "./session";
import { Studio } from "./Studio";

type Load = { session: StudioSession } | { error: string } | null;

export function StudioPage({ id }: { id: string }) {
  const service = useLibrary();
  const ui = useUi();
  const [load, setLoad] = useState<Load>(null);

  useEffect(() => {
    let alive = true;
    let session: StudioSession | null = null;
    (async () => {
      const loaded = await service.library.load(id);
      if (!loaded) throw new Error("This lesson is not in your library any more. It may have been deleted in another tab.");
      const doc = await documentFor(id, loaded.source);
      if (!alive) return;
      session = new StudioSession(service.library, loaded.lesson, loaded.source, doc);
      setLoad({ session });
      const notes = [...loaded.warnings];
      if (doc.signature !== loaded.lesson.source.signature) {
        notes.push("These notes differ from the version the lesson was made with: check the steps, and place any new ink.");
      }
      if (notes.length) ui.toast({ message: notes.join("\n"), duration: 9000 });
    })().catch((e: unknown) => {
      if (alive) setLoad({ error: e instanceof Error ? e.message : String(e) });
    });

    return () => {
      alive = false;
      const s = session;
      if (!s) return;
      const before = s.getState();
      s.dispose();
      // Refresh the library card when the lesson changed.
      if (before.history.past.length || before.history.future.length) {
        void s
          .flush()
          .then(() => makeThumbnail(before.doc, before.lesson))
          .then((thumb) => (thumb ? service.setThumbnail(before.lesson, thumb) : service.refresh()))
          .catch(() => service.refresh());
      } else {
        void service.refresh();
      }
    };
  }, [id, service, ui]);

  if (!load) return <Splash />;
  if ("error" in load) {
    return (
      <Splash title="This lesson could not be opened" message={load.error}>
        <Button
          variant="primary"
          onClick={() => {
            forgetDocument(id);
            navigate({ page: "library" });
          }}
        >
          Back to library
        </Button>
      </Splash>
    );
  }
  return <Studio session={load.session} />;
}
