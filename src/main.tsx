import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import "./ui/app.css";

const boot = document.getElementById("boot-fallback");
const root = document.getElementById("root");
if (!root) {
  if (boot) boot.hidden = false;
} else {
  if (boot) {
    boot.hidden = true;
    boot.setAttribute("aria-hidden", "true");
  }
  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const base = import.meta.env.BASE_URL;
    void navigator.serviceWorker.register(`${base}sw.js`, { scope: base, updateViaCache: "none" }).catch(console.warn);
  });
}
