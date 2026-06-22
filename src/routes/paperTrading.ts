import { Request, Response, Router } from "express";
import type { PoolClient } from "pg";
import {
  getPaperTradingPool,
  PaperOrderType,
  placePaperOrder,
  updateUnrealisedPnL
} from "../services/paperTradingEngine";

const paperTradingRouter = Router();

function getUserId(req: Request): string {
  const userId = String(req.body?.userId || req.query.userId || req.header("x-user-id") || "").trim();
  if (!userId) throw new Error("userId is required");
  return userId;
}

function sendPaperError(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : "Paper trading request failed";
  const status = message.includes("DATABASE_URL") ? 503 : 400;
  return res.status(status).json({ error: message });
}

paperTradingRouter.post("/order", async (req, res) => {
  try {
    const userId = getUserId(req);
    const symbol = String(req.body?.symbol || "").trim();
    const type = String(req.body?.type || "").toUpperCase() as PaperOrderType;
    const quantity = Number(req.body?.quantity);
    const sharedCash = Number(req.body?.sharedCash);
    if (Number.isFinite(sharedCash) && sharedCash >= 0) {
      await getPaperTradingPool().query(
        "UPDATE paper_portfolio SET virtual_balance = $1 WHERE user_id = $2",
        [sharedCash, userId]
      );
    }
    const result = await placePaperOrder(userId, symbol, type, quantity);
    return res.status(201).json(result);
  } catch (error) {
    return sendPaperError(res, error);
  }
});

paperTradingRouter.get("/portfolio", async (req, res) => {
  try {
    const userId = getUserId(req);
    const pool = getPaperTradingPool();
    const portfolioResult = await pool.query("SELECT * FROM paper_portfolio WHERE user_id = $1", [userId]);
    const portfolio = portfolioResult.rows[0];
    if (!portfolio) return res.status(404).json({ error: "Paper portfolio not found" });
    const [positionsResult, tradesResult] = await Promise.all([
      pool.query(
        "SELECT * FROM paper_positions WHERE portfolio_id = $1 AND status = 'OPEN' ORDER BY created_at DESC",
        [portfolio.id]
      ),
      pool.query(
        "SELECT * FROM paper_trades WHERE portfolio_id = $1 AND trade_date = CURRENT_DATE ORDER BY created_at DESC",
        [portfolio.id]
      )
    ]);
    return res.json({ portfolio, openPositions: positionsResult.rows, todayTrades: tradesResult.rows });
  } catch (error) {
    return sendPaperError(res, error);
  }
});

paperTradingRouter.get("/pnl/update", async (req, res) => {
  try {
    const userId = getUserId(req);
    const positions = await updateUnrealisedPnL(userId);
    return res.json({ positions });
  } catch (error) {
    return sendPaperError(res, error);
  }
});

paperTradingRouter.post("/reset", async (req, res) => {
  let client: PoolClient | null = null;
  try {
    const pool = getPaperTradingPool();
    client = await pool.connect();
    const userId = getUserId(req);
    await client.query("BEGIN");
    const portfolioResult = await client.query(
      "SELECT id FROM paper_portfolio WHERE user_id = $1 FOR UPDATE",
      [userId]
    );
    const portfolio = portfolioResult.rows[0];
    if (!portfolio) throw new Error("Paper portfolio not found");
    await client.query(
      "UPDATE paper_positions SET status = 'CLOSED', unrealised_pnl = 0 WHERE portfolio_id = $1 AND status = 'OPEN'",
      [portfolio.id]
    );
    const resetBalance = 150000;
    const updated = await client.query(
      "UPDATE paper_portfolio SET virtual_balance = $1 WHERE id = $2 RETURNING *",
      [resetBalance, portfolio.id]
    );
    await client.query("COMMIT");
    return res.json({ portfolio: updated.rows[0], openPositions: [] });
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    return sendPaperError(res, error);
  } finally {
    client?.release();
  }
});

export default paperTradingRouter;
