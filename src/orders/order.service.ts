import type { PoolClient } from "pg";
import { getDbPool, hasDatabaseConfig, withTransaction } from "../db/pool";
import { fetchLiveQuote, normalizeNseSymbol } from "../services/liveQuote";

export type ProductType = "DELIVERY" | "INTRADAY";
export type OrderSide = "BUY" | "SELL" | "SHORT" | "COVER";
export type OrderType = "MARKET" | "LIMIT";
export type OrderStatus = "AWAITING" | "TRIGGERED" | "FILLED" | "CANCELLED" | "REJECTED" | "EXPIRED";

export type PlaceOrderInput = {
  symbol: string;
  productType: ProductType;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  requestedPrice?: number;
};

const INTRADAY_LEVERAGE = 3;
let monitorTimer: ReturnType<typeof setInterval> | null = null;
let monitorInFlight: Promise<void> | null = null;

function marketSession(now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const day = ist.getUTCDay();
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const isTradingDay = day >= 1 && day <= 5;
  return {
    isOpen: isTradingDay && minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 30,
    isAfterClose: isTradingDay && minutes > 15 * 60 + 30,
    tradingDate: ist.toISOString().slice(0, 10)
  };
}

function cleanSymbol(symbol: string) {
  return normalizeNseSymbol(symbol).replace(/\.(NS|BO)$/i, "");
}

function isTriggerReached(side: OrderSide, livePrice: number, requestedPrice: number) {
  return side === "BUY" || side === "COVER"
    ? livePrice <= requestedPrice
    : livePrice >= requestedPrice;
}

function reservationFor(productType: ProductType, side: OrderSide, quantity: number, price: number) {
  if (side === "SELL" || side === "COVER") return { cashBlocked: 0, marginBlocked: 0 };
  const tradeValue = quantity * price;
  return productType === "DELIVERY"
    ? { cashBlocked: tradeValue, marginBlocked: 0 }
    : { cashBlocked: 0, marginBlocked: tradeValue / INTRADAY_LEVERAGE };
}

async function lockWallet(client: PoolClient, userId: string) {
  const result = await client.query("SELECT * FROM portfolios WHERE user_id = $1 FOR UPDATE", [userId]);
  if (!result.rows[0]) throw new Error("Portfolio not found");
  return result.rows[0];
}

async function ensurePaperPortfolio(client: PoolClient, userId: string) {
  const result = await client.query(
    `INSERT INTO paper_portfolio (user_id, virtual_balance, leverage)
     VALUES ($1, 0, $2)
     ON CONFLICT (user_id) DO UPDATE SET leverage = EXCLUDED.leverage
     RETURNING *`,
    [userId, INTRADAY_LEVERAGE]
  );
  return result.rows[0];
}

async function fillDelivery(client: PoolClient, order: any, executionPrice: number) {
  const amount = Number(order.quantity) * executionPrice;
  if (order.side === "BUY") {
    const existing = await client.query(
      "SELECT * FROM holdings WHERE user_id = $1 AND stock_symbol = $2 FOR UPDATE",
      [order.user_id, order.symbol]
    );
    const holding = existing.rows[0];
    if (holding) {
      const nextQuantity = Number(holding.quantity) + Number(order.quantity);
      const nextInvested = Number(holding.invested_amount) + amount;
      await client.query(
        `UPDATE holdings SET quantity = $1, avg_buy_price = $2, current_price = $3,
          invested_amount = $4, current_value = $5, profit_loss = $5 - $4, updated_at = NOW()
         WHERE id = $6`,
        [nextQuantity, nextInvested / nextQuantity, executionPrice, nextInvested, nextQuantity * executionPrice, holding.id]
      );
    } else {
      await client.query(
        `INSERT INTO holdings
          (user_id, stock_symbol, quantity, avg_buy_price, current_price, invested_amount, current_value, profit_loss)
         VALUES ($1, $2, $3, $4, $4, $5, $5, 0)`,
        [order.user_id, order.symbol, order.quantity, executionPrice, amount]
      );
    }
    const refund = Number(order.cash_blocked) - amount;
    if (refund > 0) await client.query("UPDATE portfolios SET cash_balance = cash_balance + $1 WHERE user_id = $2", [refund, order.user_id]);
    await client.query(
      `INSERT INTO transactions (user_id, stock_symbol, transaction_type, quantity, price, amount)
       VALUES ($1, $2, 'BUY', $3, $4, $5)`,
      [order.user_id, order.symbol, order.quantity, executionPrice, amount]
    );
    return;
  }

  if (order.side !== "SELL") throw new Error("Unsupported delivery order side");
  const existing = await client.query(
    "SELECT * FROM holdings WHERE user_id = $1 AND stock_symbol = $2 FOR UPDATE",
    [order.user_id, order.symbol]
  );
  const holding = existing.rows[0];
  if (!holding || Number(holding.quantity) < Number(order.quantity)) throw new Error("Cannot sell more shares than owned");
  const remaining = Number(holding.quantity) - Number(order.quantity);
  if (remaining === 0) await client.query("DELETE FROM holdings WHERE id = $1", [holding.id]);
  else {
    const invested = Number(holding.avg_buy_price) * remaining;
    await client.query(
      `UPDATE holdings SET quantity = $1, current_price = $2, invested_amount = $3,
       current_value = $4, profit_loss = $4 - $3, updated_at = NOW() WHERE id = $5`,
      [remaining, executionPrice, invested, remaining * executionPrice, holding.id]
    );
  }
  await client.query("UPDATE portfolios SET cash_balance = cash_balance + $1 WHERE user_id = $2", [amount, order.user_id]);
  await client.query(
    `INSERT INTO transactions (user_id, stock_symbol, transaction_type, quantity, price, amount)
     VALUES ($1, $2, 'SELL', $3, $4, $5)`,
    [order.user_id, order.symbol, order.quantity, executionPrice, amount]
  );
}

