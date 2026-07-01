import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  TransactWriteCommand,
  UpdateCommand
} from "@aws-sdk/lib-dynamodb";
import crypto from "node:crypto";
import { dynamo, dynamoTables } from "./dynamo";
import type { AuthRole } from "../types/auth";

export const nowIso = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID()}`;
export const toEpochSeconds = (date: Date) => Math.floor(date.getTime() / 1000);

export type UserItem = {
  userId: string;
  fullName: string;
  email: string;
  emailNormalized: string;
  passwordHash: string;
  role: AuthRole;
  isVerified: boolean;
  createdAt: string;
  updatedAt?: string;
  lastLoginAt?: string;
  allowAccountRecreate?: boolean;
  authResetAt?: string;
};

export type TokenType = "REFRESH" | "EMAIL_VERIFY" | "PASSWORD_RESET";

export type AuthTokenItem = {
  tokenHash: string;
  userId: string;
  tokenType: TokenType;
  userAgent?: string;
  ipAddress?: string;
  expiresAt: string;
  expiresAtEpoch: number;
  consumedAt?: string;
  revokedAt?: string;
  createdAt: string;
};

export type PortfolioItem = {
  userId: string;
  cashBalance: number;
  investedAmount: number;
  portfolioValue: number;
  dailyPnl: number;
  totalPnl: number;
  createdAt: string;
  updatedAt: string;
};

export type HoldingItem = {
  userId: string;
  symbol: string;
  quantity: number;
  avgBuyPrice: number;
  currentPrice: number;
  investedAmount: number;
  currentValue: number;
  profitLoss: number;
  updatedAt: string;
};

export type TransactionItem = {
  userId: string;
  transactionKey: string;
  transactionId: string;
  symbol: string;
  transactionType: "BUY" | "SELL";
  quantity: number;
  price: number;
  amount: number;
  createdAt: string;
};

export type TradeOrderItem = {
  userId: string;
  orderId: string;
  symbol: string;
  productType: "DELIVERY" | "INTRADAY";
  side: "BUY" | "SELL" | "SHORT" | "COVER";
  orderType: "MARKET" | "LIMIT";
  quantity: number;
  requestedPrice: number;
  executionPrice?: number;
  lastObservedPrice?: number;
  status: "AWAITING" | "TRIGGERED" | "FILLED" | "CANCELLED" | "REJECTED" | "EXPIRED";
  marginBlocked: number;
  cashBlocked: number;
  tradingDate: string;
  triggeredAt?: string;
  executedAt?: string;
  cancelledAt?: string;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
};

export async function getUserByEmail(emailNormalized: string): Promise<UserItem | null> {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.users,
    IndexName: "email-index",
    KeyConditionExpression: "emailNormalized = :email",
    ExpressionAttributeValues: { ":email": emailNormalized },
    Limit: 1
  }));
  return (result.Items?.[0] as UserItem | undefined) || null;
}

export async function getUserItem(userId: string): Promise<UserItem | null> {
  const result = await dynamo.send(new GetCommand({
    TableName: dynamoTables.users,
    Key: { userId }
  }));
  return (result.Item as UserItem | undefined) || null;
}

export async function createUserWithPortfolio(item: UserItem, startingBalance: number) {
  const createdAt = nowIso();
  await dynamo.send(new TransactWriteCommand({
    TransactItems: [
      {
        Put: {
          TableName: dynamoTables.users,
          Item: item,
          ConditionExpression: "attribute_not_exists(userId)"
        }
      },
      {
        Put: {
          TableName: dynamoTables.portfolios,
          Item: {
            userId: item.userId,
            cashBalance: startingBalance,
            investedAmount: 0,
            portfolioValue: startingBalance,
            dailyPnl: 0,
            totalPnl: 0,
            createdAt,
            updatedAt: createdAt
          } satisfies PortfolioItem,
          ConditionExpression: "attribute_not_exists(userId)"
        }
      }
    ]
  }));
}

export async function updateUserVerification(userId: string, isVerified: boolean) {
  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.users,
    Key: { userId },
    UpdateExpression: "SET isVerified = :verified",
    ExpressionAttributeValues: { ":verified": isVerified },
    ReturnValues: "ALL_NEW"
  }));
  return result.Attributes as UserItem;
}

export async function updateUserLastLogin(userId: string) {
  await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.users,
    Key: { userId },
    UpdateExpression: "SET lastLoginAt = :now",
    ExpressionAttributeValues: { ":now": nowIso() }
  }));
}

export async function updateUserPassword(userId: string, passwordHash: string) {
  await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.users,
    Key: { userId },
    UpdateExpression: "SET passwordHash = :hash",
    ExpressionAttributeValues: { ":hash": passwordHash }
  }));
}

export async function markUserForAccountRecreate(userId: string) {
  const now = nowIso();
  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.users,
    Key: { userId },
    UpdateExpression: "SET allowAccountRecreate = :allow, authResetAt = :now, isVerified = :verified, updatedAt = :now",
    ExpressionAttributeValues: {
      ":allow": true,
      ":now": now,
      ":verified": true
    },
    ReturnValues: "ALL_NEW"
  }));
  return result.Attributes as UserItem;
}

export async function completeUserAccountRecreate(userId: string, fullName: string, passwordHash: string) {
  const now = nowIso();
  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.users,
    Key: { userId },
    UpdateExpression: "SET fullName = :fullName, passwordHash = :hash, isVerified = :verified, updatedAt = :now REMOVE allowAccountRecreate, authResetAt",
    ExpressionAttributeValues: {
      ":fullName": fullName,
      ":hash": passwordHash,
      ":verified": true,
      ":now": now
    },
    ReturnValues: "ALL_NEW"
  }));
  return result.Attributes as UserItem;
}

export async function putAuthToken(item: AuthTokenItem) {
  await dynamo.send(new PutCommand({ TableName: dynamoTables.authTokens, Item: item }));
}

export async function getAuthToken(tokenHash: string): Promise<AuthTokenItem | null> {
  const result = await dynamo.send(new GetCommand({
    TableName: dynamoTables.authTokens,
    Key: { tokenHash }
  }));
  return (result.Item as AuthTokenItem | undefined) || null;
}

export async function consumeAuthToken(tokenHash: string) {
  const token = await getAuthToken(tokenHash);
  if (!token || token.consumedAt || token.revokedAt || new Date(token.expiresAt) <= new Date()) return null;
  await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.authTokens,
    Key: { tokenHash },
    UpdateExpression: "SET consumedAt = :now",
    ExpressionAttributeValues: { ":now": nowIso() },
    ConditionExpression: "attribute_not_exists(consumedAt) AND attribute_not_exists(revokedAt)"
  }));
  return token;
}

export async function revokeAuthToken(tokenHash: string) {
  await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.authTokens,
    Key: { tokenHash },
    UpdateExpression: "SET revokedAt = :now",
    ExpressionAttributeValues: { ":now": nowIso() }
  }));
}

export async function revokeUserTokens(userId: string) {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.authTokens,
    IndexName: "user-token-index",
    KeyConditionExpression: "userId = :userId",
    ExpressionAttributeValues: { ":userId": userId }
  }));
  await Promise.all((result.Items || []).map(item => revokeAuthToken(String(item.tokenHash))));
}

export async function getPortfolioItem(userId: string): Promise<PortfolioItem | null> {
  const result = await dynamo.send(new GetCommand({ TableName: dynamoTables.portfolios, Key: { userId } }));
  return (result.Item as PortfolioItem | undefined) || null;
}

export async function getHoldingItem(userId: string, symbol: string): Promise<HoldingItem | null> {
  const result = await dynamo.send(new GetCommand({
    TableName: dynamoTables.holdings,
    Key: { userId, symbol }
  }));
  return (result.Item as HoldingItem | undefined) || null;
}

export async function listHoldings(userId: string): Promise<HoldingItem[]> {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.holdings,
    KeyConditionExpression: "userId = :userId",
    ExpressionAttributeValues: { ":userId": userId }
  }));
  return (result.Items || []) as HoldingItem[];
}

export async function listTransactions(userId: string, limit = 100): Promise<TransactionItem[]> {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.transactions,
    KeyConditionExpression: "userId = :userId",
    ExpressionAttributeValues: { ":userId": userId },
    ScanIndexForward: false,
    Limit: limit
  }));
  return (result.Items || []) as TransactionItem[];
}

export async function getWatchlist(userId: string) {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.watchlists,
    KeyConditionExpression: "userId = :userId",
    ExpressionAttributeValues: { ":userId": userId },
    ScanIndexForward: false
  }));
  return result.Items || [];
}

export async function putWatchlistItem(userId: string, symbol: string) {
  const addedAt = nowIso();
  const item = { userId, watchlistKey: `default#${symbol}`, watchlistId: "default", symbol, addedAt };
  await dynamo.send(new PutCommand({ TableName: dynamoTables.watchlists, Item: item }));
  return item;
}

