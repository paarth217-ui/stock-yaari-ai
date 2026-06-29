import { Router } from "express";
import { requireAuth } from "../auth/auth.middleware";
import { listTransactions } from "../db/repositories";

const transactionsRouter = Router();

transactionsRouter.use(requireAuth);

transactionsRouter.get("/", async (req, res) => {
  const limit = Math.min(250, Math.max(1, Number(req.query.limit) || 100));
  const transactions = await listTransactions(req.user!.id, limit);
  return res.json({
    transactions: transactions.map(transaction => ({
      id: transaction.transactionId,
      stock_symbol: transaction.symbol,
      transaction_type: transaction.transactionType,
      quantity: transaction.quantity,
      price: transaction.price,
      amount: transaction.amount,
      created_at: transaction.createdAt
    }))
  });
});

export default transactionsRouter;
