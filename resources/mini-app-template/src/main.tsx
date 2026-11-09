import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ToastProvider } from "./components/toast";
import "./index.css";

// Inside Tilde, the runtime installs window.tilde before this script runs.
// Outside Tilde (`npm run dev`), an in-memory mock stands in for it.
if (import.meta.env.DEV && !("tilde" in window)) {
  const { installMockTilde } = await import("./tilde/mock");
  installMockTilde();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
);