async function fillIntraday(client: PoolClient, order: any, executionPrice: number) {
  const paperPortfolio = await ensurePaperPortfolio(client, order.user_id);
  if (order.side === "BUY" || order.side === "SHORT") {
    const requiredMargin = Number(order.quantity) * executionPrice / INTRADAY_LEVERAGE;
    const refund = Number(order.margin_blocked) - requiredMargin;
    if (refund > 0) await client.query("UPDATE portfolios SET cash_balance = cash_balance + $1 WHERE user_id = $2", [refund, order.user_id]);
    const positionType = order.side === "BUY" ? "LONG" : "SHORT";
    await client.query(
      `INSERT INTO paper_positions
        (portfolio_id, symbol, position_type, quantity, avg_entry_price, current_price, margin_blocked, unrealised_pnl, status)
       VALUES ($1, $2, $3, $4, $5, $5, $6, 0, 'OPEN')`,
      [paperPortfolio.id, order.symbol, positionType, order.quantity, executionPrice, requiredMargin]
    );
    await client.query(
      `INSERT INTO paper_trades (portfolio_id, symbol, trade_type, quantity, price, brokerage, realised_pnl)
       VALUES ($1, $2, $3, $4, $5, 20, 0)`,
      [paperPortfolio.id, order.symbol, order.side, order.quantity, executionPrice]
    );
    return;
  }

  const positionType = order.side === "SELL" ? "LONG" : "SHORT";
  const result = await client.query(
    `SELECT * FROM paper_positions WHERE portfolio_id = $1 AND symbol = $2
     AND position_type = $3 AND status = 'OPEN' ORDER BY created_at LIMIT 1 FOR UPDATE`,
    [paperPortfolio.id, order.symbol, positionType]
  );
  const position = result.rows[0];
  if (!position || Number(position.quantity) < Number(order.quantity)) throw new Error("Intraday position quantity is insufficient");
  const quantity = Number(order.quantity);
  const owned = Number(position.quantity);
  const remaining = owned - quantity;
  const marginReleased = Number(position.margin_blocked) * (quantity / owned);
  const pnl = positionType === "LONG"
    ? (executionPrice - Number(position.avg_entry_price)) * quantity
    : (Number(position.avg_entry_price) - executionPrice) * quantity;
  await client.query(
    `UPDATE paper_positions SET quantity = $1, current_price = $2, margin_blocked = $3,
     unrealised_pnl = 0, status = $4 WHERE id = $5`,
    [remaining, executionPrice, Number(position.margin_blocked) - marginReleased, remaining === 0 ? "CLOSED" : "OPEN", position.id]
  );
  await client.query(
    `INSERT INTO paper_trades (portfolio_id, symbol, trade_type, quantity, price, brokerage, realised_pnl)
     VALUES ($1, $2, $3, $4, $5, 20, $6)`,
    [paperPortfolio.id, order.symbol, order.side, quantity, executionPrice, pnl]
  );
  await client.query(
    "UPDATE portfolios SET cash_balance = cash_balance + $1 WHERE user_id = $2",
    [marginReleased + pnl - 20, order.user_id]
  );
}

async function fillLockedOrder(client: PoolClient, order: any, executionPrice: number) {
  if (order.status !== "AWAITING" && order.status !== "TRIGGERED") throw new Error("Order has already executed");
  await client.query("UPDATE trade_orders SET status = 'TRIGGERED', triggered_at = NOW(), updated_at = NOW() WHERE id = $1", [order.id]);
  if (order.product_type === "DELIVERY") await fillDelivery(client, order, executionPrice);
  else await fillIntraday(client, order, executionPrice);
  const result = await client.query(
    `UPDATE trade_orders SET status = 'FILLED', execution_price = $1, last_observed_price = $1,
     executed_at = NOW(), updated_at = NOW() WHERE id = $2 RETURNING *`,
    [executionPrice, order.id]
  );
  return result.rows[0];
}

