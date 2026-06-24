import type { PoolClient } from "pg";
import { getDbPool, withTransaction } from "../db/pool";

function normalizeSymbol(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  if (!/^[A-Z0-9&.-]{1,20}$/.test(clean)) throw new Error("Invalid stock symbol");
  return clean.replace(/\.(NS|BO)$/i, "");
}

async function refreshPortfolioTotals(client: PoolClient, userId: string) {
  const totals = await client.query(
    `SELECT
       COALESCE(SUM(invested_amount), 0)::numeric AS invested,
       COALESCE(SUM(current_value), 0)::numeric AS holdings_value,
       COALESCE(SUM(profit_loss), 0)::numeric AS total_pnl
     FROM holdings WHERE user_id = $1`,
    [userId]
  );
  const row = totals.rows[0];
  const updated = await client.query(
    `UPDATE portfolios
     SET invested_amount = $1,
         portfolio_value = cash_balance + $2,
         total_pnl = $3,
         updated_at = NOW()
     WHERE user_id = $4
     RETURNING *`,
    [row.invested, row.holdings_value, row.total_pnl, userId]
  );
  return updated.rows[0];
}

export async function getPortfolio(userId: string) {
  const pool = getDbPool();
  const [portfolio, holdings, transactions] = await Promise.all([
    pool.query("SELECT * FROM portfolios WHERE user_id = $1", [userId]),
    pool.query("SELECT * FROM holdings WHERE user_id = $1 ORDER BY updated_at DESC", [userId]),
    pool.query("SELECT * FROM transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100", [userId])
  ]);
  return {
    portfolio: portfolio.rows[0],
    holdings: holdings.rows,
    transactions: transactions.rows
  };
}

export async function buyStock(userId: string, input: { symbol: string; quantity: number; price: number }) {
  const symbol = normalizeSymbol(input.symbol);
  const quantity = Math.trunc(input.quantity);
  const price = Number(input.price);
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Quantity must be a positive integer");
  if (!Number.isFinite(price) || price <= 0) throw new Error("Price must be positive");
  const amount = quantity * price;

  return withTransaction(async client => {
    const portfolio = await client.query("SELECT * FROM portfolios WHERE user_id = $1 FOR UPDATE", [userId]);
    const currentPortfolio = portfolio.rows[0];
    if (!currentPortfolio) throw new Error("Portfolio not found");
    if (Number(currentPortfolio.cash_balance) < amount) throw new Error("Insufficient cash balance");

    const existing = await client.query("SELECT * FROM holdings WHERE user_id = $1 AND stock_symbol = $2 FOR UPDATE", [userId, symbol]);
    const holding = existing.rows[0];
    if (holding) {
      const nextQty = Number(holding.quantity) + quantity;
      const nextInvested = Number(holding.invested_amount) + amount;
      const nextAvg = nextInvested / nextQty;
      await client.query(
        `UPDATE holdings
         SET quantity = $1, avg_buy_price = $2, current_price = $3,
             invested_amount = $4, current_value = $5, profit_loss = $6, updated_at = NOW()
         WHERE id = $7`,
        [nextQty, nextAvg, price, nextInvested, nextQty * price, nextQty * price - nextInvested, holding.id]
      );
    } else {
      await client.query(
        `INSERT INTO holdings
          (user_id, stock_symbol, quantity, avg_buy_price, current_price, invested_amount, current_value, profit_loss)
         VALUES ($1, $2, $3, $4, $4, $5, $5, 0)`,
        [userId, symbol, quantity, price, amount]
      );
    }

    await client.query("UPDATE portfolios SET cash_balance = cash_balance - $1 WHERE user_id = $2", [amount, userId]);
    const transaction = await client.query(
      `INSERT INTO transactions (user_id, stock_symbol, transaction_type, quantity, price, amount)
       VALUES ($1, $2, 'BUY', $3, $4, $5) RETURNING *`,
      [userId, symbol, quantity, price, amount]
    );
    const nextPortfolio = await refreshPortfolioTotals(client, userId);
    return { portfolio: nextPortfolio, transaction: transaction.rows[0] };
  });
}

export async function sellStock(userId: string, input: { symbol: string; quantity: number; price: number }) {
  const symbol = normalizeSymbol(input.symbol);
  const quantity = Math.trunc(input.quantity);
  const price = Number(input.price);
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Quantity must be a positive integer");
  if (!Number.isFinite(price) || price <= 0) throw new Error("Price must be positive");
  const amount = quantity * price;

  return withTransaction(async client => {
    await client.query("SELECT * FROM portfolios WHERE user_id = $1 FOR UPDATE", [userId]);
    const existing = await client.query("SELECT * FROM holdings WHERE user_id = $1 AND stock_symbol = $2 FOR UPDATE", [userId, symbol]);
    const holding = existing.rows[0];
    if (!holding) throw new Error("Holding not found");
    const ownedQty = Number(holding.quantity);
    if (quantity > ownedQty) throw new Error("Cannot sell more shares than owned");

    const remainingQty = ownedQty - quantity;
    if (remainingQty === 0) {
      await client.query("DELETE FROM holdings WHERE id = $1", [holding.id]);
    } else {
      const invested = Number(holding.avg_buy_price) * remainingQty;
      const currentValue = price * remainingQty;
      await client.query(
        `UPDATE holdings
         SET quantity = $1, current_price = $2, invested_amount = $3,
             current_value = $4, profit_loss = $5, updated_at = NOW()
         WHERE id = $6`,
        [remainingQty, price, invested, currentValue, currentValue - invested, holding.id]
      );
    }

    await client.query("UPDATE portfolios SET cash_balance = cash_balance + $1 WHERE user_id = $2", [amount, userId]);
    const transaction = await client.query(
      `INSERT INTO transactions (user_id, stock_symbol, transaction_type, quantity, price, amount)
       VALUES ($1, $2, 'SELL', $3, $4, $5) RETURNING *`,
      [userId, symbol, quantity, price, amount]
    );
    const nextPortfolio = await refreshPortfolioTotals(client, userId);
    return { portfolio: nextPortfolio, transaction: transaction.rows[0], remainingQuantity: remainingQty };
  });
}
