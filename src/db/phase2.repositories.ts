import {
  BatchWriteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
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

export type ScannerPredictionStatus = "OPEN" | "GOAL_ACHIEVED" | "STOP_HIT" | "EXPIRED";

export type ScannerPredictionItem = {
  predictionId: string;
  symbol: string;
  stockName?: string;
  category: string;
  scanDate: string;
  scanTimestamp: string;
  rank: number;
  entryPrice: number;
  entryPriceSource?: string;
  stopLoss?: number;
  target1?: number;
  target2?: number;
  setupProbabilityScore?: number;
  setupQualityScore?: number;
  technicalSetupGrade?: number | string;
  momentumScore?: number;
  finalScore?: number;
  scoreInputs?: Record<string, unknown>;
  rawScoreSnapshot?: Record<string, unknown>;
  greenSignalReasons?: string[];
  technicalSetupReasons?: string[];
  marketRegime?: string;
  sector?: string;
  sectorStrength?: number;
  modelVersion: string;
  status: ScannerPredictionStatus;
  evaluationWindowDays: number;
  currentReturnPct?: number;
  maxFavourableExcursionPct?: number;
  maxAdverseExcursionPct?: number;
  hitTarget1?: boolean;
  hitTarget2?: boolean;
  hitStopLoss?: boolean;
  daysSincePrediction?: number;
  firstTargetHitAt?: string;
  stopHitAt?: string;
  lastEvaluatedAt?: string;
  lastEvaluationError?: string;
  evaluationNote?: string;
  createdAt: string;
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

export async function putScannerPrediction(item: ScannerPredictionItem) {
  const now = new Date().toISOString();
  await dynamo.send(new PutCommand({
    TableName: dynamoTables.scannerPredictions,
    Item: item,
    ConditionExpression: "attribute_not_exists(predictionId)"
  })).catch(async error => {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") {
      await dynamo.send(new UpdateCommand({
        TableName: dynamoTables.scannerPredictions,
        Key: { predictionId: item.predictionId },
        UpdateExpression: [
          "SET #rank = :rank",
          "entryPrice = :entryPrice",
          "entryPriceSource = :entryPriceSource",
          "stopLoss = :stopLoss",
          "target1 = :target1",
          "target2 = :target2",
          "setupProbabilityScore = :setupProbabilityScore",
          "setupQualityScore = :setupQualityScore",
          "technicalSetupGrade = :technicalSetupGrade",
          "momentumScore = :momentumScore",
          "finalScore = :finalScore",
          "scoreInputs = :scoreInputs",
          "rawScoreSnapshot = :rawScoreSnapshot",
          "greenSignalReasons = :greenSignalReasons",
          "technicalSetupReasons = :technicalSetupReasons",
          "marketRegime = :marketRegime",
          "sector = :sector",
          "sectorStrength = :sectorStrength",
          "updatedAt = :updatedAt"
        ].join(", "),
        ConditionExpression: "#status = :open",
        ExpressionAttributeNames: { "#rank": "rank", "#status": "status" },
        ExpressionAttributeValues: {
          ":rank": item.rank,
          ":entryPrice": item.entryPrice,
          ":entryPriceSource": item.entryPriceSource,
          ":stopLoss": item.stopLoss,
          ":target1": item.target1,
          ":target2": item.target2,
          ":setupProbabilityScore": item.setupProbabilityScore,
          ":setupQualityScore": item.setupQualityScore,
          ":technicalSetupGrade": item.technicalSetupGrade,
          ":momentumScore": item.momentumScore,
          ":finalScore": item.finalScore,
          ":scoreInputs": item.scoreInputs,
          ":rawScoreSnapshot": item.rawScoreSnapshot,
          ":greenSignalReasons": item.greenSignalReasons,
          ":technicalSetupReasons": item.technicalSetupReasons,
          ":marketRegime": item.marketRegime,
          ":sector": item.sector,
          ":sectorStrength": item.sectorStrength,
          ":updatedAt": now,
          ":open": "OPEN"
        }
      }));
      return;
    }
    throw error;
  });
  return item;
}

export async function batchPutScannerPredictions(items: ScannerPredictionItem[]) {
  for (const item of items) {
    await putScannerPrediction(item);
  }
  return items.length;
}

export async function listScannerPredictions(status?: ScannerPredictionStatus, limit = 200) {
  const result = await dynamo.send(new ScanCommand({
    TableName: dynamoTables.scannerPredictions,
    FilterExpression: status ? "#status = :status" : undefined,
    ExpressionAttributeNames: status ? { "#status": "status" } : undefined,
    ExpressionAttributeValues: status ? { ":status": status } : undefined,
    Limit: limit
  }));
  return ((result.Items || []) as ScannerPredictionItem[])
    .sort((a, b) => String(b.scanTimestamp || "").localeCompare(String(a.scanTimestamp || "")));
}

export async function updateScannerPredictionOutcome(
  predictionId: string,
  patch: Partial<ScannerPredictionItem>
) {
  const now = new Date().toISOString();
  const updates = { ...patch, updatedAt: now };
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const expressions: string[] = [];

  Object.entries(updates).forEach(([key, value]) => {
    if (value === undefined || key === "predictionId") return;
    names[`#${key}`] = key;
    values[`:${key}`] = value;
    expressions.push(`#${key} = :${key}`);
  });

  if (expressions.length === 0) return null;

  const result = await dynamo.send(new UpdateCommand({
    TableName: dynamoTables.scannerPredictions,
    Key: { predictionId },
    UpdateExpression: `SET ${expressions.join(", ")}`,
    ExpressionAttributeNames: names,
    ExpressionAttributeValues: values,
    ReturnValues: "ALL_NEW"
  }));
  return result.Attributes as ScannerPredictionItem;
}
