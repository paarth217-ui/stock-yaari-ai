import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const serverPath = fileURLToPath(new URL("../../server.ts", import.meta.url));
const source = readFileSync(serverPath, "utf8");
const handlerStart = source.indexOf("const stocksHandler = ");
const handlerEnd = source.indexOf("// OHLCV-only", handlerStart);

assert.match(source, /const MAX_STOCKS_QUERY_TICKERS = 25;/, "stocks query limit must be a named constant");
assert.notEqual(handlerStart, -1, "stocksHandler must exist");
assert.notEqual(handlerEnd, -1, "stocksHandler boundary must be detectable");

const handlerExpression = source
  .slice(handlerStart + "const stocksHandler = ".length, handlerEnd)
  .trim()
  .replace(/;$/, "")
  .replace("let list: string[]", "let list")
  .replaceAll("(e as Error)", "e")
  .replaceAll("(error as Error)", "error");

type TestResponse = {
  statusCode: number;
  body: unknown;
  status(code: number): TestResponse;
  json(body: unknown): TestResponse;
};

function createHarness() {
  let providerCalls = 0;
  const normalizeTicker = (ticker: string) => ticker.trim().toUpperCase();
  const mapWithConcurrency = async <T, R>(items: T[], _limit: number, mapper: (item: T, index: number) => Promise<R>) =>
    Promise.all(items.map(mapper));
  const fetchLiveChart = async () => {
    providerCalls += 1;
    return Array.from({ length: 31 }, (_, index) => ({ close: index + 1 }));
  };
  const buildStockPayload = async (ticker: string) => ({ ticker });
  const handler = Function(
    "normalizeTicker",
    "mapWithConcurrency",
    "fetchLiveChart",
    "buildStockPayload",
    "EXPENSIVE_API_CONCURRENCY",
    "MAX_STOCKS_QUERY_TICKERS",
    `return (${handlerExpression});`
  )(normalizeTicker, mapWithConcurrency, fetchLiveChart, buildStockPayload, 5, 25) as
    (req: { query: { tickers?: string } }, res: TestResponse) => Promise<TestResponse>;

  const invoke = async (tickers?: string) => {
    const response: TestResponse = {
      statusCode: 200,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      }
    };
    await handler({ query: { tickers } }, response);
    return response;
  };

  return { invoke, providerCalls: () => providerCalls };
}

{
  const harness = createHarness();
  const response = await harness.invoke(Array.from({ length: 25 }, (_, index) => `stock${index}`).join(","));
  assert.equal(response.statusCode, 200, "requests at the limit must be accepted");
  assert.equal(harness.providerCalls(), 25, "accepted unique tickers must reach provider work");
}

{
  const harness = createHarness();
  const response = await harness.invoke(Array.from({ length: 26 }, (_, index) => `stock${index}`).join(","));
  assert.equal(response.statusCode, 400, "requests over the limit must be rejected");
  assert.deepEqual(response.body, { error: "Too many tickers requested", limit: 25 });
  assert.equal(harness.providerCalls(), 0, "rejected excessive requests must not reach provider work");
}

{
  const harness = createHarness();
  const response = await harness.invoke(Array.from({ length: 30 }, () => " tcs ").join(",") + ",,,");
  assert.equal(response.statusCode, 200, "duplicates and empty values must not inflate the ticker count");
  assert.equal(harness.providerCalls(), 1, "duplicate normalized tickers must be fetched once");
}

{
  const harness = createHarness();
  const response = await harness.invoke();
  assert.equal(response.statusCode, 200, "the default ticker list must remain available");
  assert.equal(harness.providerCalls(), 5, "the existing five default tickers must still be fetched");
}

{
  const harness = createHarness();
  const response = await harness.invoke("TCS,$$$");
  assert.equal(response.statusCode, 400, "invalid ticker formats must be rejected");
  assert.equal(harness.providerCalls(), 0, "invalid ticker requests must not reach provider work");
}

console.log("stocks route cardinality regression checks passed");
