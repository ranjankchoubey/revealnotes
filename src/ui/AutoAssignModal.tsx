import { useMemo, useState } from "react";
import type { CanvasDoc } from "../format/xcanvas";
import {
  analyzeDocumentColors,
  autoSequenceByColor,
  autoSequenceByLines,
  autoSequenceBySections,
  resetAllStepsToAlways,
} from "../lesson/clustering";
import { Icon, IconButton } from "./icons";

interface Props {
  doc: CanvasDoc;
  ids: string[];
  isOpen: boolean;
  onClose: () => void;
  onApply: (stages: Map<string, number>, stepCount: number, message: string) => void;
}

export type AutoAssignStrategy = "accent" | "sections" | "lines" | "reset";

export function AutoAssignModal({ doc, ids, isOpen, onClose, onApply }: Props) {
  const analysis = useMemo(() => analyzeDocumentColors(doc), [doc]);
  const [strategy, setStrategy] = useState<AutoAssignStrategy>(
    analysis.hasAccents ? "accent" : "sections",
  );
  const [targetSteps, setTargetSteps] = useState(5);

  const preview = useMemo(() => {
    if (strategy === "accent") {
      const res = autoSequenceByColor(doc, ids, "lr");
      if (!res) {
        return {
          stages: new Map<string, number>(),
          stepCount: 0,
          desc: "No distinct accent ink detected. Choose 'Divide into Steps' below.",
          valid: false,
        };
      }
      return {
        stages: res.stages,
        stepCount: res.stepCount,
        desc: `Keeps base ink in Always; reveals ${res.accentCount} accent strokes across ${res.stepCount} steps.`,
        valid: true,
      };
    }

    if (strategy === "sections") {
      const res = autoSequenceBySections(doc, ids, targetSteps);
      return {
        stages: res.stages,
        stepCount: res.stepCount,
        desc: `Divides the document vertically into ${res.stepCount} sequential reveal steps.`,
        valid: res.stepCount > 0,
      };
    }

    if (strategy === "lines") {
      const res = autoSequenceByLines(doc, ids, 10);
      return {
        stages: res.stages,
        stepCount: res.stepCount,
        desc: `Groups strokes into ${res.stepCount} line & paragraph presentation blocks.`,
        valid: res.stepCount > 0,
      };
    }

    // reset
    const stages = resetAllStepsToAlways(ids);
    return {
      stages,
      stepCount: 0,
      desc: "Moves all strokes back to Step 0 (Always visible from start).",
      valid: true,
    };
  }, [doc, ids, strategy, targetSteps]);

  if (!isOpen) return null;

  const handleApply = () => {
    if (!preview.valid && strategy !== "reset") return;
    const msg =
      strategy === "reset"
        ? "Reset all strokes to Always."
        : `Auto-assigned ${preview.stepCount} presentation steps.`;
    onApply(preview.stages, preview.stepCount, msg);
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
          {/* Document Ink Summary */}
          <div className="doc-analysis-box">
            <div className="analysis-row">
              <span className="analysis-label">Total Strokes:</span>
              <span className="analysis-val">{analysis.totalStrokes}</span>
            </div>
            <div className="analysis-row">
              <span className="analysis-label">Dominant Ink:</span>
              <span className="analysis-val">
                <span className="color-pip" style={{ background: analysis.dominantHex }} />
                {analysis.dominantCount} strokes
              </span>
            </div>
            {analysis.hasAccents ? (
              <div className="analysis-row">
                <span className="analysis-label">Accent Notes:</span>
                <span className="analysis-val accent-highlight">
                  {analysis.accentStrokesCount} strokes ({analysis.accentColors.length} colors)
                </span>
              </div>
            ) : (
              <div className="analysis-row">
                <span className="analysis-label">Note Style:</span>
                <span className="analysis-val muted">Monochrome (single primary ink)</span>
              </div>
            )}
          </div>

          {/* Strategies */}
          <div className="strategy-list">
            {/* Strategy 1: Accent Colors */}
            <label
              className={
                "strategy-option" +
                (strategy === "accent" ? " selected" : "") +
                (!analysis.hasAccents ? " disabled" : "")
              }
            >
              <input
                type="radio"
                name="strategy"
                checked={strategy === "accent"}
                disabled={!analysis.hasAccents}
                onChange={() => setStrategy("accent")}
              />
              <div className="strategy-info">
                <div className="strategy-title">
                  By Accent Colors
                  {analysis.hasAccents && <span className="badge-rec">Recommended</span>}
                </div>
                <div className="strategy-desc">
                  Keep base ink visible from start; reveal annotations & highlights as steps.
                </div>
              </div>
            </label>

            {/* Strategy 2: Sections / Target Steps */}
            <label
              className={"strategy-option" + (strategy === "sections" ? " selected" : "")}
            >
              <input
                type="radio"
                name="strategy"
                checked={strategy === "sections"}
                onChange={() => setStrategy("sections")}
              />
              <div className="strategy-info">
                <div className="strategy-title">Divide into Target Steps</div>
                <div className="strategy-desc">
                  Evenly partition note into a controlled number of reveal steps top-to-bottom.
                </div>
                {strategy === "sections" && (
                  <div className="step-picker-row">
                    <span className="picker-lbl">Steps:</span>
                    {[3, 4, 5, 6, 8, 10].map((num) => (
                      <button
                        key={num}
                        type="button"
                        className={"step-count-btn" + (targetSteps === num ? " active" : "")}
                        onClick={(e) => {
                          e.preventDefault();
                          setTargetSteps(num);
                        }}
                      >
                        {num}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </label>

            {/* Strategy 3: By Lines */}
            <label className={"strategy-option" + (strategy === "lines" ? " selected" : "")}>
              <input
                type="radio"
                name="strategy"
                checked={strategy === "lines"}
                onChange={() => setStrategy("lines")}
              />
              <div className="strategy-info">
                <div className="strategy-title">By Lines & Blocks</div>
                <div className="strategy-desc">
                  Group strokes by line/paragraph proximity (max 10 steps).
                </div>
              </div>
            </label>

            {/* Strategy 4: Reset to Always */}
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
                  Remove all reveal steps; make all strokes visible from the beginning.
                </div>
              </div>
            </label>
          </div>

          {/* Preview banner */}
          <div className="preview-banner">
            <span className="preview-title">Preview:</span>
            <span className="preview-desc">{preview.desc}</span>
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
              : `Apply ${preview.stepCount} Steps`}
          </button>
        </div>
      </div>
    </div>
  );
}
