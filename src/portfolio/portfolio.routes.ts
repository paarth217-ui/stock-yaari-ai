import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/auth.middleware";
import { buyStock, getPortfolio, sellStock } from "./portfolio.service";

const portfolioRouter = Router();

const orderSchema = z.object({
  symbol: z.string().trim().min(1).max(20),
  quantity: z.number().int().positive(),
  price: z.number().positive()
});

portfolioRouter.use(requireAuth);

portfolioRouter.get("/", async (req, res) => {
  try {
    const data = await getPortfolio(req.user!.id);
    return res.json(data);
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Portfolio request failed" });
  }
});

portfolioRouter.post("/buy", requireCsrf, async (req, res) => {
  try {
    const input = orderSchema.parse(req.body);
    const result = await buyStock(req.user!.id, input);
    return res.status(201).json(result);
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Buy order failed" });
  }
});

portfolioRouter.post("/sell", requireCsrf, async (req, res) => {
  try {
    const input = orderSchema.parse(req.body);
    const result = await sellStock(req.user!.id, input);
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Sell order failed" });
  }
});

export default portfolioRouter;
