import {
  BatchWriteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand
} from "@aws-sdk/lib-dynamodb";
import { dynamo, dynamoTables } from "./dynamo";

export type IntradayPositionStatus = "OPEN" | "CLOSED" | "SQUARED_OFF";

export type IntradayPositionItem = {
  userId: string;
  positionId: string;
  symbol: string;
  side: "LONG" | "SHORT";
  quantity: number;
  avgEntryPrice: number;
  currentPrice: number;
  marginBlocked: number;
  unrealisedPnl: number;
  realisedPnl: number;
  status: IntradayPositionStatus;
  tradingDate: string;
  openedAt: string;
  updatedAt: string;
  closedAt?: string;
};

export type ScanStageResultItem = {
  scanId: string;
  stageRankSymbol: string;
  stage: "STAGE_1" | "STAGE_2" | "STAGE_3";
  rank: number;
  symbol: string;
  status: "PASSED" | "REJECTED";
  rejectionReason?: string;
  score?: number;
  createdAt: string;
  expiresAtEpoch?: number;
};

export type DailyRankingSnapshotItem = {
  tradingDate: string;
  categoryRankSymbol: string;
  category: string;
  rank: number;
  symbol: string;
  score: number;
  snapshot: Record<string, unknown>;
  createdAt: string;
};

export type ScannerStateItem = {
  stateKey: string;
  scope: string;
  value: Record<string, unknown>;
  version: number;
  updatedAt: string;
};

export async function putIntradayPosition(position: IntradayPositionItem) {
  await dynamo.send(new PutCommand({
    TableName: dynamoTables.intradayPositions,
    Item: position,
    ConditionExpression: "attribute_not_exists(userId) AND attribute_not_exists(positionId)"
  }));
  return position;
}

export async function getIntradayPosition(userId: string, positionId: string) {
  const result = await dynamo.send(new GetCommand({
    TableName: dynamoTables.intradayPositions,
    Key: { userId, positionId }
  }));
  return (result.Item as IntradayPositionItem | undefined) || null;
}

export async function listUserIntradayPositions(userId: string) {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.intradayPositions,
    KeyConditionExpression: "userId = :userId",
    ExpressionAttributeValues: { ":userId": userId },
    ScanIndexForward: false
  }));
  return (result.Items || []) as IntradayPositionItem[];
}

export async function listIntradayPositionsByStatus(status: IntradayPositionStatus, tradingDate?: string) {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.intradayPositions,
    IndexName: "status-date-index",
    KeyConditionExpression: tradingDate
      ? "#status = :status AND tradingDate = :tradingDate"
      : "#status = :status",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: tradingDate
      ? { ":status": status, ":tradingDate": tradingDate }
      : { ":status": status }
  }));
  return (result.Items || []) as IntradayPositionItem[];
}

export async function updateIntradayPositionPrice(
  userId: string,
  positionId: string,
  currentPrice: number,
  unrealisedPnl: number
) {
  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.intradayPositions,
    Key: { userId, positionId },
    UpdateExpression: "SET currentPrice = :price, unrealisedPnl = :pnl, updatedAt = :now",
    ConditionExpression: "#status = :open",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: {
      ":price": currentPrice,
      ":pnl": unrealisedPnl,
      ":now": new Date().toISOString(),
      ":open": "OPEN"
    },
    ReturnValues: "ALL_NEW"
  }));
  return result.Attributes as IntradayPositionItem;
}

export async function closeIntradayPosition(
  userId: string,
  positionId: string,
  status: Extract<IntradayPositionStatus, "CLOSED" | "SQUARED_OFF">,
  currentPrice: number,
  realisedPnl: number
) {
  const now = new Date().toISOString();
  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.intradayPositions,
    Key: { userId, positionId },
    UpdateExpression: "SET #status = :status, currentPrice = :price, realisedPnl = :pnl, unrealisedPnl = :zero, closedAt = :now, updatedAt = :now",
    ConditionExpression: "#status = :open",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: {
      ":status": status,
      ":price": currentPrice,
      ":pnl": realisedPnl,
      ":zero": 0,
      ":now": now,
      ":open": "OPEN"
    },
    ReturnValues: "ALL_NEW"
  }));
  return result.Attributes as IntradayPositionItem;
}

async function batchPut(tableName: string, items: Record<string, unknown>[]) {
  for (let index = 0; index < items.length; index += 25) {
    const chunk = items.slice(index, index + 25);
    let requests = chunk.map(Item => ({ PutRequest: { Item } }));
    do {
      const result = await dynamo.send(new BatchWriteCommand({
        RequestItems: { [tableName]: requests }
      }));
      requests = (result.UnprocessedItems?.[tableName] || []) as typeof requests;
      if (requests.length > 0) {
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    } while (requests.length > 0);
  }
}

export async function putScanStageResults(items: ScanStageResultItem[]) {
  await batchPut(dynamoTables.scanStageResults, items);
}

export async function getScanStageResults(scanId: string) {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.scanStageResults,
    KeyConditionExpression: "scanId = :scanId",
    ExpressionAttributeValues: { ":scanId": scanId }
  }));
  return (result.Items || []) as ScanStageResultItem[];
}

export async function putDailyRankingSnapshots(items: DailyRankingSnapshotItem[]) {
  await batchPut(dynamoTables.dailyRankingSnapshots, items);
}

export async function getDailyRankingSnapshots(tradingDate: string) {
  const result = await dynamo.send(new QueryCommand({
    TableName: dynamoTables.dailyRankingSnapshots,
    KeyConditionExpression: "tradingDate = :tradingDate",
    ExpressionAttributeValues: { ":tradingDate": tradingDate }
  }));
  return (result.Items || []) as DailyRankingSnapshotItem[];
}

export async function getScannerState(stateKey: string, scope: string) {
  const result = await dynamo.send(new GetCommand({
    TableName: dynamoTables.scannerState,
    Key: { stateKey, scope }
  }));
  return (result.Item as ScannerStateItem | undefined) || null;
}

export async function putScannerState(item: ScannerStateItem) {
  await dynamo.send(new PutCommand({
    TableName: dynamoTables.scannerState,
    Item: item
  }));
  return item;
}
