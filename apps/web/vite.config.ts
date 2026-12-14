import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig, type ProxyOptions } from "vite";

const server = process.env.PEANUTS_SERVER ?? "http://127.0.0.1:8090";

// WebKit refuses Secure cookies on http://localhost, so this proxy, and only it, renames the
// cookie and drops the attribute. The Host header is kept: the server compares it with Origin.
const endpoint: ProxyOptions = {
  target: server,
  changeOrigin: false,
  configure(proxy) {
    proxy.on("proxyReq", (request) => {
      const cookie = request.getHeader("cookie");
      if (typeof cookie === "string")
        request.setHeader("cookie", cookie.replace("peanuts-local=", "__Host-peanuts="));
    });
    proxy.on("proxyRes", (response) => {
      const cookies = response.headers["set-cookie"];
      if (!cookies) return;
      response.headers["set-cookie"] = cookies.map((c) =>
        c.replace("__Host-peanuts=", "peanuts-local=").replace("; Secure", "")
      );
    });
  },
};
// Exact paths: /events must not match /events.js
const proxy = { "^/(sync|spaces|codes|events|pair)$": endpoint };

// https://vite.dev/config/
export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/",
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src/"),
    },
  },
  plugins: [
    tailwindcss(),
    react(),
    // MobX decorators: plugin-react v6 is oxc-based and no longer runs Babel,
    // so the decorator transform runs as its own plugin.
    babel({
      plugins: [["@babel/plugin-proposal-decorators", { version: "2023-11" }]],
    }),
    {
      name: "configure-response-headers",
      configureServer: (server) => {
        server.middlewares.use((_req, res, next) => {
          res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
          res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
          next();
        });
      },
    },
  ],
  server: { proxy },
  preview: { proxy },
});
