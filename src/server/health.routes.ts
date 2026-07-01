import type { Express } from "express";
import { getDatabaseHealth } from "../db/pool";

type RuntimeHealthProvider = () => Record<string, unknown>;

export function registerHealthRoutes(app: Express, getRuntimeHealth: RuntimeHealthProvider) {
  app.get("/api/health", async (_req, res) => {
    const database = await getDatabaseHealth();
    res.json({
      ...getRuntimeHealth(),
      server: "healthy",
      database: database.status,
      ...(database.message ? { message: database.message } : {})
    });
  });
}
