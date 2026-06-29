import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { dynamo, dynamoTables } from "../db/dynamo";
import {
  buyHolding,
  getHoldingItem,
  getPortfolioItem,
  newId,
  nowIso,
  sellHolding,
  type TradeOrderItem
} from "../db/repositories";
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
  return side === "BUY" || side === "COVER" ? livePrice <= requestedPrice : livePrice >= requestedPrice;
}

function reservationFor(productType: ProductType, side: OrderSide, quantity: number, price: number) {
  if (side === "SELL" || side === "COVER") return { cashBlocked: 0, marginBlocked: 0 };
  const tradeValue = quantity * price;
  return productType === "DELIVERY"
    ? { cashBlocked: tradeValue, marginBlocked: 0 }
    : { cashBlocked: 0, marginBlocked: tradeValue / INTRADAY_LEVERAGE };
}

function toOrderRow(order: TradeOrderItem) {
  return {
    id: order.orderId,
    user_id: order.userId,
    symbol: order.symbol,
    product_type: order.productType,
    side: order.side,
    order_type: order.orderType,
    quantity: order.quantity,
    requested_price: order.requestedPrice,
    execution_price: order.executionPrice,
    last_observed_price: order.lastObservedPrice,
    status: order.status,
    margin_blocked: order.marginBlocked,
    cash_blocked: order.cashBlocked,
    trading_date: order.tradingDate,
    triggered_at: order.triggeredAt,
    executed_at: order.executedAt,
    cancelled_at: order.cancelledAt,
    rejection_reason: order.rejectionReason,
    created_at: order.createdAt,
    updated_at: order.updatedAt
  };
}

async function putOrder(order: TradeOrderItem) {
  await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.tradeOrders,
    Key: { userId: order.userId, orderId: order.orderId },
    UpdateExpression: `SET symbol=:symbol, productType=:productType, side=:side, orderType=:orderType,
      quantity=:quantity, requestedPrice=:requestedPrice, lastObservedPrice=:lastObservedPrice,
      #status=:status, marginBlocked=:marginBlocked, cashBlocked=:cashBlocked, tradingDate=:tradingDate,
      createdAt=:createdAt, updatedAt=:updatedAt`,
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: {
      ":symbol": order.symbol,
      ":productType": order.productType,
      ":side": order.side,
      ":orderType": order.orderType,
      ":quantity": order.quantity,
      ":requestedPrice": order.requestedPrice,
      ":lastObservedPrice": order.lastObservedPrice,
      ":status": order.status,
      ":marginBlocked": order.marginBlocked,
      ":cashBlocked": order.cashBlocked,
      ":tradingDate": order.tradingDate,
      ":createdAt": order.createdAt,
      ":updatedAt": order.updatedAt
    }
  }));
}

async function markOrder(order: TradeOrderItem, status: OrderStatus, executionPrice?: number) {
  const updatedAt = nowIso();
  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.tradeOrders,
    Key: { userId: order.userId, orderId: order.orderId },
    UpdateExpression: `SET #status=:status, executionPrice=:executionPrice, lastObservedPrice=:lastObservedPrice,
      executedAt=:executedAt, updatedAt=:updatedAt`,
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: {
      ":status": status,
      ":executionPrice": executionPrice,
      ":lastObservedPrice": executionPrice,
      ":executedAt": status === "FILLED" ? updatedAt : undefined,
      ":updatedAt": updatedAt
    },
    ReturnValues: "ALL_NEW"
  }));
  return result.Attributes as TradeOrderItem;
}

export async function getWallet(userId: string) {
  const [portfolio, awaiting] = await Promise.all([
    getPortfolioItem(userId),
    listOrders(userId, { status: "AWAITING" })
  ]);
  if (!portfolio) throw new Error("Portfolio not found");
  const deliveryBlocked = awaiting.reduce((sum, order) => sum + Number(order.cash_blocked || 0), 0);
  const intradayBlocked = awaiting.reduce((sum, order) => sum + Number(order.margin_blocked || 0), 0);
  return {
    totalCash: portfolio.cashBalance + deliveryBlocked + intradayBlocked,
    availableCash: portfolio.cashBalance,
    blockedDeliveryCash: deliveryBlocked,
    blockedIntradayMargin: intradayBlocked,
    intradayBuyingPower: portfolio.cashBalance * INTRADAY_LEVERAGE,
    leverage: INTRADAY_LEVERAGE
  };
}

