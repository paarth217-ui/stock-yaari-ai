import { Router } from "express";
import { requireAuth } from "../auth/auth.middleware";
import { getDbPool } from "../db/pool";

const transactionsRouter = Router();

transactionsRouter.use(requireAuth);

transactionsRouter.get("/", async (req, res) => {
  const limit = Math.min(250, Math.max(1, Number(req.query.limit) || 100));
  const result = await getDbPool().query(
    `SELECT id, stock_symbol, transaction_type, quantity, price, amount, created_at
     FROM transactions
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [req.user!.id, limit]
  );
  return res.json({ transactions: result.rows });
});

export default transactionsRouter;
