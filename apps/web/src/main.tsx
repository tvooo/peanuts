import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { applyHiddenAmounts } from "./app/hideAmounts";
import { takeLinks } from "./app/sync";
import "./globals.css";

applyHiddenAmounts();
const links = takeLinks();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App links={links} />
  </StrictMode>
);
