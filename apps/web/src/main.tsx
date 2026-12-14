import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { takeLinks } from "./app/sync";
import "./globals.css";

const links = takeLinks();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App links={links} />
  </StrictMode>
);
