import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import rateLimit from "express-rate-limit";

const serverPath = fileURLToPath(new URL("../../server.ts", import.meta.url));
const source = readFileSync(serverPath, "utf8");

assert.match(source, /const MAX_ANALYZE_TICKER_LENGTH = 32;/, "analyze ticker length must use a named bound");
assert.match(
  source,
  /app\.post\("\/api\/analyze", analyzeLimiter, requireAuth, async \(req, res\) => \{/,
  "analyze limiter and authentication must run before the handler"
);

const limiterStart = source.indexOf("const analyzeLimiter = ");
const limiterEnd = source.indexOf("// 3. POST /api/analyze", limiterStart);
assert.notEqual(limiterStart, -1, "analyzeLimiter must exist");
assert.notEqual(limiterEnd, -1, "analyzeLimiter boundary must be detectable");
const limiterExpression = source
  .slice(limiterStart + "const analyzeLimiter = ".length, limiterEnd)
  .trim()
  .replace(/;$/, "");
const analyzeLimiter = Function("rateLimit", `return (${limiterExpression});`)(rateLimit);

{
  const app = express();
  let analysisCalls = 0;
  app.post("/api/analyze", analyzeLimiter, (_req, res) => {
    analysisCalls += 1;
    res.status(204).end();
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    const listeningServer = app.listen(0, () => resolve(listeningServer));
    listeningServer.once("error", reject);
  });

  try {
    const { port } = server.address() as AddressInfo;
    const responses: Response[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      responses.push(await fetch(`http://127.0.0.1:${port}/api/analyze`, { method: "POST" }));
    }
    assert.deepEqual(responses.slice(0, 5).map(response => response.status), [204, 204, 204, 204, 204]);
    assert.equal(responses[5].status, 429, "sixth analysis request must be rate-limited");
    assert.deepEqual(await responses[5].json(), { error: "Too many analysis requests. Please try again later." });
    assert.equal(analysisCalls, 5, "limited requests must not reach analysis work");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

const routeStartMarker = 'app.post("/api/analyze", analyzeLimiter, requireAuth, ';
const handlerStart = source.indexOf(routeStartMarker);
const handlerEnd = source.indexOf('app.get("/api/live-news', handlerStart);
assert.notEqual(handlerStart, -1, "analyze handler must exist");
assert.notEqual(handlerEnd, -1, "analyze handler boundary must be detectable");
const handlerExpression = source
  .slice(handlerStart + routeStartMarker.length, handlerEnd)
  .trim()
  .replace(/\);$/, "")
  .replace("let localAction: 'BUY' | 'HOLD' | 'AVOID'", "let localAction")
  .replaceAll("(error as Error)", "error");

type TestResponse = {
  statusCode: number;
  body: any;
  status(code: number): TestResponse;
  json(body: any): TestResponse;
};

function createAnalysisHarness() {
  let fetchCalls = 0;
  let indicatorCalls = 0;
  let geminiCalls = 0;
  const fetchLiveChart = async () => {
    fetchCalls += 1;
    return [
      { open: 99, close: 100, volume: 1000 },
      { open: 100, close: 101, volume: 1200 }
    ];
  };
  const calculateIndicators = () => {
    indicatorCalls += 1;
    return {
      rsi: 50,
      sma20: 100,
      avgVolume20: 1000,
      isBreakout: false,
      macd: { macdLine: 1, signalLine: 0.5, histogram: 0.5, status: "Bullish" },
      bollingerBands: { lowerBand: 95, upperBand: 105, middleBand: 100, percentB: 0.5 },
      stochastic: { percentK: 50, percentD: 45, status: "Neutral" },
      sentiment: { sentiment: "NEUTRAL", score: 0, headlines: [] }
    };
  };
  const ai = {
    models: {
      generateContent: async () => {
        geminiCalls += 1;
        return { text: JSON.stringify({ ticker: "TCS.NS", action: "HOLD", confidence: 5, reason: "Mock analysis" }) };
      }
    }
  };
  const normalizeTicker = (ticker: string) => ticker.toUpperCase().endsWith(".NS") ? ticker.toUpperCase() : `${ticker.toUpperCase()}.NS`;
  const Type = { OBJECT: "OBJECT", STRING: "STRING", INTEGER: "INTEGER" };
  const handler = Function(
    "fetchLiveChart",
    "calculateIndicators",
    "ai",
    "normalizeTicker",
    "MAX_ANALYZE_TICKER_LENGTH",
    "Type",
    `return (${handlerExpression});`
  )(fetchLiveChart, calculateIndicators, ai, normalizeTicker, 32, Type) as
    (req: { body?: unknown }, res: TestResponse) => Promise<TestResponse>;

  const invoke = async (body?: unknown) => {
    const response: TestResponse = {
      statusCode: 200,
      body: undefined,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      }
    };
    await handler({ body }, response);
    return response;
  };

  return {
    invoke,
    calls: () => ({ fetch: fetchCalls, indicators: indicatorCalls, gemini: geminiCalls })
  };
}

for (const body of [undefined, {}, { ticker: [] }, { ticker: "$$$" }, { ticker: "A".repeat(33) }]) {
  const harness = createAnalysisHarness();
  const response = await harness.invoke(body);
  assert.equal(response.statusCode, 400, "missing, non-string, invalid, and oversized tickers must be rejected");
  assert.deepEqual(harness.calls(), { fetch: 0, indicators: 0, gemini: 0 });
}

{
  const harness = createAnalysisHarness();
  const response = await harness.invoke({ ticker: " tcs ", currentPrice: 101, sector: "Technology" });
  assert.equal(response.statusCode, 200, "one valid request under the limit must succeed");
  assert.equal(response.body.ticker, "TCS.NS");
  assert.deepEqual(harness.calls(), { fetch: 1, indicators: 1, gemini: 1 });
}

console.log("analyze route security regression checks passed");
