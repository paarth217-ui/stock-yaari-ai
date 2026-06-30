import {
  BillingMode,
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
  type AttributeDefinition,
  type CreateTableCommandInput,
  type KeySchemaElement
} from "@aws-sdk/client-dynamodb";
import dotenv from "dotenv";

dotenv.config();

const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";
const client = new DynamoDBClient({ region });

type TableSpec = {
  tableName: string;
  keySchema: KeySchemaElement[];
  attributes: AttributeDefinition[];
  globalSecondaryIndexes?: NonNullable<CreateTableCommandInput["GlobalSecondaryIndexes"]>;
};

const tableSpecs: TableSpec[] = [
  {
    tableName: process.env.DYNAMODB_INTRADAY_POSITIONS_TABLE || "finpulse-intraday-positions",
    keySchema: [
      { AttributeName: "userId", KeyType: "HASH" },
      { AttributeName: "positionId", KeyType: "RANGE" }
    ],
    attributes: [
      { AttributeName: "userId", AttributeType: "S" },
      { AttributeName: "positionId", AttributeType: "S" },
      { AttributeName: "status", AttributeType: "S" },
      { AttributeName: "tradingDate", AttributeType: "S" }
    ],
    globalSecondaryIndexes: [
      {
        IndexName: "status-date-index",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "tradingDate", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  },
  {
    tableName: process.env.DYNAMODB_SCAN_STAGE_RESULTS_TABLE || "finpulse-scan-stage-results",
    keySchema: [
      { AttributeName: "scanId", KeyType: "HASH" },
      { AttributeName: "stageRankSymbol", KeyType: "RANGE" }
    ],
    attributes: [
      { AttributeName: "scanId", AttributeType: "S" },
      { AttributeName: "stageRankSymbol", AttributeType: "S" }
    ]
  },
  {
    tableName: process.env.DYNAMODB_DAILY_RANKING_SNAPSHOTS_TABLE || "finpulse-daily-ranking-snapshots",
    keySchema: [
      { AttributeName: "tradingDate", KeyType: "HASH" },
      { AttributeName: "categoryRankSymbol", KeyType: "RANGE" }
    ],
    attributes: [
      { AttributeName: "tradingDate", AttributeType: "S" },
      { AttributeName: "categoryRankSymbol", AttributeType: "S" }
    ]
  },
  {
    tableName: process.env.DYNAMODB_SCANNER_STATE_TABLE || "finpulse-scanner-state",
    keySchema: [
      { AttributeName: "stateKey", KeyType: "HASH" },
      { AttributeName: "scope", KeyType: "RANGE" }
    ],
    attributes: [
      { AttributeName: "stateKey", AttributeType: "S" },
      { AttributeName: "scope", AttributeType: "S" }
    ]
  },
  {
    tableName: process.env.DYNAMODB_SCANNER_PREDICTIONS_TABLE || "finpulse-scanner-predictions",
    keySchema: [
      { AttributeName: "predictionId", KeyType: "HASH" }
    ],
    attributes: [
      { AttributeName: "predictionId", AttributeType: "S" },
      { AttributeName: "status", AttributeType: "S" },
      { AttributeName: "scanTimestamp", AttributeType: "S" }
    ],
    globalSecondaryIndexes: [
      {
        IndexName: "status-created-index",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "scanTimestamp", KeyType: "RANGE" }
        ],
        Projection: { ProjectionType: "ALL" }
      }
    ]
  }
];

async function tableExists(tableName: string): Promise<boolean> {
  try {
    await client.send(new DescribeTableCommand({ TableName: tableName }));
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === "ResourceNotFoundException") return false;
    throw error;
  }
}

async function createTableIfMissing(spec: TableSpec) {
  if (await tableExists(spec.tableName)) {
    console.log(`[DynamoDB] Exists: ${spec.tableName}`);
    return;
  }

  console.log(`[DynamoDB] Creating: ${spec.tableName}`);
  await client.send(new CreateTableCommand({
    TableName: spec.tableName,
    BillingMode: BillingMode.PAY_PER_REQUEST,
    AttributeDefinitions: spec.attributes,
    KeySchema: spec.keySchema,
    GlobalSecondaryIndexes: spec.globalSecondaryIndexes
  }));
  await waitUntilTableExists({ client, maxWaitTime: 120 }, { TableName: spec.tableName });
  console.log(`[DynamoDB] Ready: ${spec.tableName}`);
}

async function main() {
  console.log(`[DynamoDB] Region: ${region}`);
  for (const spec of tableSpecs) {
    await createTableIfMissing(spec);
  }
}

main().catch(error => {
  console.error("[DynamoDB] Setup failed:", error);
  process.exitCode = 1;
});