export async function getWallet(userId: string, client?: PoolClient) {
  const db = client || getDbPool();
  const portfolioResult = await db.query("SELECT * FROM portfolios WHERE user_id = $1", [userId]);
  const blockedResult = await db.query(
    `SELECT COALESCE(SUM(cash_blocked), 0) AS delivery_blocked,
      COALESCE(SUM(margin_blocked), 0) AS intraday_blocked
     FROM trade_orders WHERE user_id = $1 AND status IN ('AWAITING', 'TRIGGERED')`,
    [userId]
  );
  const portfolio = portfolioResult.rows[0];
  if (!portfolio) throw new Error("Portfolio not found");
  const deliveryBlocked = Number(blockedResult.rows[0]?.delivery_blocked || 0);
  const intradayBlocked = Number(blockedResult.rows[0]?.intraday_blocked || 0);
  const availableCash = Number(portfolio.cash_balance);
  return {
    totalCash: availableCash + deliveryBlocked + intradayBlocked,
    availableCash,
    blockedDeliveryCash: deliveryBlocked,
    blockedIntradayMargin: intradayBlocked,
    intradayBuyingPower: availableCash * INTRADAY_LEVERAGE,
    leverage: INTRADAY_LEVERAGE
  };
}

export async function placeOrder(userId: string, input: PlaceOrderInput) {
  const symbol = cleanSymbol(input.symbol);
  const quantity = Math.trunc(input.quantity);
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Quantity must be a positive integer");
  if (input.productType === "DELIVERY" && (input.side === "SHORT" || input.side === "COVER")) throw new Error("Short orders are intraday only");
  const session = marketSession();
  if (input.productType === "INTRADAY" && !session.isOpen) throw new Error("Market is closed");
  const quote = await fetchLiveQuote(symbol);
  const requestedPrice = input.orderType === "LIMIT" ? Number(input.requestedPrice) : quote.price;
  if (!Number.isFinite(requestedPrice) || requestedPrice <= 0) throw new Error("Invalid target price");
  const shouldFill = input.orderType === "MARKET" || (session.isOpen && isTriggerReached(input.side, quote.price, requestedPrice));
  if (input.orderType === "MARKET" && !session.isOpen) throw new Error("Market is closed");
  const reservation = reservationFor(input.productType, input.side, quantity, requestedPrice);

  return withTransaction(async client => {
    const wallet = await lockWallet(client, userId);
    const required = reservation.cashBlocked + reservation.marginBlocked;
    if (Number(wallet.cash_balance) < required) {
      throw new Error(input.productType === "DELIVERY" ? "Insufficient delivery cash" : "Insufficient intraday margin");
    }
    if (required > 0) await client.query("UPDATE portfolios SET cash_balance = cash_balance - $1 WHERE user_id = $2", [required, userId]);
    const inserted = await client.query(
      `INSERT INTO trade_orders
        (user_id, symbol, product_type, side, order_type, quantity, requested_price,
         last_observed_price, status, margin_blocked, cash_blocked, trading_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'AWAITING',$9,$10,$11) RETURNING *`,
      [userId, symbol, input.productType, input.side, input.orderType, quantity, requestedPrice,
        quote.price, reservation.marginBlocked, reservation.cashBlocked, session.tradingDate]
    );
    const order = shouldFill ? await fillLockedOrder(client, inserted.rows[0], quote.price) : inserted.rows[0];
    return {
      order,
      quote,
      wallet: await getWallet(userId, client),
      message: order.status === "FILLED"
        ? "Order filled using the live market quote"
        : session.isOpen ? "Order is awaiting the target price" : "Order queued for the next market session"
    };
  });
}

export async function listOrders(userId: string, filters: { status?: string; productType?: string } = {}) {
  const params: unknown[] = [userId];
  const clauses = ["user_id = $1"];
  if (filters.status) { params.push(filters.status); clauses.push(`status = $${params.length}`); }
  if (filters.productType) { params.push(filters.productType); clauses.push(`product_type = $${params.length}`); }
  const result = await getDbPool().query(
    `SELECT * FROM trade_orders WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC LIMIT 200`,
    params
  );
  return result.rows;
}

export async function getOrder(userId: string, orderId: string) {
  const result = await getDbPool().query("SELECT * FROM trade_orders WHERE id = $1 AND user_id = $2", [orderId, userId]);
  if (!result.rows[0]) throw new Error("Order not found");
  return result.rows[0];
}

