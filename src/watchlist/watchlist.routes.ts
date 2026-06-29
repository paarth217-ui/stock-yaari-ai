import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/auth.middleware";
import { deleteWatchlistItem, getWatchlist, putWatchlistItem } from "../db/repositories";

const watchlistRouter = Router();
const symbolSchema = z.object({ symbol: z.string().trim().min(1).max(20) });

function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/\.(NS|BO)$/i, "");
}

watchlistRouter.use(requireAuth);

watchlistRouter.get("/", async (req, res) => {
  const items = await getWatchlist(req.user!.id);
  return res.json({
    items: items.map((item: any) => ({
      id: item.watchlistKey,
      stock_symbol: item.symbol,
      added_at: item.addedAt
    }))
  });
});

watchlistRouter.post("/", requireCsrf, async (req, res) => {
  try {
    const { symbol } = symbolSchema.parse(req.body);
    const item = await putWatchlistItem(req.user!.id, normalizeSymbol(symbol));
    return res.status(201).json({ item: { id: item.watchlistKey, stock_symbol: item.symbol, added_at: item.addedAt } });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Watchlist update failed" });
  }
});

watchlistRouter.delete("/:symbol", requireCsrf, async (req, res) => {
  const symbol = normalizeSymbol(req.params.symbol);
  await deleteWatchlistItem(req.user!.id, symbol);
  return res.json({ ok: true });
});

export default watchlistRouter;
