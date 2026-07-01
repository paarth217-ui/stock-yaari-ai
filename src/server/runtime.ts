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
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
}
