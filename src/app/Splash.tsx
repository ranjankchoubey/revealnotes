import type { ReactNode } from "react";
import styles from "./Splash.module.css";

/** Full-screen waiting or blocking message. */
export function Splash({ title, message, children }: { title?: string; message?: string; children?: ReactNode }) {
  return (
    <div className={styles.splash} role={title ? "alert" : "status"} aria-busy={!title}>
      {!title && <div className={styles.spinner} aria-hidden="true" />}
      {title && <h1 className={styles.title}>{title}</h1>}
      {message && <p className={styles.message}>{message}</p>}
      {!title && !message && <span className="sr-only">Loading…</span>}
      {children}
    </div>
  );
}