async function fillOrder(order: TradeOrderItem, executionPrice: number) {
  if (order.productType === "DELIVERY") {
    if (order.side === "BUY") await buyHolding(order.userId, order.symbol, order.quantity, executionPrice);
    else if (order.side === "SELL") await sellHolding(order.userId, order.symbol, order.quantity, executionPrice);
    else throw new Error("Unsupported delivery order side");
  }
  const filled = await markOrder(order, "FILLED", executionPrice);
  return filled;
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
  if (input.orderType === "MARKET" && !session.isOpen) throw new Error("Market is closed");
  if (input.productType === "DELIVERY" && input.side === "SELL") {
    const holding = await getHoldingItem(userId, symbol);
    if (!holding) throw new Error("Holding not found");
    if (quantity > holding.quantity) throw new Error("Cannot sell more shares than owned");
  }

  const reservation = reservationFor(input.productType, input.side, quantity, requestedPrice);
  const wallet = await getWallet(userId);
  const required = reservation.cashBlocked + reservation.marginBlocked;
  if (wallet.availableCash < required) {
    throw new Error(input.productType === "DELIVERY" ? "Insufficient delivery cash" : "Insufficient intraday margin");
  }

  const createdAt = nowIso();
  const order: TradeOrderItem = {
    userId,
    orderId: newId("ord"),
    symbol,
    productType: input.productType,
    side: input.side,
    orderType: input.orderType,
    quantity,
    requestedPrice,
    lastObservedPrice: quote.price,
    status: "AWAITING",
    marginBlocked: reservation.marginBlocked,
    cashBlocked: reservation.cashBlocked,
    tradingDate: session.tradingDate,
    createdAt,
    updatedAt: createdAt
  };
  await putOrder(order);

  const shouldFill = input.orderType === "MARKET" || (session.isOpen && isTriggerReached(input.side, quote.price, requestedPrice));
  const finalOrder = shouldFill ? await fillOrder(order, quote.price) : order;
  return {
    order: toOrderRow(finalOrder),
    quote,
    wallet: await getWallet(userId),
    message: finalOrder.status === "FILLED"
      ? "Order filled using the live market quote"
      : session.isOpen ? "Order is awaiting the target price" : "Order queued for the next market session"
  };
}

export async function listOrders(userId: string, filters: { status?: string; productType?: string } = {}) {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.tradeOrders,
    KeyConditionExpression: "userId = :userId",
    ExpressionAttributeValues: { ":userId": userId },
    ScanIndexForward: false,
    Limit: 200
  }));
  return ((result.Items || []) as TradeOrderItem[])
    .filter(order => !filters.status || order.status === filters.status)
    .filter(order => !filters.productType || order.productType === filters.productType)
    .map(toOrderRow);
}

export async function getOrder(userId: string, orderId: string) {
  const orders = await listOrders(userId);
  const order = orders.find(item => item.id === orderId);
  if (!order) throw new Error("Order not found");
  return order;
}

export async function cancelOrder(userId: string, orderId: string) {
  const orders = await listOrders(userId);
  const orderRow = orders.find(item => item.id === orderId);
  if (!orderRow) throw new Error("Order not found");
  if (orderRow.status !== "AWAITING") throw new Error("Only awaiting orders can be cancelled");
  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.tradeOrders,
    Key: { userId, orderId },
    UpdateExpression: "SET #status=:status, cancelledAt=:now, updatedAt=:now",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: { ":status": "CANCELLED", ":now": nowIso() },
    ReturnValues: "ALL_NEW"
  }));
  return { order: toOrderRow(result.Attributes as TradeOrderItem), wallet: await getWallet(userId) };
}

export async function modifyLimitOrder(userId: string, orderId: string, requestedPrice: number) {
  if (!Number.isFinite(requestedPrice) || requestedPrice <= 0) throw new Error("Invalid target price");
  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.tradeOrders,
    Key: { userId, orderId },
    UpdateExpression: "SET requestedPrice=:price, updatedAt=:now",
    ConditionExpression: "#status = :awaiting AND orderType = :limit",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: { ":price": requestedPrice, ":now": nowIso(), ":awaiting": "AWAITING", ":limit": "LIMIT" },
    ReturnValues: "ALL_NEW"
  }));
  return { order: toOrderRow(result.Attributes as TradeOrderItem), wallet: await getWallet(userId) };
}

export async function processPendingLimitOrders() {
  let result;
  try {
    result = await dynamo.send(new QueryCommand({
      TableName: dynamoTables.tradeOrders,
      IndexName: "status-created-index",
      KeyConditionExpression: "#status = :status",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":status": "AWAITING" },
      Limit: 50
    }));
  } catch (error) {
    console.error("[ORDERS] Pending order monitor could not read DynamoDB:", error instanceof Error ? error.message : error);
    return;
  }
  for (const order of (result.Items || []) as TradeOrderItem[]) {
    try {
      const quote = await fetchLiveQuote(order.symbol);
      await dynamo.send(new UpdateCommand({
        TableName: dynamoTables.tradeOrders,
        Key: { userId: order.userId, orderId: order.orderId },
        UpdateExpression: "SET lastObservedPrice=:price, updatedAt=:now",
        ExpressionAttributeValues: { ":price": quote.price, ":now": nowIso() }
      }));
      if (order.orderType !== "LIMIT" || !isTriggerReached(order.side, quote.price, order.requestedPrice)) continue;
      await fillOrder(order, quote.price);
    } catch (error) {
      console.error(`[ORDERS] Pending order check failed for ${order.symbol}:`, error instanceof Error ? error.message : error);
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