export async function deleteWatchlistItem(userId: string, symbol: string) {
  await dynamo.send(new DeleteCommand({
    TableName: dynamoTables.watchlists,
    Key: { userId, watchlistKey: `default#${symbol}` }
  }));
}

export async function putScanJob(item: Record<string, unknown>) {
  await dynamo.send(new PutCommand({ TableName: dynamoTables.scanJobs, Item: item }));
}

export async function listAllUsersForAdmin() {
  const result = await dynamo.send(new ScanCommand({ TableName: dynamoTables.users, Select: "COUNT" }));
  return result.Count || 0;
}

export async function putTransaction(userId: string, symbol: string, transactionType: "BUY" | "SELL", quantity: number, price: number) {
  const createdAt = nowIso();
  const transactionId = newId("txn");
  const transaction: TransactionItem = {
    userId,
    transactionKey: `${createdAt}#${transactionId}`,
    transactionId,
    symbol,
    transactionType,
    quantity,
    price,
    amount: quantity * price,
    createdAt
  };
  await dynamo.send(new PutCommand({ TableName: dynamoTables.transactions, Item: transaction }));
  return transaction;
}

export async function buyHolding(userId: string, symbol: string, quantity: number, price: number) {
  const existing = await getHoldingItem(userId, symbol);
  const amount = quantity * price;
  const updatedAt = nowIso();
  const transactionId = newId("txn");
  const transactionKey = `${updatedAt}#${transactionId}`;
  const transaction: TransactionItem = {
    userId,
    transactionKey,
    transactionId,
    symbol,
    transactionType: "BUY",
    quantity,
    price,
    amount,
    createdAt: updatedAt
  };

  const nextQty = (existing?.quantity || 0) + quantity;
  const nextInvested = (existing?.investedAmount || 0) + amount;
  const nextHolding: HoldingItem = {
    userId,
    symbol,
    quantity: nextQty,
    avgBuyPrice: nextInvested / nextQty,
    currentPrice: price,
    investedAmount: nextInvested,
    currentValue: nextQty * price,
    profitLoss: nextQty * price - nextInvested,
    updatedAt
  };

  await dynamo.send(new TransactWriteCommand({
    TransactItems: [
      {
        Update: {
          TableName: dynamoTables.portfolios,
          Key: { userId },
          UpdateExpression: "SET cashBalance = cashBalance - :amount, updatedAt = :now",
          ConditionExpression: "cashBalance >= :amount",
          ExpressionAttributeValues: { ":amount": amount, ":now": updatedAt }
        }
      },
      { Put: { TableName: dynamoTables.holdings, Item: nextHolding } },
      { Put: { TableName: dynamoTables.transactions, Item: transaction } }
    ]
  }));

  return { holding: nextHolding, transaction };
}

