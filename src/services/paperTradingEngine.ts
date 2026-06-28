import { Pool, PoolClient } from "pg";
import { calculatePartialSell } from "./positionMath";

export type PaperOrderType = "BUY" | "SELL" | "SHORT" | "COVER";

let paperTradingPool: Pool | null = null;

export function getPaperTradingPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!paperTradingPool) {
    paperTradingPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000
    });
  }
  return paperTradingPool;
}

function normalizeYahooSymbol(symbol: string): string {
  const normalized = symbol.trim().toUpperCase();
  if (!normalized) throw new Error("Symbol is required");
  return normalized.endsWith(".NS") || normalized.endsWith(".BO") ? normalized : `${normalized}.NS`;
}

async function fetchLivePrice(symbol: string): Promise<number> {
  const ticker = normalizeYahooSymbol(symbol);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1d&interval=1m`;
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "Mozilla/5.0" }
      });
      if (!response.ok) throw new Error(`Yahoo Finance returned ${response.status}`);
      const payload = await response.json() as any;
      const result = payload?.chart?.result?.[0];
      const closes = result?.indicators?.quote?.[0]?.close || [];
      const lastClose = [...closes].reverse().find(value => Number.isFinite(value));
      const price = Number(result?.meta?.regularMarketPrice ?? lastClose);
      if (!Number.isFinite(price) || price <= 0) throw new Error("Yahoo Finance returned no live price");
      return price;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 750 * (attempt + 1)));
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error(`Live price unavailable for ${ticker}: ${(lastError as Error)?.message || "unknown provider error"}`);
}

async function getLockedPortfolio(client: PoolClient, userId: string) {
  const result = await client.query(
    `INSERT INTO paper_portfolio (user_id, virtual_balance, leverage)
     VALUES ($1, 0, 3)
     ON CONFLICT (user_id) DO UPDATE SET leverage = EXCLUDED.leverage
     RETURNING *`,
    [userId]
  );
  const wallet = await client.query("SELECT * FROM portfolios WHERE user_id = $1 FOR UPDATE", [userId]);
  if (!wallet.rows[0]) throw new Error("Portfolio not found");
  return { paperPortfolio: result.rows[0], wallet: wallet.rows[0] };
}

export async function placePaperOrder(userId: string, symbol: string, type: PaperOrderType, quantity: number) {
  if (!userId) throw new Error("userId is required");
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Quantity must be a positive integer");
  if (!["BUY", "SELL", "SHORT", "COVER"].includes(type)) throw new Error("Unsupported paper order type");

  const normalizedSymbol = normalizeYahooSymbol(symbol).replace(/\.(NS|BO)$/i, "");
  const livePrice = await fetchLivePrice(symbol);
  const pool = getPaperTradingPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const locked = await getLockedPortfolio(client, userId);
    const portfolio = locked.paperPortfolio;
    const wallet = locked.wallet;
    const portfolioId = portfolio.id as string;

    if (type === "BUY" || type === "SHORT") {
      const marginRequired = (quantity * livePrice) / 3;
      const availableCash = Number(wallet.cash_balance);
      if (availableCash < marginRequired) throw new Error("Insufficient intraday margin");
      const positionType = type === "BUY" ? "LONG" : "SHORT";

      const positionResult = await client.query(
        `INSERT INTO paper_positions
          (portfolio_id, symbol, position_type, quantity, avg_entry_price, current_price, margin_blocked, unrealised_pnl, status)
         VALUES ($1, $2, $3, $4, $5, $5, $6, 0, 'OPEN')
         RETURNING *`,
        [portfolioId, normalizedSymbol, positionType, quantity, livePrice, marginRequired]
      );
      const tradeResult = await client.query(
        `INSERT INTO paper_trades
          (portfolio_id, symbol, trade_type, quantity, price, brokerage, realised_pnl)
         VALUES ($1, $2, $3, $4, $5, 20, 0)
         RETURNING *`,
        [portfolioId, normalizedSymbol, type, quantity, livePrice]
      );
      await client.query(
        "UPDATE portfolios SET cash_balance = cash_balance - $1 WHERE user_id = $2",
        [marginRequired, userId]
      );
      await client.query("COMMIT");
      return { position: positionResult.rows[0], trade: tradeResult.rows[0], marginRequired, livePrice };
    }

    const expectedPositionType = type === "SELL" ? "LONG" : "SHORT";
    const positionResult = await client.query(
      `SELECT * FROM paper_positions
       WHERE portfolio_id = $1 AND symbol = $2 AND position_type = $3 AND status = 'OPEN'
       ORDER BY created_at ASC LIMIT 1 FOR UPDATE`,
      [portfolioId, normalizedSymbol, expectedPositionType]
    );
    const position = positionResult.rows[0];
    if (!position) throw new Error(`No open ${expectedPositionType} position found for ${normalizedSymbol}`);
    const ownedQuantity = Number(position.quantity);
    const sellResult = calculatePartialSell(ownedQuantity, quantity);

    const entryPrice = Number(position.avg_entry_price);
    const grossRealisedPnl = expectedPositionType === "LONG"
      ? (livePrice - entryPrice) * quantity
      : (entryPrice - livePrice) * quantity;
    const brokerage = 20;
    const marginBlocked = Number(position.margin_blocked);
    const marginReleased = marginBlocked * (sellResult.executedSellQuantity / ownedQuantity);
    const remainingMargin = marginBlocked - marginReleased;

    console.log({
      ownedQuantity,
      requestedSellQuantity: quantity,
      executedSellQuantity: sellResult.executedSellQuantity,
      remainingQuantity: sellResult.remainingQuantity
    });

    await client.query(
      `UPDATE paper_positions
       SET status = $1, quantity = $2, current_price = $3, margin_blocked = $4, unrealised_pnl = 0
       WHERE id = $5`,
      [sellResult.remainingQuantity === 0 ? "CLOSED" : "OPEN", sellResult.remainingQuantity, livePrice, remainingMargin, position.id]
    );
    const tradeResult = await client.query(
      `INSERT INTO paper_trades
        (portfolio_id, symbol, trade_type, quantity, price, brokerage, realised_pnl)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [portfolioId, normalizedSymbol, type, quantity, livePrice, brokerage, grossRealisedPnl]
    );
    await client.query(
      "UPDATE portfolios SET cash_balance = cash_balance + $1 WHERE user_id = $2",
      [marginReleased + grossRealisedPnl - brokerage, userId]
    );
    await client.query("COMMIT");
    return {
      position: { ...position, status: sellResult.remainingQuantity === 0 ? "CLOSED" : "OPEN", quantity: sellResult.remainingQuantity, current_price: livePrice, margin_blocked: remainingMargin, unrealised_pnl: 0 },
      trade: tradeResult.rows[0],
      livePrice,
      realisedPnl: grossRealisedPnl,
      netRealisedPnl: grossRealisedPnl - brokerage,
      marginReleased
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function updateUnrealisedPnL(userId: string) {
  const pool = getPaperTradingPool();
  const portfolioResult = await pool.query("SELECT id FROM paper_portfolio WHERE user_id = $1", [userId]);
  const portfolio = portfolioResult.rows[0];
  if (!portfolio) throw new Error("Paper portfolio not found");

  const positionsResult = await pool.query(
    "SELECT * FROM paper_positions WHERE portfolio_id = $1 AND status = 'OPEN' ORDER BY created_at",
    [portfolio.id]
  );
  const updated = [];
  for (const position of positionsResult.rows) {
    const currentPrice = await fetchLivePrice(position.symbol);
    const entryPrice = Number(position.avg_entry_price);
    const quantity = Number(position.quantity);
    const unrealisedPnl = position.position_type === "LONG"
      ? (currentPrice - entryPrice) * quantity
      : (entryPrice - currentPrice) * quantity;
    const result = await pool.query(
      `UPDATE paper_positions SET current_price = $1, unrealised_pnl = $2
       WHERE id = $3 RETURNING *`,
      [currentPrice, unrealisedPnl, position.id]
    );
    updated.push(result.rows[0]);
  }
  return updated;
}

export async function autoSquareOff(portfolioId: string): Promise<number> {
  const pool = getPaperTradingPool();
  const portfolioResult = await pool.query("SELECT user_id FROM paper_portfolio WHERE id = $1", [portfolioId]);
  const portfolio = portfolioResult.rows[0];
  if (!portfolio) throw new Error("Paper portfolio not found");
  const positionsResult = await pool.query(
    "SELECT symbol, position_type, quantity FROM paper_positions WHERE portfolio_id = $1 AND status = 'OPEN' ORDER BY created_at",
    [portfolioId]
  );

  let closedCount = 0;
  for (const position of positionsResult.rows) {
    const exitType: PaperOrderType = position.position_type === "LONG" ? "SELL" : "COVER";
    const result = await placePaperOrder(portfolio.user_id, position.symbol, exitType, Number(position.quantity));
    await pool.query("UPDATE paper_trades SET auto_squared_off = TRUE WHERE id = $1", [result.trade.id]);
    closedCount++;
  }
  return closedCount;
}
