import express, { type Express } from "express";
import net from "net";
import path from "path";

export function ensurePortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        console.log(`FinPulse dev server already running on http://localhost:${port}. Reusing existing server.`);
        resolve(false);
        return;
      }
      console.error(`Unable to check port ${port}:`, error.message);
      resolve(false);
    });
    probe.once("listening", () => {
      probe.close(() => resolve(true));
    });
    probe.listen(port, "0.0.0.0");
  });
}

export async function setupFrontendRuntime(app: Express) {
  if (process.env.NODE_ENV !== "production") {
    console.log("Injecting Vite dev middleware...");
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    const frontendAssetsPath = path.join(distPath, "assets");

    app.use((req, res, next) => {
      const requestedPath = req.path.toLowerCase();
      const isSourceMap = requestedPath.endsWith(".map");
      const isServerBundle =
        requestedPath.endsWith(".cjs") ||
        requestedPath.endsWith(".mjs") ||
        /(^|\/)server(?:[.-]|$)/.test(requestedPath);

      if (isSourceMap || isServerBundle) {
        return res.sendStatus(404);
      }
      return next();
    });
    app.use("/assets", express.static(frontendAssetsPath, {
      dotfiles: "deny",
      fallthrough: false,
      index: false
    }));
    app.get("/finpulse-mark.png", (_req, res) => {
      res.sendFile(path.join(distPath, "finpulse-mark.png"));
    });
    app.get("*", (req, res) => {
      if (path.extname(req.path)) return res.sendStatus(404);
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
}
