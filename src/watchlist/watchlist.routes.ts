import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/auth.middleware";
import { getDbPool } from "../db/pool";

const watchlistRouter = Router();
const symbolSchema = z.object({ symbol: z.string().trim().min(1).max(20) });

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
}

watchlistRouter.use(requireAuth);

watchlistRouter.get("/", async (req, res) => {
  const result = await getDbPool().query(
    "SELECT id, stock_symbol, added_at FROM watchlist_items WHERE user_id = $1 ORDER BY added_at DESC",
    [req.user!.id]
  );
  return res.json({ items: result.rows });
});

watchlistRouter.post("/", requireCsrf, async (req, res) => {
  try {
    const { symbol } = symbolSchema.parse(req.body);
    const result = await getDbPool().query(
      `INSERT INTO watchlist_items (user_id, stock_symbol)
       VALUES ($1, $2)
       ON CONFLICT (user_id, stock_symbol) DO UPDATE SET added_at = NOW()
       RETURNING id, stock_symbol, added_at`,
      [req.user!.id, normalizeSymbol(symbol)]
    );
    return res.status(201).json({ item: result.rows[0] });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Watchlist update failed" });
  }
});

watchlistRouter.delete("/:symbol", requireCsrf, async (req, res) => {
  const symbol = normalizeSymbol(req.params.symbol);
  await getDbPool().query(
    "DELETE FROM watchlist_items WHERE user_id = $1 AND stock_symbol = $2",
    [req.user!.id, symbol]
  );
  return res.json({ ok: true });
});

export default watchlistRouter;
