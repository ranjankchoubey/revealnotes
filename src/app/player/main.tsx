/**
 * Entry of exported lesson pages (share/embed.ts). Built on its own into one script and one stylesheet
 * (vite.player.config.ts) that the studio inlines into each exported page.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles/tokens.css";
import "../styles/base.css";
import { PlayerApp } from "./PlayerApp";

document.documentElement.dataset.theme = "dark";
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <PlayerApp />
    </StrictMode>,
  );
}
