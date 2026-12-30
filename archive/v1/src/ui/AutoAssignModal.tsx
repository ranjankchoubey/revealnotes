import { useMemo, useState } from "react";
import type { CanvasDoc } from "../format/xcanvas";
import {
  autoSequenceByPages,
  detectDocumentPages,
  resetAllStepsToAlways,
} from "../lesson/clustering";
import { Icon, IconButton } from "./icons";

interface Props {
  doc: CanvasDoc;
  ids: string[];
  isOpen: boolean;
  onClose: () => void;
  onApply: (
    stages: Map<string, number>,
    names: Map<number, string>,
    stepCount: number,
    message: string,
  ) => void;
}

export type AutoAssignStrategy = "pages" | "reset";

export function AutoAssignModal({ doc, ids, isOpen, onClose, onApply }: Props) {
  const detectedPages = useMemo(() => detectDocumentPages(doc), [doc]);
  const pageCount = detectedPages.length;

  const [strategy, setStrategy] = useState<AutoAssignStrategy>("pages");
  const [keepFirstPageAlways, setKeepFirstPageAlways] = useState(false);

  const preview = useMemo(() => {
    if (strategy === "pages") {
      const res = autoSequenceByPages(doc, ids, { keepFirstPageAlways });
      const desc =
        pageCount > 1
          ? keepFirstPageAlways
            ? `Page 1 stays visible from start (Always). Pages 2..${pageCount} become Steps 1..${res.stepCount}.`
            : `Each page reveals sequentially: Page 1 → Step 1, Page 2 → Step 2... (${res.stepCount} steps total).`
          : `Single page document. All strokes will be in Step 1.`;
      return {
        stages: res.stages,
        names: res.names,
        stepCount: res.stepCount,
        desc,
        valid: res.stepCount > 0,
      };
    }

    // reset
    const stages = resetAllStepsToAlways(ids);
    return {
      stages,
      names: new Map<number, string>(),
      stepCount: 0,
      desc: "Moves all strokes back to Step 0 (Always visible from start).",
      valid: true,
    };
  }, [doc, ids, strategy, keepFirstPageAlways, pageCount]);

  if (!isOpen) return null;

  const handleApply = () => {
    if (!preview.valid && strategy !== "reset") return;
    const msg =
      strategy === "reset"
        ? "Reset all strokes to Always."
        : `Auto-assigned ${preview.stepCount} steps (${strategy}).`;
    onApply(preview.stages, preview.names, preview.stepCount, msg);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card auto-assign-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Icon name="sparkle" />
            <h3>Auto-Assign Steps</h3>
          </div>
          <IconButton icon="close" onClick={onClose} title="Close" />
        </div>

        <div className="modal-body">
          {/* Document Summary */}
          <div className="doc-analysis-box">
            <div className="analysis-row">
              <span className="analysis-label">Pages / Sections:</span>
              <span className="analysis-val">
                {pageCount} {pageCount === 1 ? "page" : "pages"}{" "}
                {doc.pages ? "(.xnote notebook)" : "(.xcanvas)"}
              </span>
            </div>
            <div className="analysis-row">
              <span className="analysis-label">Total Strokes:</span>
              <span className="analysis-val">{doc.items.length} strokes</span>
            </div>
          </div>

          {/* Strategy List */}
          <div className="strategy-list">
            {/* Strategy 1: Page by Page */}
            <label className={"strategy-option" + (strategy === "pages" ? " selected" : "")}>
              <input
                type="radio"
                name="strategy"
                checked={strategy === "pages"}
                onChange={() => setStrategy("pages")}
              />
              <div className="strategy-info">
                <div className="strategy-title">
                  Page by Page
                  <span className="badge-best">{pageCount} {pageCount === 1 ? "Page" : "Pages"}</span>
                </div>
                <div className="strategy-desc">
                  {pageCount > 1
                    ? "Treats each page or visual section as a separate presentation step."
                    : "Single page note. Assigns the entire page as Step 1."}
                </div>
                {strategy === "pages" && pageCount > 1 && (
                  <label
                    className="page-toggle-row"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={keepFirstPageAlways}
                      onChange={(e) => setKeepFirstPageAlways(e.target.checked)}
                    />
                    <span>Keep Page 1 always visible from start</span>
                  </label>
                )}
              </div>
            </label>

            {/* Strategy 2: Reset to Always */}
            <label className={"strategy-option" + (strategy === "reset" ? " selected" : "")}>
              <input
                type="radio"
                name="strategy"
                checked={strategy === "reset"}
                onChange={() => setStrategy("reset")}
              />
              <div className="strategy-info">
                <div className="strategy-title">Reset to Always</div>
                <div className="strategy-desc">
                  Remove all reveal steps; make all strokes visible from the beginning (Step 0).
                </div>
              </div>
            </label>
          </div>

          {/* Preview banner */}
          <div className="preview-banner">
            <span className="preview-title">Preview:</span>
            <span className="preview-desc">{preview.desc}</span>
          </div>

          {/* In-canvas tip */}
          <div className="auto-assign-tip">
            <strong>Tip for granular reveals:</strong> Circle any equation, diagram, or answer on canvas with the <strong>Lasso</strong> tool, then tap <strong>Split as Step</strong>.
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            onClick={handleApply}
            disabled={!preview.valid && strategy !== "reset"}
          >
            {strategy === "reset"
              ? "Reset All to Always"
              : `Apply ${preview.stepCount} ${preview.stepCount === 1 ? "Step" : "Steps"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
