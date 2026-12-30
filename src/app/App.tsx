import { useEffect, useState, type ReactNode } from "react";
import { openPdfPages } from "../render/pdf";
import { Library } from "../storage/library";
import { PageSourceContext } from "./canvas/pages";
import { ErrorBoundary } from "./ErrorBoundary";
import { LibraryPage } from "./library/LibraryPage";
import { LibraryContext, LibraryService } from "./library/service";
import { PresentPage } from "./present/PresentPage";
import { navigate, useRoute } from "./router";
import { StudioPage } from "./studio/StudioPage";
import { Splash } from "./Splash";
import { UiProvider } from "./ui/UiProvider";

export function App() {
  return (
    <UiProvider>
      <ErrorBoundary>
        <PageSourceContext value={openPdfPages}>
          <LibraryGate>
            <Screens />
          </LibraryGate>
        </PageSourceContext>
      </ErrorBoundary>
    </UiProvider>
  );
}

function Screens() {
  const route = useRoute();
  const toLibrary = () => navigate({ page: "library" });
  switch (route.page) {
    case "library":
      return <LibraryPage />;
    case "studio":
      return (
        <ErrorBoundary key={route.id} onReset={toLibrary} resetLabel="Back to library">
          <StudioPage id={route.id} />
        </ErrorBoundary>
      );
    case "present":
      return (
        <ErrorBoundary key={`${route.id}/present`} onReset={toLibrary} resetLabel="Back to library">
          <PresentPage id={route.id} startStep={route.step} />
        </ErrorBoundary>
      );
  }
}

type Gate = { service: LibraryService } | { error: string } | null;

/** Opens the browser library once for the whole app. */
function LibraryGate({ children }: { children: ReactNode }) {
  const [gate, setGate] = useState<Gate>(null);
  useEffect(() => {
    let alive = true;
    Library.open().then(
      (lib) => {
        if (!alive) return lib.close();
        const service = new LibraryService(lib);
        void service.refresh();
        setGate({ service });
      },
      (e: unknown) => {
        if (alive) setGate({ error: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  if (!gate) return <Splash />;
  if ("error" in gate) {
    return (
      <Splash
        title="RevealNotes can’t keep lessons in this browser window"
        message={`Saving is blocked here (${gate.error}). Private windows and some privacy settings block it. Open RevealNotes in a normal window to make and keep lessons.`}
      />
    );
  }
  return <LibraryContext.Provider value={gate.service}>{children}</LibraryContext.Provider>;
}