export async function cancelOrder(userId: string, orderId: string) {
  return withTransaction(async client => {
    const result = await client.query("SELECT * FROM trade_orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
    const order = result.rows[0];
    if (!order) throw new Error("Order not found");
    if (order.status !== "AWAITING") throw new Error("Only awaiting orders can be cancelled");
    await lockWallet(client, userId);
    const release = Number(order.cash_blocked) + Number(order.margin_blocked);
    if (release > 0) await client.query("UPDATE portfolios SET cash_balance = cash_balance + $1 WHERE user_id = $2", [release, userId]);
    const cancelled = await client.query(
      "UPDATE trade_orders SET status = 'CANCELLED', cancelled_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *",
      [orderId]
    );
    return { order: cancelled.rows[0], wallet: await getWallet(userId, client) };
  });
}

export async function modifyLimitOrder(userId: string, orderId: string, requestedPrice: number) {
  if (!Number.isFinite(requestedPrice) || requestedPrice <= 0) throw new Error("Invalid target price");
  return withTransaction(async client => {
    const result = await client.query("SELECT * FROM trade_orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
    const order = result.rows[0];
    if (!order) throw new Error("Order not found");
    if (order.status !== "AWAITING" || order.order_type !== "LIMIT") throw new Error("Only awaiting limit orders can be modified");
    const next = reservationFor(order.product_type, order.side, Number(order.quantity), requestedPrice);
    const previousRequired = Number(order.cash_blocked) + Number(order.margin_blocked);
    const nextRequired = next.cashBlocked + next.marginBlocked;
    const wallet = await lockWallet(client, userId);
    const delta = nextRequired - previousRequired;
    if (delta > Number(wallet.cash_balance)) throw new Error(order.product_type === "DELIVERY" ? "Insufficient delivery cash" : "Insufficient intraday margin");
    await client.query("UPDATE portfolios SET cash_balance = cash_balance - $1 WHERE user_id = $2", [delta, userId]);
    const updated = await client.query(
      `UPDATE trade_orders SET requested_price = $1, cash_blocked = $2, margin_blocked = $3,
       updated_at = NOW() WHERE id = $4 RETURNING *`,
      [requestedPrice, next.cashBlocked, next.marginBlocked, orderId]
    );
    return { order: updated.rows[0], wallet: await getWallet(userId, client) };
  });
}

async function expireIntradayOrders() {
  const expired = await withTransaction(async client => {
    const result = await client.query(
      `SELECT * FROM trade_orders WHERE product_type = 'INTRADAY' AND status = 'AWAITING'
       AND trading_date <= CURRENT_DATE FOR UPDATE SKIP LOCKED`
    );
    for (const order of result.rows) {
      const release = Number(order.margin_blocked) + Number(order.cash_blocked);
      if (release > 0) await client.query("UPDATE portfolios SET cash_balance = cash_balance + $1 WHERE user_id = $2", [release, order.user_id]);
      await client.query(
        `UPDATE trade_orders SET status = 'EXPIRED', rejection_reason = 'Intraday session expired',
         updated_at = NOW() WHERE id = $1`,
        [order.id]
      );
    }
    return result.rowCount || 0;
  });
  return expired;
}

export async function processPendingLimitOrders() {
  if (!hasDatabaseConfig()) return;
  const session = marketSession();
  if (!session.isOpen) {
    if (session.isAfterClose) await expireIntradayOrders();
    return;
  }
  const pending = await getDbPool().query(
    "SELECT id, symbol, side, requested_price FROM trade_orders WHERE status = 'AWAITING' AND order_type = 'LIMIT' ORDER BY created_at LIMIT 50"
  );
  for (const candidate of pending.rows) {
    try {
      const quote = await fetchLiveQuote(candidate.symbol);
      await getDbPool().query("UPDATE trade_orders SET last_observed_price = $1, updated_at = NOW() WHERE id = $2 AND status = 'AWAITING'", [quote.price, candidate.id]);
      if (!isTriggerReached(candidate.side, quote.price, Number(candidate.requested_price))) continue;
      await withTransaction(async client => {
        const locked = await client.query("SELECT * FROM trade_orders WHERE id = $1 FOR UPDATE SKIP LOCKED", [candidate.id]);
        const order = locked.rows[0];
        if (!order || order.status !== "AWAITING") return;
        await fillLockedOrder(client, order, quote.price);
      });
    } catch (error) {
      console.error(`[ORDERS] Pending order check failed for ${candidate.symbol}:`, error instanceof Error ? error.message : error);
    }
  }
}

export function startLimitOrderMonitor() {
  if (monitorTimer) return monitorTimer;
  monitorTimer = setInterval(() => {
    if (monitorInFlight) return;
    monitorInFlight = processPendingLimitOrders().finally(() => { monitorInFlight = null; });
  }, 15_000);
  monitorTimer.unref?.();
  return monitorTimer;
}
