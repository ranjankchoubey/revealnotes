import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./ui/Button";
import styles from "./ErrorBoundary.module.css";

interface Props {
  /** Where the user can go from the error screen, e.g. back to the library. */
  onReset?: () => void;
  resetLabel?: string;
  children: ReactNode;
}

/** Catches a crash in one screen and offers a way out instead of a blank page. Saved work is in the library. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("RevealNotes crashed:", error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={styles.screen} role="alert">
        <h1 className={styles.title}>Something went wrong</h1>
        <p className={styles.text}>
          RevealNotes hit an unexpected problem. Your lessons are saved in this browser; changes from the last second
          may be missing.
        </p>
        <pre className={styles.detail}>{error.message}</pre>
        <div className={styles.actions}>
          {this.props.onReset && (
            <Button
              variant="secondary"
              onClick={() => {
                this.setState({ error: null });
                this.props.onReset?.();
              }}
            >
              {this.props.resetLabel ?? "Go back"}
            </Button>
          )}
          <Button variant="primary" onClick={() => location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    );
  }
}