export async function sellHolding(userId: string, symbol: string, quantity: number, price: number) {
  const existing = await getHoldingItem(userId, symbol);
  if (!existing) throw new Error("Holding not found");
  if (quantity > existing.quantity) throw new Error("Cannot sell more shares than owned");

  const updatedAt = nowIso();
  const amount = quantity * price;
  const remainingQuantity = existing.quantity - quantity;
  const remainingInvested = existing.avgBuyPrice * remainingQuantity;
  const transactionId = newId("txn");
  const transaction: TransactionItem = {
    userId,
    transactionKey: `${updatedAt}#${transactionId}`,
    transactionId,
    symbol,
    transactionType: "SELL",
    quantity,
    price,
    amount,
    createdAt: updatedAt
  };

  const holdingWrite = remainingQuantity === 0
    ? {
        Delete: {
          TableName: dynamoTables.holdings,
          Key: { userId, symbol },
          ConditionExpression: "quantity >= :quantity",
          ExpressionAttributeValues: { ":quantity": quantity }
        }
      }
    : {
        Update: {
          TableName: dynamoTables.holdings,
          Key: { userId, symbol },
          UpdateExpression: "SET quantity = :remaining, currentPrice = :price, investedAmount = :invested, currentValue = :value, profitLoss = :pnl, updatedAt = :now",
          ConditionExpression: "quantity >= :quantity",
          ExpressionAttributeValues: {
            ":quantity": quantity,
            ":remaining": remainingQuantity,
            ":price": price,
            ":invested": remainingInvested,
            ":value": remainingQuantity * price,
            ":pnl": remainingQuantity * price - remainingInvested,
            ":now": updatedAt
          }
        }
      };

  await dynamo.send(new TransactWriteCommand({
    TransactItems: [
      {
        Update: {
          TableName: dynamoTables.portfolios,
          Key: { userId },
          UpdateExpression: "SET cashBalance = cashBalance + :amount, updatedAt = :now",
          ExpressionAttributeValues: { ":amount": amount, ":now": updatedAt }
        }
      },
      holdingWrite,
      { Put: { TableName: dynamoTables.transactions, Item: transaction } }
    ]
  }));

  return { transaction, remainingQuantity };
}
