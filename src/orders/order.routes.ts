import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCsrf } from "../auth/auth.middleware";
import { cancelOrder, getOrder, getWallet, listOrders, modifyLimitOrder, placeOrder } from "./order.service";

const orderRouter = Router();

const placeOrderSchema = z.object({
  symbol: z.string().trim().min(1).max(20),
  productType: z.enum(["DELIVERY", "INTRADAY"]),
  side: z.enum(["BUY", "SELL", "SHORT", "COVER"]),
  orderType: z.enum(["MARKET", "LIMIT"]),
  quantity: z.number().int().positive(),
  requestedPrice: z.number().positive().optional()
}).superRefine((value, context) => {
  if (value.orderType === "LIMIT" && !value.requestedPrice) {
    context.addIssue({ code: "custom", path: ["requestedPrice"], message: "Invalid target price" });
  }
});

function sendOrderError(res: any, error: unknown) {
  const raw = error instanceof Error ? error.message : "Order request failed";
  const databaseUnavailable = raw.includes("DynamoDB")
    || raw.includes("ENOTFOUND")
    || raw.includes("ECONNREFUSED")
    || raw.includes("ETIMEDOUT")
    || raw.includes("EAI_AGAIN")
    || raw.includes("connection")
    || raw.includes("credential");
  const message = databaseUnavailable ? "Trading database is temporarily unavailable" : raw;
  const status = databaseUnavailable ? 503 : message === "Order not found" ? 404 : 400;
  return res.status(status).json({ error: message });
}

orderRouter.use(requireAuth);

orderRouter.get("/wallet", async (req, res) => {
  try { return res.json({ wallet: await getWallet(req.user!.id) }); }
  catch (error) { return sendOrderError(res, error); }
});

orderRouter.get("/", async (req, res) => {
  try {
    const orders = await listOrders(req.user!.id, {
      status: typeof req.query.status === "string" ? req.query.status.toUpperCase() : undefined,
      productType: typeof req.query.productType === "string" ? req.query.productType.toUpperCase() : undefined
    });
    return res.json({ orders, wallet: await getWallet(req.user!.id) });
  } catch (error) { return sendOrderError(res, error); }
});

orderRouter.get("/:id", async (req, res) => {
  try { return res.json({ order: await getOrder(req.user!.id, req.params.id) }); }
  catch (error) { return sendOrderError(res, error); }
});

orderRouter.post("/", requireCsrf, async (req, res) => {
  try {
    const input = placeOrderSchema.parse(req.body);
    const result = await placeOrder(req.user!.id, input);
    return res.status(result.order.status === "FILLED" ? 201 : 202).json(result);
  } catch (error) { return sendOrderError(res, error); }
});

orderRouter.patch("/:id", requireCsrf, async (req, res) => {
  try {
    const input = z.object({ requestedPrice: z.number().positive() }).parse(req.body);
    return res.json(await modifyLimitOrder(req.user!.id, req.params.id, input.requestedPrice));
  } catch (error) { return sendOrderError(res, error); }
});

orderRouter.delete("/:id", requireCsrf, async (req, res) => {
  try { return res.json(await cancelOrder(req.user!.id, req.params.id)); }
  catch (error) { return sendOrderError(res, error); }
});

export default orderRouter;
