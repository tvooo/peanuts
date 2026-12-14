import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { takeEnrollLink } from "./app/sync";
import "./globals.css";

const link = takeEnrollLink();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App link={link} />
  </StrictMode>
);
