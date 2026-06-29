import { Router } from "express";
import { requireAuth, requireCsrf } from "../auth/auth.middleware";
import { getWallet, listOrders, placeOrder } from "../orders/order.service";

const paperTradingRouter = Router();

paperTradingRouter.use(requireAuth);

paperTradingRouter.post("/order", requireCsrf, async (req, res) => {
  try {
    const type = String(req.body?.type || "").toUpperCase();
    const side = type === "SHORT" ? "SHORT" : type === "COVER" ? "COVER" : type === "SELL" ? "SELL" : "BUY";
    const result = await placeOrder(req.user!.id, {
      symbol: String(req.body?.symbol || ""),
      productType: "INTRADAY",
      side: side as any,
      orderType: "MARKET",
      quantity: Number(req.body?.quantity)
    });
    return res.status(201).json(result);
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Paper trading request failed" });
  }
});

paperTradingRouter.get("/portfolio", async (req, res) => {
  try {
    const [wallet, orders] = await Promise.all([
      getWallet(req.user!.id),
      listOrders(req.user!.id, { productType: "INTRADAY" })
    ]);
    return res.json({
      portfolio: {
        user_id: req.user!.id,
        shared_cash_balance: wallet.availableCash,
        leverage: wallet.leverage
      },
      openPositions: [],
      todayTrades: orders,
      message: "Phase 1 DynamoDB stores intraday orders in trade_orders. Intraday position ledger table is delayed."
    });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Paper portfolio request failed" });
  }
});

paperTradingRouter.get("/pnl/update", async (_req, res) => {
  return res.json({ positions: [] });
});

paperTradingRouter.post("/reset", requireCsrf, async (_req, res) => {
  return res.status(501).json({ error: "Portfolio reset is disabled until the DynamoDB portfolio reset workflow is approved." });
});

export default paperTradingRouter;
