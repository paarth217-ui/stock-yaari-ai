import { Pool, PoolClient } from "pg";

let appPool: Pool | null = null;

export function hasDatabaseConfig(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getDbPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!appPool) {
    appPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined,
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000
    });
    appPool.on("error", error => {
      console.error("[DATABASE] Unexpected idle client error:", error.message);
    });
  }
  return appPool;
}

export async function getDatabaseHealth(): Promise<{ status: "connected" | "unavailable"; message?: string }> {
  if (!hasDatabaseConfig()) {
    return { status: "unavailable", message: "Trading database is temporarily unavailable" };
  }
  try {
    await getDbPool().query("SELECT 1");
    return { status: "connected" };
  } catch {
    return { status: "unavailable", message: "Trading database is temporarily unavailable" };
  }
}

export async function withTransaction<T>(handler: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getDbPool().connect();
  try {
    await client.query("BEGIN");
    const result = await handler(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
