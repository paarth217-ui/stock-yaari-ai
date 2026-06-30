import { DynamoDBClient, ListTablesCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { NodeHttpHandler } from "@smithy/node-http-handler";

export const dynamoTables = {
  users: process.env.DYNAMODB_USERS_TABLE || "finpulse-users",
  authTokens: process.env.DYNAMODB_AUTH_TOKENS_TABLE || "finpulse-auth-tokens",
  portfolios: process.env.DYNAMODB_PORTFOLIOS_TABLE || "finpulse-user-portfolios",
  holdings: process.env.DYNAMODB_HOLDINGS_TABLE || "finpulse-holdings",
  tradeOrders: process.env.DYNAMODB_TRADE_ORDERS_TABLE || "finpulse-trade-orders",
  transactions: process.env.DYNAMODB_TRANSACTIONS_TABLE || "finpulse-transactions",
  watchlists: process.env.DYNAMODB_WATCHLISTS_TABLE || "finpulse-watchlists",
  scanJobs: process.env.DYNAMODB_SCAN_JOBS_TABLE || "finpulse-scan-jobs",
  intradayPositions: process.env.DYNAMODB_INTRADAY_POSITIONS_TABLE || "finpulse-intraday-positions",
  scanStageResults: process.env.DYNAMODB_SCAN_STAGE_RESULTS_TABLE || "finpulse-scan-stage-results",
  dailyRankingSnapshots: process.env.DYNAMODB_DAILY_RANKING_SNAPSHOTS_TABLE || "finpulse-daily-ranking-snapshots",
  scannerState: process.env.DYNAMODB_SCANNER_STATE_TABLE || "finpulse-scanner-state",
  scannerPredictions: process.env.DYNAMODB_SCANNER_PREDICTIONS_TABLE || "finpulse-scanner-predictions"
};

const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";

const client = new DynamoDBClient({
  region,
  requestHandler: new NodeHttpHandler({
    connectionTimeout: 3_000,
    requestTimeout: 8_000
  })
});

export const dynamo = DynamoDBDocumentClient.from(client, {
  marshallOptions: {
    removeUndefinedValues: true,
    convertEmptyValues: true
  }
});

export function hasDynamoConfig(): boolean {
  return Boolean(region);
}

export function isDynamoUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || "");
  const name = error instanceof Error ? error.name : "";
  return [
    "CredentialsProviderError",
    "TimeoutError",
    "NetworkingError",
    "ENOTFOUND",
    "ECONNREFUSED",
    "ETIMEDOUT",
    "EAI_AGAIN",
    "dynamodb."
  ].some(token => name.includes(token) || message.includes(token));
}

export async function getDatabaseHealth(): Promise<{ status: "connected" | "unavailable"; message?: string }> {
  try {
    await client.send(new ListTablesCommand({ Limit: 1 }));
    return { status: "connected" };
  } catch (error) {
    return {
      status: "unavailable",
      message: error instanceof Error ? `DynamoDB unavailable: ${error.message}` : "DynamoDB unavailable"
    };
  }
}
