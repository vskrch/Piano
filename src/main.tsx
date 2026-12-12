import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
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
      <App />
    </StrictMode>,
  );
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js");
  });
}
