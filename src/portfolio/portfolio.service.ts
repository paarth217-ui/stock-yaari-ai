import {
  buyHolding,
  getPortfolioItem,
  listHoldings,
  listTransactions,
  sellHolding
} from "../db/repositories";

function normalizeSymbol(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  if (!/^[A-Z0-9&.-]{1,20}$/.test(clean)) throw new Error("Invalid stock symbol");
  return clean.replace(/\.(NS|BO)$/i, "");
}

function toPortfolioRow(
  portfolio: Awaited<ReturnType<typeof getPortfolioItem>>,
  holdings: Awaited<ReturnType<typeof listHoldings>> = []
) {
  if (!portfolio) return null;
  const investedAmount = holdings.reduce((sum, holding) => sum + Number(holding.investedAmount || 0), 0);
  const holdingsValue = holdings.reduce((sum, holding) => sum + Number(holding.currentValue || 0), 0);
  const totalPnl = holdingsValue - investedAmount;
  return {
    user_id: portfolio.userId,
    cash_balance: portfolio.cashBalance,
    invested_amount: investedAmount,
    portfolio_value: portfolio.cashBalance + holdingsValue,
    daily_pnl: portfolio.dailyPnl,
    total_pnl: totalPnl,
    created_at: portfolio.createdAt,
    updated_at: portfolio.updatedAt
  };
}

function toHoldingRow(holding: Awaited<ReturnType<typeof listHoldings>>[number]) {
  return {
    user_id: holding.userId,
    stock_symbol: holding.symbol,
    quantity: holding.quantity,
    avg_buy_price: holding.avgBuyPrice,
    current_price: holding.currentPrice,
    invested_amount: holding.investedAmount,
    current_value: holding.currentValue,
    profit_loss: holding.profitLoss,
    updated_at: holding.updatedAt
  };
}

function toTransactionRow(transaction: Awaited<ReturnType<typeof listTransactions>>[number]) {
  return {
    id: transaction.transactionId,
    stock_symbol: transaction.symbol,
    transaction_type: transaction.transactionType,
    quantity: transaction.quantity,
    price: transaction.price,
    amount: transaction.amount,
    created_at: transaction.createdAt
  };
}

export async function getPortfolio(userId: string) {
  const [portfolio, holdings, transactions] = await Promise.all([
    getPortfolioItem(userId),
    listHoldings(userId),
    listTransactions(userId, 100)
  ]);
  return {
    portfolio: toPortfolioRow(portfolio, holdings),
    holdings: holdings.map(toHoldingRow).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))),
    transactions: transactions.map(toTransactionRow)
  };
}

export async function buyStock(userId: string, input: { symbol: string; quantity: number; price: number }) {
  const symbol = normalizeSymbol(input.symbol);
  const quantity = Math.trunc(input.quantity);
  const price = Number(input.price);
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Quantity must be a positive integer");
  if (!Number.isFinite(price) || price <= 0) throw new Error("Price must be positive");
  const result = await buyHolding(userId, symbol, quantity, price);
  const [portfolio, holdings] = await Promise.all([getPortfolioItem(userId), listHoldings(userId)]);
  return {
    portfolio: toPortfolioRow(portfolio, holdings),
    transaction: toTransactionRow(result.transaction)
  };
}

export async function sellStock(userId: string, input: { symbol: string; quantity: number; price: number }) {
  const symbol = normalizeSymbol(input.symbol);
  const quantity = Math.trunc(input.quantity);
  const price = Number(input.price);
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Quantity must be a positive integer");
  if (!Number.isFinite(price) || price <= 0) throw new Error("Price must be positive");
  const result = await sellHolding(userId, symbol, quantity, price);
  const [portfolio, holdings] = await Promise.all([getPortfolioItem(userId), listHoldings(userId)]);
  console.log({
    ownedQuantity: result.remainingQuantity + quantity,
    requestedSellQuantity: quantity,
    executedSellQuantity: quantity,
    remainingQuantity: result.remainingQuantity
  });
  return {
    portfolio: toPortfolioRow(portfolio, holdings),
    transaction: toTransactionRow(result.transaction),
    remainingQuantity: result.remainingQuantity
  };
}
