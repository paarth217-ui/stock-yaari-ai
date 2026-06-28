import { Request, Response, Router } from "express";
import type { PoolClient } from "pg";
import { requireAuth, requireCsrf } from "../auth/auth.middleware";
import {
  getPaperTradingPool,
  PaperOrderType,
  placePaperOrder,
  updateUnrealisedPnL
} from "../services/paperTradingEngine";

const paperTradingRouter = Router();

function sendPaperError(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : "Paper trading request failed";
  const status = message.includes("DATABASE_URL") ? 503 : 400;
  return res.status(status).json({ error: status === 503 ? "Trading database is temporarily unavailable" : message });
}

paperTradingRouter.use(requireAuth);

paperTradingRouter.post("/order", requireCsrf, async (req, res) => {
  try {
    const userId = req.user!.id;
    const symbol = String(req.body?.symbol || "").trim();
    const type = String(req.body?.type || "").toUpperCase() as PaperOrderType;
    const quantity = Number(req.body?.quantity);
    const result = await placePaperOrder(userId, symbol, type, quantity);
    return res.status(201).json(result);
  } catch (error) {
    return sendPaperError(res, error);
  }
});

paperTradingRouter.get("/portfolio", async (req, res) => {
  try {
    const userId = req.user!.id;
    const pool = getPaperTradingPool();
    const portfolioResult = await pool.query(
      `WITH ensured AS (
        INSERT INTO paper_portfolio (user_id, virtual_balance, leverage)
        VALUES ($1, 0, 3)
        ON CONFLICT (user_id) DO UPDATE SET leverage = EXCLUDED.leverage
        RETURNING *
      )
      SELECT ensured.*, p.cash_balance AS shared_cash_balance
       FROM ensured
       JOIN portfolios p ON p.user_id = ensured.user_id`,
      [userId]
    );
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
    const userId = req.user!.id;
    const positions = await updateUnrealisedPnL(userId);
    return res.json({ positions });
  } catch (error) {
    return sendPaperError(res, error);
  }
});

paperTradingRouter.post("/reset", requireCsrf, async (req, res) => {
  let client: PoolClient | null = null;
  try {
    const pool = getPaperTradingPool();
    client = await pool.connect();
    const userId = req.user!.id;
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
    await client.query(
      "UPDATE portfolios SET cash_balance = $1 WHERE user_id = $2",
      [resetBalance, userId]
    );
    await client.query(
      "UPDATE paper_portfolio SET virtual_balance = $1 WHERE id = $2 RETURNING *",
      [resetBalance, portfolio.id]
    );
    const updated = await client.query(
      `SELECT pp.*, p.cash_balance AS shared_cash_balance
       FROM paper_portfolio pp
       JOIN portfolios p ON p.user_id = pp.user_id
       WHERE pp.id = $1`,
      [portfolio.id]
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
