import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./app/styles/tokens.css";
import "./app/styles/base.css";
import { App } from "./app/App";
import { initTheme } from "./app/theme";

initTheme();

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element.");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline use, and installing as an app: the built site only (over https, or on localhost), never the dev server.
if (import.meta.env.PROD && window.isSecureContext && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((e: unknown) => console.warn("RevealNotes will not work offline:", e));
  });
}
