import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";

const TABLE = process.env.TABLE_NAME || "SecretSanta";
const MAX_TX_ITEMS = 100;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

export function tableName() {
  return TABLE;
}

export async function getItem(PK, SK) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK, SK } }));
  return res.Item || null;
}

export async function putItem(Item, ConditionExpression, ExpressionAttributeNames) {
  const params = { TableName: TABLE, Item };
  if (ConditionExpression) params.ConditionExpression = ConditionExpression;
  if (ExpressionAttributeNames) params.ExpressionAttributeNames = ExpressionAttributeNames;
  await ddb.send(new PutCommand(params));
}

export async function queryByPrefix(PK, skPrefix, scanForward = true) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": PK, ":prefix": skPrefix },
        ScanIndexForward: scanForward,
        ExclusiveStartKey,
      })
    );
    if (res.Items) items.push(...res.Items);
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

export async function updateItem(params) {
  return ddb.send(new UpdateCommand({ TableName: TABLE, ...params }));
}

export async function transactWrite(TransactItems) {
  if (TransactItems.length === 0) return;
  if (TransactItems.length > MAX_TX_ITEMS) {
    throw new Error(
      `Transaction exceeds DynamoDB limit of ${MAX_TX_ITEMS} items (got ${TransactItems.length}).`
    );
  }
  await ddb.send(new TransactWriteCommand({ TransactItems }));
}
