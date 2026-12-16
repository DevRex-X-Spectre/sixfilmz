import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

type ApiModule = {
  handleApiRequest(request: Request, path: string): Promise<Response>;
  apiPathFromUrl(url: string): string;
};

/**
 * Serves the same `/api/*` handler that runs as a Vercel Function inside the
 * Vite dev server, so `npm run dev` gives the full site, admin and API with
 * no extra tooling. Server variables come from `.env.local` (never exposed to
 * the browser: only `VITE_`-prefixed variables are, and none are used).
 */
function apiDevServer(): Plugin {
  return {
    name: "sixfilmz-api-dev",
    apply: "serve",
    config(_, { mode }) {
      const vars = loadEnv(mode, rootDir, "");
      for (const [key, value] of Object.entries(vars)) {
        if (process.env[key] === undefined) process.env[key] = value;
      }
    },
    configureServer(server) {
      server.middlewares.use("/api", async (req, res) => {
        try {
          const api = (await server.ssrLoadModule("/server/router.ts")) as ApiModule;
          const url = new URL(req.originalUrl ?? req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
          const headers = new Headers();
          for (const [name, value] of Object.entries(req.headers)) {
            if (Array.isArray(value)) value.forEach((item) => headers.append(name, item));
            else if (value !== undefined) headers.set(name, value);
          }
          const method = req.method ?? "GET";
          let body: Uint8Array | undefined;
          if (method !== "GET" && method !== "HEAD") {
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk as Buffer);
            body = new Uint8Array(Buffer.concat(chunks));
          }
          const response = await api.handleApiRequest(new Request(url, { method, headers, body }), api.apiPathFromUrl(url.href));
          res.statusCode = response.status;
          response.headers.forEach((value, name) => {
            if (name !== "set-cookie") res.setHeader(name, value);
          });
          const cookies = response.headers.getSetCookie();
          if (cookies.length > 0) res.setHeader("Set-Cookie", cookies);
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (error) {
          server.config.logger.error(`API error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "The local API crashed. See the dev server output." }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), apiDevServer()],
  define: {
    // The public media URL is not a secret (every media URL contains it). It is
    // inlined so the built-in fallback content also loads from R2.
    __MEDIA_BASE_URL__: JSON.stringify((loadEnv(mode, rootDir, "").R2_PUBLIC_BASE_URL ?? "").trim().replace(/\/+$/, "")),
  },
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "src"),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
}));
