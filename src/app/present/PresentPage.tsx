import { useEffect, useState } from "react";
import type { XDocument } from "../../format/types";
import type { Lesson } from "../../lesson/model";
import { documentFor } from "../decode/cache";
import { useLibrary } from "../library/service";
import { navigate } from "../router";
import { Splash } from "../Splash";
import { Button } from "../ui/Button";
import { Presenter } from "./Presenter";

type Load = { lesson: Lesson; doc: XDocument } | { error: string } | null;

export function PresentPage({ id, startStep }: { id: string; startStep: number | null }) {
  const service = useLibrary();
  const [load, setLoad] = useState<Load>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const loaded = await service.library.load(id);
      if (!loaded) throw new Error("This lesson is not in your library any more.");
      const doc = await documentFor(id, loaded.source);
      if (alive) setLoad({ lesson: loaded.lesson, doc });
    })().catch((e: unknown) => {
      if (alive) setLoad({ error: e instanceof Error ? e.message : String(e) });
    });
    return () => {
      alive = false;
    };
  }, [id, service]);

  if (!load) return <Splash />;
  if ("error" in load) {
    return (
      <Splash title="This lesson could not be opened" message={load.error}>
        <Button variant="primary" onClick={() => navigate({ page: "library" })}>
          Back to library
        </Button>
      </Splash>
    );
  }
  if (!load.lesson.steps.length) {
    return (
      <Splash title="This lesson has no steps yet" message="Make at least one step in the studio to present it.">
        <Button variant="primary" onClick={() => navigate({ page: "studio", id })}>
          Open in studio
        </Button>
      </Splash>
    );
  }
  return (
    <Presenter
      lesson={load.lesson}
      doc={load.doc}
      startStep={startStep ?? 0}
      onExit={() => navigate({ page: "studio", id })}
      watermark={load.lesson.settings.watermark}
    />
  );
}
