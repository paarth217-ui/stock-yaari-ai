import express from "express";
import path from "path";
import fs from "fs";
import net from "net";
import Fuse from "fuse.js";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import authRouter from "./src/auth/auth.routes";
import adminRouter from "./src/admin/admin.routes";
import portfolioRouter from "./src/portfolio/portfolio.routes";
import transactionsRouter from "./src/transactions/transactions.routes";
import watchlistRouter from "./src/watchlist/watchlist.routes";
import paperTradingRouter from "./src/routes/paperTrading";
import orderRouter from "./src/orders/order.routes";
import { startLimitOrderMonitor } from "./src/orders/order.service";
import { getDatabaseHealth, hasDatabaseConfig } from "./src/db/pool";
import { putScanJob } from "./src/db/repositories";
import {
  batchPutScannerPredictions,
  listScannerPredictions,
  updateScannerPredictionOutcome,
  type ScannerPredictionItem,
  type ScannerPredictionStatus
} from "./src/db/phase2.repositories";

// Load environment variables
dotenv.config();

if (!hasDatabaseConfig()) {
  console.warn("[WARN] DynamoDB client is not configured - authenticated trading may be unavailable until AWS_REGION and IAM credentials are available.");
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const SCANNER_MODEL_VERSION = "finpulse_stage2_v1.3.0";
const MIN_LIVE_HISTORY_POINTS = 50;
const MAX_MOMENTUM_UNIVERSE = 300;
const MIN_DATA_COMPLETENESS = 95;
const PRICE_CACHE_TTL_MS = 30 * 1000;
const INDICATOR_CACHE_TTL_MS = 5 * 60 * 1000;
const FUNDAMENTAL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DISCOVERY_CACHE_TTL_MS = 15 * 60 * 1000;
const SCANNER_RESULT_CACHE_TTL_MS = 45 * 1000;
const NSE_UNIVERSE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const EXPENSIVE_API_CONCURRENCY = 5;
const LIGHTWEIGHT_API_CONCURRENCY = 10;
const CATALYST_BACKGROUND_CONCURRENCY = 3;
const NEWS_CACHE_TTL_MS = 30 * 60 * 1000;
const CATALYST_CACHE_TTL_MS = 45 * 60 * 1000;
const CATALYST_SCAN_TTL_MS = 60 * 60 * 1000;
const SECTOR_HEATMAP_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CATALYST_QUEUE_PER_SCAN = 25;
const DEBUG_SCANNER = process.env.DEBUG_SCANNER === "true";
const NSE_EQUITY_LIST_URL = "https://archives.nseindia.com/content/equities/EQUITY_L.csv";
const NSE_SEARCH_EQUITY_LIST_URL = "https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv";
const NSE_SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NSE_SEARCH_FALLBACK_PATH = "/tmp/nse_fallback.json";
const NSE_ALL_INDICES_URL = "https://www.nseindia.com/api/allIndices";
const MIN_DISCOVERY_ADTV_CR = 0;
const MIN_DISCOVERY_AVG_VOLUME = 0;
const MIN_DISCOVERY_PRICE = 10;
const MIN_DISCOVERY_MARKET_CAP_CR = 300;
const CANONICAL_SECTORS = [
  {
    name: "Banking & Finance",
    aliases: ["Banking", "Financial Services", "Financial Services & Banking", "Banks", "NBFC", "Insurance"],
    stocks: ["HDFCBANK", "ICICIBANK", "SBIN", "KOTAKBANK", "AXISBANK", "BANDHANBNK", "FEDERALBNK", "AUBANK", "BAJFINANCE", "HDFCLIFE"]
  },
  {
    name: "IT & Technology",
    aliases: ["Technology", "Tech & Telecom", "Technology & Telecom", "Information Technology", "IT Services"],
    stocks: ["TCS", "INFY", "HCLTECH", "WIPRO", "TECHM", "LTIM", "PERSISTENT", "COFORGE", "MPHASIS", "OFSS"]
  },
  {
    name: "Healthcare & Pharma",
    aliases: ["Healthcare & Pharma", "Pharma", "Healthcare", "Pharmaceuticals", "Biotechnology"],
    stocks: ["SUNPHARMA", "DRREDDY", "CIPLA", "DIVISLAB", "AUROPHARMA", "ALKEM", "TORNTPHARM", "LUPIN"]
  },
  {
    name: "Defense & Aerospace",
    aliases: ["Defense & Aerospace", "Defense", "Aerospace", "Defence"],
    stocks: ["HAL", "BEL", "GRSE", "COCHINSHIP", "MAZDOCK", "BHEL", "BEML", "PARAS"]
  },
  {
    name: "Auto & EV",
    aliases: ["Automotive", "Auto", "Automobile", "EV", "Electric Vehicles"],
    stocks: ["MARUTI", "TATAMOTORS", "M&M", "BAJAJ-AUTO", "HEROMOTOCO", "TVSMOTOR", "EICHERMOT", "OLECTRA"]
  },
  {
    name: "Energy & Power",
    aliases: ["Energy", "Energy & Retail", "Energy & Refining", "Energy & Infrastructure", "Power & Utilities", "Power & Renewable Energy", "Renewables", "Oil & Gas"],
    stocks: ["NTPC", "POWERGRID", "TATAPOWER", "ADANIPOWER", "SUZLON", "CGPOWER", "CESC", "TORNTPOWER", "RELIANCE", "ONGC"]
  },
  {
    name: "Metals & Mining",
    aliases: ["Metals", "Metals & Mining", "Mining", "Steel", "Commodities"],
    stocks: ["TATASTEEL", "JSWSTEEL", "HINDALCO", "VEDL", "COALINDIA", "NMDC", "HINDCOPPER", "SAIL"]
  },
  {
    name: "Realty & Infrastructure",
    aliases: ["Real Estate & Construction", "Infrastructure & Real Estate", "Realty", "Real Estate", "Construction", "Infrastructure"],
    stocks: ["DLF", "GODREJPROP", "OBEROIRLTY", "PRESTIGE", "PHOENIXLTD", "NBCC", "BRIGADE", "SOBHA"]
  },
  {
    name: "FMCG & Consumer",
    aliases: ["Consumer Goods", "Consumer Goods & Retail", "FMCG", "Consumer", "Retail"],
    stocks: ["HINDUNILVR", "ITC", "NESTLEIND", "BRITANNIA", "DABUR", "MARICO", "GODREJCP", "DMART"]
  },
  {
    name: "Capital Goods",
    aliases: ["Capital Goods & Manufacturing", "Manufacturing", "Industrials", "Engineering", "Chemicals", "Specialty Chemicals", "General & Diversified"],
    stocks: ["ABB", "SIEMENS", "HAVELLS", "VOLTAS", "CUMMINSIND", "THERMAX", "BHARATFORG", "TIINDIA"]
  }
];
const CANONICAL_SECTOR_TICKERS = CANONICAL_SECTORS.flatMap(sector => sector.stocks);

function ensurePortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        console.log(`FinPulse dev server already running on http://localhost:${port}. Reusing existing server.`);
        resolve(false);
        return;
      }
      console.error(`Unable to check port ${port}:`, error.message);
      resolve(false);
    });
    probe.once("listening", () => {
      probe.close(() => resolve(true));
    });
    probe.listen(port, "0.0.0.0");
  });
}

type CacheEntry<T> = { value: T; timestamp: number };
const priceDataCache = new Map<string, CacheEntry<any[]>>();
const indicatorCache = new Map<string, CacheEntry<any>>();
const discoveryCache = new Map<string, CacheEntry<any>>();
const scannerResultCache = new Map<string, CacheEntry<any>>();
const currentActiveScannerSnapshots = new Map<string, any>();
const sectorHeatmapCache = new Map<string, CacheEntry<any[]>>();
const nseUniverseCache = new Map<string, CacheEntry<string[]>>();
const providerUsageByTicker = new Map<string, string>();
const liveChartInFlight = new Map<string, Promise<any[]>>();
let sectorHeatmapInFlight: Promise<Record<string, any[]>> | null = null;
let scannerInFlight: Promise<any> | null = null;
let yahooSession: { crumb: string; cookie: string; timestamp: number } | null = null;
let yahooSessionPromise: Promise<{ crumb: string; cookie: string }> | null = null;
let nseSession: { cookie: string; timestamp: number } | null = null;
let nseSessionPromise: Promise<{ cookie: string }> | null = null;
const runtimeMetrics = {
  expensiveActive: 0,
  expensiveMaxActive: 0,
  expensiveQueued: 0,
  lightweightActive: 0,
  lightweightMaxActive: 0,
  lightweightQueued: 0,
  scansStarted: 0,
  scansShared: 0,
  scansCompleted: 0,
  scansFailed: 0,
  lastScanDurationMs: 0,
  lastScanStartedAt: "",
  lastScanCompletedAt: "",
  lastScanError: "",
  lastScanMemoryMb: 0
};
const scannerMomentumHistory = new Map<string, Array<{ timestamp: number; score: number; close: number; rank: number }>>();
const scannerPerformanceLedger: Array<{
  date: string;
  symbol: string;
  scannerRank: number;
  score: number;
  priceAtScan: number;
  closeAfter5Days?: number;
  returnPct?: number;
}> = [];

function readCache<T>(cache: Map<string, CacheEntry<T>>, key: string, ttlMs: number): T | null {
  const cached = cache.get(key);
  if (!cached) return null;
  if (Date.now() - cached.timestamp > ttlMs) {
    cache.delete(key);
    return null;
  }
  return cached.value;
}

function writeCache<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T) {
  cache.set(key, { value, timestamp: Date.now() });
}

function createConcurrencyQueue(maxConcurrent: number, kind: "expensive" | "lightweight") {
  const queue: Array<() => void> = [];
  let active = 0;

  const runNext = () => {
    if (active >= maxConcurrent) return;
    const next = queue.shift();
    if (!next) return;
    next();
  };

  return async function runQueued<T>(task: () => Promise<T>): Promise<T> {
    if (kind === "expensive") runtimeMetrics.expensiveQueued++;
    else runtimeMetrics.lightweightQueued++;

    return new Promise<T>((resolve, reject) => {
      const execute = () => {
        active++;
        if (kind === "expensive") {
          runtimeMetrics.expensiveQueued = Math.max(0, runtimeMetrics.expensiveQueued - 1);
          runtimeMetrics.expensiveActive = active;
          runtimeMetrics.expensiveMaxActive = Math.max(runtimeMetrics.expensiveMaxActive, active);
        } else {
          runtimeMetrics.lightweightQueued = Math.max(0, runtimeMetrics.lightweightQueued - 1);
          runtimeMetrics.lightweightActive = active;
          runtimeMetrics.lightweightMaxActive = Math.max(runtimeMetrics.lightweightMaxActive, active);
        }

        task()
          .then(resolve, reject)
          .finally(() => {
            active--;
            if (kind === "expensive") runtimeMetrics.expensiveActive = active;
            else runtimeMetrics.lightweightActive = active;
            runNext();
          });
      };

      queue.push(execute);
      runNext();
    });
  };
}

const runExpensiveApi = createConcurrencyQueue(EXPENSIVE_API_CONCURRENCY, "expensive");
const runLightweightApi = createConcurrencyQueue(LIGHTWEIGHT_API_CONCURRENCY, "lightweight");

async function mapWithConcurrency<T, R>(items: T[], limit: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function getRuntimeHealth() {
  const memory = process.memoryUsage();
  return {
    status: "ok",
    timestamp: new Date().toISOString(),
    scanner: {
      inProgress: Boolean(scannerInFlight),
      scansStarted: runtimeMetrics.scansStarted,
      scansShared: runtimeMetrics.scansShared,
      scansCompleted: runtimeMetrics.scansCompleted,
      scansFailed: runtimeMetrics.scansFailed,
      lastScanDurationMs: runtimeMetrics.lastScanDurationMs,
      lastScanStartedAt: runtimeMetrics.lastScanStartedAt,
      lastScanCompletedAt: runtimeMetrics.lastScanCompletedAt,
      lastScanError: runtimeMetrics.lastScanError
    },
    queues: {
      expensive: {
        active: runtimeMetrics.expensiveActive,
        maxObservedActive: runtimeMetrics.expensiveMaxActive,
        queued: runtimeMetrics.expensiveQueued,
        limit: EXPENSIVE_API_CONCURRENCY
      },
      lightweight: {
        active: runtimeMetrics.lightweightActive,
        maxObservedActive: runtimeMetrics.lightweightMaxActive,
        queued: runtimeMetrics.lightweightQueued,
        limit: LIGHTWEIGHT_API_CONCURRENCY
      }
    },
    memoryMb: {
      rss: Math.round(memory.rss / 1024 / 1024),
      heapUsed: Math.round(memory.heapUsed / 1024 / 1024),
      heapTotal: Math.round(memory.heapTotal / 1024 / 1024),
      external: Math.round(memory.external / 1024 / 1024),
      lastScanRss: runtimeMetrics.lastScanMemoryMb
    }
  };
}

function getMomentumTrend(ticker: string, currentScore: number, currentClose: number, rank: number) {
  const now = Date.now();
  const oneHour = 60 * 60 * 1000;
  const fourHours = 4 * oneHour;
  const oneDay = 24 * oneHour;
  const existing = scannerMomentumHistory.get(ticker) || [];
  const recent = [...existing.filter(point => now - point.timestamp <= oneDay), { timestamp: now, score: currentScore, close: currentClose, rank }];
  scannerMomentumHistory.set(ticker, recent);

  const nearestScore = (windowMs: number) => {
    const target = now - windowMs;
    const candidate = recent
      .filter(point => point.timestamp <= target)
      .sort((a, b) => Math.abs(a.timestamp - target) - Math.abs(b.timestamp - target))[0];
    return candidate?.score ?? currentScore;
  };

  const score1h = nearestScore(oneHour);
  const score4h = nearestScore(fourHours);
  const score1d = nearestScore(oneDay);
  const label = currentScore >= score4h + 2 ? "Rising" : currentScore <= score4h - 2 ? "Weakening" : "Stable";
  return { score1h, score4h, score1d, label };
}

function updateScannerPerformanceLedger(stocks: any[]) {
  const today = new Date().toISOString().split("T")[0];
  for (const stock of stocks.slice(0, 10)) {
    const exists = scannerPerformanceLedger.some(item => item.date === today && item.symbol === stock.ticker);
    if (!exists) {
      scannerPerformanceLedger.push({
        date: today,
        symbol: stock.ticker,
        scannerRank: stock.rank,
        score: stock.finalScore ?? stock.momentumScore,
        priceAtScan: stock.currentPrice
      });
    }
  }

  const now = Date.now();
  for (const item of scannerPerformanceLedger) {
    if (item.closeAfter5Days !== undefined) continue;
    const scanAgeMs = now - new Date(`${item.date}T00:00:00`).getTime();
    if (scanAgeMs < 5 * 24 * 60 * 60 * 1000) continue;
    const latest = stocks.find(stock => stock.ticker === item.symbol);
    if (!latest?.currentPrice) continue;
    item.closeAfter5Days = latest.currentPrice;
    item.returnPct = parseFloat((((latest.currentPrice - item.priceAtScan) / item.priceAtScan) * 100).toFixed(2));
  }

  const completed = scannerPerformanceLedger.filter(item => item.returnPct !== undefined).slice(-100);
  const winners = completed.filter(item => (item.returnPct || 0) > 0);
  const losers = completed.filter(item => (item.returnPct || 0) <= 0);
  const avg = (items: typeof completed) => items.length
    ? parseFloat((items.reduce((sum, item) => sum + (item.returnPct || 0), 0) / items.length).toFixed(2))
    : 0;
  const averageWinner = avg(winners);
  const averageLoser = avg(losers);
  return {
    totalTracked: scannerPerformanceLedger.length,
    completedSamples: completed.length,
    hitRate30Day: completed.length ? parseFloat(((winners.length / completed.length) * 100).toFixed(1)) : 0,
    averageWinner,
    averageLoser,
    winLossRatio: averageLoser !== 0 ? parseFloat(Math.abs(averageWinner / averageLoser).toFixed(2)) : 0,
    status: completed.length ? "Measured from completed 5-day scanner picks" : "Collecting 5-day outcome data"
  };
}

const promotedCoreUniverse = new Set<string>();
const candidatePromotionStreaks = new Map<string, number>();
const coreUniverseFailures = new Map<string, number>();
let lastDiscoveryTimestamp = "";

function normalizeIndianTicker(symbol: string) {
  const clean = symbol.trim().toUpperCase();
  if (!clean) return "";
  if (clean.includes(".NS") || clean.includes(".BO") || clean.startsWith("^")) return clean;
  return `${clean}.NS`;
}

function getStockProfile(ticker: string) {
  return SEARCHABLE_STOCKS.find(stock => stock.ticker === ticker) || STOCK_NAMES[ticker];
}

type QuoteFailureReason =
  | "Invalid ticker format"
  | "Yahoo no data returned"
  | "NSE no data returned"
  | "Yahoo rate limited"
  | "Batch request failed"
  | "Symbol normalization failure"
  | "Missing .NS suffix"
  | "Empty quote response"
  | "Network/API error";

type QuoteDiagnostics = {
  requested: number;
  chunks: number;
  chunkSize: number;
  successCount: number;
  failureCount: number;
  failureBuckets: Record<QuoteFailureReason, number>;
  failedSymbols: Array<{ ticker: string; reason: QuoteFailureReason; detail?: string }>;
  batchFailures: Array<{ chunkIndex: number; status?: number; reason: QuoteFailureReason; symbols: string[]; detail?: string }>;
  sampleSuccesses: string[];
};

function createQuoteDiagnostics(requested: number, chunks: number, chunkSize: number): QuoteDiagnostics {
  return {
    requested,
    chunks,
    chunkSize,
    successCount: 0,
    failureCount: 0,
    failureBuckets: {
      "Invalid ticker format": 0,
      "Yahoo no data returned": 0,
      "NSE no data returned": 0,
      "Yahoo rate limited": 0,
      "Batch request failed": 0,
      "Symbol normalization failure": 0,
      "Missing .NS suffix": 0,
      "Empty quote response": 0,
      "Network/API error": 0
    },
    failedSymbols: [],
    batchFailures: [],
    sampleSuccesses: []
  };
}

function recordQuoteFailure(
  diagnostics: QuoteDiagnostics,
  ticker: string,
  reason: QuoteFailureReason,
  detail?: string
) {
  diagnostics.failureBuckets[reason] = (diagnostics.failureBuckets[reason] || 0) + 1;
  diagnostics.failedSymbols.push({ ticker, reason, detail });
}

function normalizeCookieHeader(setCookieHeader: string) {
  return setCookieHeader
    .split(/;\s*(?=[A-Za-z0-9_-]+=)/)
    .map(part => part.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

async function getYahooCrumb(forceRefresh = false): Promise<{ crumb: string; cookie: string }> {
  const oneHour = 60 * 60 * 1000;
  if (!forceRefresh && yahooSession && Date.now() - yahooSession.timestamp < oneHour) {
    return yahooSession;
  }
  if (yahooSessionPromise) {
    return yahooSessionPromise;
  }

  yahooSessionPromise = (async () => {
    const baseHeaders = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      "Accept": "text/html,application/xhtml+xml"
    };

    let landingCookie = "";
    try {
      const landingResponse = await fetch("https://finance.yahoo.com/quote/RELIANCE.NS", {
        headers: baseHeaders
      });
      const landingHeaders = landingResponse.headers as Headers & { getSetCookie?: () => string[] };
      const landingSetCookieValues = typeof landingHeaders.getSetCookie === "function"
        ? landingHeaders.getSetCookie()
        : [landingResponse.headers.get("set-cookie") || ""];
      landingCookie = normalizeCookieHeader(landingSetCookieValues.filter(Boolean).join("; "));
    } catch (error) {
      console.warn("Yahoo landing cookie warmup failed:", (error as Error).message);
    }

    const crumbUrls = [
      "https://query1.finance.yahoo.com/v1/test/getcrumb",
      "https://query2.finance.yahoo.com/v1/test/getcrumb"
    ];
    const errors: string[] = [];

    for (const crumbUrl of crumbUrls) {
      const response = await fetch(crumbUrl, {
        headers: {
          ...baseHeaders,
          ...(landingCookie ? { Cookie: landingCookie } : {})
        }
      });

      if (!response.ok) {
        errors.push(`${crumbUrl}: HTTP ${response.status}`);
        continue;
      }

      const crumb = (await response.text()).trim();
      const headersWithCookies = response.headers as Headers & { getSetCookie?: () => string[] };
      const setCookieValues = typeof headersWithCookies.getSetCookie === "function"
        ? headersWithCookies.getSetCookie()
        : [response.headers.get("set-cookie") || ""];
      const crumbCookie = normalizeCookieHeader(setCookieValues.filter(Boolean).join("; "));
      const cookie = [landingCookie, crumbCookie].filter(Boolean).join("; ");

      if (!crumb || crumb.toLowerCase().includes("unauthorized") || crumb.toLowerCase().includes("too many")) {
        errors.push(`${crumbUrl}: invalid crumb response`);
        continue;
      }

      yahooSession = { crumb, cookie, timestamp: Date.now() };
      console.log("Yahoo crumb refreshed:", { hasCrumb: Boolean(crumb), hasCookie: Boolean(cookie), source: crumbUrl });
      return yahooSession;
    }

    throw new Error(`Yahoo crumb unavailable. ${errors.join(" | ")}`);
  })();

  try {
    return await yahooSessionPromise;
  } finally {
    yahooSessionPromise = null;
  }
}

const NSE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  "Accept": "application/json",
  "Accept-Language": "en-US,en;q=0.9",
  "Referer": "https://www.nseindia.com/"
};

async function getNseSession(forceRefresh = false): Promise<{ cookie: string }> {
  const thirtyMinutes = 30 * 60 * 1000;
  if (!forceRefresh && nseSession && Date.now() - nseSession.timestamp < thirtyMinutes) {
    return nseSession;
  }
  if (nseSessionPromise) return nseSessionPromise;

  nseSessionPromise = (async () => {
    const response = await fetch("https://www.nseindia.com/", {
      headers: NSE_HEADERS
    });
    if (!response.ok) {
      throw new Error(`NSE session warmup responded with status ${response.status}`);
    }
    const headersWithCookies = response.headers as Headers & { getSetCookie?: () => string[] };
    const setCookieValues = typeof headersWithCookies.getSetCookie === "function"
      ? headersWithCookies.getSetCookie()
      : [response.headers.get("set-cookie") || ""];
    const cookie = normalizeCookieHeader(setCookieValues.filter(Boolean).join("; "));
    nseSession = { cookie, timestamp: Date.now() };
    console.log("NSE session refreshed:", { hasCookie: Boolean(cookie) });
    return nseSession;
  })();

  try {
    return await nseSessionPromise;
  } finally {
    nseSessionPromise = null;
  }
}

async function fetchNseIndexSnapshot(indexName: string) {
  const session = await getNseSession();
  const response = await fetch(NSE_ALL_INDICES_URL, {
    headers: {
      ...NSE_HEADERS,
      cookie: session.cookie,
      referer: "https://www.nseindia.com/market-data/live-market-indices"
    }
  });
  if (!response.ok) {
    throw new Error(`NSE allIndices responded with status ${response.status}`);
  }
  const payload = await response.json();
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const row = rows.find((item: any) => String(item?.index || "").toUpperCase() === indexName.toUpperCase());
  if (!row) {
    throw new Error(`NSE index ${indexName} unavailable`);
  }
  const price = Number(String(row.last || "").replace(/,/g, ""));
  const change = Number(String(row.variation || "").replace(/,/g, ""));
  const changePercent = Number(String(row.percentChange || "").replace(/,/g, ""));
  if (![price, change, changePercent].every(Number.isFinite)) {
    throw new Error(`NSE index ${indexName} returned incomplete data`);
  }
  return {
    ticker: indexName,
    price: parseFloat(price.toFixed(2)),
    change: parseFloat(change.toFixed(2)),
    changePercent: parseFloat(changePercent.toFixed(2))
  };
}

function parseMarketCapCr(raw: any): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const cleaned = String(raw).replace(/,/g, "").trim();
  if (!cleaned || cleaned === "-") return undefined;
  const value = Number(cleaned);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function toNseTicker(symbol: string) {
  return normalizeIndianTicker(symbol.replace(/^"|"$/g, "").trim());
}

async function fetchNseQuoteSnapshots(tickers: string[]) {
  const snapshots = new Map<string, any>();
  const diagnostics = createQuoteDiagnostics(tickers.length, 1, tickers.length);
  const requestedSet = new Set(tickers);

  const invalidSymbols = tickers.filter(symbol => !/^[A-Z0-9&.-]+\.(NS|BO)$/.test(symbol));
  invalidSymbols.forEach(symbol => {
    recordQuoteFailure(
      diagnostics,
      symbol,
      symbol.includes(".") ? "Invalid ticker format" : "Missing .NS suffix"
    );
  });

  const applyPreOpenRows = (rows: any[]) => {
    rows.forEach((row: any) => {
      const metadata = row?.metadata || {};
      const symbol = metadata.symbol ? toNseTicker(metadata.symbol) : "";
      if (!symbol || !requestedSet.has(symbol)) return;
      const preOpen = row?.detail?.preOpenMarket || {};
      const currentPrice = Number(metadata.lastPrice || metadata.iep || preOpen.finalPrice || preOpen.IEP);
      const volume = Number(metadata.finalQuantity || preOpen.totalTradedVolume || preOpen.finalQuantity || 0);
      snapshots.set(symbol, {
        symbol,
        regularMarketPrice: currentPrice,
        previousClose: Number(metadata.previousClose || preOpen.prevClose || currentPrice),
        regularMarketVolume: volume,
        averageDailyVolume10Day: volume,
        averageDailyVolume3Month: volume,
        fiftyTwoWeekHigh: Number(metadata.yearHigh || currentPrice),
        regularMarketChangePercent: Number(metadata.pChange || preOpen.perChange || 0),
        marketCap: parseMarketCapCr(metadata.marketCap)
      });
    });
  };

  let lastError = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const session = await getNseSession(attempt > 0);
      const response = await fetch("https://www.nseindia.com/api/market-data-pre-open?key=ALL", {
        headers: {
          ...NSE_HEADERS,
          ...(session.cookie ? { Cookie: session.cookie } : {})
        }
      });
      if (!response.ok) {
        lastError = `NSE pre-open HTTP ${response.status}`;
        continue;
      }
      const data: any = await response.json();
      applyPreOpenRows(data?.data || []);
      lastError = "";
      break;
    } catch (error) {
      lastError = (error as Error).message;
    }
  }

  if (!snapshots.size && lastError) {
    diagnostics.batchFailures.push({
      chunkIndex: 0,
      reason: "Network/API error",
      symbols: tickers,
      detail: lastError
    });
    tickers.forEach(symbol => recordQuoteFailure(diagnostics, symbol, "Network/API error", lastError));
  }

  tickers.forEach(symbol => {
    if (!snapshots.has(symbol) && !diagnostics.failedSymbols.some(item => item.ticker === symbol)) {
      recordQuoteFailure(diagnostics, symbol, "NSE no data returned", "NSE pre-open did not include symbol");
    }
  });
  diagnostics.successCount = snapshots.size;
  diagnostics.failureCount = diagnostics.failedSymbols.length;
  diagnostics.sampleSuccesses = Array.from(snapshots.keys()).slice(0, 50);
  if (DEBUG_SCANNER) {
    console.log("NSE Quote Snapshot Success:", diagnostics.successCount);
    console.log("NSE Quote Snapshot Failure:", diagnostics.requested - diagnostics.successCount);
    console.log("NSE Quote Snapshot Failure Buckets:", diagnostics.failureBuckets);
    console.log(
      "Top 50 NSE Quote Snapshot Failures:",
      diagnostics.failedSymbols
        .slice(0, 50)
        .map(item => `${item.ticker} -> ${item.reason}${item.detail ? ` (${item.detail})` : ""}`)
    );
  }

  return { snapshots, diagnostics };
}

function parseCsvLine(line: string) {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const next = line[i + 1];
    if (char === '"' && next === '"') {
      current += '"';
      i++;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }

  cells.push(current.trim());
  return cells;
}

function parseNseEquityCsv(csvText: string) {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  const header = parseCsvLine(lines[0] || "").map(cell => cell.replace(/^"|"$/g, "").trim().toUpperCase());
  const symbolIndex = header.indexOf("SYMBOL");
  const seriesIndex = header.indexOf(" SERIES");
  const normalizedSeriesIndex = seriesIndex >= 0 ? seriesIndex : header.indexOf("SERIES");
  const symbols = new Set<string>();

  if (symbolIndex < 0) {
    throw new Error("NSE equity CSV did not include a SYMBOL column");
  }

  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line);
    const symbol = (cells[symbolIndex] || "").replace(/^"|"$/g, "").trim().toUpperCase();
    const series = normalizedSeriesIndex >= 0
      ? (cells[normalizedSeriesIndex] || "").replace(/^"|"$/g, "").trim().toUpperCase()
      : "EQ";

    if (!symbol || !/^[A-Z0-9&.-]+$/.test(symbol)) continue;
    if (series && !["EQ", "BE", "BZ", "SM", "ST"].includes(series)) continue;
    symbols.add(normalizeIndianTicker(symbol));
  }

  return Array.from(symbols);
}

type NseSearchStock = { symbol: string; name: string };
let nseSearchStocks: NseSearchStock[] | null = null;
let nseSearchFuse: Fuse<NseSearchStock> | null = null;
let nseSearchLoadedAt = 0;
let nseSearchLoadInFlight: Promise<NseSearchStock[]> | null = null;

function parseNseSearchCsv(csvText: string): NseSearchStock[] {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  const header = parseCsvLine(lines[0] || "").map(cell => cell.replace(/^"|"$/g, "").trim().toUpperCase());
  const symbolIndex = header.indexOf("SYMBOL");
  const nameIndex = header.indexOf("NAME OF COMPANY");
  const seriesIndex = header.indexOf("SERIES");
  if (symbolIndex < 0 || nameIndex < 0) {
    throw new Error("NSE equity CSV did not include symbol and company-name columns");
  }

  const stocks = new Map<string, NseSearchStock>();
  for (const line of lines.slice(1)) {
    const cells = parseCsvLine(line);
    const symbol = (cells[symbolIndex] || "").replace(/^"|"$/g, "").trim().toUpperCase();
    const name = (cells[nameIndex] || "").replace(/^"|"$/g, "").trim();
    const series = seriesIndex >= 0
      ? (cells[seriesIndex] || "").replace(/^"|"$/g, "").trim().toUpperCase()
      : "EQ";
    if (!symbol || !name || !/^[A-Z0-9&.-]+$/.test(symbol)) continue;
    if (series && !["EQ", "BE", "BZ", "SM", "ST"].includes(series)) continue;
    stocks.set(symbol, { symbol, name });
  }
  return Array.from(stocks.values());
}

function setNseSearchCache(stocks: NseSearchStock[]) {
  nseSearchStocks = stocks;
  nseSearchFuse = new Fuse(stocks, {
    keys: [
      { name: "symbol", weight: 0.7 },
      { name: "name", weight: 0.3 }
    ],
    threshold: 0.3,
    ignoreLocation: true,
    includeScore: true
  });
  nseSearchLoadedAt = Date.now();
}

async function loadNseSearchUniverse(): Promise<NseSearchStock[]> {
  if (nseSearchStocks && Date.now() - nseSearchLoadedAt < NSE_SEARCH_CACHE_TTL_MS) {
    return nseSearchStocks;
  }
  if (nseSearchLoadInFlight) return nseSearchLoadInFlight;

  nseSearchLoadInFlight = (async () => {
    try {
      const response = await fetch(NSE_SEARCH_EQUITY_LIST_URL, {
        headers: { "User-Agent": "Mozilla/5.0", "Accept": "text/csv,text/plain,*/*" }
      });
      if (!response.ok) throw new Error(`NSE search universe responded with ${response.status}`);
      const stocks = parseNseSearchCsv(await response.text());
      if (stocks.length < 2000) throw new Error(`NSE search universe returned only ${stocks.length} stocks`);
      setNseSearchCache(stocks);
      try {
        fs.mkdirSync(path.dirname(NSE_SEARCH_FALLBACK_PATH), { recursive: true });
        fs.writeFileSync(NSE_SEARCH_FALLBACK_PATH, JSON.stringify(stocks), "utf8");
      } catch (error) {
        console.warn("Unable to persist NSE search fallback cache:", (error as Error).message);
      }
      return stocks;
    } catch (error) {
      if (!fs.existsSync(NSE_SEARCH_FALLBACK_PATH)) throw error;
      const fallback = JSON.parse(fs.readFileSync(NSE_SEARCH_FALLBACK_PATH, "utf8")) as NseSearchStock[];
      if (!Array.isArray(fallback) || fallback.length === 0) throw error;
      setNseSearchCache(fallback);
      return fallback;
    }
  })().finally(() => {
    nseSearchLoadInFlight = null;
  });

  return nseSearchLoadInFlight;
}

async function loadFullNseUniverse() {
  const cached = readCache(nseUniverseCache, "official-nse-equity-list", NSE_UNIVERSE_CACHE_TTL_MS);
  if (cached) return cached;

  const response = await fetch(NSE_EQUITY_LIST_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Accept": "text/csv,text/plain,*/*"
    }
  });

  if (!response.ok) {
    throw new Error(`NSE equity list responded with status ${response.status}`);
  }

  const csvText = await response.text();
  const symbols = parseNseEquityCsv(csvText);
  if (symbols.length < 2000) {
    throw new Error(`NSE equity list returned only ${symbols.length} symbols`);
  }

  writeCache(nseUniverseCache, "official-nse-equity-list", symbols);
  return symbols;
}

async function fetchYahooQuoteSnapshots(tickers: string[]) {
  const snapshots = new Map<string, any>();
  const chunkSize = 30;
  const maxRetries = 2;
  const batchTimeoutMs = 8000;
  const chunks: string[][] = [];
  for (let i = 0; i < tickers.length; i += chunkSize) {
    chunks.push(tickers.slice(i, i + chunkSize));
  }
  const diagnostics = createQuoteDiagnostics(tickers.length, chunks.length, chunkSize);
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  let yahooAuth: { crumb: string; cookie: string } | null = null;

  try {
    yahooAuth = await getYahooCrumb();
  } catch (error) {
    console.warn("Yahoo crumb fetch failed before quote snapshots:", (error as Error).message);
  }

  async function fetchBatch(chunk: string[], chunkIndex: number) {
    const invalidSymbols = chunk.filter(symbol => !/^[A-Z0-9&.-]+\.(NS|BO)$/.test(symbol));
    invalidSymbols.forEach(symbol => {
      recordQuoteFailure(
        diagnostics,
        symbol,
        symbol.includes(".") ? "Invalid ticker format" : "Missing .NS suffix"
      );
    });

    const requestableChunk = chunk.filter(symbol => !invalidSymbols.includes(symbol));
    if (!requestableChunk.length) return;

    const symbols = requestableChunk.map(symbol => encodeURIComponent(symbol)).join(",");

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), batchTimeoutMs);

      try {
        const auth = yahooAuth || await getYahooCrumb(attempt > 0);
        const crumbParam = auth?.crumb ? `&crumb=${encodeURIComponent(auth.crumb)}` : "";
        const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${symbols}${crumbParam}`;
        const response = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            ...(auth?.cookie ? { Cookie: auth.cookie } : {})
          }
        });
        clearTimeout(timeout);

        if (!response.ok) {
          const reason: QuoteFailureReason = response.status === 429 ? "Yahoo rate limited" : "Batch request failed";
          if (attempt < maxRetries) {
            if (response.status === 401) {
              yahooAuth = await getYahooCrumb(true);
            }
            await sleep(500 * Math.pow(2, attempt));
            continue;
          }
          diagnostics.batchFailures.push({ chunkIndex, status: response.status, reason, symbols: requestableChunk, detail: `Attempts ${attempt + 1}` });
          requestableChunk.forEach(symbol => recordQuoteFailure(diagnostics, symbol, reason, `HTTP ${response.status}`));
          return;
        }

        const data: any = await response.json();
        const results = data?.quoteResponse?.result || [];
        if (!results.length) {
          if (attempt < maxRetries) {
            await sleep(500 * Math.pow(2, attempt));
            continue;
          }
          diagnostics.batchFailures.push({ chunkIndex, reason: "Empty quote response", symbols: requestableChunk, detail: `Attempts ${attempt + 1}` });
          requestableChunk.forEach(symbol => recordQuoteFailure(diagnostics, symbol, "Empty quote response"));
          return;
        }

        const returnedSymbols = new Set<string>();
        results.forEach((quote: any) => {
          if (!quote?.symbol) return;
          const symbol = String(quote.symbol).toUpperCase();
          returnedSymbols.add(symbol);
          snapshots.set(symbol, quote);
        });
        requestableChunk.forEach(symbol => {
          if (!returnedSymbols.has(symbol)) {
            recordQuoteFailure(diagnostics, symbol, "Yahoo no data returned");
          }
        });
        return;
      } catch (error) {
        clearTimeout(timeout);
        if (attempt < maxRetries) {
          await sleep(500 * Math.pow(2, attempt));
          continue;
        }
        diagnostics.batchFailures.push({
          chunkIndex,
          reason: "Network/API error",
          symbols: requestableChunk,
          detail: `${(error as Error).name}: ${(error as Error).message}`
        });
        requestableChunk.forEach(symbol => recordQuoteFailure(diagnostics, symbol, "Network/API error", `${(error as Error).name}: ${(error as Error).message}`));
      }
    }
  }

  const batchResults = await Promise.allSettled(await mapWithConcurrency(
    chunks,
    LIGHTWEIGHT_API_CONCURRENCY,
    (chunk, index) => runLightweightApi(() => fetchBatch(chunk, index))
  ));
  batchResults.forEach((result, index) => {
    if (result.status === "rejected") {
      const symbols = chunks[index] || [];
      diagnostics.batchFailures.push({
        chunkIndex: index,
        reason: "Network/API error",
        symbols,
        detail: `Unhandled batch rejection: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`
      });
      symbols.forEach(symbol => recordQuoteFailure(diagnostics, symbol, "Network/API error", "Unhandled batch rejection"));
    }
  });

  diagnostics.successCount = snapshots.size;
  diagnostics.failureCount = diagnostics.failedSymbols.length;
  diagnostics.sampleSuccesses = Array.from(snapshots.keys()).slice(0, 50);
  if (DEBUG_SCANNER) {
    console.log("Quote Snapshot Success:", diagnostics.successCount);
    console.log("Quote Snapshot Failure:", diagnostics.requested - diagnostics.successCount);
    console.log("Quote Snapshot Failure Buckets:", diagnostics.failureBuckets);
    console.log(
      "Top 50 Quote Snapshot Failures:",
      diagnostics.failedSymbols
        .slice(0, 50)
        .map(item => `${item.ticker} -> ${item.reason}${item.detail ? ` (${item.detail})` : ""}`)
    );
  }

  return { snapshots, diagnostics };
}

function scoreAdx(adx?: number) {
  if (adx === undefined || Number.isNaN(adx)) return 0;
  if (adx > 25) return 100;
  if (adx >= 20) return Math.round(60 + ((adx - 20) / 5) * 35);
  return Math.max(0, Math.round(adx * 2.2));
}

function scoreVolumeSurge(volumeRatio: number) {
  if (volumeRatio > 1.5) return 100;
  if (volumeRatio >= 1.2) return Math.round(60 + ((volumeRatio - 1.2) / 0.3) * 35);
  return Math.max(0, Math.round(volumeRatio * 38));
}

function scoreNearHigh(distanceFromHighPct: number) {
  if (distanceFromHighPct <= 5) return 100;
  if (distanceFromHighPct <= 10) return Math.round(70 + ((10 - distanceFromHighPct) / 5) * 25);
  if (distanceFromHighPct <= 15) return Math.round(35 + ((15 - distanceFromHighPct) / 5) * 25);
  return 0;
}

type MarketRegime = "bull" | "neutral" | "correction" | "bear";

function percentileValue(values: number[], percentileRank: number) {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percentileRank / 100) * sorted.length) - 1));
  return sorted[index];
}

function createPercentileNormalizer(values: number[], cap?: number) {
  const usableValues = values
    .map(value => cap !== undefined ? Math.min(value, cap) : value)
    .filter(value => Number.isFinite(value));
  const p5 = percentileValue(usableValues, 5);
  const p95 = percentileValue(usableValues, 95);
  return (rawValue: number) => {
    const value = cap !== undefined ? Math.min(rawValue, cap) : rawValue;
    if (!Number.isFinite(value) || p95 === p5) return 0;
    if (value <= p5) return 0;
    if (value >= p95) return 1;
    return Math.max(0, Math.min(1, (value - p5) / (p95 - p5)));
  };
}

function median(values: number[]) {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function calculateRsComposite(history: any[]) {
  const len = history.length;
  if (len < 61) return { rs1M: 0, rs3M: 0, rs6M: 0, rsComposite: 0 };
  const close = history[len - 1].close;
  const prevClose20D = history[len - 21]?.close || history[0].close;
  const prevClose60D = history[len - 61]?.close || history[0].close;
  const prevClose120D = len >= 121 ? history[len - 121].close : prevClose60D;
  const rs1M = prevClose20D ? (close / prevClose20D - 1) * 100 : 0;
  const rs3M = prevClose60D ? (close / prevClose60D - 1) * 100 : 0;
  const rs6M = prevClose120D ? (close / prevClose120D - 1) * 100 : rs3M;
  return {
    rs1M,
    rs3M,
    rs6M,
    rsComposite: rs1M * 0.5 + rs3M * 0.3 + rs6M * 0.2
  };
}

function getMarketRegime(niftyOHLCV: any[]): { regime: MarketRegime; niftyRSComposite: number } {
  if (!niftyOHLCV || niftyOHLCV.length < 61) {
    return { regime: "neutral", niftyRSComposite: 0 };
  }
  const closes = niftyOHLCV.map(candle => candle.close);
  const latest = niftyOHLCV[niftyOHLCV.length - 1];
  const ema20Arr = calculateEMA(closes, 20);
  const ema50Arr = calculateEMA(closes, 50);
  const ema20 = ema20Arr[ema20Arr.length - 1] || latest.close;
  const ema50 = ema50Arr[ema50Arr.length - 1] || latest.close;
  const close = latest.close;
  const close20D = niftyOHLCV[niftyOHLCV.length - 21]?.close || close;
  const ret1M = close20D ? (close / close20D - 1) * 100 : 0;
  const { rsComposite } = calculateRsComposite(niftyOHLCV);

  if (close > ema20 && ema20 > ema50 && ret1M > 1) return { regime: "bull", niftyRSComposite: rsComposite };
  if (close > ema20 && ret1M >= -1 && ret1M <= 1) return { regime: "neutral", niftyRSComposite: rsComposite };
  if (close < ema20 && ret1M >= -5 && ret1M < -1) return { regime: "correction", niftyRSComposite: rsComposite };
  if (close < ema20 && ema20 < ema50 && ret1M < -5) return { regime: "bear", niftyRSComposite: rsComposite };
  return { regime: "neutral", niftyRSComposite: rsComposite };
}

function calculateBbWidthAt(history: any[], endIndexExclusive: number) {
  const window = history.slice(Math.max(0, endIndexExclusive - 20), endIndexExclusive);
  if (window.length < 20) return 0;
  const bands = calculateBollingerBands(window.map(candle => candle.close));
  return bands.middleBand ? (bands.upperBand - bands.lowerBand) / bands.middleBand : 0;
}

function detectVcp(history: any[]) {
  if (history.length < 60) return { isVCP: false, vcpRange1: 0, vcpRange2: 0, vcpRange3: 0 };
  const recent = history.slice(-60);
  const segments = [recent.slice(0, 20), recent.slice(20, 40), recent.slice(40, 60)];
  const stats = segments.map(segment => {
    const high = Math.max(...segment.map(candle => candle.high));
    const low = Math.min(...segment.map(candle => candle.low));
    const avgClose = segment.reduce((sum, candle) => sum + candle.close, 0) / Math.max(segment.length, 1);
    const avgVolume = segment.reduce((sum, candle) => sum + (candle.volume || 0), 0) / Math.max(segment.length, 1);
    return {
      rangePct: avgClose ? ((high - low) / avgClose) * 100 : 0,
      avgVolume
    };
  });
  const [s1, s2, s3] = stats;
  return {
    isVCP: s2.rangePct < s1.rangePct * 0.6 &&
      s3.rangePct < s2.rangePct * 0.6 &&
      s3.rangePct < 10 &&
      s2.avgVolume < s1.avgVolume &&
      s3.avgVolume < s2.avgVolume,
    vcpRange1: s1.rangePct,
    vcpRange2: s2.rangePct,
    vcpRange3: s3.rangePct
  };
}

function classifyIntoSections(stocks: any[], regime: MarketRegime) {
  const rsNorm = createPercentileNormalizer(stocks.map(stock => stock.rsComposite ?? stock.rsAverage ?? 0));
  const rvolNorm = createPercentileNormalizer(stocks.map(stock => stock.volumeRatio ?? 0), 5);
  const freshBreakouts = stocks
    .filter(stock => (stock.currentPrice > stock.prev52WH || stock.currentPrice > stock.prev20DH || stock.currentPrice > stock.prev50DH) &&
      stock.volumeRatio >= 1.5 &&
      (stock.clv ?? 0) >= 0.7)
    .sort((a, b) => b.volumeRatio - a.volumeRatio)
    .slice(0, 25);
  const freshSet = new Set(freshBreakouts.map(stock => stock.ticker));

  const scoredStocks = stocks.map(stock => {
    const breakoutScore = stock.currentPrice > stock.prev52WH
      ? 20
      : stock.currentPrice >= stock.prev52WH * 0.97
        ? 15
        : stock.currentPrice > stock.prev20DH
          ? 12
          : stock.currentPrice > stock.prev50DH
            ? 8
            : 0;
    const adx = stock.adx?.adx ?? 0;
    const trendScore = adx > 25 ? 15 : adx >= 20 ? 10 : 5;
    const regimeBonus = regime === "bull" ? 10 : regime === "neutral" ? 5 : regime === "correction" ? 0 : -10;
    const tripleBonus = stock.tripleBadge ? 5 : 0;
    const instBonus = stock.deliveryProxy ? 5 : 0;
    const rawScore = rsNorm(stock.rsComposite ?? stock.rsAverage ?? 0) * 25 +
      rvolNorm(stock.volumeRatio ?? 0) * 20 +
      breakoutScore +
      trendScore +
      regimeBonus +
      tripleBonus +
      instBonus;
    return {
      ...stock,
      convictionScore: Math.min(100, Math.max(0, Math.round(rawScore))),
      breakoutLeader: freshSet.has(stock.ticker),
      brokenHigh: stock.currentPrice > stock.prev52WH ? "52W" : stock.currentPrice > stock.prev50DH ? "50D" : stock.currentPrice > stock.prev20DH ? "20D" : "None"
    };
  });

  const highestConviction = scoredStocks
    .filter(stock => !freshSet.has(stock.ticker) || stock.convictionScore >= 85)
    .sort((a, b) => b.convictionScore - a.convictionScore)
    .slice(0, 25);
  const assigned = new Set(freshSet);

  const institutionalAccumulation = scoredStocks
    .filter(stock => !assigned.has(stock.ticker) &&
      stock.deliveryProxy === true &&
      stock.volumeRatio >= 1.2 &&
      stock.currentPrice > stock.ema50 &&
      stock.rsVsNifty === true &&
      (stock.adx?.adx ?? 0) >= 18)
    .sort((a, b) => (b.rsComposite ?? 0) - (a.rsComposite ?? 0))
    .slice(0, 25);
  institutionalAccumulation.forEach(stock => assigned.add(stock.ticker));

  const earlyStage = scoredStocks
    .filter(stock => !assigned.has(stock.ticker) &&
      stock.currentPrice > stock.ema20 &&
      stock.rsi >= 44 &&
      stock.rsi <= 65 &&
      stock.volumeRatio >= 0.9 &&
      (stock.isBBSqueeze === true || stock.isATRContraction === true) &&
      stock.ema20Distance >= 0 &&
      stock.ema20Distance <= 8 &&
      stock.currentPrice < stock.prev52WH * 0.95)
    .sort((a, b) => (b.rsComposite ?? 0) - (a.rsComposite ?? 0))
    .slice(0, 25);
  earlyStage.forEach(stock => assigned.add(stock.ticker));

  const volumeExplosion = scoredStocks
    .filter(stock => !assigned.has(stock.ticker) &&
      stock.volumeRatio > 2 &&
      stock.currentPrice > stock.previousClose &&
      stock.deliveryProxy === true)
    .sort((a, b) => b.volumeRatio - a.volumeRatio)
    .slice(0, 25);

  return {
    highestConviction,
    freshBreakouts,
    earlyStage,
    volumeExplosion,
    institutionalAccumulation
  };
}

app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));
app.use(cookieParser());
app.use(express.json({ limit: "1mb" }));
app.use("/api/auth", authRouter);
app.use("/api/admin", adminRouter);
app.use("/api/portfolio", portfolioRouter);
app.use("/api/watchlist", watchlistRouter);
app.use("/api/transactions", transactionsRouter);
app.use("/api/paper", paperTradingRouter);
app.use("/api/orders", orderRouter);
startLimitOrderMonitor();

// Initialize Gemini Client
const geminiApiKey = process.env.GEMINI_API_KEY || "";
let ai: GoogleGenAI | null = null;

if (geminiApiKey && geminiApiKey !== "MY_GEMINI_API_KEY") {
  try {
    ai = new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
    console.log("Gemini Client initialized successfully on server.");
  } catch (err) {
    console.error("Failed to initialize Gemini Client:", err);
  }
} else {
  console.warn("[WARN] GEMINI_API_KEY not configured — live news will use local catalyst fallback only.");
}

// Map ticker symbols to user-friendly names
const STOCK_NAMES: Record<string, { name: string; sector: string; basePrice: number; marketCap?: number }> = {
  "HINDCOPPER.NS": { name: "Hindustan Copper Ltd.", sector: "Metals", basePrice: 380, marketCap: 36761 },
  "STLTECH.NS": { name: "Sterlite Technologies Ltd.", sector: "Tech & Telecom", basePrice: 130, marketCap: 6310 },
  "ADANIENT.NS": { name: "Adani Enterprises Ltd.", sector: "Energy & Infrastructure", basePrice: 3200, marketCap: 365000 },
  "RELIANCE.NS": { name: "Reliance Industries Ltd.", sector: "Energy & Retail", basePrice: 2450, marketCap: 1650000 },
  "TCS.NS": { name: "Tata Consultancy Services Ltd.", sector: "Technology", basePrice: 3850, marketCap: 1420000 },
  "INFY.NS": { name: "Infosys Ltd.", sector: "Technology", basePrice: 1530, marketCap: 635000 },
  "TATASTEEL.NS": { name: "Tata Steel Ltd.", sector: "Metals", basePrice: 165, marketCap: 206000 },
  "ONGC.NS": { name: "Oil and Natural Gas Corp.", sector: "Energy", basePrice: 250, marketCap: 314000 },
  "COALINDIA.NS": { name: "Coal India Ltd.", sector: "Energy", basePrice: 470, marketCap: 289000 },
  "SAIL.NS": { name: "Steel Authority of India Ltd.", sector: "Metals", basePrice: 145, marketCap: 59000 },
  // Momentum scanner candidates (prices <= 1000)
  "SUZLON.NS": { name: "Suzlon Energy Ltd.", sector: "Renewables", basePrice: 55, marketCap: 74800 },
  "TATAPOWER.NS": { name: "Tata Power Company Ltd.", sector: "Power & Utilities", basePrice: 440, marketCap: 140000 },
  "NBCC.NS": { name: "NBCC (India) Ltd.", sector: "Real Estate & Construction", basePrice: 140, marketCap: 25200 },
  "NHPC.NS": { name: "NHPC Ltd.", sector: "Power & Utilities", basePrice: 100, marketCap: 101000 },
  "SJVN.NS": { name: "SJVN Ltd.", sector: "Power & Utilities", basePrice: 135, marketCap: 53000 },
  "IRFC.NS": { name: "Indian Railway Finance Corp.", sector: "Financial Services", basePrice: 96.00, marketCap: 228000 },
  "RVNL.NS": { name: "Rail Vikas Nigam Ltd.", sector: "Infrastructure & Railways", basePrice: 380, marketCap: 79000 },
  "HUDCO.NS": { name: "Housing & Urban Development Corp.", sector: "Financial Services", basePrice: 220, marketCap: 44000 },
  "NATIONALUM.NS": { name: "National Aluminium Co. Ltd.", sector: "Metals", basePrice: 190, marketCap: 34800 },
  "IDFCFIRSTB.NS": { name: "IDFC First Bank Ltd.", sector: "Banking", basePrice: 80, marketCap: 56000 },
  "PNB.NS": { name: "Punjab National Bank", sector: "Banking", basePrice: 125, marketCap: 137000 },
  "BANKBARODA.NS": { name: "Bank of Baroda", sector: "Banking", basePrice: 270, marketCap: 139000 },
  "FEDERALBNK.NS": { name: "The Federal Bank Ltd.", sector: "Banking", basePrice: 160, marketCap: 38000 },
  "GMRINFRA.NS": { name: "GMR Airports Infrastructure Ltd.", sector: "Infrastructure", basePrice: 90, marketCap: 54000 },
  "ZOMATO.NS": { name: "Zomato Ltd.", sector: "Tech & E-Commerce", basePrice: 180, marketCap: 158000 },
  "TATAMOTORS.NS": { name: "Tata Motors Ltd.", sector: "Automotive", basePrice: 950, marketCap: 312000 },
  "ASHOKLEY.NS": { name: "Ashok Leyland Ltd.", sector: "Automotive", basePrice: 220, marketCap: 64000 },
  "ITC.NS": { name: "ITC Ltd.", sector: "Consumer Goods", basePrice: 430, marketCap: 536000 },
  "BEL.NS": { name: "Bharat Electronics Ltd.", sector: "Defense & Aerospace", basePrice: 295, marketCap: 215000 },
  "RECLTD.NS": { name: "REC Ltd.", sector: "Financial Services", basePrice: 520, marketCap: 136000 },
  "PFC.NS": { name: "Power Finance Corp.", sector: "Financial Services", basePrice: 480, marketCap: 158000 },
  "IOC.NS": { name: "Indian Oil Corp. Ltd.", sector: "Energy & Refining", basePrice: 165, marketCap: 232000 },
  "BPCL.NS": { name: "Bharat Petroleum Corp. Ltd.", sector: "Energy & Refining", basePrice: 620, marketCap: 134000 },
  // Requested symbols from user's gainer screenshots
  "IPSL.NS": { name: "Intellect Product & Services Ltd.", sector: "Tech & Telecom", basePrice: 240, marketCap: 312 }, // MC > 300 Cr - PASSES!
  "STRIDERS.NS": { name: "Striders Portfolio Ltd.", sector: "Financial Services", basePrice: 61.80, marketCap: 185 }, // MC < 300 Cr - FAILS!
  "GTECJAINX.BO": { name: "G-Tec Jainx Education Ltd.", sector: "Education", basePrice: 28.82, marketCap: 450 }, // MC > 300 Cr - PASSES!
  "DECCAN.NS": { name: "Deccan Transcon Logistics Ltd.", sector: "Logistics", basePrice: 26.30, marketCap: 280 }, // MC < 300 Cr - FAILS!
  "AKSHARCHEM.NS": { name: "AksharChem India Ltd.", sector: "Chemicals", basePrice: 222.55, marketCap: 610 }, // PASSES!
  "EMKAYSHARE.NS": { name: "Emkay Global Financial Services", sector: "Financial Services", basePrice: 292.20, marketCap: 720 }, // PASSES!
  "JSLL.NS": { name: "Jeena Sikho Life Care Ltd.", sector: "Healthcare", basePrice: 690.55, marketCap: 1450 }, // PASSES!
  "DELPHIFX.NS": { name: "Delphi World Money Ltd.", sector: "Financial Services", basePrice: 9.36, marketCap: 125 }, // Price < ₹20, MC < 300 Cr - FAILS!
  "SOTL.NS": { name: "Savita Oil Technologies Ltd.", sector: "Energy", basePrice: 506.60, marketCap: 3500 }, // PASSES!
  "SERVOTECH.NS": { name: "Servotech Power Systems Ltd.", sector: "Renewables", basePrice: 113.89, marketCap: 2540 }, // PASSES!
  "RFBL.NS": { name: "Rajshree Fine Chemical Ltd.", sector: "Chemicals", basePrice: 71.90, marketCap: 410 }, // PASSES!
  "THACKER.BO": { name: "Thacker & Co. Ltd.", sector: "Investment", basePrice: 1624.60, marketCap: 520 }, // PASSES! (But high volatility / risk)
  "IFCI.NS": { name: "IFCI Ltd.", sector: "Financial Services", basePrice: 81.00, marketCap: 21100 }, // PASSES!
  "RCDL.NS": { name: "RCDL Ltd.", sector: "General", basePrice: 26.90, marketCap: 190 }, // MC < 300 Cr - FAILS!
  "LXCHEM.NS": { name: "Laxmi Organic Industries Ltd.", sector: "Chemicals", basePrice: 167.00, marketCap: 4600 }, // PASSES!
  "GOCOLORS.NS": { name: "Go Fashion (India) Ltd.", sector: "Retail", basePrice: 370.65, marketCap: 2010 }, // PASSES!
  "ONYX.NS": { name: "Onyx Biotech Ltd.", sector: "Healthcare", basePrice: 42.00, marketCap: 330 }, // PASSES!
  "RBMINFRA.NS": { name: "RBM Infracon Ltd.", sector: "Infrastructure", basePrice: 317.00, marketCap: 780 }, // PASSES!
  "DELTACORP.NS": { name: "Delta Corp Ltd.", sector: "Entertainment", basePrice: 70.23, marketCap: 1870 }, // PASSES!
  "HALDER.NS": { name: "Halder Venture Ltd.", sector: "Consumer Goods", basePrice: 251.66, marketCap: 540 }, // PASSES!
  "APRAMEYA.NS": { name: "Aprameya Tech Ltd.", sector: "Technology", basePrice: 173.95, marketCap: 390 }, // PASSES!
  "SHAH.NS": { name: "Shah Alloys Ltd.", sector: "Metals", basePrice: 5.28, marketCap: 155 }, // Price < 20, MC < 300 - FAILS!
  "MEDIORG.NS": { name: "Medi Org Ltd.", sector: "Healthcare", basePrice: 23.15, marketCap: 110 } // MC < 300 - FAILS!
};

// Unified database of searchable stock profiles covering both US and Indian markets
const SEARCHABLE_STOCKS = [
  // Indian stocks (Nifty / NSE / BSE)
  { ticker: "RELIANCE.NS", name: "Reliance Industries Ltd.", sector: "Energy & Retail", currency: "INR", market: "IN", marketCap: 1650000 },
  { ticker: "TCS.NS", name: "Tata Consultancy Services Ltd.", sector: "Technology", currency: "INR", market: "IN", marketCap: 1420000 },
  { ticker: "INFY.NS", name: "Infosys Ltd.", sector: "Technology", currency: "INR", market: "IN", marketCap: 635000 },
  { ticker: "TATAMOTORS.NS", name: "Tata Motors Ltd.", sector: "Automotive", currency: "INR", market: "IN", marketCap: 312000 },
  { ticker: "TATASTEEL.NS", name: "Tata Steel Ltd.", sector: "Metals", currency: "INR", market: "IN", marketCap: 206000 },
  { ticker: "HINDCOPPER.NS", name: "Hindustan Copper Ltd.", sector: "Metals", currency: "INR", market: "IN", marketCap: 36761 },
  { ticker: "STLTECH.NS", name: "Sterlite Technologies Ltd.", sector: "Tech & Telecom", currency: "INR", market: "IN", marketCap: 6310 },
  { ticker: "ADANIENT.NS", name: "Adani Enterprises Ltd.", sector: "Energy & Infrastructure", currency: "INR", market: "IN", marketCap: 365000 },
  { ticker: "SUZLON.NS", name: "Suzlon Energy Ltd.", sector: "Renewables", currency: "INR", market: "IN", marketCap: 74800 },
  { ticker: "TATAPOWER.NS", name: "Tata Power Company Ltd.", sector: "Power & Utilities", currency: "INR", market: "IN", marketCap: 140000 },
  { ticker: "NBCC.NS", name: "NBCC (India) Ltd.", sector: "Real Estate & Construction", currency: "INR", market: "IN", marketCap: 25200 },
  { ticker: "NHPC.NS", name: "NHPC Ltd.", sector: "Power & Utilities", currency: "INR", market: "IN", marketCap: 101000 },
  { ticker: "SJVN.NS", name: "SJVN Ltd.", sector: "Power & Utilities", currency: "INR", market: "IN", marketCap: 53000 },
  { ticker: "IRFC.NS", name: "Indian Railway Finance Corp.", sector: "Financial Services", currency: "INR", market: "IN", marketCap: 228000 },
  { ticker: "RVNL.NS", name: "Rail Vikas Nigam Ltd.", sector: "Infrastructure & Railways", currency: "INR", market: "IN", marketCap: 79000 },
  { ticker: "HUDCO.NS", name: "Housing & Urban Development Corp.", sector: "Financial Services", currency: "INR", market: "IN", marketCap: 44000 },
  { ticker: "NATIONALUM.NS", name: "National Aluminium Co. Ltd.", sector: "Metals", currency: "INR", market: "IN", marketCap: 34800 },
  { ticker: "IDFCFIRSTB.NS", name: "IDFC First Bank Ltd.", sector: "Banking", currency: "INR", market: "IN", marketCap: 56000 },
  { ticker: "PNB.NS", name: "Punjab National Bank", sector: "Banking", currency: "INR", market: "IN", marketCap: 137000 },
  { ticker: "BANKBARODA.NS", name: "Bank of Baroda", sector: "Banking", currency: "INR", market: "IN", marketCap: 139000 },
  { ticker: "FEDERALBNK.NS", name: "The Federal Bank Ltd.", sector: "Banking", currency: "INR", market: "IN", marketCap: 38000 },
  { ticker: "GMRINFRA.NS", name: "GMR Airports Infrastructure Ltd.", sector: "Infrastructure", currency: "INR", market: "IN", marketCap: 54000 },
  { ticker: "ZOMATO.NS", name: "Zomato Ltd.", sector: "Tech & E-Commerce", currency: "INR", market: "IN", marketCap: 158000 },
  { ticker: "ASHOKLEY.NS", name: "Ashok Leyland Ltd.", sector: "Automotive", currency: "INR", market: "IN", marketCap: 64000 },
  { ticker: "ITC.NS", name: "ITC Ltd.", sector: "Consumer Goods", currency: "INR", market: "IN", marketCap: 536000 },
  { ticker: "BEL.NS", name: "Bharat Electronics Ltd.", sector: "Defense & Aerospace", currency: "INR", market: "IN", marketCap: 215000 },
  { ticker: "RECLTD.NS", name: "REC Ltd.", sector: "Financial Services", currency: "INR", market: "IN", marketCap: 136000 },
  { ticker: "PFC.NS", name: "Power Finance Corp.", sector: "Financial Services", currency: "INR", market: "IN", marketCap: 158000 },
  { ticker: "IOC.NS", name: "Indian Oil Corp. Ltd.", sector: "Energy & Refining", currency: "INR", market: "IN", marketCap: 232000 },
  { ticker: "BPCL.NS", name: "Bharat Petroleum Corp. Ltd.", sector: "Energy & Refining", currency: "INR", market: "IN", marketCap: 134000 },
  { ticker: "SBIN.NS", name: "State Bank of India", sector: "Banking", currency: "INR", market: "IN", marketCap: 680000 },
  { ticker: "WIPRO.NS", name: "Wipro Ltd.", sector: "Technology", currency: "INR", market: "IN", marketCap: 240000 },
  { ticker: "HINDALCO.NS", name: "Hindalco Industries Ltd.", sector: "Metals", currency: "INR", market: "IN", marketCap: 135000 },
  { ticker: "COALINDIA.NS", name: "Coal India Ltd.", sector: "Energy", currency: "INR", market: "IN", marketCap: 289000 },
  { ticker: "SAIL.NS", name: "Steel Authority of India Ltd.", sector: "Metals", currency: "INR", market: "IN", marketCap: 59000 },
  
  // Custom Gainer stocks requested by the user
  { ticker: "IPSL.NS", name: "Intellect Product & Services Ltd.", sector: "Tech & Telecom", currency: "INR", market: "IN", marketCap: 312 },
  { ticker: "STRIDERS.NS", name: "Striders Portfolio Ltd.", sector: "Financial Services", currency: "INR", market: "IN", marketCap: 185 },
  { ticker: "GTECJAINX.BO", name: "G-Tec Jainx Education Ltd.", sector: "Education", currency: "INR", market: "IN", marketCap: 450 },
  { ticker: "DECCAN.NS", name: "Deccan Transcon Logistics Ltd.", sector: "Logistics", currency: "INR", market: "IN", marketCap: 280 },
  { ticker: "AKSHARCHEM.NS", name: "AksharChem India Ltd.", sector: "Chemicals", currency: "INR", market: "IN", marketCap: 610 },
  { ticker: "EMKAYSHARE.NS", name: "Emkay Global Financial Services", sector: "Financial Services", currency: "INR", market: "IN", marketCap: 720 },
  { ticker: "JSLL.NS", name: "Jeena Sikho Life Care Ltd.", sector: "Healthcare", currency: "INR", market: "IN", marketCap: 1450 },
  { ticker: "DELPHIFX.NS", name: "Delphi World Money Ltd.", sector: "Financial Services", currency: "INR", market: "IN", marketCap: 125 },
  { ticker: "SOTL.NS", name: "Savita Oil Technologies Ltd.", sector: "Energy", currency: "INR", market: "IN", marketCap: 3500 },
  { ticker: "SERVOTECH.NS", name: "Servotech Power Systems Ltd.", sector: "Renewables", currency: "INR", market: "IN", marketCap: 2540 },
  { ticker: "RFBL.NS", name: "Rajshree Fine Chemical Ltd.", sector: "Chemicals", currency: "INR", market: "IN", marketCap: 410 },
  { ticker: "THACKER.BO", name: "Thacker & Co. Ltd.", sector: "Investment", currency: "INR", market: "IN", marketCap: 520 },

  // US stocks
  { ticker: "AAPL", name: "Apple Inc.", sector: "Consumer Electronics", currency: "USD", market: "US", marketCap: 2980000 },
  { ticker: "MSFT", name: "Microsoft Corporation", sector: "Software", currency: "USD", market: "US", marketCap: 3150000 },
  { ticker: "GOOGL", name: "Alphabet Inc.", sector: "Interactive Media", currency: "USD", market: "US", marketCap: 2120000 },
  { ticker: "TSLA", name: "Tesla, Inc.", sector: "Automotive", currency: "USD", market: "US", marketCap: 580000 },
  { ticker: "NVDA", name: "NVIDIA Corporation", sector: "Semiconductors", currency: "USD", market: "US", marketCap: 2250000 },
  { ticker: "AMZN", name: "Amazon.com, Inc.", sector: "E-Commerce", currency: "USD", market: "US", marketCap: 1950000 },
  { ticker: "META", name: "Meta Platforms, Inc.", sector: "Social Media", currency: "USD", market: "US", marketCap: 1220000 },
  { ticker: "NFLX", name: "Netflix, Inc.", sector: "Entertainment", currency: "USD", market: "US", marketCap: 268000 },
  { ticker: "AMD", name: "Advanced Micro Devices, Inc.", sector: "Semiconductors", currency: "USD", market: "US", marketCap: 275000 },
  { ticker: "COIN", name: "Coinbase Global, Inc.", sector: "Financial Services", currency: "USD", market: "US", marketCap: 62000 },
  { ticker: "SQ", name: "Block, Inc.", sector: "Financial Services", currency: "USD", market: "US", marketCap: 45000 },
  { ticker: "PYPL", name: "PayPal Holdings, Inc.", sector: "Financial Tech", currency: "USD", market: "US", marketCap: 70000 },
  { ticker: "PLTR", name: "Palantir Technologies Inc.", sector: "Software", currency: "USD", market: "US", marketCap: 52000 },
  { ticker: "BABA", name: "Alibaba Group Holding Ltd.", sector: "E-Commerce", currency: "USD", market: "US", marketCap: 185000 },
  { ticker: "NIO", name: "NIO Inc.", sector: "Automotive", currency: "USD", market: "US", marketCap: 12000 }
];

// Seeded helper for non-price presentation estimates. Never use this to create
// OHLCV candles, live prices, volume, RSI, MACD, or breakout inputs.
function getSeededRandom(seedStr: string) {
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = seedStr.charCodeAt(i) + ((hash << 5) - hash);
  }
  return () => {
    const x = Math.sin(hash++) * 10000;
    return x - Math.floor(x);
  };
}

// Calculate Exponential Moving Average (EMA)
function calculateEMA(prices: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const ema: number[] = [];
  if (prices.length === 0) return ema;
  
  // Start with SMA as first EMA point
  let currentEma = prices.slice(0, Math.min(period, prices.length)).reduce((sum, p) => sum + p, 0) / Math.min(period, prices.length);
  ema[Math.min(period, prices.length) - 1] = currentEma;
  
  for (let i = period; i < prices.length; i++) {
    currentEma = prices[i] * k + currentEma * (1 - k);
    ema[i] = currentEma;
  }
  return ema;
}

// Calculate MACD: EMA12 - EMA26, Signal: EMA9 of MACD
function calculateMACD(prices: number[]) {
  if (prices.length < 26) {
    return { macdLine: 0, signalLine: 0, histogram: 0, status: "Insufficient Data" };
  }
  const ema12 = calculateEMA(prices, 12);
  const ema26 = calculateEMA(prices, 26);
  const macdLine: number[] = [];
  
  for (let i = 0; i < prices.length; i++) {
    if (ema12[i] !== undefined && ema26[i] !== undefined) {
      macdLine[i] = ema12[i] - ema26[i];
    }
  }
  
  const validMacdStartIndex = 25;
  const validMacds = macdLine.slice(validMacdStartIndex);
  const validSignals = calculateEMA(validMacds, 9);
  
  const signalLine: number[] = [];
  const histogram: number[] = [];
  
  for (let i = 0; i < prices.length; i++) {
    if (i >= validMacdStartIndex + 8) {
      const signalVal = validSignals[i - validMacdStartIndex];
      signalLine[i] = signalVal;
      histogram[i] = macdLine[i] - signalVal;
    }
  }
  
  const len = prices.length;
  const lastMacd = macdLine[len - 1] || 0;
  const lastSignal = signalLine[len - 1] || 0;
  const lastHist = histogram[len - 1] || 0;
  
  // Cross indicators
  let status = "Neutral";
  if (lastMacd > lastSignal && (macdLine[len - 2] || 0) <= (signalLine[len - 2] || 0)) {
    status = "Bullish Crossover";
  } else if (lastMacd < lastSignal && (macdLine[len - 2] || 0) >= (signalLine[len - 2] || 0)) {
    status = "Bearish Crossover";
  } else if (lastMacd > lastSignal) {
    status = "Bullish Trend";
  } else {
    status = "Bearish Trend";
  }

  return {
    macdLine: parseFloat(lastMacd.toFixed(3)),
    signalLine: parseFloat(lastSignal.toFixed(3)),
    histogram: parseFloat(lastHist.toFixed(3)),
    status
  };
}

// Calculate Bollinger Bands: 20-day SMA +/- 2 * Standard Deviation
function calculateBollingerBands(prices: number[]) {
  if (prices.length < 20) {
    return { upperBand: 0, middleBand: 0, lowerBand: 0, percentB: 0.5 };
  }
  const last20 = prices.slice(-20);
  const mean = last20.reduce((sum, p) => sum + p, 0) / 20;
  const variance = last20.reduce((sum, p) => sum + Math.pow(p - mean, 2), 0) / 20;
  const stdDev = Math.sqrt(variance);
  
  const upperBand = mean + 2 * stdDev;
  const lowerBand = mean - 2 * stdDev;
  const currentPrice = prices[prices.length - 1];
  const percentB = upperBand !== lowerBand ? (currentPrice - lowerBand) / (upperBand - lowerBand) : 0.5;
  
  return {
    upperBand: parseFloat(upperBand.toFixed(2)),
    middleBand: parseFloat(mean.toFixed(2)),
    lowerBand: parseFloat(lowerBand.toFixed(2)),
    percentB: parseFloat(percentB.toFixed(3)),
  };
}

// Calculate Average True Range (ATR) with Wilder's or Exponential Smoothing
function calculateATR(history: any[], period: number = 14): number[] {
  const atr: number[] = [];
  if (history.length < period) return atr;
  
  const tr: number[] = [];
  tr[0] = history[0].high - history[0].low;
  for (let i = 1; i < history.length; i++) {
    const high = history[i].high;
    const low = history[i].low;
    const prevClose = history[i - 1].close;
    const trVal = Math.max(
      high - low,
      Math.abs(high - prevClose),
      Math.abs(low - prevClose)
    );
    tr.push(trVal);
  }
  
  // Calculate initial average TR of first period
  const limitCount = Math.min(period, tr.length);
  let currentAtr = tr.slice(0, limitCount).reduce((sum, val) => sum + val, 0) / limitCount;
  atr[limitCount - 1] = currentAtr;
  
  for (let i = limitCount; i < tr.length; i++) {
    currentAtr = (currentAtr * (period - 1) + tr[i]) / period;
    atr[i] = currentAtr;
  }
  return atr;
}

// Calculate ADX (Average Directional Index) with Pluses and Minuses DI of Wilder's periods
function calculateADX(history: any[], period: number = 14) {
  if (history.length < period * 2 + 1) {
    return { adx: null, plusDI: null, minusDI: null, status: "Insufficient Data", insufficientData: true };
  }
  
  const tr: number[] = [];
  const plusDM: number[] = [];
  const minusDM: number[] = [];
  
  for (let i = 1; i < history.length; i++) {
    const high = history[i].high;
    const low = history[i].low;
    const prevHigh = history[i - 1].high;
    const prevLow = history[i - 1].low;
    const prevClose = history[i - 1].close;
    
    // True Range
    const trVal = Math.max(
      high - low,
      Math.abs(high - prevClose),
      Math.abs(low - prevClose)
    );
    tr.push(trVal);
    
    // Directional Movement
    const upMove = high - prevHigh;
    const downMove = prevLow - low;
    
    let dmPlus = 0;
    let dmMInus = 0;
    
    if (upMove > downMove && upMove > 0) {
      dmPlus = upMove;
    }
    if (downMove > upMove && downMove > 0) {
      dmMInus = downMove;
    }
    
    plusDM.push(dmPlus);
    minusDM.push(dmMInus);
  }
  
  // Initial smoothed sum values
  let smoothedTR = tr.slice(0, period).reduce((sum, v) => sum + v, 0);
  let smoothedPlusDM = plusDM.slice(0, period).reduce((sum, v) => sum + v, 0);
  let smoothedMinusDM = minusDM.slice(0, period).reduce((sum, v) => sum + v, 0);
  
  const plusDI_arr: number[] = [];
  const minusDI_arr: number[] = [];
  const dx_arr: number[] = [];
  
  const updateDI = (trSmooth: number, pdmSmooth: number, mdmSmooth: number) => {
    const pDI = trSmooth > 0 ? (pdmSmooth / trSmooth) * 100 : 0;
    const mDI = trSmooth > 0 ? (mdmSmooth / trSmooth) * 100 : 0;
    const sum = pDI + mDI;
    const diff = Math.abs(pDI - mDI);
    const dx = sum > 0 ? (diff / sum) * 100 : 0;
    return { pDI, mDI, dx };
  };
  
  const firstDI = updateDI(smoothedTR, smoothedPlusDM, smoothedMinusDM);
  plusDI_arr[period - 1] = firstDI.pDI;
  minusDI_arr[period - 1] = firstDI.mDI;
  dx_arr[period - 1] = firstDI.dx;
  
  for (let i = period; i < tr.length; i++) {
    smoothedTR = smoothedTR - (smoothedTR / period) + tr[i];
    smoothedPlusDM = smoothedPlusDM - (smoothedPlusDM / period) + plusDM[i];
    smoothedMinusDM = smoothedMinusDM - (smoothedMinusDM / period) + minusDM[i];
    
    const diVals = updateDI(smoothedTR, smoothedPlusDM, smoothedMinusDM);
    plusDI_arr[i] = diVals.pDI;
    minusDI_arr[i] = diVals.mDI;
    dx_arr[i] = diVals.dx;
  }
  
  // Calculate ADX (Wilder's average of DX index values)
  const validDxs = dx_arr.slice(period - 1);
  const smoothedADX = calculateEMA(validDxs, period);
  
  const lastPlusDI = plusDI_arr[plusDI_arr.length - 1];
  const lastMinusDI = minusDI_arr[minusDI_arr.length - 1];
  const lastADX = smoothedADX[smoothedADX.length - 1];

  if (![lastPlusDI, lastMinusDI, lastADX].every(Number.isFinite)) {
    return { adx: null, plusDI: null, minusDI: null, status: "Insufficient Data", insufficientData: true };
  }
  
  let status = "Neutral";
  if (lastADX > 25) {
    status = lastPlusDI > lastMinusDI ? "Strong Bullish Trend" : "Strong Bearish Trend";
  } else {
    status = "Weak/Sideways Trend";
  }
  
  return {
    adx: parseFloat(lastADX.toFixed(2)),
    plusDI: parseFloat(lastPlusDI.toFixed(2)),
    minusDI: parseFloat(lastMinusDI.toFixed(2)),
    status,
    insufficientData: false
  };
}

function buildWeeklyCandles(history: any[]) {
  const weeklyCandles: any[] = [];
  for (let i = 0; i < history.length; i += 5) {
    const chunk = history.slice(i, i + 5);
    if (!chunk.length) continue;
    weeklyCandles.push({
      date: chunk[chunk.length - 1].date,
      open: chunk[0].open,
      high: Math.max(...chunk.map(candle => candle.high)),
      low: Math.min(...chunk.map(candle => candle.low)),
      close: chunk[chunk.length - 1].close,
      volume: chunk.reduce((sum, candle) => sum + (candle.volume || 0), 0)
    });
  }
  return weeklyCandles;
}

// Calculate Stochastic Oscillator: %K (14 days) and %D (3-day SMA of %K)
function calculateStochastic(history: any[]) {
  if (history.length < 14) {
    return { percentK: 50, percentD: 50, status: "Neutral" };
  }
  const kValues: number[] = [];
  
  for (let i = 13; i < history.length; i++) {
    const subset = history.slice(i - 13, i + 1);
    const lowPrices = subset.map(h => h.low);
    const highPrices = subset.map(h => h.high);
    const lowestLow = Math.min(...lowPrices);
    const highestHigh = Math.max(...highPrices);
    
    const close = history[i].close;
    const divider = highestHigh - lowestLow;
    const k = divider !== 0 ? ((close - lowestLow) / divider) * 100 : 50;
    kValues.push(k);
  }
  
  const percentK = kValues[kValues.length - 1] ?? 50;
  const last3PercentK = kValues.slice(-3);
  const percentD = last3PercentK.length > 0 
    ? last3PercentK.reduce((sum, val) => sum + val, 0) / last3PercentK.length 
    : 50;
    
  let status = "Neutral";
  if (percentK < 20 && percentD < 20) {
    status = percentK > percentD ? "Oversold Bullish Crossover" : "Oversold Zone";
  } else if (percentK > 80 && percentD > 80) {
    status = percentK < percentD ? "Overbought Bearish Crossover" : "Overbought Zone";
  } else {
    status = percentK > percentD ? "Bullish Momentum" : "Bearish Momentum";
  }

  return {
    percentK: parseFloat(percentK.toFixed(2)),
    percentD: parseFloat(percentD.toFixed(2)),
    status
  };
}

type CatalystStatus = "loading" | "ready" | "unavailable";
type CatalystCacheEntry = { content: string | null; status: CatalystStatus; timestamp: number };
type ScanCatalystEntry = { tickers: string[]; timestamp: number };

const newsSentimentCache = new Map<string, { content: string[] | null; timestamp: number }>();
const catalystCache = new Map<string, CatalystCacheEntry>();
const catalystInFlight = new Map<string, Promise<string | null>>();
const catalystQueue: Array<{ ticker: string; sector: string; changePercent: number }> = [];
const scanCatalystRegistry = new Map<string, ScanCatalystEntry>();
let activeCatalystWorkers = 0;

type NewsResult = {
  headlines: string[];
  sentimentScore: number;
  sentimentLabel: "POSITIVE" | "NEUTRAL" | "NEGATIVE";
  source: "live" | "fallback";
  fetchedAt: number;
};

const CUSTOM_CATALYSTS: Record<string, string> = {};
const liveNewsCache = new Map<string, NewsResult>();
const LIVE_NEWS_TTL_MS = 15 * 60 * 1000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      setTimeout(() => reject(new Error("timeout")), ms);
    })
  ]);
}

function normalizeNewsTicker(ticker: string) {
  return ticker.trim().toUpperCase().replace(/\\.(NS|BO)$/i, "");
}

function getFallbackNews(ticker: string): NewsResult {
  const cleanTicker = normalizeNewsTicker(ticker);
  const catalyst = CUSTOM_CATALYSTS[cleanTicker] ?? "No recent catalyst data available.";
  return {
    headlines: [catalyst],
    sentimentScore: 0,
    sentimentLabel: "NEUTRAL",
    source: "fallback",
    fetchedAt: Date.now()
  };
}

function validateNewsResult(value: any): NewsResult {
  const headlines = Array.isArray(value?.headlines)
    ? value.headlines.filter((item: unknown) => typeof item === "string" && item.trim()).slice(0, 4).map((item: string) => item.trim().slice(0, 80))
    : [];
  const sentimentScore = Number(value?.sentimentScore);
  const normalizedScore = Number.isFinite(sentimentScore) ? Math.max(-1, Math.min(1, sentimentScore)) : 0;
  const label = value?.sentimentLabel === "POSITIVE" || value?.sentimentLabel === "NEGATIVE" || value?.sentimentLabel === "NEUTRAL"
    ? value.sentimentLabel
    : normalizedScore > 0.3 ? "POSITIVE" : normalizedScore < -0.3 ? "NEGATIVE" : "NEUTRAL";
  if (headlines.length === 0) throw new Error("No live headlines returned");
  return {
    headlines,
    sentimentScore: normalizedScore,
    sentimentLabel: label,
    source: "live",
    fetchedAt: Date.now()
  };
}

async function fetchLiveNews(ticker: string): Promise<NewsResult> {
  if (!ai) throw new Error("Gemini client unavailable");
  const today = new Date().toISOString().split("T")[0];
  const response = await ai.models.generateContent({
    model: "gemini-1.5-flash",
    contents: `Find the latest news and catalysts for NSE/BSE stock "${ticker}" as of ${today}.
Sources: Economic Times, Moneycontrol, Livemint, Business Standard.
Return strictly valid JSON:
{
  "headlines": string[],
  "sentimentScore": number,
  "sentimentLabel": string
}`,
    config: {
      tools: [{ googleSearch: {} }],
      responseMimeType: "application/json"
    }
  });
  return validateNewsResult(JSON.parse(response.text?.trim() || "{}"));
}

async function getCachedNews(ticker: string): Promise<NewsResult> {
  const cleanTicker = normalizeNewsTicker(ticker);
  const cached = liveNewsCache.get(cleanTicker);
  if (cached && Date.now() - cached.fetchedAt < LIVE_NEWS_TTL_MS) return cached;
  const fresh = await withTimeout(fetchLiveNews(cleanTicker), 4000)
    .catch(() => getFallbackNews(cleanTicker));
  liveNewsCache.set(cleanTicker, fresh);
  return fresh;
}

function normalizeCatalystTicker(ticker: string) {
  return ticker.trim().toUpperCase();
}

function readCatalystCache(ticker: string): CatalystCacheEntry | null {
  const cleanTicker = normalizeCatalystTicker(ticker);
  const cached = catalystCache.get(cleanTicker);
  if (!cached || Date.now() - cached.timestamp >= CATALYST_CACHE_TTL_MS) return null;
  return cached;
}

function getCatalystResponse(ticker: string): { catalystNewsReason: string; catalystStatus: CatalystStatus } {
  const cached = readCatalystCache(ticker);
  if (!cached) return { catalystNewsReason: "loading", catalystStatus: "loading" };
  if (cached.status === "ready" && cached.content) {
    return { catalystNewsReason: cached.content, catalystStatus: "ready" };
  }
  if (cached.status === "unavailable") {
    return { catalystNewsReason: "Catalyst unavailable", catalystStatus: "unavailable" };
  }
  return { catalystNewsReason: "loading", catalystStatus: "loading" };
}

async function getNewsSentiment(ticker: string): Promise<string[] | null> {
  const cleanTicker = normalizeCatalystTicker(ticker);
  const cached = newsSentimentCache.get(cleanTicker);
  if (cached && Date.now() - cached.timestamp < NEWS_CACHE_TTL_MS) return cached.content;

  try {
    const encodedTicker = encodeURIComponent(cleanTicker);
    const url = `https://news.google.com/rss/search?q=${encodedTicker}+NSE+stock&hl=en-IN&gl=IN&ceid=IN:en`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
      }
    });
    if (!response.ok) {
      newsSentimentCache.set(cleanTicker, { content: null, timestamp: Date.now() });
      return null;
    }

    const xml = await response.text();
    const itemBlocks = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    const headlines = itemBlocks
      .map(item => item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/)?.[1] || item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/)?.[2] || "")
      .map(title => title.replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim())
      .filter(Boolean)
      .slice(0, 3);

    const content = headlines.length ? headlines : null;
    newsSentimentCache.set(cleanTicker, { content, timestamp: Date.now() });
    return content;
  } catch {
    newsSentimentCache.set(cleanTicker, { content: null, timestamp: Date.now() });
    return null;
  }
}

async function getCatalystNewsReason(ticker: string, sector: string, changePercent: number): Promise<string | null> {
  const cleanTicker = normalizeCatalystTicker(ticker);
  const cached = catalystCache.get(cleanTicker);
  if (cached && cached.status !== "loading" && Date.now() - cached.timestamp < CATALYST_CACHE_TTL_MS) return cached.content;
  if (!ai) return null;
  const newsData = await getNewsSentiment(ticker);
  if (!newsData || newsData.length === 0) return null;
  try {
    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      config: {
        maxOutputTokens: 100,
        systemInstruction: "You are an Indian equities analyst. Given stock data and headlines, write one professional sentence explaining the catalyst behind the stock movement. Be specific, no generic advice."
      },
      contents: `Ticker: ${ticker}, Sector: ${sector}, Price change: ${changePercent}%, Headlines: ${newsData.join(', ')}`
    });
    const trimmed = result.text?.trim();
    if (trimmed) {
      catalystCache.set(cleanTicker, { content: trimmed, status: "ready", timestamp: Date.now() });
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

function enqueueCatalystGeneration(ticker: string, sector: string, changePercent: number) {
  const cleanTicker = normalizeCatalystTicker(ticker);
  const cached = readCatalystCache(cleanTicker);
  if (cached && cached.status !== "loading") return;
  if (catalystInFlight.has(cleanTicker)) return;
  if (catalystQueue.some(item => normalizeCatalystTicker(item.ticker) === cleanTicker)) return;
  catalystCache.set(cleanTicker, { content: null, status: "loading", timestamp: Date.now() });
  catalystQueue.push({ ticker, sector, changePercent });
  drainCatalystQueue();
}

function drainCatalystQueue() {
  while (activeCatalystWorkers < CATALYST_BACKGROUND_CONCURRENCY && catalystQueue.length > 0) {
    const job = catalystQueue.shift();
    if (!job) return;
    activeCatalystWorkers++;
    const cleanTicker = normalizeCatalystTicker(job.ticker);
    const promise = getCatalystNewsReason(job.ticker, job.sector, job.changePercent);
    catalystInFlight.set(cleanTicker, promise);
    promise
      .then(content => {
        catalystCache.set(cleanTicker, {
          content,
          status: content ? "ready" : "unavailable",
          timestamp: Date.now()
        });
      })
      .catch(() => {
        catalystCache.set(cleanTicker, { content: null, status: "unavailable", timestamp: Date.now() });
      })
      .finally(() => {
        catalystInFlight.delete(cleanTicker);
        activeCatalystWorkers = Math.max(0, activeCatalystWorkers - 1);
        drainCatalystQueue();
      });
  }
}

function queueCatalystsForScan(scanId: string, stocks: any[]) {
  const visibleStocks = stocks.slice(0, Math.min(MAX_CATALYST_QUEUE_PER_SCAN, 50));
  const tickers = visibleStocks.map(stock => normalizeCatalystTicker(stock.ticker)).filter(Boolean);
  scanCatalystRegistry.set(scanId, { tickers, timestamp: Date.now() });
  visibleStocks.forEach(stock => {
    enqueueCatalystGeneration(stock.ticker, stock.sector || "General", stock.changePercent || 0);
  });
}

function cleanupCatalystScanRegistry() {
  const now = Date.now();
  scanCatalystRegistry.forEach((entry, scanId) => {
    if (now - entry.timestamp > CATALYST_SCAN_TTL_MS) {
      scanCatalystRegistry.delete(scanId);
    }
  });
}
// Calculate technical indicators directly on series
function calculateIndicators(history: any[], ticker: string) {
  const cacheKey = `${ticker}:${history[history.length - 1]?.date || history.length}`;
  const cached = readCache(indicatorCache, cacheKey, INDICATOR_CACHE_TTL_MS);
  if (cached) return cached;

  if (history.length < 20) {
    const fallbackIndicators = {
      rsi: 50,
      sma20: 0,
      avgVolume20: 0,
      isBreakout: false,
      volumeRatio: 1,
      macd: { macdLine: 0, signalLine: 0, histogram: 0, status: "Insufficient Data" },
      bollingerBands: { upperBand: 0, middleBand: 0, lowerBand: 0, percentB: 0.5 },
      stochastic: { percentK: 50, percentD: 50, status: "Neutral" },
      sentiment: { headlines: [], sentiment: "NEUTRAL" as const, score: 0 }
    };
    writeCache(indicatorCache, cacheKey, fallbackIndicators);
    return fallbackIndicators;
  }

  const prices = history.map(h => h.close);
  const volumes = history.map(h => h.volume);
  const len = history.length;
  
  // Calculate SMA-20
  const last20Prices = prices.slice(-20);
  const sma20 = last20Prices.reduce((sum, p) => sum + p, 0) / 20;

  // Calculate 20-day Average Volume
  const last20Volumes = volumes.slice(-20);
  const avgVolume20 = last20Volumes.reduce((sum, v) => sum + v, 0) / 20;

  // Calculate RSI-14 (Wilder's Smoothing)
  let avgGain = 0;
  let avgLoss = 0;

  // Initial 14 periods
  for (let i = 1; i <= 14; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff > 0) {
      avgGain += diff;
    } else {
      avgLoss += Math.abs(diff);
    }
  }
  avgGain /= 14;
  avgLoss /= 14;

  // Smooth standard RSI values up to index len - 1
  for (let i = 15; i < len; i++) {
    const diff = prices[i] - prices[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    
    avgGain = (avgGain * 13 + gain) / 14;
    avgLoss = (avgLoss * 13 + loss) / 14;
  }

  let rsi = 50;
  if (avgLoss > 0) {
    const rs = avgGain / avgLoss;
    rsi = 100 - (100 / (1 + rs));
  } else if (avgGain > 0) {
    rsi = 100;
  } else {
    rsi = 0;
  }

  const currentPrice = prices[len - 1];
  const currentVolume = volumes[len - 1];
  const volumeRatio = avgVolume20 > 0 ? currentVolume / avgVolume20 : 1;

  // Breakout pattern: Price > 20-day SMA AND current volume is higher than average (volumeRatio > 1.5)
  const isBreakout = currentPrice > sma20 && volumeRatio >= 1.5;

  const macdVal = calculateMACD(prices);
  const bbVal = calculateBollingerBands(prices);
  const stochVal = calculateStochastic(history);
  const sentimentVal = { headlines: [], sentiment: "NEUTRAL" as const, score: 0 };

  // Advanced Indicators: ADX (Trend Strength), ATR (Volatility Metrics), and Accumulation Score
  const adxVal = calculateADX(history, 14);
  const atrValArray = calculateATR(history, 14);
  const calculatedATR = atrValArray[atrValArray.length - 1];
  const atrEstimated = !Number.isFinite(calculatedATR) || calculatedATR <= 0;
  const lastATR = atrEstimated ? currentPrice * 0.035 : calculatedATR;
  const atrPercent = (lastATR / currentPrice) * 100;

  // Volatility Contraction Pattern (VCP) detection helper
  const upperBB = bbVal.upperBand || currentPrice * 1.05;
  const lowerBB = bbVal.lowerBand || currentPrice * 0.95;
  const bbWidth = (upperBB - lowerBB) / (bbVal.middleBand || currentPrice);
  
  // Squeeze and Contraction check
  const isBBSqueeze = bbWidth < 0.082;
  const prevATR = atrValArray[atrValArray.length - 15] || lastATR;
  const atrContraction = lastATR < prevATR * 0.93;

  let vcpStage = "No Contraction";
  let vcpScore = 30;
  if (prices.length >= 30) {
    const range1 = Math.max(...prices.slice(-30, -20)) - Math.min(...prices.slice(-30, -20));
    const range2 = Math.max(...prices.slice(-20, -10)) - Math.min(...prices.slice(-20, -10));
    const range3 = Math.max(...prices.slice(-10)) - Math.min(...prices.slice(-10));
    
    if (range3 < range2 && range2 < range1) {
      vcpStage = "3-Stage Pullback Tightening (VCP Elite)";
      vcpScore = 95;
    } else if (range3 < range2) {
      vcpStage = "2-Stage Contraction (VCP Active)";
      vcpScore = 75;
    } else if (isBBSqueeze || atrContraction) {
      vcpStage = "Volatility Squeeze Contraction";
      vcpScore = 55;
    }
  }

  // Institutional Accumulation Score
  let accumVolumeSum = 0;
  let distVolumeSum = 0;
  for (let i = Math.max(1, len - 20); i < len; i++) {
    const change = prices[i] - prices[i - 1];
    const vol = volumes[i];
    const avgVol = avgVolume20 || 1.0;
    const impact = vol / avgVol;
    if (change > 0) {
      accumVolumeSum += impact * change;
    } else if (change < 0) {
      distVolumeSum += impact * Math.abs(change);
    }
  }
  const totalImpact = accumVolumeSum + distVolumeSum;
  const accumPercent = totalImpact > 0 ? (accumVolumeSum / totalImpact) * 100 : 50;
  let accumRating: "Strong Accumulation" | "Mild Accumulation" | "Distribution" | "Heavy Distribution" = "Mild Accumulation";
  if (accumPercent >= 65) accumRating = "Strong Accumulation";
  else if (accumPercent >= 50) accumRating = "Mild Accumulation";
  else if (accumPercent >= 32) accumRating = "Distribution";
  else accumRating = "Heavy Distribution";

  const calculatedIndicators = {
    rsi: parseFloat(rsi.toFixed(2)),
    sma20: parseFloat(sma20.toFixed(2)),
    avgVolume20: Math.round(avgVolume20),
    volumeRatio: parseFloat(volumeRatio.toFixed(2)),
    isBreakout,
    macd: macdVal,
    bollingerBands: bbVal,
    stochastic: stochVal,
    sentiment: sentimentVal,
    adx: adxVal,
    atr: parseFloat(lastATR.toFixed(2)),
    atrPercent: parseFloat(atrPercent.toFixed(2)),
    atrEstimated,
    atrSource: atrEstimated ? "synthetic-3.5pct-fallback" : "wilder-14",
    atrContraction,
    isBBSqueeze,
    vcpStage,
    vcpScore,
    accumPercent: Math.round(accumPercent),
    accumRating
  };
  writeCache(indicatorCache, cacheKey, calculatedIndicators);
  return calculatedIndicators;
}

type ChartTimeframe = "1D" | "1W" | "1M" | "3M" | "90D" | "1Y";

interface ChartFetchOptions {
  range?: string;
  interval?: string;
  minPoints?: number;
  cacheScope?: string;
  logFetch?: boolean;
}

function getYahooChartOptions(timeframe?: string): ChartFetchOptions {
  const normalized = (timeframe || "1Y").toUpperCase() as ChartTimeframe;
  if (normalized === "1D") return { range: "1d", interval: "5m", minPoints: 2, cacheScope: "1D" };
  if (normalized === "1W") return { range: "5d", interval: "15m", minPoints: 10, cacheScope: "1W" };
  if (normalized === "1M") return { range: "1mo", interval: "1d", minPoints: 20, cacheScope: "1M" };
  if (normalized === "3M" || normalized === "90D") return { range: "3mo", interval: "1d", minPoints: 50, cacheScope: "3M" };
  return { range: "1y", interval: "1d", minPoints: MIN_LIVE_HISTORY_POINTS, cacheScope: "1Y" };
}

async function buildStockPayload(ticker: string, history: any[], indicatorHistory: any[] = history) {
  const latest = history[history.length - 1];
  const prev = history[history.length - 2] || latest;
  const changeAmount = latest.close - prev.close;
  const changePercent = (changeAmount / prev.close) * 100;
  const indicators = calculateIndicators(indicatorHistory, ticker);
  const matchedStock = SEARCHABLE_STOCKS.find(s => s.ticker === ticker) || STOCK_NAMES[ticker];
  const name = matchedStock?.name || (ticker.includes(".") ? ticker.split(".")[0] : ticker) + " Corp.";
  const sector = matchedStock?.sector || "Custom Watchlist";
  const currency = ticker.endsWith(".NS") || ticker.endsWith(".BO") ? "INR" : "USD";
  const marketCap = matchedStock?.marketCap;

  return {
    ticker,
    name,
    sector,
    currency,
    marketCap,
    currentPrice: parseFloat(latest.close.toFixed(2)),
    changePercent: parseFloat(changePercent.toFixed(2)),
    changeAmount: parseFloat(changeAmount.toFixed(2)),
    open: latest.open,
    high: latest.high,
    low: latest.low,
    close: latest.close,
    previousClose: prev.close,
    volume: latest.volume,
    suggestedBuyPrice: parseFloat((Math.max(0.01, prev.close * 0.98)).toFixed(2)),
    catalystNewsReason: await getCatalystNewsReason(ticker, sector || "General", changePercent),
    ...indicators,
    history,
  };
}

// Fetch historical chart data from Yahoo Finance. Provider failures are surfaced
// to callers so scanner rankings never receive synthetic OHLCV candles.
async function fetchYahooChart(ticker: string, options: ChartFetchOptions = {}): Promise<any[]> {
  const encodedTicker = encodeURIComponent(ticker.trim().toUpperCase());
  const range = options.range || "1y";
  const interval = options.interval || "1d";
  const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
  if (options.logFetch) console.log("Fetching:", yahooUrl);
  const fetchWithRetry = async (url: string, retries = 2) => {
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
          }
        });
        clearTimeout(timeoutId);
        if (response.ok) return response;
        if (attempt === retries) return response;
      } catch (error) {
        clearTimeout(timeoutId);
        if (attempt === retries) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    throw new Error("Yahoo Finance retry loop exhausted");
  };
  const response = await fetchWithRetry(yahooUrl);

  if (!response.ok) {
    throw new Error(`Yahoo Finance responded with status ${response.status}`);
  }

  const data: any = await response.json();
  const result = data?.chart?.result?.[0];
  if (!result) {
    throw new Error('Malformed chart result from Yahoo Finance');
  }

  const timestamps = result.timestamp || [];
  const quote = result.indicators?.quote?.[0];
  if (!quote || !quote.close) {
    throw new Error('Missing indicators/close quotes');
  }

  const closes = quote.close;
  const opens = quote.open || [];
  const highs = quote.high || [];
  const lows = quote.low || [];
  const volumes = quote.volume || [];

  const historyPoints: any[] = [];
  for (let i = 0; i < closes.length; i++) {
    const c = closes[i];
    if (c === null || c === undefined) continue;
    
    const ts = timestamps[i];
    if (!ts) continue;

    const dateObj = new Date(ts * 1000);
    const dateStr = interval.endsWith("m") || interval.endsWith("h")
      ? dateObj.toISOString()
      : dateObj.toISOString().split('T')[0];
    historyPoints.push({
      date: dateStr,
      open: opens[i] ?? c,
      high: highs[i] ?? c,
      low: lows[i] ?? c,
      close: c,
      volume: volumes[i] ?? 0,
    });
  }

  const requiredPoints = options.minPoints || MIN_LIVE_HISTORY_POINTS;
  if (historyPoints.length < requiredPoints) {
    throw new Error(`Insufficient live history: ${historyPoints.length}/${requiredPoints} candles`);
  }

  return historyPoints;
}

async function fetchNseOfficialChart(_ticker: string, _options: ChartFetchOptions = {}): Promise<any[]> {
  throw new Error("NSE Official API fallback is not configured in this local build");
}

async function fetchAlphaVantageChart(_ticker: string, _options: ChartFetchOptions = {}): Promise<any[]> {
  if (!process.env.ALPHA_VANTAGE_API_KEY) {
    throw new Error("ALPHA_VANTAGE_API_KEY is not configured");
  }
  throw new Error("Alpha Vantage NSE daily chart adapter is not enabled yet");
}

async function fetchTwelveDataChart(_ticker: string, _options: ChartFetchOptions = {}): Promise<any[]> {
  if (!process.env.TWELVE_DATA_API_KEY) {
    throw new Error("TWELVE_DATA_API_KEY is not configured");
  }
  throw new Error("Twelve Data daily chart adapter is not enabled yet");
}

async function fetchFmpChart(_ticker: string, _options: ChartFetchOptions = {}): Promise<any[]> {
  if (!process.env.FMP_API_KEY) {
    throw new Error("FMP_API_KEY is not configured");
  }
  throw new Error("FMP daily chart adapter is not enabled yet");
}

const LIVE_DATA_PROVIDERS = [
  { name: "Yahoo Finance", fetchChart: fetchYahooChart },
  { name: "NSE Official API", fetchChart: fetchNseOfficialChart },
  { name: "Alpha Vantage", fetchChart: fetchAlphaVantageChart },
  { name: "Twelve Data", fetchChart: fetchTwelveDataChart },
  { name: "Financial Modeling Prep", fetchChart: fetchFmpChart },
];

async function fetchLiveChart(ticker: string, options: ChartFetchOptions = {}): Promise<any[]> {
  const cacheKey = `${ticker.trim().toUpperCase()}|${options.cacheScope || options.range || "1Y"}|${options.interval || "1d"}`;
  const cached = readCache(priceDataCache, cacheKey, PRICE_CACHE_TTL_MS);
  if (cached) return cached;
  const inFlight = liveChartInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const requestPromise = runExpensiveApi(async () => {
    const failures: string[] = [];

    for (const provider of LIVE_DATA_PROVIDERS) {
      try {
        const history = await provider.fetchChart(ticker, options);
        const requiredPoints = options.minPoints || MIN_LIVE_HISTORY_POINTS;
        if (!history || history.length < requiredPoints) {
          failures.push(`${provider.name}: insufficient history`);
          continue;
        }
        writeCache(priceDataCache, cacheKey, history);
        providerUsageByTicker.set(cacheKey, provider.name);
        return history;
      } catch (error) {
        failures.push(`${provider.name}: ${(error as Error).message}`);
      }
    }

    throw new Error(`No live OHLCV provider returned valid data for ${ticker}. ${failures.join(" | ")}`);
  }).finally(() => {
    liveChartInFlight.delete(cacheKey);
  });

  liveChartInFlight.set(cacheKey, requestPromise);
  return requestPromise;
}

// 1. GET /api/market-status
// Returns live market status for primary Indian benchmarks and volatility.
app.get("/api/market-status", async (req, res) => {
  try {
    const fetchYahooIndex = async (ticker: string) => {
      const history = await fetchLiveChart(ticker);
      const current = history[history.length - 1];
      const prev = history[history.length - 2] || current;
      const change = current.close - prev.close;
      const changePercent = (change / prev.close) * 100;
      return {
        ticker,
        price: parseFloat(current.close.toFixed(2)),
        change: parseFloat(change.toFixed(2)),
        changePercent: parseFloat(changePercent.toFixed(2)),
      };
    };
    const fetchNseIndexWithYahooFallback = async (indexName: string, yahooTicker: string) => {
      try {
        return await fetchNseIndexSnapshot(indexName);
      } catch (nseError) {
        console.warn(`NSE index ${indexName} unavailable; falling back to Yahoo ${yahooTicker}.`, (nseError as Error).message);
        return fetchYahooIndex(yahooTicker);
      }
    };

    const results = await Promise.all([
      fetchNseIndexWithYahooFallback("NIFTY 50", "^NSEI"),
      fetchYahooIndex("^BSESN"),
      fetchNseIndexWithYahooFallback("NIFTY BANK", "^NSEBANK"),
      fetchNseIndexWithYahooFallback("INDIA VIX", "^INDIAVIX"),
      fetchYahooIndex("HG=F")
    ].map(promise => promise.catch(error => {
      console.warn("Discarding market index: live quote unavailable.", (error as Error).message);
      return null;
    })));

    if (results.some(result => result === null)) {
      throw new Error("One or more live market indices were unavailable");
    }
    const [nifty, sensex, bankNifty, indiaVix, copper] = results as [any, any, any, any, any];

    res.json({
      nifty,
      sensex,
      bankNifty,
      indiaVix,
      copper,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to assemble market indices" });
  }
});

type SectorHeatmapPeriod = "day" | "week" | "month" | "quarter" | "year";

const SECTOR_HEATMAP_LOOKBACKS: Record<SectorHeatmapPeriod, number> = {
  day: 1,
  week: 5,
  month: 21,
  quarter: 63,
  year: 252
};

async function buildSectorHeatmapPeriodData(): Promise<Record<string, any[]>> {
  const symbols = Array.from(new Set(CANONICAL_SECTOR_TICKERS.map(normalizeIndianTicker)));
  const histories = await mapWithConcurrency(symbols, EXPENSIVE_API_CONCURRENCY, async ticker => {
    try {
      const history = await fetchLiveChart(ticker, {
        range: "2y",
        interval: "1d",
        minPoints: 2,
        cacheScope: "SECTOR_HEATMAP_2Y"
      });
      return { ticker, history };
    } catch (error) {
      console.warn(`Sector heatmap history unavailable for ${ticker}:`, (error as Error).message);
      return null;
    }
  });
  const historyByTicker = new Map(
    histories.filter((entry): entry is { ticker: string; history: any[] } => Boolean(entry)).map(entry => [entry.ticker, entry.history])
  );

  return Object.fromEntries(
    Object.entries(SECTOR_HEATMAP_LOOKBACKS).map(([period, lookbackDays]) => {
      const sectors = CANONICAL_SECTORS.map(sector => {
        const movers = sector.stocks.flatMap(symbol => {
          const ticker = normalizeIndianTicker(symbol);
          const history = historyByTicker.get(ticker);
          if (!history || history.length < 2) return [];
          const latest = history[history.length - 1];
          const baseline = history[Math.max(0, history.length - 1 - lookbackDays)];
          if (!latest?.close || !baseline?.close) return [];
          const changePercent = ((latest.close - baseline.close) / baseline.close) * 100;
          return [{
            ticker,
            changePercent: parseFloat(changePercent.toFixed(2)),
            currentPrice: parseFloat(latest.close.toFixed(2))
          }];
        });
        const avgChange = movers.length > 0
          ? movers.reduce((sum, mover) => sum + mover.changePercent, 0) / movers.length
          : 0;
        const topMovers = [...movers]
          .sort((a, b) => b.changePercent - a.changePercent)
          .slice(0, 3);

        return {
          sectorName: sector.name,
          changePercent: parseFloat(avgChange.toFixed(2)),
          stockCount: movers.length,
          topMovers,
          sectorScore: Math.max(0, Math.min(100, Math.round(50 + avgChange * 10)))
        };
      });
      return [period, sectors.sort((a, b) => b.changePercent - a.changePercent)];
    })
  );
}

// GET /api/markets/heatmap?period=day|week|month|quarter|year
app.get("/api/markets/heatmap", async (req, res) => {
  const requestedPeriod = String(req.query.period || "day").toLowerCase();
  const period: SectorHeatmapPeriod = requestedPeriod in SECTOR_HEATMAP_LOOKBACKS
    ? requestedPeriod as SectorHeatmapPeriod
    : "day";

  try {
    const cached = readCache(sectorHeatmapCache, period, SECTOR_HEATMAP_CACHE_TTL_MS);
    if (cached) {
      return res.json({ period, lookbackDays: SECTOR_HEATMAP_LOOKBACKS[period], sectors: cached, timestamp: new Date().toISOString() });
    }

    if (!sectorHeatmapInFlight) {
      sectorHeatmapInFlight = buildSectorHeatmapPeriodData().finally(() => {
        sectorHeatmapInFlight = null;
      });
    }
    const allPeriods = await sectorHeatmapInFlight;
    Object.entries(allPeriods).forEach(([cachePeriod, sectors]) => {
      writeCache(sectorHeatmapCache, cachePeriod, sectors);
    });

    return res.json({
      period,
      lookbackDays: SECTOR_HEATMAP_LOOKBACKS[period],
      sectors: allPeriods[period],
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error("Sector heatmap fetch failed:", error);
    return res.status(503).json({ error: "Live sector heatmap data is unavailable" });
  }
});

// 1.5. GET /api/search
// Service to query and autocomplete US & Indian stocks by name or ticker
app.get("/api/search", async (req, res) => {
  try {
    const query = (req.query.q as string || "").trim();
    if (!query) {
      return res.json([]);
    }

    const stocks = await loadNseSearchUniverse();
    if (!nseSearchFuse) setNseSearchCache(stocks);
    const normalizedQuery = query.toUpperCase().replace(/[^A-Z0-9&.-]/g, "");
    const prefixMatches = stocks
      .filter(stock => stock.symbol.startsWith(normalizedQuery))
      .sort((a, b) => {
        const exactDifference = Number(b.symbol === normalizedQuery) - Number(a.symbol === normalizedQuery);
        return exactDifference || a.symbol.length - b.symbol.length || a.symbol.localeCompare(b.symbol);
      });
    const fuzzyMatches = (nseSearchFuse?.search(query) || []).map(result => result.item);
    const ranked = Array.from(
      new Map([...prefixMatches, ...fuzzyMatches].map(stock => [stock.symbol, stock])).values()
    );

    return res.json(ranked.slice(0, 10));
  } catch (error) {
    console.error("Autocomplete search failed:", error);
    return res.status(503).json({ error: "Failed to load the NSE search universe" });
  }
});

// Helper to normalize tickers containing short codes (e.g. RELIANCE, TCS, INFY) to their Indian suffixes automatically
function normalizeTicker(ticker: string): string {
  const t = ticker.trim().toUpperCase();
  if (t.startsWith("^")) return t;
  if (t.endsWith(".NS") || t.endsWith(".BO")) {
    return t;
  }
  const nsTicker = `${t}.NS`;
  if (STOCK_NAMES[nsTicker] || SEARCHABLE_STOCKS.some(s => s.ticker === nsTicker)) {
    return nsTicker;
  }
  const boTicker = `${t}.BO`;
  if (STOCK_NAMES[boTicker] || SEARCHABLE_STOCKS.some(s => s.ticker === boTicker)) {
    return boTicker;
  }
  if (/^[A-Z0-9&-]+$/.test(t)) {
    return nsTicker;
  }
  return t;
}

async function sendStockDetailResponse(rawTicker: string, timeframeInput: string | undefined, res: any) {
  try {
    const requestedTicker = (rawTicker || "").trim();
    if (!requestedTicker) {
      return res.status(400).json({ error: "ticker is required" });
    }

    const ticker = normalizeTicker(requestedTicker);
    const timeframe = (timeframeInput || "3M").toUpperCase();
    const chartOptions = getYahooChartOptions(timeframe);
    const chartHistory = await fetchLiveChart(ticker, { ...chartOptions, logFetch: true });
    const indicatorHistory = chartOptions.cacheScope === "1Y"
      ? chartHistory
      : await fetchLiveChart(ticker, { ...getYahooChartOptions("1Y"), logFetch: true });

    const payload = await buildStockPayload(ticker, chartHistory, indicatorHistory);

    return res.json({
      ...payload,
      timeframe: chartOptions.cacheScope,
      dataProvider: providerUsageByTicker.get(`${ticker}|${chartOptions.cacheScope}|${chartOptions.interval}`) || providerUsageByTicker.get(ticker) || "Yahoo Finance",
    });
  } catch (error) {
    console.error("Stock detail endpoint failed:", error);
    return res.status(502).json({ error: (error as Error).message || "Failed to fetch live stock detail" });
  }
}

// 1.75. GET /api/stock-detail
// Single-symbol chart endpoint for detail pages. It uses Yahoo chart per symbol
// with a requested timeframe, while computing indicators from a full daily lookback.
app.get("/api/stock-detail", async (req, res) => {
  return sendStockDetailResponse(req.query.ticker as string, req.query.timeframe as string | undefined, res);
});

app.get("/api/stock/:ticker", async (req, res) => {
  return sendStockDetailResponse(req.params.ticker, req.query.timeframe as string | undefined, res);
});

// 2. GET /api/stocks
// Fetches daily price metrics, breakout flags, market caps, currencies, and indicators for selected stocks
app.get("/api/stocks", async (req, res) => {
  try {
    const rawTickers = req.query.tickers as string;
    let list: string[] = [];
    if (rawTickers) {
      list = rawTickers.split(",").map(t => normalizeTicker(t));
    } else {
      list = ["HINDCOPPER.NS", "STLTECH.NS", "ADANIENT.NS", "RELIANCE.NS", "TCS.NS"];
    }

    const data = await mapWithConcurrency(
      list,
      EXPENSIVE_API_CONCURRENCY,
      async (ticker) => {
        try {
          const history = await fetchLiveChart(ticker);
          const payload = await buildStockPayload(ticker, history);
          return {
            ...payload,
            history: history.slice(-30), // output 30 days of clean chart points
          };
        } catch (e) {
          console.warn(`Discarding ${ticker}: live OHLCV data unavailable.`, (e as Error).message);
          return null;
        }
      }
    );

    res.json(data.filter(Boolean));
  } catch (error) {
    console.error("API error fetching stocks:", error);
    res.status(500).json({ error: "Failed to retrieve stock statistics" });
  }
});

// OHLCV-only accumulation proxy. This is not exchange delivery data; it is
// derived from live candle close-location and relative volume.
function calculateAccumulationProxy(history: any[]) {
  const proxySeries = history.map((bar, i) => {
    const range = Math.max(bar.high - bar.low, 0.01);
    const closeLocation = (bar.close - bar.low) / range;
    const lookback = history.slice(Math.max(0, i - 20), i + 1);
    const avgVolume = lookback.reduce((sum, item) => sum + (item.volume || 0), 0) / Math.max(lookback.length, 1);
    const relativeVolume = avgVolume > 0 ? bar.volume / avgVolume : 1;
    const rawScore = 30 + closeLocation * 45 + Math.min(relativeVolume, 3) * 8;
    return Math.max(0, Math.min(100, rawScore));
  });

  const currentDelivery = Math.round(proxySeries[proxySeries.length - 1] || 0);
  const last20 = proxySeries.slice(-20);
  const avgDelivery20 = Math.round(last20.reduce((s, v) => s + v, 0) / Math.max(last20.length, 1));

  return {
    currentDelivery,
    avgDelivery20,
    deliveryRatio: avgDelivery20 > 0 ? parseFloat((currentDelivery / avgDelivery20).toFixed(2)) : 1
  };
}

function instDefLabel(deliveryPercentage: number, deliveryRatio: number, volumeRatio: number, priceAboveEma20: boolean) {
  if (deliveryPercentage >= 60 && deliveryRatio > 1.05 && volumeRatio >= 2 && priceAboveEma20) {
    return "Strong OHLCV accumulation";
  }
  if (deliveryPercentage >= 45 && deliveryRatio > 1 && volumeRatio >= 1.5) {
    return "Rising delivery-volume accumulation";
  }
  if (volumeRatio >= 2 && priceAboveEma20) {
    return "High relative-volume buying";
  }
  return "No confirmed institutional proxy";
}

function detectBullishCandlestickPattern(history: any[]) {
  const candles = history.slice(-20);
  const latest = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const prev2 = candles[candles.length - 3];
  if (!latest || !prev) {
    return {
      currentCandlestickPattern: null,
      previousCandlestickPattern: null,
      bullishCandlestickPattern: false,
      candlestickPatternScore: 0
    };
  }

  const body = (bar: any) => Math.abs((bar.close || 0) - (bar.open || 0));
  const bodyPct = (bar: any) => Math.abs((bar.close || 0) - (bar.open || 0)) / Math.max(bar.open || 1, 0.01);
  const isBull = (bar: any) => (bar.close || 0) > (bar.open || 0);
  const isBear = (bar: any) => (bar.close || 0) < (bar.open || 0);
  const midBody = (bar: any) => ((bar.open || 0) + (bar.close || 0)) / 2;
  const lowerWick = (bar: any) => Math.min(bar.open || 0, bar.close || 0) - (bar.low || 0);
  const upperWick = (bar: any) => (bar.high || 0) - Math.max(bar.open || 0, bar.close || 0);

  const bullishEngulfing = isBear(prev) && isBull(latest) && latest.open <= prev.close && latest.close >= prev.open && bodyPct(latest) >= 0.005;
  const piercingPattern = isBear(prev) && bodyPct(prev) >= 0.006 && latest.open < prev.low && isBull(latest) && latest.close > midBody(prev);
  const morningStar = !!prev2 && isBear(prev2) && bodyPct(prev2) > 0.006 && bodyPct(prev) < 0.003 && isBull(latest) && bodyPct(latest) > 0.006 && latest.close > midBody(prev2);
  const lastThree = candles.slice(-3);
  const threeWhiteSoldiers = lastThree.length === 3 &&
    lastThree.every(isBull) &&
    lastThree.every(bar => bodyPct(bar) >= 0.004) &&
    lastThree[1].open > lastThree[0].open &&
    lastThree[2].open > lastThree[1].open &&
    lastThree[1].close > lastThree[0].close &&
    lastThree[2].close > lastThree[1].close;
  const supportLow = Math.min(...history.slice(-20).map(bar => bar.low || Number.POSITIVE_INFINITY));
  const hammerNearSupport = body(latest) > 0 &&
    lowerWick(latest) >= body(latest) * 2 &&
    upperWick(latest) <= body(latest) * 0.3 &&
    latest.close <= supportLow * 1.015;

  let currentCandlestickPattern: string | null = null;
  let candlestickPatternScore = 0;
  if (morningStar) {
    currentCandlestickPattern = "Morning Star";
    candlestickPatternScore = 12;
  } else if (threeWhiteSoldiers) {
    currentCandlestickPattern = "Three White Soldiers";
    candlestickPatternScore = 12;
  } else if (bullishEngulfing) {
    currentCandlestickPattern = "Bullish Engulfing";
    candlestickPatternScore = 10;
  } else if (piercingPattern) {
    currentCandlestickPattern = "Piercing Pattern";
    candlestickPatternScore = 8;
  } else if (hammerNearSupport) {
    currentCandlestickPattern = "Hammer Near Support";
    candlestickPatternScore = 6;
  }

  const previousCandlestickPattern = isBear(prev)
    ? "Bearish"
    : isBull(prev)
      ? "Bullish"
      : "Neutral";

  return {
    currentCandlestickPattern,
    previousCandlestickPattern,
    bullishCandlestickPattern: !!currentCandlestickPattern,
    candlestickPatternScore
  };
}

function checkVWAPReclaim(history: any[], vwap: number): boolean {
  if (history.length < 6 || !Number.isFinite(vwap)) return false;
  const recent = history.slice(-5);
  const pullbacks = recent.slice(0, 4).filter(candle => candle.close < vwap).length;
  const prev = recent[3];
  const last = recent[4];
  return pullbacks >= 3 && prev.close < vwap && last.close > vwap && last.close > last.open;
}

function checkEMAFastSlowCross(history: any[]): boolean {
  if (history.length < 22) return false;
  const closes = history.map(candle => candle.close);
  const ema9 = calculateEMA(closes, 9);
  const ema21 = calculateEMA(closes, 21);
  const lastIndex = closes.length - 1;
  const last = history[lastIndex];
  return ema9[lastIndex - 1] <= ema21[lastIndex - 1] && ema9[lastIndex] > ema21[lastIndex] && last.close > last.open;
}

function checkORBBreakout(history: any[]): boolean {
  if (history.length < 20) return false;
  const openingRange = history.slice(-20, -10);
  const orbHigh = Math.max(...openingRange.map(candle => candle.high || 0));
  if (!Number.isFinite(orbHigh) || orbHigh <= 0) return false;
  const level = orbHigh * 1.003;
  const prev = history[history.length - 2];
  const last = history[history.length - 1];
  return prev.close <= level && last.close > level && last.close > last.open;
}

function checkRangeBounce(history: any[]): boolean {
  if (history.length < 20) return false;
  const support = Math.min(...history.slice(-20).map(candle => candle.low || Number.POSITIVE_INFINITY));
  const last = history[history.length - 1];
  const prev = history[history.length - 2];
  return Number.isFinite(support) && last.close <= support * 1.002 && last.close > last.open && last.close > prev.close;
}

function normalizeSectorText(value: string) {
  return value
    .toUpperCase()
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

function getRepresentativeSectorByTicker(ticker: string): string | null {
  const normalizedTicker = normalizeIndianTicker(ticker);
  for (const sector of CANONICAL_SECTORS) {
    if (sector.stocks.some(symbol => normalizeIndianTicker(symbol) === normalizedTicker)) {
      return sector.name;
    }
  }
  return null;
}

function getCanonicalSectorByName(industryOrSector?: string | null): string {
  const normalizedValue = normalizeSectorText(String(industryOrSector || "General & Diversified"));
  for (const sector of CANONICAL_SECTORS) {
    const labels = [sector.name, ...sector.aliases].map(normalizeSectorText);
    if (labels.some(label => normalizedValue === label || normalizedValue.includes(label) || label.includes(normalizedValue))) {
      return sector.name;
    }
  }

  let bestSector = "Capital Goods";
  let bestScore = 0;
  const valueTokens = new Set(normalizedValue.split(" ").filter(Boolean));
  for (const sector of CANONICAL_SECTORS) {
    const labels = [sector.name, ...sector.aliases].map(normalizeSectorText);
    const score = labels.reduce((total, label) => {
      const labelTokens = label.split(" ").filter(Boolean);
      return total + labelTokens.filter(token => valueTokens.has(token)).length;
    }, 0);
    if (score > bestScore) {
      bestScore = score;
      bestSector = sector.name;
    }
  }
  return bestSector;
}

// Sector-by-Ticker smart classifier
function getSectorByTicker(ticker: string): string {
  const t = ticker.trim().toUpperCase();
  const representativeSector = getRepresentativeSectorByTicker(t);
  if (representativeSector) return representativeSector;
  if (STOCK_NAMES[t]) return getCanonicalSectorByName(STOCK_NAMES[t].sector);
  const match = SEARCHABLE_STOCKS.find(s => s.ticker === t);
  if (match) return getCanonicalSectorByName(match.sector);

  if (t.includes("CHEM")) return "Capital Goods";
  if (t.includes("BANK") || t.includes("BNK") || t.includes("FIN") || t.includes("MUTHOOT") || t.includes("INSUR") || t.includes("RECLTD") || t.includes("PFC") || t.includes("FINANCE")) return "Banking & Finance";
  if (t.includes("STEEL") || t.includes("COPPER") || t.includes("ALUM") || t.includes("SAIL") || t.includes("HINDALCO") || t.includes("JSW") || t.includes("METAL")) return "Metals & Mining";
  if (t.includes("POWER") || t.includes("ENERGY") || t.includes("RENEW") || t.includes("SUZLON") || t.includes("NHPC") || t.includes("SJVN") || t.includes("COAL") || t.includes("OIL") || t.includes("ONGC") || t.includes("GAS") || t.includes("BPCL") || t.includes("IOC") || t.includes("IREDA") || t.includes("RENEWABLE")) return "Energy & Power";
  if (t.includes("INFRA") || t.includes("BUILD") || t.includes("NBCC") || t.includes("CONSTR") || t.includes("DLF") || t.includes("OBEROI") || t.includes("REALTY") || t.includes("RESTAURANT") || t.includes("HOTEL")) return "Realty & Infrastructure";
  if (t.includes("PHARMA") || t.includes("BIOCON") || t.includes("REDDY") || t.includes("CIPLA") || t.includes("LAB") || t.includes("HEALTH") || t.includes("MED")) return "Healthcare & Pharma";
  if (t.includes("TECH") || t.includes("TCS") || t.includes("WIPRO") || t.includes("INFY") || t.includes("SOFT") || t.includes("TELE") || t.includes("COMM") || t.includes("SYSTEM") || t.includes("COFORGE") || t.includes("LTIM")) return "IT & Technology";
  if (t.includes("MOTOR") || t.includes("AUTO") || t.includes("LEY") || t.includes("TYRE")) return "Auto & EV";
  if (t.includes("RVNL") || t.includes("IRFC") || t.includes("IRCON") || t.includes("RAIL") || t.includes("RITES")) return "Realty & Infrastructure";
  if (t.includes("BEL") || t.includes("HAL") || t.includes("DEFENCE") || t.includes("DEFENSE") || t.includes("SHIP") || t.includes("COCHIN")) return "Defense & Aerospace";
  if (t.includes("CONSUM") || t.includes("FOOD") || t.includes("ITC") || t.includes("AMUL") || t.includes("RETAIL") || t.includes("MCDOWELL") || t.includes("ZOMATO") || t.includes("NYKAA") || t.includes("APPR") || t.includes("HALDER")) return "FMCG & Consumer";
  
  return "Capital Goods";
}

function normalizeReadableSector(industryOrSector?: string | null): string {
  return getCanonicalSectorByName(industryOrSector);
  const value = String(industryOrSector || "").trim();
  if (!value) return "General & Diversified";
  const normalizedValue = value.replace(/[—–]/g, "-");
  const sectorMap: Record<string, string> = {
    "Software—Application": "Technology",
    "Software-Application": "Technology",
    "Banks—Regional": "Banking",
    "Banks-Regional": "Banking",
    "Aerospace & Defense": "Defense & Aerospace",
    "Specialty Chemicals": "Chemicals",
    "Discount Stores": "Consumer Retail",
    "Electric Utilities": "Power & Energy"
  };
  return sectorMap[value] || sectorMap[normalizedValue] || value;
}

function isWithinThirtyMinutesOfMarketClose() {
  const now = new Date();
  const istMinutes = ((now.getUTCHours() * 60 + now.getUTCMinutes()) + 330) % 1440;
  const marketClose = 15 * 60 + 30;
  return istMinutes >= marketClose - 30 && istMinutes <= marketClose;
}

function getMarketOpenMinutes() {
  const now = new Date();
  const istMinutes = ((now.getUTCHours() * 60 + now.getUTCMinutes()) + 330) % 1440;
  return istMinutes - (9 * 60 + 15);
}

function getMarketSession(now = new Date()) {
  const istMs = now.getTime() + 330 * 60 * 1000;
  const istDate = new Date(istMs);
  const day = istDate.getUTCDay();
  const minutes = istDate.getUTCHours() * 60 + istDate.getUTCMinutes();
  const marketOpen = 9 * 60 + 15;
  const marketClose = 15 * 60 + 30;
  const isTradingDay = day >= 1 && day <= 5;
  const isOpen = isTradingDay && minutes >= marketOpen && minutes <= marketClose;
  const isPreOpen = isTradingDay && minutes < marketOpen;
  const isAfterClose = isTradingDay && minutes > marketClose;
  const phase = isOpen ? "OPEN" : isPreOpen ? "PRE_OPEN" : isAfterClose ? "AFTER_CLOSE" : "CLOSED";

  return {
    isOpen,
    isTradingDay,
    isPreOpen,
    isAfterClose,
    phase,
    statusLabel: isOpen ? "Market Open" : "Market Closed",
    shouldAutoRefresh: isOpen,
    freezeScanner: !isOpen,
    checkedAt: now.toISOString(),
    timezone: "Asia/Kolkata",
    reason: isOpen
      ? "NSE regular session is active."
      : isPreOpen
        ? "NSE regular session has not opened yet."
        : isAfterClose
          ? "NSE regular session is closed; latest validated snapshot is frozen."
          : "NSE regular session is closed for the weekend."
  };
}

const getMinRvol = (baseRvol: number): number => {
  try {
    const minsOpen = getMarketOpenMinutes();
    if (minsOpen < 0) return baseRvol * 0.10;
    if (minsOpen < 30) return baseRvol * 0.25;
    if (minsOpen < 60) return baseRvol * 0.50;
    if (minsOpen < 90) return baseRvol * 0.75;
    return baseRvol;
  } catch {
    return baseRvol * 0.50;
  }
};

function buildLiveScannerTables(stocks: any[]) {
  const pct = (value: number) => parseFloat(Math.max(0, Math.min(100, value)).toFixed(1));
  const num = (...values: any[]) => {
    for (const value of values) {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return 0;
  };
  const signedNum = (...values: any[]) => {
    for (const value of values) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
  };
  const uniqueBySymbol = (rows: any[], limit: number) => {
    const seen = new Set<string>();
    const result: any[] = [];
    for (const row of rows) {
      const symbol = getSymbol(row);
      if (!symbol || seen.has(symbol)) continue;
      seen.add(symbol);
      result.push(row);
      if (result.length >= limit) break;
    }
    return result;
  };
  const breakoutPosition = (stock: any) => {
    const high20 = num(stock.high20Day, stock.prev20DH, stock.fiftyTwoWeekHigh, stock.currentPrice);
    const low20 = num(stock.low20Day, stock.currentPrice * 0.95);
    const range = high20 - low20;
    return range > 0 ? pct(((num(stock.close, stock.currentPrice) - low20) / range) * 100) : 0;
  };
  const getSymbol = (stock: any) => stock.symbol || stock.ticker;
  const decorateTab = (
    rows: any[],
    label: string,
    signal: (stock: any) => { signalBar: number; signalBarLabel: string },
    primarySymbols = new Set<string>()
  ) => rows.map(stock => ({
    ...stock,
    scannerLabel: label,
    multiTab: primarySymbols.has(getSymbol(stock)),
    ...signal(stock)
  }));
  const nearClose = isWithinThirtyMinutesOfMarketClose();
  const withIntradayConfirmations = (stock: any) => {
    const adx = Number(stock.adx?.adx ?? stock.adx ?? 0);
    const rsi = Number(stock.rsi ?? 50);
    const vwap = Number(stock.vwap ?? 0);
    const close = Number(stock.close ?? stock.currentPrice ?? 0);
    const adxTrending = adx >= 20;
    const rsiMomentum = rsi >= 45 && rsi <= 72;
    const vwapConfirmed = vwap > 0 && close > vwap;
    const reasons = Array.isArray(stock.greenSignalReasons) ? [...stock.greenSignalReasons] : [];

    reasons.push(adxTrending ? `PASS: ADX ${adx.toFixed(0)} - strong trend` : `FAIL: ADX ${adx.toFixed(0)} - choppy, avoid`);
    if (rsiMomentum) {
      reasons.push(`PASS: RSI ${rsi.toFixed(0)} - momentum zone`);
    } else if (rsi > 72) {
      reasons.push(`FAIL: RSI ${rsi.toFixed(0)} - overbought`);
    } else {
      reasons.push(`FAIL: RSI ${rsi.toFixed(0)} - below momentum zone`);
    }
    reasons.push(vwapConfirmed ? "PASS: Price above VWAP - institutional zone" : "FAIL: Price below VWAP - weak setup");

    return {
      ...stock,
      greenSignalReasons: reasons,
      intradayAdxTrending: adxTrending,
      intradayRsiMomentum: rsiMomentum,
      intradayVwapConfirmed: vwapConfirmed
    };
  };
  const withIntradayBreakoutBoost = (stock: any) => {
    const breakoutConfirmed =
      Number.isFinite(stock.high5Day) &&
      Number.isFinite(stock.high120Day) &&
      Number.isFinite(stock.smaVolume5) &&
      stock.high120Day > 0 &&
      stock.high5Day > stock.high120Day * 1.05 &&
      (stock.volume || 0) > stock.smaVolume5 &&
      (stock.changePercent || 0) > 0;

    if (!breakoutConfirmed) return stock;
    const reasons = Array.isArray(stock.greenSignalReasons) ? stock.greenSignalReasons : [];
    const breakoutReason = "PASS: Short-term breakout: 5D high broke 120D resistance";
    return {
      ...stock,
      finalScore: Math.min(100, (stock.finalScore ?? 0) + 10),
      greenSignalReasons: reasons.includes(breakoutReason) ? reasons : [...reasons, breakoutReason],
      signalBarLabel: "BREAKOUT CONFIRMED"
    };
  };
  const allScored = stocks
    .map(withIntradayConfirmations)
    .map(withIntradayBreakoutBoost);
  const intradayFilter = (stock: any) => {
    const close = num(stock.close, stock.currentPrice);
    const ema20 = num(stock.ema20, stock.sma20, close);
    return !nearClose &&
      num(stock.rvol, stock.volumeRatio) >= getMinRvol(2.0) &&
      signedNum(stock.dayChange, stock.changePercent) >= 0.5 &&
      close >= ema20 * 0.995;
  };
  const swingFilter = (stock: any) => {
    const close = num(stock.close, stock.currentPrice);
    const ema50 = num(stock.ema50, stock.ema20, stock.sma20, close);
    return num(stock.rvol, stock.volumeRatio) >= getMinRvol(1.2) &&
      signedNum(stock.dayChange, stock.changePercent) >= 0.2 &&
      close >= ema50 * 0.99 &&
      num(stock.expectedSwingGain, stock.swing5d, stock.breakoutProbability) >= 5 &&
      num(stock.deliveryPercentage, stock.delivery) >= 25;
  };
  const lowVolFilter = (stock: any) => {
    const close = num(stock.close, stock.currentPrice);
    const ema50 = num(stock.ema50, stock.ema20, stock.sma20, close);
    const dayChange = signedNum(stock.dayChange, stock.changePercent);
    const atrPct = num(stock.atrPercent, stock.atrPct, 99);
    return atrPct <= 4.0 &&
      num(stock.deliveryPercentage, stock.delivery) >= 25 &&
      dayChange >= -0.5 &&
      dayChange <= 5.0 &&
      close >= ema50 * 0.98;
  };
  const intraday = allScored
    .filter(intradayFilter)
    .sort((a, b) => ((b.finalScore ?? 0) - (a.finalScore ?? 0)) || ((b.volumeRatio ?? 0) - (a.volumeRatio ?? 0)))
    .slice(0, 10);
  const intradaySymbols = new Set(intraday.map(getSymbol));
  const weeklyAll = allScored
    .filter(swingFilter)
    .sort((a, b) => (b.expectedSwingGain || 0) - (a.expectedSwingGain || 0));
  const weekly = uniqueBySymbol(weeklyAll, 15);
  const weeklySymbols = new Set(weekly.map(getSymbol));
  const lowVolAll = allScored
    .filter(lowVolFilter)
    .sort((a, b) => (b.deliveryPercentage || 0) - (a.deliveryPercentage || 0));
  const lowVolUnique = lowVolAll.filter(stock => !intradaySymbols.has(getSymbol(stock)) && !weeklySymbols.has(getSymbol(stock))).slice(0, 10);
  const lowVolatility = lowVolUnique.length >= 3
    ? lowVolUnique
    : uniqueBySymbol(lowVolAll, 10);
  const withEmergingBreakoutGate = (stock: any) => {
    const close = num(stock.close, stock.currentPrice);
    const high200Day = num(stock.high200Day, stock.fiftyTwoWeekHigh, stock.high52Week, close);
    const rvol = num(stock.rvol, stock.volumeRatio);
    const tier = String(stock.tier || stock.qualificationTier || "").replace(/^Tier\s+/i, "");
    const near200DayHigh = high200Day > 0 && close >= high200Day * 0.92;
    const minPrice = close >= 50;
    const rvolQualified = rvol >= getMinRvol(1.0);
    const tierQualified = !tier || ["A", "B", "C"].includes(tier);
    const potentialBreakout =
      near200DayHigh &&
      minPrice &&
      rvolQualified &&
      tierQualified;
    const reasons = Array.isArray(stock.greenSignalReasons) ? [...stock.greenSignalReasons] : [];

    if (near200DayHigh) reasons.push("PASS: Within 8% of 200-day resistance");
    else reasons.push("FAIL: Not near 200-day high yet");
    if (rvolQualified) reasons.push(`PASS: RVOL confirmed: ${rvol.toFixed(2)}x today`);

    return {
      ...stock,
      greenSignalReasons: reasons,
      potentialBreakout,
      emergingBreakoutReadiness: high200Day > 0 ? close / high200Day : 0
    };
  };
  const emergingFilter = (stock: any) => withEmergingBreakoutGate(stock).potentialBreakout === true;
  const emergingAll = allScored
    .map(withEmergingBreakoutGate)
    .filter(stock => stock.potentialBreakout === true)
    .sort((a, b) => (b.emergingBreakoutReadiness || 0) - (a.emergingBreakoutReadiness || 0));
  const emergingUnique = emergingAll.filter(stock => !intradaySymbols.has(getSymbol(stock)) && !weeklySymbols.has(getSymbol(stock))).slice(0, 10);
  const emerging = emergingUnique.length > 0
    ? emergingUnique
    : uniqueBySymbol(emergingAll, 10);
  const primarySymbols = new Set([...intradaySymbols, ...weeklySymbols]);
  const finalIntraday = uniqueBySymbol(intraday, 10);

  return {
    intradayMomentum: decorateTab(finalIntraday, "INTRADAY", stock => ({
      signalBar: pct((num(stock.rvol, stock.volumeRatio) / 5) * 100),
      signalBarLabel: stock.signalBarLabel || "RVOL STRENGTH"
    })),
    weeklySwing: decorateTab(weekly, "SWING", stock => ({
      signalBar: pct(num(stock.expectedSwingGain, stock.swing5d, stock.breakoutProbability) * 3),
      signalBarLabel: "SWING POTENTIAL"
    })),
    lowVolatilityMomentum: decorateTab(lowVolatility, "LOW-VOL", stock => ({
      signalBar: pct(num(stock.deliveryPercentage, stock.delivery)),
      signalBarLabel: "DELIVERY %"
    }), primarySymbols),
    emergingBreakouts: decorateTab(emerging, "BREAKOUT", stock => ({
      signalBar: breakoutPosition(stock),
      signalBarLabel: "BREAKOUT POSITION"
    }), primarySymbols),
    institutionalAccumulation: stocks
      .filter(stock => stock.institutionalAccumulationActive || stock.accumRating === "Strong Accumulation")
      .sort((a, b) => (b.institutionalParticipation || 0) - (a.institutionalParticipation || 0))
      .slice(0, 3)
      .map(stock => ({ ...stock, scannerLabel: "INSTITUTIONAL" })),
    nearQualification: stocks
      .filter(stock => stock.qualificationTier === "Tier C")
      .sort((a, b) => (b.finalScore ?? 0) - (a.finalScore ?? 0))
      .slice(0, 10)
      .map(stock => ({ ...stock, scannerLabel: "NEAR" }))
  };
}

function scoreIntraday(c: any): number {
  return Math.round(
    c.volumeExpansionScore * 0.45 +
    c.relativeStrengthScore * 0.35 +
    c.highProximityScore * 0.15 +
    c.liquidityScore * 0.05
  );
}

function scoreWeeklySwing(c: any): number {
  return Math.round(
    c.relativeStrengthScore * 0.45 +
    c.highProximityScore * 0.30 +
    c.liquidityScore * 0.15 +
    c.volumeExpansionScore * 0.10
  );
}

function scoreLowVolatility(c: any): number {
  if (scoreIntraday(c) >= 65) return 0;
  if (c.volumeRatio > 2.5) return 0;
  if (c.changePercent > 5) return 0;
  return Math.round(
    c.relativeStrengthScore * 0.50 +
    c.highProximityScore * 0.30 +
    c.liquidityScore * 0.20
  );
}

function scoreNearQualification(c: any): number {
  const base = scoreIntraday(c);
  return base >= 55 && base <= 64 ? base : 0;
}

function scoreEmergingBreakout(c: any): number {
  if (c.distanceFrom52WeekHighPct < 0.5) return 0;
  if (c.distanceFrom52WeekHighPct > 15) return 0;
  if (c.volumeRatio < 1.0) return 0;
  return Math.round(
    c.highProximityScore * 0.40 +
    c.volumeExpansionScore * 0.35 +
    c.relativeStrengthScore * 0.25
  );
}

function scoreInstitutional(c: any): number {
  if (scoreIntraday(c) >= 65) return 0;
  if (c.volumeRatio > 3.0) return 0;
  if (c.currentPrice < 50) return 0;
  if (c.marketCap !== undefined && c.marketCap < 500) return 0;
  return Math.round(
    c.liquidityScore * 0.45 +
    c.relativeStrengthScore * 0.30 +
    c.highProximityScore * 0.15 +
    c.volumeExpansionScore * 0.10
  );
}

function buildStageOneTables(allCandidates: any[]) {
  const withTableScore = (scoreFn: (candidate: any) => number) =>
    allCandidates
      .map(candidate => ({ ...candidate, tableScore: scoreFn(candidate) }))
      .filter(candidate => candidate.tableScore > 0)
      .sort((a, b) => b.tableScore - a.tableScore);

  const usedTickers = new Set<string>();
  const pickUnique = (scored: any[], limit: number) => {
    const result: any[] = [];
    for (const candidate of scored) {
      if (usedTickers.has(candidate.ticker)) continue;
      usedTickers.add(candidate.ticker);
      result.push(candidate);
      if (result.length >= limit) break;
    }
    return result;
  };

  const lowVolScored = withTableScore(scoreLowVolatility);
  const institutionalScored = withTableScore(scoreInstitutional);
  const emergingScored = withTableScore(scoreEmergingBreakout);
  const nearScored = withTableScore(scoreNearQualification);
  const intradayScored = withTableScore(scoreIntraday).slice(0, 20);
  const weeklyScored = withTableScore(scoreWeeklySwing).slice(0, 20);

  return {
    lowVolatilityMomentum: pickUnique(lowVolScored, 5),
    institutionalAccumulation: pickUnique(institutionalScored, 3),
    emergingBreakouts: pickUnique(emergingScored, 3),
    nearQualification: pickUnique(nearScored, 10),
    intradayMomentum: pickUnique(intradayScored, 10),
    weeklySwing: pickUnique(weeklyScored, 10)
  };
}

type ScannerPredictionCategory =
  | "Top 10 Intraday"
  | "Emerging Momentum"
  | "Fresh Breakouts"
  | "Weekly Swing"
  | "Low Volatility High Momentum"
  | "Institutional Accumulation";

const SCANNER_CATEGORY_WINDOWS: Record<ScannerPredictionCategory, number> = {
  "Top 10 Intraday": 1,
  "Emerging Momentum": 5,
  "Fresh Breakouts": 3,
  "Weekly Swing": 10,
  "Low Volatility High Momentum": 10,
  "Institutional Accumulation": 5
};

function normalizePredictionPart(value: string) {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function scannerPredictionId(modelVersion: string, scanDate: string, category: string, symbol: string) {
  return `scannerPrediction#${normalizePredictionPart(modelVersion)}#${scanDate}#${normalizePredictionPart(category)}#${normalizePredictionPart(symbol)}`;
}

function finiteNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const numeric = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return undefined;
}

function toPredictionItem(
  stock: any,
  category: ScannerPredictionCategory,
  rank: number,
  scanDate: string,
  scanTimestamp: string,
  marketRegime: any
): ScannerPredictionItem | null {
  const symbol = normalizePredictionPart(String(stock.ticker || stock.symbol || ""));
  const entryPrice = finiteNumber(stock.entryPrice, stock.suggestedBuyPrice, stock.currentPrice, stock.price, stock.close);
  if (!symbol || !entryPrice) return null;

  const setupQualityScore = finiteNumber(stock.setupQualityScore, stock.confidenceScore);
  const technicalSetupGrade = finiteNumber(stock.greenSignalScore) ?? stock.greenSignalLevel;
  const rawScoreSnapshot = {
    volumeRatio: stock.volumeRatio ?? stock.rvol,
    rsi: stock.rsi,
    adx: stock.adx?.adx ?? stock.adx,
    clv: stock.clv,
    deliveryPercentage: stock.deliveryPercentage,
    atrPercent: stock.atrPercent,
    qualificationTier: stock.qualificationTier,
    entryQuality: stock.entryQuality,
    breakoutType: stock.breakoutType
  };

  return {
    predictionId: scannerPredictionId(SCANNER_MODEL_VERSION, scanDate, category, symbol),
    symbol,
    stockName: stock.name || stock.company,
    category,
    scanDate,
    scanTimestamp,
    rank,
    entryPrice,
    entryPriceSource: stock.entryPrice ? "scanner_entry" : stock.suggestedBuyPrice ? "suggested_buy" : "scanner_price",
    stopLoss: finiteNumber(stock.stopLoss),
    target1: finiteNumber(stock.targetPrice, stock.t1),
    target2: finiteNumber(stock.target2, stock.t2),
    setupProbabilityScore: finiteNumber(stock.setupProbabilityScore, stock.breakoutProbability),
    setupQualityScore,
    technicalSetupGrade,
    momentumScore: finiteNumber(stock.momentumScore),
    finalScore: finiteNumber(stock.finalScore),
    scoreInputs: {
      finalScore: stock.finalScore,
      momentumScore: stock.momentumScore,
      setupQualityScore,
      setupProbabilityScore: stock.setupProbabilityScore ?? stock.breakoutProbability
    },
    rawScoreSnapshot,
    greenSignalReasons: Array.isArray(stock.greenSignalReasons) ? stock.greenSignalReasons.slice(0, 12) : undefined,
    technicalSetupReasons: Array.isArray(stock.greenSignalReasons) ? stock.greenSignalReasons.slice(0, 12) : undefined,
    marketRegime: marketRegime?.regimeLabel || marketRegime?.regime || marketRegime?.status,
    sector: stock.sector,
    sectorStrength: finiteNumber(stock.sectorStrength, stock.sectorStrengthScore),
    modelVersion: SCANNER_MODEL_VERSION,
    status: "OPEN",
    evaluationWindowDays: SCANNER_CATEGORY_WINDOWS[category],
    hitTarget1: false,
    hitTarget2: false,
    hitStopLoss: false,
    createdAt: scanTimestamp,
    updatedAt: scanTimestamp
  };
}

function collectScannerPredictions(scannerResponse: any): ScannerPredictionItem[] {
  const scanTimestamp = scannerResponse.timestamp || new Date().toISOString();
  const scanDate = new Date(scanTimestamp).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const buckets: Array<{ category: ScannerPredictionCategory; rows: any[] }> = [
    { category: "Top 10 Intraday", rows: scannerResponse.tables?.intradayMomentum || [] },
    { category: "Emerging Momentum", rows: scannerResponse.tables?.emergingBreakouts || [] },
    { category: "Fresh Breakouts", rows: scannerResponse.freshBreakouts || [] },
    { category: "Weekly Swing", rows: scannerResponse.tables?.weeklySwing || [] },
    { category: "Low Volatility High Momentum", rows: scannerResponse.tables?.lowVolatilityMomentum || [] },
    { category: "Institutional Accumulation", rows: scannerResponse.tables?.institutionalAccumulation || scannerResponse.institutionalAccumulation || [] }
  ];
  const bestById = new Map<string, ScannerPredictionItem>();

  for (const bucket of buckets) {
    bucket.rows.forEach((stock, index) => {
      const item = toPredictionItem(stock, bucket.category, index + 1, scanDate, scanTimestamp, scannerResponse.marketRegime);
      if (!item) return;
      const existing = bestById.get(item.predictionId);
      if (!existing || (item.finalScore || item.momentumScore || 0) > (existing.finalScore || existing.momentumScore || 0)) {
        bestById.set(item.predictionId, item);
      }
    });
  }

  return [...bestById.values()];
}

async function persistScannerPredictions(scannerResponse: any) {
  const predictions = collectScannerPredictions(scannerResponse);
  if (predictions.length === 0) return { saved: 0 };
  const saved = await batchPutScannerPredictions(predictions);
  return { saved };
}

function tradingDaysBetween(startIso: string, end = new Date()) {
  const start = new Date(startIso);
  let days = 0;
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  const final = new Date(end);
  final.setHours(0, 0, 0, 0);
  while (cursor < final) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) days++;
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

function inferPredictionGoal(prediction: ScannerPredictionItem, candle: any, entry: number) {
  if (prediction.category === "Top 10 Intraday") return candle.high >= (prediction.target1 || entry * 1.02) || candle.high >= entry * 1.02;
  if (prediction.category === "Emerging Momentum") return candle.high >= entry * 1.05;
  if (prediction.category === "Fresh Breakouts") return candle.high >= entry * 1.03;
  if (prediction.category === "Weekly Swing") return candle.high >= (prediction.target1 || entry * 1.05) || candle.high >= entry * 1.05;
  if (prediction.category === "Low Volatility High Momentum") return candle.close > entry;
  if (prediction.category === "Institutional Accumulation") return candle.close > entry;
  return false;
}

async function evaluateOneScannerPrediction(prediction: ScannerPredictionItem) {
  const now = new Date();
  const daysSincePrediction = tradingDaysBetween(prediction.scanTimestamp, now);
  try {
    const history = await fetchLiveChart(prediction.symbol, { ...getYahooChartOptions("3M"), minPoints: 5, cacheScope: "3M" });
    const startTime = new Date(prediction.scanTimestamp).getTime();
    const windowEnd = new Date(prediction.scanTimestamp);
    windowEnd.setDate(windowEnd.getDate() + prediction.evaluationWindowDays + 4);
    const candles = history.filter(candle => {
      const time = new Date(candle.date).getTime();
      return time >= startTime && time <= windowEnd.getTime();
    });

    if (candles.length === 0) {
      await updateScannerPredictionOutcome(prediction.predictionId, {
        daysSincePrediction,
        lastEvaluatedAt: now.toISOString(),
        lastEvaluationError: "No OHLCV candles available after prediction timestamp"
      });
      return { updated: 1, status: prediction.status };
    }

    const entry = prediction.entryPrice;
    const highs = candles.map(candle => candle.high);
    const lows = candles.map(candle => candle.low);
    const closes = candles.map(candle => candle.close);
    const maxHigh = Math.max(...highs);
    const minLow = Math.min(...lows);
    const lastClose = closes[closes.length - 1];
    const maxFavourableExcursionPct = ((maxHigh - entry) / entry) * 100;
    const maxAdverseExcursionPct = ((minLow - entry) / entry) * 100;
    const currentReturnPct = ((lastClose - entry) / entry) * 100;
    const target1 = prediction.target1 || entry * 1.05;
    const target2 = prediction.target2 || entry * 1.08;
    const hitTarget1 = candles.some(candle => candle.high >= target1) || candles.some(candle => inferPredictionGoal(prediction, candle, entry));
    const hitTarget2 = candles.some(candle => candle.high >= target2);
    const hitStopLoss = prediction.stopLoss ? candles.some(candle => candle.low <= Number(prediction.stopLoss)) : false;
    const firstTarget = candles.find(candle => candle.high >= target1 || inferPredictionGoal(prediction, candle, entry));
    const firstStop = prediction.stopLoss ? candles.find(candle => candle.low <= Number(prediction.stopLoss)) : undefined;
    const windowComplete = daysSincePrediction >= prediction.evaluationWindowDays;
    let status: ScannerPredictionStatus = prediction.status;
    let evaluationNote = prediction.evaluationNote;

    if (hitTarget1 && hitStopLoss && firstTarget?.date === firstStop?.date) {
      evaluationNote = "Target and stop both occurred inside the same daily candle; intraday ordering is unknown.";
    }
    if (hitTarget1) status = "GOAL_ACHIEVED";
    else if (hitStopLoss) status = "STOP_HIT";
    else if (windowComplete) status = "EXPIRED";
    else status = "OPEN";

    await updateScannerPredictionOutcome(prediction.predictionId, {
      status,
      currentReturnPct: Number(currentReturnPct.toFixed(2)),
      maxFavourableExcursionPct: Number(maxFavourableExcursionPct.toFixed(2)),
      maxAdverseExcursionPct: Number(maxAdverseExcursionPct.toFixed(2)),
      hitTarget1,
      hitTarget2,
      hitStopLoss,
      daysSincePrediction,
      firstTargetHitAt: firstTarget?.date,
      stopHitAt: firstStop?.date,
      evaluationNote,
      lastEvaluatedAt: now.toISOString(),
      lastEvaluationError: undefined
    });
    return { updated: 1, status };
  } catch (error) {
    await updateScannerPredictionOutcome(prediction.predictionId, {
      daysSincePrediction,
      lastEvaluatedAt: now.toISOString(),
      lastEvaluationError: error instanceof Error ? error.message : String(error)
    });
    return { updated: 1, status: "OPEN" as ScannerPredictionStatus };
  }
}

async function evaluateOpenScannerPredictions() {
  const open = await listScannerPredictions("OPEN", 250);
  const results = await mapWithConcurrency(open, 3, evaluateOneScannerPrediction);
  return {
    evaluated: open.length,
    updated: results.reduce((sum, item) => sum + (item.updated || 0), 0),
    goalAchieved: results.filter(item => item.status === "GOAL_ACHIEVED").length,
    stopHit: results.filter(item => item.status === "STOP_HIT").length,
    expired: results.filter(item => item.status === "EXPIRED").length,
    stillOpen: results.filter(item => item.status === "OPEN").length
  };
}

function summarizeScannerPerformance(predictions: ScannerPredictionItem[]) {
  const summarize = (rows: ScannerPredictionItem[]) => {
    const completed = rows.filter(row => row.status !== "OPEN");
    const goalAchieved = rows.filter(row => row.status === "GOAL_ACHIEVED");
    const stopHit = rows.filter(row => row.status === "STOP_HIT");
    const expired = rows.filter(row => row.status === "EXPIRED");
    const avg = (values: Array<number | undefined>) => {
      const valid = values.filter((value): value is number => Number.isFinite(value));
      return valid.length ? Number((valid.reduce((sum, value) => sum + value, 0) / valid.length).toFixed(2)) : null;
    };
    return {
      totalPredictions: rows.length,
      openPredictions: rows.length - completed.length,
      completedPredictions: completed.length,
      goalAchieved: goalAchieved.length,
      stopHit: stopHit.length,
      expired: expired.length,
      observedHitRate: completed.length > 0 ? Number(((goalAchieved.length / completed.length) * 100).toFixed(1)) : null,
      averageReturnPct: avg(completed.map(row => row.currentReturnPct)),
      averageMFEPct: avg(completed.map(row => row.maxFavourableExcursionPct)),
      averageMAEPct: avg(completed.map(row => row.maxAdverseExcursionPct)),
      averageDaysToTarget: avg(goalAchieved.map(row => row.daysSincePrediction)),
      bestWinners: [...rows].sort((a, b) => (b.currentReturnPct ?? -999) - (a.currentReturnPct ?? -999)).slice(0, 5),
      worstFailures: [...rows].sort((a, b) => (a.currentReturnPct ?? 999) - (b.currentReturnPct ?? 999)).slice(0, 5),
      sampleSize: completed.length
    };
  };

  const categories = [...new Set(predictions.map(row => row.category))].sort();
  return {
    overall: summarize(predictions),
    byCategory: categories.map(category => ({ category, ...summarize(predictions.filter(row => row.category === category)) }))
  };
}

// 2.5. GET /api/momentum-stocks
// Evaluates and filters NSE/BSE stocks under INR 1000 to identify high-momentum breakouts
app.get("/api/momentum-stocks", async (req, res) => {
  let completeScan: ((value: any) => void) | null = null;
  let failScan: ((reason?: any) => void) | null = null;
  try {
    if (scannerInFlight) {
      runtimeMetrics.scansShared++;
      try {
        const shared = await scannerInFlight;
        res.json({
          ...shared,
          cacheState: {
            ...(shared.cacheState || {}),
            servedFromInFlight: true,
            servedAt: new Date().toISOString()
          },
          runtimeHealth: getRuntimeHealth()
        });
      } catch (error) {
        res.status(503).json({
          error: "Scanner refresh in progress failed. Retry after the next refresh window.",
          detail: (error as Error).message,
          runtimeHealth: getRuntimeHealth()
        });
      }
      return;
    }

    const BASE_TICKERS = [
      // Nifty 50 core
      "RELIANCE", "TCS", "INFY", "HDFCBANK", "ICICIBANK", "BHARTIARTL", "SBIN", "LICI", "ITC", "HINDUNILVR",
      "LT", "AXISBANK", "ADANIENT", "ADANIPORTS", "BAJFINANCE", "ASIANPAINT", "TITAN", "MARUTI", "COALINDIA", "NTPC",
      "SUNPHARMA", "POWERGRID", "TATAMOTORS", "JSWSTEEL", "TATASTEEL", "ULTRACEMCO", "KOTAKBANK", "NESTLEIND", "GRASIM", "M&M",
      "ONGC", "TECHM", "HINDALCO", "WIPRO", "HEROMOTOCO", "BAJAJ-AUTO", "APOLLOHOSP", "BPCL", "IOC",
      "CIPLA", "DIVISLAB", "DRREDDY", "EICHERMOT", "INDUSINDBK", "SBILIFE", "BRITANNIA", "SHRIRAMFIN", "TATACONSUM", "JSWENERGY",
      // Midcap / Smallcap / F&O Leaders
      "HAL", "BEL", "DLF", "BHEL", "CANBK", "PNB", "JINDALSTEL", "IRFC", "RVNL", "IRCON", 
      "CONCOR", "FACT", "HUDCO", "PATANJALI", "POLYCAB", "BOSCHLTD", "TRENT", "SIEMENS", "ABB", "CHOLAFIN", 
      "MRF", "SHREECEM", "MCDOWELL-N", "INDHOTEL", "PERSISTENT", "COFORGE", "LTIM", "MPHASIS", "HINDCOPPER", "NATIONALUM", 
      "SAIL", "STLTECH", "NBCC", "NHPC", "SJVN", "SUZLON", "GMRINFRA", "ZOMATO", "ASHOKLEY", "TATAPOWER",
      "INFIBEAM", "IREDA", "COCHINSHIP", "JWL", "MRPL", "IFCI", "LXCHEM", "GOCOLORS", "ONYX", "RBMINFRA", 
      "DELTACORP", "HALDER", "APRAMEYA", "SHAH", "MEDIORG", "IPSL", "STRIDERS", "GTECJAINX", "DECCAN", 
      "AKSHARCHEM", "EMKAYSHARE", "JSLL", "DELPHIFX", "SOTL", "SERVOTECH", "RFBL", "THACKER", "RCDL", "EXIDEIND",
      "GLENMARK", "LUPIN", "AUROPHARMA", "STAR", "BANDHANBNK", "IDFCFIRSTB", "IDFC", "MANAPPURAM", "MUTHOOTFIN", "SRF",
      "ASTRAL", "VOLTAS", "HAVELLS", "TATACOMM", "DIXON", "ESCORTS", "IDEA", "ZEEL", "NMDC", "GRAPHITE", 
      "HEG", "AMBUJACEM", "ACC", "DEEPAKNTR", "BALRAMCHIN", "GNFC", "GSFC", "COROMANDEL", "CHAMBLFERT", "TATACHEM",
      "AARTIIND", "ABFRL", "ADANIPOWER", "ALKEM", "ALOKTEXT", "AMARAJABAT", "APOLLOTYRE", "APOLLOHOSP", "BALKRISIND", "BATAINDIA",
      "BERGERPAINT", "BHARATFORG", "BIOCON", "BSOFT", "CANFINHOME", "CESC", "CITYUNIONB", "CROMPTON",
      "CUB", "CUMMINSIND", "DABUR", "FORTIS", "GAIL", "GODREJCP", "GODREJPROP", "GRANULES", "GUJGASLTD", "HCOPPER", 
      "HINDPETRO", "IBULHSGFIN", "INDIACEM", "INDIAMART", "INDIGO", "INDUSTOWER", "IPCALAB", "IRCTC", "JKCEMENT", 
      "JUBLFOOD", "KAYNES", "KEC", "KEI", "KFINTECH", "KPITTECH", "LALPATHLAB", "LICHSGFIN", "LTTS", "M&MFIN", 
      "MARICO", "MAXHEALTH", "MCX", "METROPOLIS", "MFSL", "MGL", "MIDHANI", "MOTHERSON", "NAVINFLUOR", "NELCO",
      "OBEROIRLTY", "OFSS", "OIL", "OLECTRA", "PAGEIND", "PEL", "PETRONET", "PIDILITIND", "PIIND", "POONAWALLA", 
      "PVRINOX", "RAMCOSYSTEM", "SANOFI", "SBICARD", "SOBHA", "SOLARINDS", "SONACOMS", "SPLPETRO", "SUDARSCHEM", 
      "SUVENPHAR", "SYNGENE", "TATAELXSI", "TIMKEN", "TORNTPHARM", "TORNTPOWER", "TRIDENT", "TRITURBINE", 
      "TVSMOTOR", "UBL", "UNIONBANK", "UPL", "VAIBHAVGBL", "VDL", "VESUVIUS", "VGUARD", "VIPIND", "WELCORP",
      "WELSPUNIND", "WHIRLPOOL", "WOCKHARDT", "YESBANK", "ZENSARTECH"
    ];

    const coreUniverse = Array.from(new Set([
      ...BASE_TICKERS.map(normalizeIndianTicker),
      ...Array.from(promotedCoreUniverse)
    ].filter(Boolean)));

    const profileUniverse = Array.from(new Set([
      ...SEARCHABLE_STOCKS
        .filter(stock => stock.market === "IN")
        .map(stock => stock.ticker),
      ...Object.keys(STOCK_NAMES),
      ...CANONICAL_SECTOR_TICKERS
    ].map(normalizeIndianTicker)));

    const userUniverse = String(req.query.userTickers || "")
      .split(",")
      .map(normalizeIndianTicker)
      .filter(Boolean);

    const discoveryCacheKey = userUniverse.sort().join("|") || "default";
    const scannerCacheKey = `momentum:v2:${discoveryCacheKey}`;
    const forceRefresh = String(req.query.force || "").toLowerCase() === "true";
    const marketSession = getMarketSession();
    const cachedScannerResult = forceRefresh
      ? null
      : readCache(scannerResultCache, scannerCacheKey, SCANNER_RESULT_CACHE_TTL_MS);

    if (cachedScannerResult) {
      const cachedScanId = cachedScannerResult.scanId || `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      queueCatalystsForScan(cachedScanId, cachedScannerResult.results || []);
      res.json({
        ...cachedScannerResult,
        scanId: cachedScanId,
        cacheState: {
          ...(cachedScannerResult.cacheState || {}),
          servedFromCache: true,
          fullScanTtlSeconds: SCANNER_RESULT_CACHE_TTL_MS / 1000,
          servedAt: new Date().toISOString()
        },
        marketSession,
        scannerLifecycle: {
          state: marketSession.isOpen ? "ACTIVE" : "FROZEN",
          message: marketSession.isOpen ? "Serving cached active scanner snapshot." : "Market closed. Serving latest validated frozen snapshot."
        },
        runtimeHealth: getRuntimeHealth()
      });
      return;
    }

    const activeSnapshot = currentActiveScannerSnapshots.get(scannerCacheKey);
    if (!marketSession.isOpen && activeSnapshot && !forceRefresh) {
      const frozenScanId = activeSnapshot.scanId || `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      queueCatalystsForScan(frozenScanId, activeSnapshot.results || []);
      res.json({
        ...activeSnapshot,
        scanId: frozenScanId,
        marketSession,
        scannerLifecycle: {
          state: "FROZEN",
          message: "Market closed. Scanner is stopped and the latest validated snapshot is frozen."
        },
        cacheState: {
          ...(activeSnapshot.cacheState || {}),
          servedFromActiveSnapshot: true,
          servedAt: new Date().toISOString()
        },
        runtimeHealth: getRuntimeHealth()
      });
      return;
    }

    const scanStartedAt = Date.now();
    runtimeMetrics.scansStarted++;
    runtimeMetrics.lastScanStartedAt = new Date(scanStartedAt).toISOString();
    runtimeMetrics.lastScanError = "";
    scannerInFlight = new Promise((resolve, reject) => {
      completeScan = resolve;
      failScan = reject;
    });
    scannerInFlight.catch(error => {
      console.warn("Scanner in-flight promise rejected without crashing server:", (error as Error).message || error);
    });

    let discoveryPackage = forceRefresh ? null : readCache(discoveryCache, discoveryCacheKey, DISCOVERY_CACHE_TTL_MS);

    if (!discoveryPackage) {
      let nseUniverse: string[] = [];
      let universeSource = "Official NSE equity CSV";

      try {
        nseUniverse = await loadFullNseUniverse();
      } catch (error) {
        universeSource = `Built-in fallback: ${(error as Error).message}`;
      }

      const discoveryUniverse = Array.from(new Set([
        ...nseUniverse,
        ...coreUniverse,
        ...profileUniverse,
        ...userUniverse
      ])).filter(ticker => !ticker.startsWith("^"));

      let discoveryDataFailures = 0;
      const discoveryFilterStats = {
        quoteMissing: 0,
        priceFiltered: 0,
        liquidityFiltered: 0,
        volumeFiltered: 0,
        marketCapFiltered: 0
      };
      if (DEBUG_SCANNER) console.log("Discovery Universe:", discoveryUniverse.length);
      const quoteSnapshotResult = await fetchNseQuoteSnapshots(discoveryUniverse);
      const quoteSnapshots = quoteSnapshotResult.snapshots;
      const quoteDiagnostics = quoteSnapshotResult.diagnostics;
      if (DEBUG_SCANNER) {
        console.log("Quote Snapshot Success:", quoteSnapshots.size);
        console.log("Quote Snapshot Failure:", discoveryUniverse.length - quoteSnapshots.size);
      }
      const discoveryScores = await mapWithConcurrency(discoveryUniverse, LIGHTWEIGHT_API_CONCURRENCY, async (ticker) => {
        try {
          const profile = getStockProfile(ticker);
          const quote = quoteSnapshots.get(ticker);
          if (!quote && !quoteDiagnostics.failedSymbols.some(item => item.ticker === ticker)) {
            recordQuoteFailure(quoteDiagnostics, ticker, "Symbol normalization failure", "Ticker was not present in quote diagnostics");
          }
          const marketCapRaw = quote?.marketCap;
          const marketCap = profile?.marketCap || (marketCapRaw ? Number(marketCapRaw) : undefined);
          let currentPrice = quote?.regularMarketPrice || quote?.postMarketPrice || quote?.previousClose;
          let volume = quote?.regularMarketVolume || quote?.volume;
          let avgVolume = quote?.averageDailyVolume10Day || quote?.averageDailyVolume3Month || volume;
          let fiftyTwoWeekHigh = quote?.fiftyTwoWeekHigh;

          if (!currentPrice || !volume || !avgVolume || !fiftyTwoWeekHigh) {
            discoveryDataFailures++;
            discoveryFilterStats.quoteMissing++;
            if (quote) {
              recordQuoteFailure(
                quoteDiagnostics,
                ticker,
                "Empty quote response",
                `price=${currentPrice ?? "missing"}, volume=${volume ?? "missing"}, avgVolume=${avgVolume ?? "missing"}, fiftyTwoWeekHigh=${fiftyTwoWeekHigh ?? "missing"}`
              );
            }
            return null;
          }

          const avgVolume20 = avgVolume || volume;
          const valueTradedCr = (currentPrice * avgVolume20) / 10000000;
          if (currentPrice < MIN_DISCOVERY_PRICE) {
            discoveryFilterStats.priceFiltered++;
            return null;
          }
          if (MIN_DISCOVERY_ADTV_CR > 0 && valueTradedCr < MIN_DISCOVERY_ADTV_CR) {
            discoveryFilterStats.liquidityFiltered++;
            return null;
          }
          if (avgVolume20 < MIN_DISCOVERY_AVG_VOLUME) {
            discoveryFilterStats.volumeFiltered++;
            return null;
          }

          const changePercent = quote?.regularMarketChangePercent || 0;
          const highForDistance = fiftyTwoWeekHigh || currentPrice;
          const distanceFrom52WeekHighPct = highForDistance > 0 ? ((highForDistance - currentPrice) / highForDistance) * 100 : 100;
          const highProximityRaw = highForDistance > 0 ? 1 - ((highForDistance - currentPrice) / highForDistance) : 0;
          const volumeRatio = avgVolume20 > 0 ? volume / avgVolume20 : 1;

          return {
            ticker,
            currentPrice,
            volume,
            marketCap,
            marketCapDeferred: !marketCap,
            valueTradedCr,
            changePercent,
            volumeRatio,
            distanceFrom52WeekHighPct,
            highProximityRaw,
            rs1MRaw: changePercent,
            liquidityScore: 0,
            relativeStrengthScore: 0,
            volumeExpansionScore: 0,
            highProximityScore: 0,
            candidateScore: 0,
            source: userUniverse.includes(ticker) ? "User" : coreUniverse.includes(ticker) || profileUniverse.includes(ticker) ? "Core" : "NSE"
          };
        } catch {
          discoveryDataFailures++;
          return null;
        }
      });

      const validDiscovery = discoveryScores.filter(Boolean) as any[];
      const liquidityNorm = createPercentileNormalizer(validDiscovery.map(item => item.valueTradedCr || 0));
      const volumeExpansionNorm = createPercentileNormalizer(validDiscovery.map(item => item.volumeRatio || 0));
      const highProximityNorm = createPercentileNormalizer(validDiscovery.map(item => item.highProximityRaw || 0));
      const relativeStrengthNorm = createPercentileNormalizer(validDiscovery.map(item => item.rs1MRaw || 0));
      const rankedDiscovery = validDiscovery
        .map((item: any) => {
          // Stage 1 candidate score: liquidity 30%, volume expansion 25%,
          // 52-week-high proximity 25%, and one-month relative strength 20%.
          const liquidityScore = liquidityNorm(item.valueTradedCr || 0) * 30;
          const volumeExpansionScore = volumeExpansionNorm(item.volumeRatio || 0) * 25;
          const highProximityScore = highProximityNorm(item.highProximityRaw || 0) * 25;
          const relativeStrengthScore = relativeStrengthNorm(item.rs1MRaw || 0) * 20;
          return {
            ...item,
            liquidityScore: Math.round(liquidityScore),
            volumeExpansionScore: Math.round(volumeExpansionScore),
            highProximityScore: Math.round(highProximityScore),
            relativeStrengthScore: Math.round(relativeStrengthScore),
            candidateScore: Math.round(liquidityScore + volumeExpansionScore + highProximityScore + relativeStrengthScore)
          };
        })
        .sort((a: any, b: any) => b.candidateScore - a.candidateScore) as any[];
      quoteDiagnostics.failureCount = quoteDiagnostics.failedSymbols.length;

      discoveryPackage = {
        discoveryUniverse,
        discoveryDataFailures,
        discoveryFilterStats,
        quoteDiagnostics,
        nseUniverseCount: nseUniverse.length,
        universeSource,
        rankedDiscovery
      };
      const quoteSuccessRate = discoveryUniverse.length > 0 ? quoteDiagnostics.successCount / discoveryUniverse.length : 0;
      if (quoteSuccessRate >= 0.1) {
        writeCache(discoveryCache, discoveryCacheKey, discoveryPackage);
      } else {
        console.warn(`Skipping discovery cache because Stage 1 quote success rate is ${(quoteSuccessRate * 100).toFixed(1)}%`);
      }
    }

    const discoveryUniverse = discoveryPackage.discoveryUniverse as string[];
    const discoveryDataFailures = discoveryPackage.discoveryDataFailures as number;
    const discoveryFilterStats = discoveryPackage.discoveryFilterStats || {};
    const quoteDiagnostics = discoveryPackage.quoteDiagnostics || null;
    const nseUniverseCount = discoveryPackage.nseUniverseCount || 0;
    const universeSource = discoveryPackage.universeSource || "Built-in fallback";
    const rankedDiscovery = discoveryPackage.rankedDiscovery as any[];

    rankedDiscovery.forEach(item => {
      const current = candidatePromotionStreaks.get(item.ticker) || 0;
      const next = item.candidateScore >= 80 ? current + 1 : 0;
      candidatePromotionStreaks.set(item.ticker, next);
      if (next >= 3) promotedCoreUniverse.add(item.ticker);
    });

    coreUniverse.forEach(ticker => {
      const qualified = rankedDiscovery.some(item => item.ticker === ticker && item.candidateScore >= 60);
      const failures = qualified ? 0 : (coreUniverseFailures.get(ticker) || 0) + 1;
      coreUniverseFailures.set(ticker, failures);
      if (failures >= 60) promotedCoreUniverse.delete(ticker);
    });

    const thresholdQualifiedCandidates = rankedDiscovery.filter(item => item.candidateScore >= 30);
    const prequalifiedCandidates = (thresholdQualifiedCandidates.length >= 300
      ? thresholdQualifiedCandidates
      : rankedDiscovery
    ).slice(0, 300);
    const prequalifiedByTicker = new Map(prequalifiedCandidates.map((item: any) => [item.ticker, item]));
    const stageOneTables = buildStageOneTables(rankedDiscovery);
    const candidates = prequalifiedCandidates.map(item => item.ticker);
    lastDiscoveryTimestamp = new Date().toISOString();
    const dynamicUniverseCount = rankedDiscovery.filter(item => item.source === "NSE").length;

    // Determine Dynamic Market Regime using actual Live Nifty Index (^NSEI)
    let marketRegime = "Bull Market";
    let marketRegimeCode: MarketRegime = "bull";
    let niftyPrice = 22500;
    let niftyChange = 120;
    let niftyChangePct = 0.85;
    let niftyRSComposite = 0;
    let niftyStatusText = "Nifty holds above its EMA-50 and EMA-200; multi-cap breakout momentum is highly active.";

    // Track Nifty 1M, 3M, 6M returns
    let Nifty1MChange = 2.5; 
    let Nifty3MChange = 7.2;
    let Nifty6MChange = 13.8;
    let regimeThresholds = {
      rsiMin: 55,
      adxMin: 25,
      volumeRatioMin: 1.5,
      label: "Bullish"
    };

    try {
      const niftyHistory = await fetchLiveChart("^NSEI");
      if (niftyHistory && niftyHistory.length >= 20) {
        const currentNifty = niftyHistory[niftyHistory.length - 1];
        const prevNifty = niftyHistory[niftyHistory.length - 2];
        niftyPrice = currentNifty.close;
        niftyChange = currentNifty.close - prevNifty.close;
        niftyChangePct = (niftyChange / prevNifty.close) * 100;
        const regimeResult = getMarketRegime(niftyHistory);
        marketRegimeCode = regimeResult.regime;
        niftyRSComposite = regimeResult.niftyRSComposite;

        if (marketRegimeCode === "bull") {
          marketRegime = "Bull Market";
          regimeThresholds = { rsiMin: 55, adxMin: 25, volumeRatioMin: 1.5, label: "Bullish" };
          niftyStatusText = "Nifty is above EMA20 with EMA20 above EMA50 and positive 1M return. Bullish momentum regime is active.";
        } else if (marketRegimeCode === "neutral") {
          marketRegime = "Neutral Market";
          regimeThresholds = { rsiMin: 50, adxMin: 20, volumeRatioMin: 1.2, label: "Defensive" };
          niftyStatusText = "Nifty is above EMA20 with flat 1M return. Selective stock-specific momentum regime.";
        } else if (marketRegimeCode === "correction") {
          marketRegime = "Correction";
          regimeThresholds = { rsiMin: 50, adxMin: 20, volumeRatioMin: 1.2, label: "Defensive" };
          niftyStatusText = "Nifty is below EMA20 with moderate 1M weakness. Correction regime requires stricter selection.";
        } else {
          marketRegime = "Bear Market";
          regimeThresholds = { rsiMin: 50, adxMin: 20, volumeRatioMin: 1.2, label: "Defensive" };
          niftyStatusText = "Nifty is below EMA20, EMA20 is below EMA50 and 1M return is deeply negative. Bear regime active.";
        }

        const lenN = niftyHistory.length;
        if (lenN > 21) {
          Nifty1MChange = ((currentNifty.close - niftyHistory[lenN - 21].close) / niftyHistory[lenN - 21].close) * 100;
        }
        if (lenN > 61) {
          Nifty3MChange = ((currentNifty.close - niftyHistory[lenN - 61].close) / niftyHistory[lenN - 61].close) * 100;
        }
        if (lenN > 121) {
          Nifty6MChange = ((currentNifty.close - niftyHistory[lenN - 121].close) / niftyHistory[lenN - 121].close) * 100;
        }
      }
    } catch (e) {
      throw new Error(`Live Nifty benchmark unavailable: ${(e as Error).message}`);
    }

    const scannedList: any[] = [];
    const failedLiveTickers: string[] = [];
    let liveDataSuccess = 0;
    let liveDataFailed = 0;
    let totalFetchTimeMs = 0;
    const providerCounts: Record<string, number> = {};
    
    // Unified Exclusions Tracker (Priority 1 & UI Clean-up)
    const exclusions = {
      lowPrice: 0,
      lowMarketCap: 0,
      lowLiquidity: 0,
      lowVolumeConfirmation: 0,
      circuitRisk: 0,
      dataQuality: 0,
      momentum: 0,
      volatility: 0,
      totalCount: 0
    };

    type Stage2StockProfile = {
      ticker: string;
      totalProcessingTimeMs: number;
      fetchLiveChartMs: number;
      calculateIndicatorsMs: number;
      weeklyCalculationsMs: number;
      scoringMs: number;
      catalystNewsReasonMs: number;
      totalStockDurationMs: number;
      status: "passed" | "rejected" | "failed";
      rejectReason?: string;
      providerUsed?: string;
      historyLength?: number;
    };

    const nowMs = () => globalThis.performance?.now?.() ?? Date.now();
    const formatMs = (ms: number) => `${Math.round(ms).toLocaleString("en-IN")} ms`;
    const percentile = (values: number[], p: number) => {
      const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
      if (sorted.length === 0) return 0;
      const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
      return sorted[index];
    };
    const stage2Profiles: Stage2StockProfile[] = [];
    const stage2Totals = {
      fetchLiveChartMs: 0,
      calculateIndicatorsMs: 0,
      weeklyCalculationsMs: 0,
      scoringMs: 0,
      catalystNewsReasonMs: 0,
      batchRankingScoringMs: 0
    };
    const stage2StartedAt = nowMs();

    // Evaluate candidates step-by-step
    await mapWithConcurrency(
      candidates,
      EXPENSIVE_API_CONCURRENCY,
      async (ticker) => {
        const profile: Stage2StockProfile = {
          ticker,
          totalProcessingTimeMs: 0,
          fetchLiveChartMs: 0,
          calculateIndicatorsMs: 0,
          weeklyCalculationsMs: 0,
          scoringMs: 0,
          catalystNewsReasonMs: 0,
          totalStockDurationMs: 0,
          status: "rejected"
        };
        const stockStartedAt = nowMs();
        try {
          const matchedProfile = SEARCHABLE_STOCKS.find(s => s.ticker === ticker) || STOCK_NAMES[ticker];
          const stageOneCandidate = prequalifiedByTicker.get(ticker) as any;
          const name = matchedProfile?.name || (ticker.includes(".") ? ticker.split(".")[0] : ticker) + " Ltd.";
          const sector = normalizeReadableSector(getRepresentativeSectorByTicker(ticker) || (matchedProfile as any)?.industry || matchedProfile?.sector || getSectorByTicker(ticker));

          const fetchStartedAt = nowMs();
          const history = await fetchLiveChart(ticker);
          profile.fetchLiveChartMs = nowMs() - fetchStartedAt;
          stage2Totals.fetchLiveChartMs += profile.fetchLiveChartMs;
          totalFetchTimeMs += profile.fetchLiveChartMs;
          const providerUsed = providerUsageByTicker.get(ticker.trim().toUpperCase()) || "Yahoo Finance";
          profile.providerUsed = providerUsed;
          profile.historyLength = history?.length || 0;
          providerCounts[providerUsed] = (providerCounts[providerUsed] || 0) + 1;
          if (!history || history.length < MIN_LIVE_HISTORY_POINTS) {
            profile.rejectReason = `Insufficient live history for scanner: ${history?.length || 0}`;
            throw new Error(`Insufficient live history for scanner: ${history?.length || 0}`);
          }
          liveDataSuccess++;

          const latest = history[history.length - 1];
          const prev = history[history.length - 2] || latest;
          const currentPrice = latest.close;
          const changePercent = prev.close !== 0 ? ((latest.close - prev.close) / prev.close) * 100 : 0;
          
          const indicatorsStartedAt = nowMs();
          const indicators = calculateIndicators(history, ticker);
          profile.calculateIndicatorsMs = nowMs() - indicatorsStartedAt;
          stage2Totals.calculateIndicatorsMs += profile.calculateIndicatorsMs;
          let volRatio = indicators.volumeRatio;
          if (volRatio < 0.1) volRatio = 0.5;

          // Estimate 20D average volume & ADTV
          const avgVolume20 = indicators.avgVolume20 ?? 300000;
          const adtvInCr = (avgVolume20 * currentPrice) / 10000000; 
          
          const marketCapInCr = matchedProfile?.marketCap ?? stageOneCandidate?.marketCap;
          const marketCapKnown = Number.isFinite(Number(marketCapInCr)) && Number(marketCapInCr) > 0;

          // Circuit Limit Hazard check
          const isCircuitLimitTraps = volRatio < 0.15 && Math.abs(changePercent) < 0.05; 

          // Unified screening exclusions logic in order to build statistics (One thing I would remove)
          if (currentPrice < 50) {
            exclusions.lowPrice++;
            exclusions.totalCount++;
            profile.rejectReason = "Current price below Rs 50";
            return;
          }

          if (marketCapKnown && Number(marketCapInCr) <= 300) {
            exclusions.lowMarketCap++;
            exclusions.totalCount++;
            profile.rejectReason = "Market cap <= Rs 300 Cr";
            return;
          }

          if (adtvInCr < 10.0) {
            exclusions.lowLiquidity++;
            exclusions.totalCount++;
            profile.rejectReason = "ADTV below Rs 10 Cr";
            return;
          }

          if (isCircuitLimitTraps) {
            exclusions.circuitRisk++;
            exclusions.totalCount++;
            profile.rejectReason = "Circuit limit hazard";
            return;
          }

          if (avgVolume20 < 100000 || Math.abs(changePercent) > 10) {
            exclusions.lowVolumeConfirmation++;
            exclusions.totalCount++;
            profile.rejectReason = "Low volume confirmation or >10% daily move";
            return;
          }

          // Compute EMAs
          const prices = history.map(h => h.close);
          const ema20Arr = calculateEMA(prices, 20);
          const ema50Arr = calculateEMA(prices, 50);
          const ema200Arr = calculateEMA(prices, 200);
          const ema20 = ema20Arr[ema20Arr.length - 1] || currentPrice;
          const ema50 = ema50Arr[ema50Arr.length - 1] || currentPrice;
          const ema200 = ema200Arr[ema200Arr.length - 1] || currentPrice;
          const ema20Distance = ema20 > 0 ? ((currentPrice - ema20) / ema20) * 100 : 0;

          const histMax = Math.max(...prices);
          const fiftyTwoWeekHigh = parseFloat(histMax.toFixed(2));

          const aboveEMA20 = currentPrice > ema20;
          const aboveEMA50 = currentPrice > ema50;
          const aboveEMA200 = currentPrice > ema200;
          const emaStackBullish = ema20 > ema50 && ema50 > ema200;
          const priceAboveEma20Pct = ema20 > 0 ? ((currentPrice - ema20) / ema20) * 100 : 0;
          const distanceFrom52WeekHighPct = fiftyTwoWeekHigh > 0 ? ((fiftyTwoWeekHigh - currentPrice) / fiftyTwoWeekHigh) * 100 : 100;
          const near52WeekHigh = currentPrice >= (fiftyTwoWeekHigh * 0.85);

          const requiredFields = [
            currentPrice,
            latest.volume,
            ema20,
            ema50,
            ema200,
            indicators.rsi,
            indicators.adx?.insufficientData ? null : indicators.adx?.adx,
            indicators.atrEstimated ? null : indicators.atr,
            indicators.atrPercent
          ];
          const missingRequired = requiredFields.filter(value => value === undefined || value === null || Number.isNaN(Number(value))).length;
          const dataCompletenessScore = Math.max(0, 100 - missingRequired * 15);
          if (dataCompletenessScore < MIN_DATA_COMPLETENESS) {
            exclusions.dataQuality++;
            exclusions.totalCount++;
            profile.rejectReason = "Data completeness below minimum";
            return;
          }

          const highVal = latest.high;
          const lowVal = latest.low;
          let clv = highVal !== lowVal ? (latest.close - lowVal) / (highVal - lowVal) : 0.5;
          clv = parseFloat(Math.max(0, Math.min(1, clv)).toFixed(2));
          const bbWidth = indicators.bollingerBands?.middleBand
            ? (indicators.bollingerBands.upperBand - indicators.bollingerBands.lowerBand) / indicators.bollingerBands.middleBand
            : 0;
          const bbWidthSeries = history.slice(-39).map((_, index, array) => calculateBbWidthAt(array, index + 20)).filter(value => value > 0);
          const bbWidth20DAvg = bbWidthSeries.slice(-20).reduce((sum, value) => sum + value, 0) / Math.max(bbWidthSeries.slice(-20).length, 1);
          const isBBSqueeze = bbWidth20DAvg > 0 ? bbWidth < bbWidth20DAvg * 0.8 : false;
          const atrSeries = calculateATR(history, 14);
          const atr20DValues = atrSeries.slice(-20).filter(value => value > 0);
          const atr20DAvg = atr20DValues.reduce((sum, value) => sum + value, 0) / Math.max(atr20DValues.length, 1);
          const isATRContraction = !indicators.atrEstimated && atr20DAvg > 0
            ? (indicators.atr ?? 0) < atr20DAvg * 0.75
            : false;
          const vcpDetection = detectVcp(history);
          const weeklyStartedAt = nowMs();
          const weeklyHistory = buildWeeklyCandles(history);
          const latestWeekly = weeklyHistory[weeklyHistory.length - 1] || latest;
          const weeklyVolumes = weeklyHistory.map(candle => candle.volume || 0);
          const weeklyAvgVolume20 = weeklyVolumes.slice(-21, -1).reduce((sum, value) => sum + value, 0) / Math.max(weeklyVolumes.slice(-21, -1).length, 1);
          const weeklyRvol = weeklyAvgVolume20 > 0 ? latestWeekly.volume / weeklyAvgVolume20 : 0;
          const weeklyClvRaw = latestWeekly.high !== latestWeekly.low
            ? (latestWeekly.close - latestWeekly.low) / (latestWeekly.high - latestWeekly.low)
            : 0;
          const weeklyClv = parseFloat(Math.max(0, Math.min(1, weeklyClvRaw)).toFixed(2));
          const weeklyCloses = weeklyHistory.map(candle => candle.close);
          const weeklyEma20Arr = calculateEMA(weeklyCloses, 20);
          const weeklyEma50Arr = calculateEMA(weeklyCloses, 50);
          const weeklyEma20 = weeklyEma20Arr[weeklyEma20Arr.length - 1] || latestWeekly.close;
          const weeklyEma50 = weeklyEma50Arr[weeklyEma50Arr.length - 1] || latestWeekly.close;
          const weeklyAdx = calculateADX(weeklyHistory, 14);
          profile.weeklyCalculationsMs = nowMs() - weeklyStartedAt;
          stage2Totals.weeklyCalculationsMs += profile.weeklyCalculationsMs;

          const scoringStartedAt = nowMs();
          // Multi-month Change & Relative Strength Calculations!
          const lenStock = history.length;
          const rsCompositeValues = calculateRsComposite(history);
          const stock1MChange = rsCompositeValues.rs1M;
          const stock3MChange = rsCompositeValues.rs3M;
          const stock6MChange = rsCompositeValues.rs6M;
          const stockWeeklyChange = lenStock >= 6 && history[lenStock - 6].close
            ? ((currentPrice - history[lenStock - 6].close) / history[lenStock - 6].close) * 100
            : changePercent;

          // RS values vs Nifty Index
          const rs1M = stock1MChange - Nifty1MChange;
          const rs3M = stock3MChange - Nifty3MChange;
          const rs6M = stock6MChange - Nifty6MChange;
          const rsAverage = (rs1M * 0.5 + rs3M * 0.3 + rs6M * 0.2);
          const rsComposite = rsCompositeValues.rsComposite;
          const rsVsNifty = rsComposite > niftyRSComposite;

          // Priority 5: Close above breakout levels AND volume ratio > 1.5 confirming breakout quality
          const previousBars = history.slice(0, -1);
          const last5Bars = history.slice(-5);
          const last120Bars = history.slice(-120);
          const last200Bars = history.slice(-200);
          const last30Bars = history.slice(-30);
          const highBefore30Bars = history.slice(-38, -30);
          const last50Bars = history.slice(-50);
          const high5Day = last5Bars.length > 0 ? Math.max(...last5Bars.map(candle => candle.close || 0)) : currentPrice;
          const high120Day = last120Bars.length > 0 ? Math.max(...last120Bars.map(candle => candle.close || 0)) : fiftyTwoWeekHigh;
          const high200Day = last200Bars.length > 0 ? Math.max(...last200Bars.map(candle => candle.high || 0)) : fiftyTwoWeekHigh;
          const high30Day = last30Bars.length > 0 ? Math.max(...last30Bars.map(candle => candle.high || 0)) : currentPrice;
          const highBefore30Days = highBefore30Bars.length > 0 ? Math.max(...highBefore30Bars.map(candle => candle.high || 0)) : high30Day;
          const smaVolume5 = last5Bars.length > 0
            ? last5Bars.reduce((sum, candle) => sum + (candle.volume || 0), 0) / last5Bars.length
            : avgVolume20;
          const smaVolume50 = last50Bars.length > 0
            ? last50Bars.reduce((sum, candle) => sum + (candle.volume || 0), 0) / last50Bars.length
            : avgVolume20;
          const previous20Bars = previousBars.length > 20 ? previousBars.slice(-20) : previousBars;
          const max20D = Math.max(...previous20Bars.map(candle => candle.high));
          const min20D = Math.min(...previous20Bars.map(candle => candle.low));
          const max50D = previousBars.length > 50 ? Math.max(...previousBars.slice(-50).map(candle => candle.high)) : Math.max(...previousBars.map(candle => candle.high));
          const max52W = previousBars.length > 252 ? Math.max(...previousBars.slice(-252).map(candle => candle.high)) : Math.max(...previousBars.map(candle => candle.high));

          const is20DBreakout = currentPrice > max20D;
          const is50DBreakout = currentPrice > max50D;
          const is52WBreakout = currentPrice > max52W;

          let breakoutType = "None";
          if (is52WBreakout) breakoutType = "52W High Breakout";
          else if (is50DBreakout) breakoutType = "50D High Breakout";
          else if (is20DBreakout) breakoutType = "20D High Breakout";

          // Improved Breakout quality flag: Close strictly exceeding historical level with strong volume!
          const isConfirmedBreakout = breakoutType !== "None" && volRatio >= 1.5;

          const dailyUptrend = currentPrice > ema20;
          // One-week momentum compares the current close with five sessions ago;
          // weekly trend compares the latest weekly close with its 20-week EMA.
          const oneWeekUptrend = lenStock >= 6 ? currentPrice > history[lenStock - 6].close : false;
          const weeklyUptrend = weeklyCloses.length >= 20 ? latestWeekly.close > weeklyEma20 : false;
          const monthlyUptrend = lenStock >= 21 ? currentPrice > history[lenStock - 21].close : true;
          const threeMonthUptrend = lenStock >= 61 ? currentPrice > history[lenStock - 61].close : monthlyUptrend;

          const squeezeActive = indicators.isBBSqueeze;
          const gapPercent = prev.close !== 0 ? ((latest.open - prev.close) / prev.close) * 100 : 0.2;
          const isGapAndGo = gapPercent >= 0.8 && changePercent > 1.5 && clv > 0.6;
          const gapAndGoStatus = isGapAndGo ? "High Confidence" : (gapPercent > 0.3 && changePercent > 0.5 ? "Medium Confidence" : "No Gap");

          const rsi = indicators.rsi;
          const recentGapFrequency = history.slice(-60).reduce((count, candle, index, array) => {
            if (index === 0) return count;
            const previous = array[index - 1];
            const gapPct = previous.close ? Math.abs((candle.open - previous.close) / previous.close) * 100 : 0;
            return count + (gapPct > 2 ? 1 : 0);
          }, 0);
          const volumeStability = Math.max(0, Math.min(100, Math.round(100 - Math.abs(volRatio - 1.5) * 18 - recentGapFrequency * 3)));

          const dStats = calculateAccumulationProxy(history);
          const deliveryPercentage = dStats.currentDelivery;
          const avgDelivery20 = dStats.avgDelivery20;
          const deliveryRatio = dStats.deliveryRatio;
          const deliveryProxy = latest.volume > avgVolume20 * 1.2 && clv >= 0.6;

          const institutionalActivity = instDefLabel(deliveryPercentage, deliveryRatio, volRatio, currentPrice > ema20);

          // Fundamental/earnings data is not available from the live OHLCV feed used by
          // this scanner. Keep these fields explicit instead of creating placeholder growth.
          const salesGrowth: number | null = null;
          const profitGrowth: number | null = null;
          const hasEarningsCatalyst = false;
          const daysToEarnings: number | null = null;
          const isUpcomingEarningsRisk = false;

          // Priority 2: 100% Deterministic Quantitative Momentum scoring components
          // 1. Relative Strength Score Component (Max 30 pts)
          let rsPoints = 15;
          if (rsAverage >= 15.0) rsPoints = 30;
          else if (rsAverage <= -5.0) rsPoints = 0;
          else rsPoints = Math.round(((rsAverage + 5.0) / 20.0) * 30.0);

          // 2. Relative Volume Score Component (Max 25 pts)
          let rvolPoints = 5;
          if (volRatio >= 4.0) rvolPoints = 25;
          else if (volRatio >= 2.0) rvolPoints = 18;
          else if (volRatio >= 1.2) rvolPoints = 12;

          // 3. Breakout Strength Component (Max 20 pts)
          let breakoutPoints = 5;
          if (isConfirmedBreakout) {
            breakoutPoints = breakoutType === "52W High Breakout" ? 20 : breakoutType === "50D High Breakout" ? 17 : 12;
          } else if (near52WeekHigh) {
            breakoutPoints = 8;
          }

          // 4. Trend score component (Max 15 pts)
          let trendPoints = 4;
          if (dailyUptrend && weeklyUptrend && monthlyUptrend) trendPoints = 15;
          else if (dailyUptrend && weeklyUptrend) trendPoints = 11;
          else if (dailyUptrend) trendPoints = 7;

          // 5. Market Regime Score component (Max 10 pts)
          let marketRegimePoints = 2;
          if (marketRegime === "Bull Market") marketRegimePoints = 10;
          else if (marketRegime === "Neutral Market") marketRegimePoints = 7;
          else if (marketRegime === "Correction") marketRegimePoints = 4;

          // Total raw base score
          let momentumScore = Math.round(rsPoints + rvolPoints + breakoutPoints + trendPoints + marketRegimePoints);
          momentumScore = Math.min(100, Math.max(10, momentumScore));

          // Priority 4: Apply earnings penalty only when a real earnings calendar is available.
          let earningsPenaltyApplied = false;
          if (isUpcomingEarningsRisk) {
            momentumScore = Math.max(10, momentumScore - 10);
            earningsPenaltyApplied = true;
          }

          const breakoutReference = breakoutType === "52W High Breakout"
            ? max52W
            : breakoutType === "50D High Breakout"
              ? max50D
              : breakoutType === "20D High Breakout"
                ? max20D
                : ema20;
          const liveAtr = indicators.atrEstimated
            ? currentPrice * 0.008
            : Math.max(indicators.atr ?? 0, currentPrice * 0.008);
          const latestCandle = history[history.length - 1] || {};
          const previousCandle = history[history.length - 2] || latestCandle;
          const openAnchoredBuy = Number.isFinite(latestCandle.open)
            ? Number(latestCandle.open) - liveAtr * 0.5
            : currentPrice - liveAtr * 0.5;
          const suggestedBuyBase = Number.isFinite(previousCandle.close)
            ? Number(previousCandle.close) * 0.98
            : openAnchoredBuy;
          const suggestedBuyPrice = parseFloat(Math.max(0.01, suggestedBuyBase).toFixed(2));
          const entryBasis = isConfirmedBreakout
            ? Math.max(breakoutReference, currentPrice - liveAtr * 0.25)
            : aboveEMA20
              ? Math.max(ema20, suggestedBuyPrice)
              : suggestedBuyPrice;
          const entryPrice = parseFloat(Math.min(currentPrice, entryBasis).toFixed(2));
          const structuralStop = Math.min(
            history.slice(-10).reduce((min, candle) => Math.min(min, candle.low), currentPrice),
            ema20 - liveAtr * 0.35
          );
          const stopLoss = parseFloat(Math.max(0.01, Math.min(entryPrice - liveAtr * 0.65, structuralStop)).toFixed(2));
          const perShareRisk = Math.max(entryPrice - stopLoss, liveAtr * 0.75);
          const resistanceTarget = breakoutType !== "None" ? entryPrice + perShareRisk * 2.2 : Math.max(max20D, entryPrice + perShareRisk * 1.8);
          const targetPrice = parseFloat(Math.max(entryPrice + perShareRisk * 1.8, resistanceTarget).toFixed(2));
          const target2 = parseFloat(Math.max(targetPrice + perShareRisk, entryPrice + perShareRisk * 3.0).toFixed(2));
          const riskRewardRatio = parseFloat(((targetPrice - entryPrice) / Math.max(entryPrice - stopLoss, 0.01)).toFixed(1));
          const expectedIntradayGain = parseFloat((Math.min(8, Math.max(0.6, (liveAtr / currentPrice) * 100 * (volRatio >= 1.5 ? 0.9 : 0.6)))).toFixed(2));
          const expectedSwingGain = parseFloat((Math.max(2, ((target2 - entryPrice) / entryPrice) * 100)).toFixed(2));

          let riskLevel: "Low" | "Medium" | "High" = "Medium";
          if (marketCapKnown && Number(marketCapInCr) < 1000) riskLevel = "High";
          else if (marketCapKnown && Number(marketCapInCr) > 50000) riskLevel = "Low";

          let riskLabel: "LOW RISK" | "MEDIUM RISK" | "HIGH RISK" = "MEDIUM RISK";
          if (!indicators.atrEstimated && indicators.atrPercent <= 2.6 && recentGapFrequency <= 3 && volumeStability >= 70) riskLabel = "LOW RISK";
          else if (!indicators.atrEstimated && (indicators.atrPercent > 4 || recentGapFrequency > 8 || volumeStability < 45)) riskLabel = "HIGH RISK";

          let trendStatus = "Neutral";
          if (aboveEMA20 && rsi > 64) trendStatus = "Strong Bullish";
          else if (aboveEMA20) trendStatus = "Bullish";
          else if (currentPrice < ema50) trendStatus = "Bearish";

          const vwapLookback = history.slice(-20);
          const vwapVolume = vwapLookback.reduce((sum, candle) => sum + Math.max(0, candle.volume || 0), 0);
          const vwap = vwapVolume > 0
            ? vwapLookback.reduce((sum, candle) => {
              const typicalPrice = ((candle.high || candle.close) + (candle.low || candle.close) + candle.close) / 3;
              return sum + typicalPrice * Math.max(0, candle.volume || 0);
            }, 0) / vwapVolume
            : currentPrice;
          const vwapVariance = vwapVolume > 0
            ? vwapLookback.reduce((sum, candle) => {
              const typicalPrice = ((candle.high || candle.close) + (candle.low || candle.close) + candle.close) / 3;
              const diff = typicalPrice - vwap;
              return sum + diff * diff * Math.max(0, candle.volume || 0);
            }, 0) / vwapVolume
            : 0;
          const vwapStd = Math.sqrt(vwapVariance);
          const vwapExtensionZ = vwapStd > 0 ? (currentPrice - vwap) / vwapStd : 0;
          const closeInTopRange = clv >= 0.7;

          let entryQuality: "A+" | "A" | "B" | "C" | "D" | "Extended" = "D";
          let entryQualityReason = "RVOL below 1.0x; avoid low-institutional-participation entries";
          if (vwapExtensionZ > 2.5) {
            entryQuality = "Extended";
            entryQualityReason = "Extended more than 2.5 standard deviations above 20D VWAP";
          } else if (volRatio >= 3.0 && closeInTopRange) {
            entryQuality = "A+";
            entryQualityReason = "Strong breakout with RVOL >= 3.0x and close in top 20% of range";
          } else if (volRatio >= 2.0) {
            entryQuality = "A";
            entryQualityReason = "Good momentum with RVOL >= 2.0x";
          } else if (volRatio >= 1.5) {
            entryQuality = "B";
            entryQualityReason = "Moderate volume with RVOL >= 1.5x; enter with caution";
          } else if (volRatio >= 1.0) {
            entryQuality = "C";
            entryQualityReason = "Low participation setup with RVOL below preferred threshold";
          }

          // Priority 6: Institutional Accumulation calculation
          // Uses Delivery % (> 45%), Volume (> 2x average), Price (> EMA20)
          const passedDeliveryRule = deliveryPercentage > 45;
          const passedVolumeRule = volRatio > 2.0;
          const passedEmaRule = currentPrice > ema20;

          let institutionalAccumScore = 30; // base score
          if (passedDeliveryRule) institutionalAccumScore += 25;
          if (passedVolumeRule) institutionalAccumScore += 25;
          if (passedEmaRule) institutionalAccumScore += 20;
          institutionalAccumScore = Math.min(100, institutionalAccumScore);

          const instDefAccumulationActive = passedDeliveryRule && passedVolumeRule && passedEmaRule;

          const candlestickSignal = detectBullishCandlestickPattern(history);
          const greenVwapReclaim = checkVWAPReclaim(history, vwap);
          const greenEmaFastSlowCross = checkEMAFastSlowCross(history);
          const greenOrbBreakout = checkORBBreakout(history);
          const greenRangeBounce = checkRangeBounce(history);
          const greenVolumeScore = volRatio >= 3 ? 25 : volRatio >= 2 ? 18 : volRatio >= 1.5 ? 12 : volRatio >= 1 ? 6 : 0;
          const greenRelativeStrengthScore = rsComposite > 1 ? 20 : rsComposite > 0.5 ? 12 : rsComposite > 0 ? 6 : 0;
          const greenBreakoutScore = currentPrice > max20D ? 20 : currentPrice >= max20D * 0.99 ? 10 : 0;
          const greenTrendScore = aboveEMA20 && emaStackBullish ? 15 : aboveEMA20 && aboveEMA50 ? 8 : 0;
          const greenCandlestickScore = candlestickSignal.candlestickPatternScore ?? 0;
          const greenInstitutionalScore = deliveryPercentage >= 60 ? 8 : deliveryPercentage >= 45 ? 5 : deliveryPercentage >= 30 ? 2 : 0;
          const greenOriginalScore = Math.min(80,
            greenVolumeScore +
            greenRelativeStrengthScore +
            greenBreakoutScore +
            greenTrendScore +
            greenCandlestickScore +
            greenInstitutionalScore
          );
          const greenEntrySignalScore =
            (greenVwapReclaim ? 8 : 0) +
            (greenEmaFastSlowCross ? 7 : 0) +
            (greenOrbBreakout ? 7 : 0) +
            (greenRangeBounce ? 3 : 0);
          const greenSignalScore = Math.max(0, Math.min(100, Math.round(greenOriginalScore + greenEntrySignalScore)));
          const greenSignalLevel = greenSignalScore >= 80
            ? "Grade A"
            : greenSignalScore >= 65
              ? "Grade B"
              : greenSignalScore >= 50
                ? "Grade C"
                : "Not Qualified";
          const greenSignalReasons = [
            greenVolumeScore > 0 ? `PASS: RVOL ${volRatio.toFixed(2)}x confirms volume expansion` : "FAIL: RVOL below participation threshold",
            greenRelativeStrengthScore > 0 ? "PASS: Relative strength is outperforming Nifty" : "FAIL: Relative strength is not outperforming Nifty",
            greenBreakoutScore >= 20 ? "PASS: 20-day breakout confirmed" : greenBreakoutScore > 0 ? "PASS: Price is within 1% of 20-day breakout" : "FAIL: No 20-day breakout proximity",
            greenTrendScore > 0 ? "PASS: Price trend is aligned above key EMAs" : "FAIL: EMA trend alignment unavailable",
            greenCandlestickScore > 0 ? `PASS: ${candlestickSignal.currentCandlestickPattern} detected` : "FAIL: Candlestick pattern unavailable",
            greenInstitutionalScore > 0 ? "PASS: Delivery or accumulation proxy supportive" : "FAIL: Delivery accumulation not confirmed",
            greenVwapReclaim ? "PASS: VWAP reclaim entry trigger" : "FAIL: VWAP reclaim not triggered",
            greenEmaFastSlowCross ? "PASS: EMA9 crossed above EMA21" : "FAIL: EMA9/EMA21 crossover not triggered",
            greenOrbBreakout ? "PASS: Opening range breakout trigger" : "FAIL: Opening range breakout not triggered",
            greenRangeBounce ? "PASS: Range bounce near support" : "FAIL: Range bounce not triggered"
          ];

          // Heuristic setup score only; this is not a calibrated probability.
          let breakoutProbScore = 35;
          if (squeezeActive) breakoutProbScore += 25;
          if (volRatio > 2.0) breakoutProbScore += 15;
          if (rsi > 55 && rsi < 70) breakoutProbScore += 15;
          if (isConfirmedBreakout) breakoutProbScore += 10;
          const breakoutProbability = Math.min(97, Math.max(30, breakoutProbScore));
          profile.scoringMs = nowMs() - scoringStartedAt;
          stage2Totals.scoringMs += profile.scoringMs;

          const catalystStartedAt = nowMs();
          const catalystSnapshot = getCatalystResponse(ticker);
          profile.catalystNewsReasonMs = nowMs() - catalystStartedAt;
          stage2Totals.catalystNewsReasonMs += profile.catalystNewsReasonMs;

          scannedList.push({
            ticker,
            name,
            sector,
            currentPrice: parseFloat(currentPrice.toFixed(2)),
            close: parseFloat(currentPrice.toFixed(2)),
            changePercent: parseFloat(changePercent.toFixed(2)),
            suggestedBuyPrice,
            catalystNewsReason: catalystSnapshot.catalystNewsReason,
            catalystStatus: catalystSnapshot.catalystStatus,
            volumeRatio: volRatio,
            rvol: parseFloat(volRatio.toFixed(2)),
            rvolCategory: volRatio >= 4.0 ? "Explosive" : volRatio >= 2.0 ? "Strong" : volRatio >= 1.2 ? "Good" : "Low",
            clv,
            weeklyRvol: parseFloat(weeklyRvol.toFixed(2)),
            weeklyClv,
            weeklyClose: parseFloat(latestWeekly.close.toFixed(2)),
            weeklyEma20: parseFloat(weeklyEma20.toFixed(2)),
            weeklyEma50: parseFloat(weeklyEma50.toFixed(2)),
            weeklyAboveEMA20: latestWeekly.close >= weeklyEma20,
            weeklyEMA20AboveEMA50: weeklyEma20 >= weeklyEma50,
            weeklyAdx,
            rsi,
            macd: indicators.macd.macdLine,
            macdSignal: indicators.macd.signalLine,
            isBreakout: isConfirmedBreakout,
            breakoutType,
            momentumScore,
            expectedIntradayGain,
            expectedSwingGain,
            entryPrice,
            stopLoss,
            targetPrice,
            target2,
            riskRewardRatio,
            dataCompletenessScore,
            dataProviderUsed: providerUsed,
            deliveryPercentage,
            avgDelivery20,
            deliveryRatio,
            deliveryProxy,
            institutionalActivity,
            greenSignalScore,
            greenSignalLevel,
            technicalSetupGradeScore: greenSignalScore,
            technicalSetupGrade: greenSignalLevel,
            greenSignalReasons,
            currentCandlestickPattern: candlestickSignal.currentCandlestickPattern,
            previousCandlestickPattern: candlestickSignal.previousCandlestickPattern,
            bullishCandlestickPattern: candlestickSignal.bullishCandlestickPattern,
            asmGsm: "Unavailable",
            illiquid: "Unavailable",
            aboveEMA20,
            aboveEMA50,
            aboveEMA200,
            emaStackBullish,
            ema20: parseFloat(ema20.toFixed(2)),
            ema50: parseFloat(ema50.toFixed(2)),
            ema200: parseFloat(ema200.toFixed(2)),
            ema20Distance: parseFloat(ema20Distance.toFixed(2)),
            priceAboveEma20Pct: parseFloat(priceAboveEma20Pct.toFixed(2)),
            distanceFrom52WeekHighPct: parseFloat(distanceFrom52WeekHighPct.toFixed(2)),
            near52WeekHigh,
            fiftyTwoWeekHigh,
            previousClose: prev.close,
            volume: latest.volume,
            smaVolume5: Math.round(smaVolume5),
            smaVolume50: Math.round(smaVolume50),
            high5Day: parseFloat(high5Day.toFixed(2)),
            high120Day: parseFloat(high120Day.toFixed(2)),
            high200Day: parseFloat(high200Day.toFixed(2)),
            high30Day: parseFloat(high30Day.toFixed(2)),
            highBefore30Days: parseFloat(highBefore30Days.toFixed(2)),
            high20Day: parseFloat(max20D.toFixed(2)),
            low20Day: parseFloat(min20D.toFixed(2)),
            prev20DH: parseFloat(max20D.toFixed(2)),
            prev50DH: parseFloat(max50D.toFixed(2)),
            prev52WH: parseFloat(max52W.toFixed(2)),
            dailyUptrend,
            oneWeekUptrend,
            weeklyUptrend,
            monthlyUptrend,
            threeMonthUptrend,
            breakoutProbability: Math.round(breakoutProbability),
            setupProbabilityScore: Math.round(breakoutProbability),
            squeezeActive,
            bbWidth: parseFloat(bbWidth.toFixed(4)),
            bbWidth20DAvg: parseFloat(bbWidth20DAvg.toFixed(4)),
            isBBSqueeze,
            isBollingerSqueeze: isBBSqueeze,
            atr20DAvg: parseFloat(atr20DAvg.toFixed(2)),
            isATRContraction,
            isATRExpanding: volRatio > 2.0,
            isGapAndGo,
            gapAndGoConfidence: gapAndGoStatus,
            persistenceScore: momentumScore >= 80 ? 90 : momentumScore >= 65 ? 70 : 45,
            isSmartMoneyMover: instDefAccumulationActive,
            riskLevel,
            riskLabel,
            gapFrequency: recentGapFrequency,
            volumeStability,
            entryQuality,
            entryQualityReason,
            closeInTopRange,
            vwap: parseFloat(vwap.toFixed(2)),
            vwapExtensionZ: parseFloat(vwapExtensionZ.toFixed(2)),
            trendStatus,
            swingRange: `₹${parseFloat((currentPrice * 0.99).toFixed(1))} - ₹${parseFloat((currentPrice * 1.01).toFixed(1))}`,
            weeklyChangePct: parseFloat(stockWeeklyChange.toFixed(2)),
            rs1M: parseFloat(rs1M.toFixed(2)),
            rs3M: parseFloat(rs3M.toFixed(2)),
            rs6M: parseFloat(rs6M.toFixed(2)),
            rsComposite: parseFloat(rsComposite.toFixed(2)),
            rsVsNifty,
            rsVsSector: false,
            tripleBadge: false,
            rsAverage,

            // Priority 4 & 6 properties
            daysToEarnings,
            isUpcomingEarningsRisk,
            earningsPenaltyApplied,
            institutionalAccumulationScore: institutionalAccumScore,
            institutionalAccumulationActive: instDefAccumulationActive,
            deliveryTrend: deliveryRatio > 1.05 ? "Rising" : deliveryRatio < 0.95 ? "Declining" : "Stable",
            volumeTrend: volRatio > 1.5 ? "Expanding" : volRatio < 0.75 ? "Contracting" : "Stable",

            // Advanced premium indicators 
            adx: indicators.adx,
            atr: indicators.atr,
            atrPercent: indicators.atrPercent,
            atrEstimated: indicators.atrEstimated,
            atrSource: indicators.atrSource,
            atrContraction: indicators.atrContraction,
            isVCP: vcpDetection.isVCP,
            vcpStage: indicators.vcpStage,
            vcpScore: indicators.vcpScore,
            vcpRange1: parseFloat(vcpDetection.vcpRange1.toFixed(2)),
            vcpRange2: parseFloat(vcpDetection.vcpRange2.toFixed(2)),
            vcpRange3: parseFloat(vcpDetection.vcpRange3.toFixed(2)),
            accumPercent: deliveryPercentage,
            accumRating: deliveryPercentage >= 60 ? "Strong Accumulation" : deliveryPercentage >= 45 ? "Mild Accumulation" : "Distribution",
            salesGrowth,
            profitGrowth,
            hasEarningsCatalyst
          });
          profile.status = "passed";

        } catch (err) {
          liveDataFailed++;
          exclusions.dataQuality++;
          exclusions.totalCount++;
          failedLiveTickers.push(ticker);
          profile.status = "failed";
          profile.rejectReason = profile.rejectReason || (err as Error).message;
          if (failedLiveTickers.length <= 20) {
            console.warn(`Discarding ${ticker} from momentum scan:`, (err as Error).message);
          } else if (failedLiveTickers.length === 21) {
            console.warn("Further scanner data-failure logs suppressed for this scan. See scanQuality.failedTickers in the API response.");
          }
        } finally {
          profile.totalStockDurationMs = nowMs() - stockStartedAt;
          profile.totalProcessingTimeMs = profile.totalStockDurationMs;
          stage2Profiles.push(profile);
        }
      }
    );

    const coveragePercent = candidates.length > 0
      ? parseFloat(((liveDataSuccess / candidates.length) * 100).toFixed(1))
      : 0;

    const minimumLiveSuccess = Math.min(200, Math.ceil(candidates.length * 0.7));
    if (liveDataSuccess < minimumLiveSuccess) {
      throw new Error(
        `Insufficient live market coverage: ${liveDataSuccess}/${candidates.length} successful (${coveragePercent}%). Minimum required: ${minimumLiveSuccess}.`
      );
    }

    // Filter valid objects
    const batchRankingStartedAt = nowMs();
    let filteredResults = scannedList.filter(s => s && s.currentPrice > 0);

    // Compute dynamic sectors map (Priority 3: Sector-relative Strength)
    const sectorsMap: Record<string, { totalRS: number; totalGain: number; totalWeeklyGain: number; count: number; tickers: string[] }> = {};
    CANONICAL_SECTORS.forEach(sector => {
      sectorsMap[sector.name] = { totalRS: 0, totalGain: 0, totalWeeklyGain: 0, count: 0, tickers: [] };
    });
    filteredResults.forEach(item => {
      const sec = normalizeReadableSector(item.sector || getSectorByTicker(item.ticker));
      if (!sectorsMap[sec]) {
        sectorsMap[sec] = { totalRS: 0, totalGain: 0, totalWeeklyGain: 0, count: 0, tickers: [] };
      }
      sectorsMap[sec].totalGain += item.changePercent;
      sectorsMap[sec].totalWeeklyGain += item.weeklyChangePct;
      sectorsMap[sec].totalRS += item.rsAverage;
      sectorsMap[sec].count += 1;
      sectorsMap[sec].tickers.push(item.ticker);
    });

    const sectorsArray = Object.keys(sectorsMap).map(sec => {
      const groupData = sectorsMap[sec];
      const avgDayChange = groupData.count ? parseFloat((groupData.totalGain / groupData.count).toFixed(2)) : 0;
      const avgWeeklyChange = groupData.count ? parseFloat((groupData.totalWeeklyGain / groupData.count).toFixed(2)) : 0;
      const avgRS = groupData.count ? parseFloat((groupData.totalRS / groupData.count).toFixed(2)) : 0;
      const sectorRelativeStrengthVsNifty = parseFloat((avgDayChange - niftyChangePct).toFixed(2));
      const strengthScore = Math.min(99, Math.max(10, 50 + Math.round(avgRS * 2.5)));

      return {
        sector: sec,
        avgPriceChangePct: avgDayChange,
        weeklyChangePct: avgWeeklyChange,
        niftyRelativeStrength: sectorRelativeStrengthVsNifty,
        sectorStrengthScore: strengthScore,
        tickerCount: groupData.count,
        tickers: groupData.tickers,
        avgSectorRS: avgRS
      };
    });

    // Sort sectors by today's average move so the strongest sector is first.
    sectorsArray.sort((a, b) => b.avgPriceChangePct - a.avgPriceChangePct);
    const sectorMedianRsMap = new Map<string, number>();
    Object.keys(sectorsMap).forEach(sec => {
      const sectorStocks = filteredResults.filter(item => normalizeReadableSector(item.sector || getSectorByTicker(item.ticker)) === sec);
      sectorMedianRsMap.set(sec, median(sectorStocks.map(item => item.rsComposite ?? item.rsAverage ?? 0)));
    });

    // Process the Priority 3 logic: stock > sector > Nifty!
    const rankedResults = filteredResults.map(item => {
      const canonicalItemSector = normalizeReadableSector(item.sector || getSectorByTicker(item.ticker));
      const mappedSector = sectorsArray.find(s => s.sector === canonicalItemSector) || { 
        sector: canonicalItemSector, 
        avgPriceChangePct: 0, 
        avgSectorRS: 0,
        niftyRelativeStrength: 0,
        sectorStrengthScore: 60 
      };

      const stockRSVsSector = parseFloat((item.rsAverage - mappedSector.avgSectorRS).toFixed(2));
      const sectorRSVsNifty = mappedSector.niftyRelativeStrength;
      const sectorMedianRS = sectorMedianRsMap.get(canonicalItemSector) || 0;
      const rsVsSector = (item.rsComposite ?? item.rsAverage ?? 0) > sectorMedianRS;
      const tripleBadge = item.rsVsNifty === true && rsVsSector && (item.rsComposite ?? item.rsAverage ?? 0) > 0;

      // Golden Signal: Stock is stronger than Sector, and Sector is stronger than Nifty!
      const stockOverSectorOverNifty = stockRSVsSector > 0 && sectorRSVsNifty > 0;

      let relativeStrengthComparison = "Weak RS Sync";
      if (stockOverSectorOverNifty) {
        relativeStrengthComparison = "Stock > Sector > Nifty";
      } else if (stockRSVsSector > 0 && sectorRSVsNifty <= 0) {
        relativeStrengthComparison = "Stock > Nifty > Sector";
      } else if (stockRSVsSector <= 0 && sectorRSVsNifty > 0 && item.rsAverage > 0) {
        relativeStrengthComparison = "Sector > Stock > Nifty";
      } else if (item.rsAverage > 0) {
        relativeStrengthComparison = "Stock > Nifty (Sector Outrun)";
      }

      // Readjust Combined Rank Score using Sector Relative Strength (Priority 3)
      const sectorStrength = mappedSector.sectorStrengthScore;
      const sectorRotationBonus = Math.min(10, sectorRSVsNifty > 5 ? 10 : sectorRSVsNifty > 3 ? 5 : 0);
      const adxComponent = scoreAdx(item.adx?.adx);
      const volumeSurgeComponent = scoreVolumeSurge(item.volumeRatio);
      const nearHighComponent = scoreNearHigh(item.distanceFrom52WeekHighPct ?? 100);
      const trendQuality = Math.min(100, Math.round(
        (item.aboveEMA20 ? 18 : 0) +
        (item.aboveEMA50 ? 18 : 0) +
        (item.aboveEMA200 ? 18 : 0) +
        (item.emaStackBullish ? 18 : 0) +
        adxComponent * 0.28
      ));
      const volumeConfirmation = Math.min(100, Math.round(volumeSurgeComponent * 0.9 + (item.deliveryRatio > 1 ? 10 : 0)));
      const breakoutQuality = Math.min(100, Math.round(
        nearHighComponent * 0.55 +
        (item.isBreakout ? 25 : 0) +
        (item.vcpScore || 0) * 0.2
      ));
      const volatilityStability = item.atrEstimated
        ? 50
        : Math.max(0, Math.min(100, Math.round(100 - Math.abs((item.atrPercent ?? 4) - 2.5) * 22 - Math.max(0, Math.abs(item.changePercent) - 4) * 8)));
      const institutionalParticipation = Math.min(100, Math.round((item.institutionalAccumulationScore ?? 35) + (item.institutionalAccumulationActive ? 10 : 0)));
      // Legacy field name retained for API compatibility. This is a heuristic
      // setup-quality score, not a statistically calibrated confidence value.
      const confidenceScore = Math.min(100, Math.round(
        (item.dataCompletenessScore ?? 100) * 0.30 +
        trendQuality * 0.30 +
        volumeConfirmation * 0.20 +
        sectorStrength * 0.20
      ));
      // Base final score totals 100%: momentum 38%, trend 28%, volume 14%,
      // volatility 10%, institutional participation 5%, breakout quality 5%.
      const baseFinalScore = Math.round(
        item.momentumScore * 0.38 +
        trendQuality * 0.28 +
        volumeConfirmation * 0.14 +
        volatilityStability * 0.10 +
        institutionalParticipation * 0.05 +
        breakoutQuality * 0.05
      );
      // Sector rotation is a separate, explicitly capped bonus.
      const finalScore = Math.min(100, baseFinalScore + sectorRotationBonus);
      const qualificationTier = finalScore >= 85 ? "Tier A" : finalScore >= 75 ? "Tier B" : finalScore >= 65 ? "Tier C" : "Rejected";
      const combinedRankScore = Math.min(100, Math.round((sectorStrength * 0.25) + (finalScore * 0.75) + (stockOverSectorOverNifty ? 4 : 0)));

      return {
        ...item,
        stockRSVsSector,
        sectorMedianRS: parseFloat(sectorMedianRS.toFixed(2)),
        rsVsSector,
        tripleBadge,
        sectorRelativeStrengthVsNifty: (sectorRSVsNifty >= 0 ? "+" : "") + sectorRSVsNifty.toFixed(2) + "%",
        sectorStrengthToday: sectorStrength,
        sectorStrengthWeekly: null,
        sectorStrengthWeeklyLabel: "Weekly strength unavailable",
        relativeStrengthComparison,
        stockOverSectorOverNifty,
        sectorRotationBonus,
        adxComponent,
        volumeSurgeComponent,
        nearHighComponent,
        breakoutQuality,
        trendQuality,
        volumeConfirmation,
        volatilityStability,
        institutionalParticipation,
        confidenceScore,
        setupQualityScore: confidenceScore,
        baseFinalScore,
        finalScore,
        qualificationTier,
        tier: qualificationTier.replace("Tier ", ""),
        combinedRankScore
      };
    });
    const scannerSections = classifyIntoSections(rankedResults, marketRegimeCode);

    const institutionalQualifiedResults = rankedResults.filter(item => {
      const macdPositive = item.macdSignal === undefined || item.macd >= item.macdSignal;
      const atrInRange = item.atrPercent === undefined || (item.atrPercent >= 1.5 && item.atrPercent <= 4);
      const trendAligned = item.aboveEMA20 && item.aboveEMA50 && item.aboveEMA200 && item.emaStackBullish;
      const positiveTimeframes = item.oneWeekUptrend && item.monthlyUptrend && item.threeMonthUptrend;
      const controlledVolatility = Math.abs(item.changePercent) <= 8 && atrInRange;
      const buyableEntry = item.priceAboveEma20Pct <= 10;

      if (item.dataCompletenessScore < MIN_DATA_COMPLETENESS) {
        exclusions.dataQuality++;
        exclusions.totalCount++;
        return false;
      }
      if (!controlledVolatility || !buyableEntry) {
        exclusions.volatility++;
        exclusions.totalCount++;
        return false;
      }
      const momentumQualified = item.finalScore >= 65 &&
        (item.qualificationTier === "Tier A" || item.qualificationTier === "Tier B" || item.qualificationTier === "Tier C") &&
        item.aboveEMA20 &&
        (trendAligned || positiveTimeframes || item.near52WeekHigh) &&
        item.rsi >= Math.max(45, regimeThresholds.rsiMin - 10) &&
        item.rsi <= 78 &&
        macdPositive;
      if (!momentumQualified) {
        exclusions.momentum++;
        exclusions.totalCount++;
      }
      return momentumQualified;
    });

    // Sort by combinedRankScore descending
    institutionalQualifiedResults.sort((a, b) => b.combinedRankScore - a.combinedRankScore);
    const deepMomentumTop300 = institutionalQualifiedResults.slice(0, MAX_MOMENTUM_UNIVERSE);

    // Limit active list to top 25 momentum opportunities
    const finalRanked = deepMomentumTop300.slice(0, 25).map((item, index) => ({
      ...item,
      rank: index + 1
    }));
    finalRanked.forEach(item => {
      item.momentumTrend = getMomentumTrend(item.ticker, item.finalScore ?? item.momentumScore, item.currentPrice, item.rank);
    });
    const nearQualification = rankedResults
      .filter(item => item.qualificationTier === "Tier C" && (item.dataCompletenessScore ?? 0) >= MIN_DATA_COMPLETENESS)
      .sort((a, b) => b.finalScore - a.finalScore)
      .slice(0, 10)
      .map((item, index) => ({
        ...item,
        rank: index + 1,
        momentumTrend: getMomentumTrend(item.ticker, item.finalScore ?? item.momentumScore, item.currentPrice, index + 1)
      }));

    // Top 5 Highlight: reuse scanner-calculated live-history values only.
    const top5Highlights = finalRanked.slice(0, 5).map((item) => {
      return {
        ticker: item.ticker,
        name: item.name,
        rank: item.rank,
        probabilityUpside: item.breakoutProbability,
        setupProbabilityScore: item.breakoutProbability,
        expectedGainToday: item.expectedIntradayGain,
        expectedGainThisWeek: item.expectedSwingGain,
        confidenceScore: item.confidenceScore,
        setupQualityScore: item.confidenceScore
      };
    });

    // Smart Money filters: Institutional accumulation (CLV, Delivery, RVOL)
    let smartMovers = finalRanked.filter(s => s.institutionalAccumulationActive || s.deliveryPercentage >= 45);
    if (smartMovers.length < 5) {
      smartMovers = finalRanked.slice(0, 6);
    }
    smartMovers.sort((a, b) => b.deliveryPercentage - a.deliveryPercentage);

    const liveScannerTables = buildLiveScannerTables(rankedResults);

    // Scopes for Custom Categories
    const highestConviction = [...rankedResults]
      .filter(stock =>
        (stock.volumeRatio || 0) >= 3.0 &&
        (stock.changePercent || 0) >= 2.0 &&
        (stock.deliveryPercentage || 0) >= 65 &&
        (stock.finalScore ?? 0) >= 80 &&
        stock.ema20 > stock.ema50 &&
        stock.ema50 > stock.ema200 &&
        (stock.greenSignalScore || 0) >= 65
      )
      .sort((a, b) => (b.greenSignalScore || 0) - (a.greenSignalScore || 0))
      .slice(0, 3)
      .map(stock => ({
        ...stock,
        scannerLabel: "HIGHEST CONVICTION",
        signalBar: Math.max(0, Math.min(100, stock.greenSignalScore || 0)),
        signalBarLabel: "CONVICTION SCORE"
      }));
    const volumeExplosion = [...finalRanked].sort((a, b) => b.volumeRatio - a.volumeRatio).slice(0, 6);
    let freshBreakouts = finalRanked.filter(s => s.isBreakout);
    if (freshBreakouts.length < 6) {
      freshBreakouts = [...freshBreakouts, ...finalRanked.filter(s => s.breakoutType !== "None" || s.near52WeekHigh)].slice(0, 6);
    }
    const earlyStage = [...finalRanked].filter(s => s.rsi >= 44 && s.rsi <= 66 && s.volumeRatio >= 1.1).slice(0, 6);
    const emergingBreakouts = [...nearQualification, ...freshBreakouts]
      .filter(s => s.vcpScore >= 55 || s.breakoutType === "20D High Breakout" || s.breakoutType === "50D High Breakout")
      .sort((a, b) => b.finalScore - a.finalScore)
      .slice(0, 3);
    const institutionalAccumulation = [...finalRanked]
      .filter(s => s.institutionalAccumulationActive || s.accumRating === "Strong Accumulation")
      .sort((a, b) => b.institutionalParticipation - a.institutionalParticipation)
      .slice(0, 3);
    stage2Totals.batchRankingScoringMs = nowMs() - batchRankingStartedAt;
    const stage2WallTimeMs = nowMs() - stage2StartedAt;
    const buildOperationSummary = (label: string, field: keyof Pick<Stage2StockProfile, "fetchLiveChartMs" | "calculateIndicatorsMs" | "weeklyCalculationsMs" | "scoringMs" | "catalystNewsReasonMs">, totalMs: number) => {
      const values = stage2Profiles.map(profile => profile[field]).filter(value => value > 0);
      return {
        Operation: label,
        "Total Time": formatMs(totalMs),
        "% of Scan": `${((totalMs / Math.max(stage2WallTimeMs, 1)) * 100).toFixed(1)}%`,
        Avg: formatMs(values.length ? totalMs / values.length : 0),
        P95: formatMs(percentile(values, 95)),
        Calls: values.length
      };
    };
    const stage2OperationSummary = [
      buildOperationSummary("Chart fetches", "fetchLiveChartMs", stage2Totals.fetchLiveChartMs),
      buildOperationSummary("Indicator calculations", "calculateIndicatorsMs", stage2Totals.calculateIndicatorsMs),
      buildOperationSummary("Weekly calculations", "weeklyCalculationsMs", stage2Totals.weeklyCalculationsMs),
      buildOperationSummary("Per-stock scoring", "scoringMs", stage2Totals.scoringMs),
      buildOperationSummary("Catalyst/news calls", "catalystNewsReasonMs", stage2Totals.catalystNewsReasonMs),
      {
        Operation: "Batch ranking/scoring",
        "Total Time": formatMs(stage2Totals.batchRankingScoringMs),
        "% of Scan": `${((stage2Totals.batchRankingScoringMs / Math.max(stage2WallTimeMs, 1)) * 100).toFixed(1)}%`,
        Avg: formatMs(stage2Totals.batchRankingScoringMs),
        P95: formatMs(stage2Totals.batchRankingScoringMs),
        Calls: 1
      }
    ];
    const slowestStocks = [...stage2Profiles]
      .sort((a, b) => b.totalStockDurationMs - a.totalStockDurationMs)
      .slice(0, 20)
      .map(profile => ({
        ticker: profile.ticker,
        status: profile.status,
        reason: profile.rejectReason || "",
        total: formatMs(profile.totalStockDurationMs),
        fetch: formatMs(profile.fetchLiveChartMs),
        indicators: formatMs(profile.calculateIndicatorsMs),
        weekly: formatMs(profile.weeklyCalculationsMs),
        scoring: formatMs(profile.scoringMs),
        catalyst: formatMs(profile.catalystNewsReasonMs),
        provider: profile.providerUsed || "",
        history: profile.historyLength || 0
      }));
    const topChartDelays = [...stage2Profiles]
      .sort((a, b) => b.fetchLiveChartMs - a.fetchLiveChartMs)
      .slice(0, 5)
      .map(profile => ({ ticker: profile.ticker, fetch: formatMs(profile.fetchLiveChartMs), status: profile.status, provider: profile.providerUsed || "" }));
    const topCatalystDelays = [...stage2Profiles]
      .sort((a, b) => b.catalystNewsReasonMs - a.catalystNewsReasonMs)
      .slice(0, 5)
      .map(profile => ({ ticker: profile.ticker, catalyst: formatMs(profile.catalystNewsReasonMs), status: profile.status }));
    const topCpuBottlenecks = [...stage2Profiles]
      .map(profile => ({
        ticker: profile.ticker,
        cpuMs: profile.calculateIndicatorsMs + profile.weeklyCalculationsMs + profile.scoringMs,
        indicators: profile.calculateIndicatorsMs,
        weekly: profile.weeklyCalculationsMs,
        scoring: profile.scoringMs,
        status: profile.status
      }))
      .sort((a, b) => b.cpuMs - a.cpuMs)
      .slice(0, 5)
      .map(profile => ({
        ticker: profile.ticker,
        cpu: formatMs(profile.cpuMs),
        indicators: formatMs(profile.indicators),
        weekly: formatMs(profile.weekly),
        scoring: formatMs(profile.scoring),
        status: profile.status
      }));
    const avgStockWallMs = stage2Profiles.length > 0
      ? stage2Profiles.reduce((sum, profile) => sum + profile.totalStockDurationMs, 0) / stage2Profiles.length
      : 0;
    const estimateScanMs = (count: number) => (avgStockWallMs * count) / Math.max(EXPENSIVE_API_CONCURRENCY, 1);
    const estimatedStage2Durations = [300, 200, 100, 50].map(count => ({
      candidates: count,
      estimatedWallTime: formatMs(estimateScanMs(count))
    }));
    if (DEBUG_SCANNER) {
      console.log("STAGE 2 PROFILING REPORT");
      console.log(`Stage 2 candidates: ${candidates.length}`);
      console.log(`Stage 2 wall time: ${formatMs(stage2WallTimeMs)}`);
      console.log(`Passed: ${stage2Profiles.filter(profile => profile.status === "passed").length}`);
      console.log(`Rejected: ${stage2Profiles.filter(profile => profile.status === "rejected").length}`);
      console.log(`Failed: ${stage2Profiles.filter(profile => profile.status === "failed").length}`);
      console.table(stage2OperationSummary);
      console.log("Slowest 20 Stage 2 stocks");
      console.table(slowestStocks);
      console.log("Top 5 chart fetch delays");
      console.table(topChartDelays);
      console.log("Top 5 catalyst/news delays");
      console.table(topCatalystDelays);
      console.log("Top 5 CPU bottlenecks");
      console.table(topCpuBottlenecks);
      console.log("Estimated Stage 2 durations at current concurrency");
      console.table(estimatedStage2Durations);
    }
    const averageApiResponseTimeMs = liveDataSuccess > 0 ? Math.round(totalFetchTimeMs / liveDataSuccess) : 0;
    const scannerPerformance = updateScannerPerformanceLedger(finalRanked);
    const scanId = `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    queueCatalystsForScan(scanId, finalRanked);
    const responseTimestamp = new Date().toISOString();
    const responseMarketOpenMins = getMarketOpenMinutes();
    const responseEarlyMarket = responseMarketOpenMins >= 0 && responseMarketOpenMins < 45;
    const responseMarketSession = getMarketSession();

    const scannerResponse = {
      scanId,
      scannerModelVersion: SCANNER_MODEL_VERSION,
      timestamp: responseTimestamp,
      earlyMarket: responseEarlyMarket,
      scanMode: responseEarlyMarket ? "Early market mode" : "Full filter mode",
      lastScanDisplay: `Last scan: ${new Date(responseTimestamp).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })} — ${responseEarlyMarket ? "Early market mode" : "Full filter mode"}`,
      marketSession: responseMarketSession,
      scannerLifecycle: {
        state: responseMarketSession.isOpen ? "ACTIVE" : "FROZEN",
        message: responseMarketSession.isOpen
          ? "Market open. Snapshot validated and scanner remains active."
          : "Market closed. Final validated scan saved and scanner is frozen."
      },
      scannedCount: candidates.length,
      passedCount: finalRanked.length,
      cacheState: {
        servedFromCache: false,
        fullScanTtlSeconds: SCANNER_RESULT_CACHE_TTL_MS / 1000,
        fullScanStartedAt: lastDiscoveryTimestamp,
        generatedAt: new Date().toISOString()
      },
      scanQuality: {
        universe: candidates.length,
        liveDataSuccess,
        liveDataFailed,
        coveragePercent,
        minimumRequired: minimumLiveSuccess,
        providerChain: LIVE_DATA_PROVIDERS.map(provider => provider.name),
        failedTickers: failedLiveTickers.slice(0, 50),
        providerCounts,
        averageApiResponseTimeMs,
        cacheTtl: {
          priceDataSeconds: PRICE_CACHE_TTL_MS / 1000,
          indicatorMinutes: INDICATOR_CACHE_TTL_MS / 60000,
          fundamentalsHours: FUNDAMENTAL_CACHE_TTL_MS / 3600000
        }
      },
      universeHealth: {
        stage: "Stage 1: NSE universe -> NSE pre-open snapshot -> candidate score (liquidity 30%, volume 25%, high proximity 25%, RS 20%) -> top 300",
        stage1ScoringWeights: {
          liquidity: 30,
          volumeExpansion: 25,
          highProximity: 25,
          relativeStrength: 20
        },
        stage2: "Stage 2: 300 stocks -> OHLCV/RS/RSI/MACD/breakout detection -> ranked live scanner results",
        provider: "NSE Direct",
        universeSource,
        nseUniverseCount,
        totalStocksDiscovered: discoveryUniverse.length,
        coreUniverseCount: coreUniverse.length,
        dynamicUniverseCount,
        watchlistCount: userUniverse.length,
        top300CandidateCount: prequalifiedCandidates.length,
        top500CandidateCount: prequalifiedCandidates.length,
        stage2CandidateFloor: 30,
        stage2CandidateCap: 300,
        stage2FloorQualifiedCount: thresholdQualifiedCandidates.length,
        final300ScannerCount: deepMomentumTop300.length,
        dataFailures: discoveryDataFailures,
        fetchSuccessRate: discoveryUniverse.length > 0
          ? parseFloat((((discoveryUniverse.length - discoveryDataFailures) / discoveryUniverse.length) * 100).toFixed(1))
          : 0,
        quoteDiagnostics: quoteDiagnostics ? {
          requested: quoteDiagnostics.requested,
          chunkSize: quoteDiagnostics.chunkSize,
          chunks: quoteDiagnostics.chunks,
          successCount: quoteDiagnostics.successCount,
          failureCount: quoteDiagnostics.failureCount,
          failureBuckets: quoteDiagnostics.failureBuckets,
          batchFailures: quoteDiagnostics.batchFailures.slice(0, 20).map((batch: any) => ({
            ...batch,
            symbols: batch.symbols.slice(0, 10)
          })),
          first100FailedSymbols: quoteDiagnostics.failedSymbols.slice(0, 100),
          sampleSuccesses: quoteDiagnostics.sampleSuccesses
        } : null,
        quickFilters: {
          minPrice: MIN_DISCOVERY_PRICE,
          minAdtvCr: MIN_DISCOVERY_ADTV_CR,
          minAverageVolume: MIN_DISCOVERY_AVG_VOLUME,
          minMarketCapCr: MIN_DISCOVERY_MARKET_CAP_CR,
          marketCapStage: "Deferred because NSE bulk pre-open returns marketCap as '-'",
          quoteMissing: discoveryFilterStats.quoteMissing || 0,
          priceFiltered: discoveryFilterStats.priceFiltered || 0,
          liquidityFiltered: discoveryFilterStats.liquidityFiltered || 0,
          volumeFiltered: discoveryFilterStats.volumeFiltered || 0,
          marketCapFiltered: discoveryFilterStats.marketCapFiltered || 0
        },
        lastDiscoveryTimestamp,
        promotedCoreCount: promotedCoreUniverse.size
      },
      systemHealth: {
        stocksConsidered: candidates.length,
        stocksSuccessfullyFetched: liveDataSuccess,
        stocksRejectedDataFailure: liveDataFailed + exclusions.dataQuality,
        stocksRejectedLiquidity: exclusions.lowLiquidity + exclusions.lowVolumeConfirmation + exclusions.lowPrice + exclusions.lowMarketCap,
        stocksRejectedMomentum: exclusions.momentum,
        stocksRejectedVolatility: exclusions.volatility + exclusions.circuitRisk,
        fetchSuccessRate: coveragePercent,
        screeningEfficiency: candidates.length > 0 ? parseFloat(((finalRanked.length / candidates.length) * 100).toFixed(1)) : 0,
        dataProviderUsed: "NSE Direct",
        providerCounts,
        averageApiResponseTimeMs,
        lastScanTimestamp: new Date().toISOString()
      },
      top5: top5Highlights,
      tables: liveScannerTables,
      results: finalRanked,
      nearQualification,
      sectors: sectorsArray,
      smartMoney: smartMovers,
      exclusions: exclusions, // Return summary exclusions details (One thing I would remove)
      marketRegime: {
        status: marketRegime === "Bull Market" || marketRegime === "Neutral Market" ? "Risk-On" : "Risk-Off",
        regime: marketRegimeCode,
        regimeLabel: marketRegime,
        detectorLabel: regimeThresholds.label,
        activeThresholds: regimeThresholds,
        niftyPrice,
        niftyChangePercent: parseFloat(niftyChangePct.toFixed(2)),
        statusText: niftyStatusText,
        niftyRSComposite: parseFloat(niftyRSComposite.toFixed(2))
      },
      scannerSections,
      highestConviction,
      volumeExplosion,
      freshBreakouts,
      earlyStage,
      emergingBreakouts,
      institutionalAccumulation,
      scannerPerformance
    };

    const scannerQuoteSuccessRate = discoveryUniverse.length > 0 && quoteDiagnostics
      ? quoteDiagnostics.successCount / discoveryUniverse.length
      : 1;
    putScanJob({
      scanId,
      modelVersion: SCANNER_MODEL_VERSION,
      status: "COMPLETED",
      tradingDate: new Date(responseTimestamp).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      mode: responseEarlyMarket ? "Early market mode" : "Full filter mode",
      marketSession: responseMarketSession.isOpen ? "ACTIVE" : "FROZEN",
      stage1Count: discoveryUniverse.length,
      stage2Count: candidates.length,
      passedCount: finalRanked.length,
      startedAt: new Date(scanStartedAt).toISOString(),
      completedAt: new Date().toISOString(),
      durationMs: Date.now() - scanStartedAt
    }).catch(error => {
      console.warn("[SCANNER] Failed to persist scan job to DynamoDB:", error instanceof Error ? error.message : error);
    });
    persistScannerPredictions(scannerResponse).catch(error => {
      console.warn("[SCANNER] Failed to persist scanner predictions to DynamoDB:", error instanceof Error ? error.message : error);
    });
    if (scannerQuoteSuccessRate >= 0.1) {
      writeCache(scannerResultCache, scannerCacheKey, scannerResponse);
      currentActiveScannerSnapshots.set(scannerCacheKey, scannerResponse);
    } else {
      console.warn(`Skipping scanner result cache because Stage 1 quote success rate is ${(scannerQuoteSuccessRate * 100).toFixed(1)}%`);
    }
    runtimeMetrics.scansCompleted++;
    runtimeMetrics.lastScanDurationMs = Date.now() - scanStartedAt;
    runtimeMetrics.lastScanCompletedAt = new Date().toISOString();
    runtimeMetrics.lastScanMemoryMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    completeScan?.(scannerResponse);
    scannerInFlight = null;
    res.json({
      ...scannerResponse,
      runtimeHealth: getRuntimeHealth()
    });
  } catch (error) {
    runtimeMetrics.scansFailed++;
    runtimeMetrics.lastScanError = (error as Error).message || String(error);
    runtimeMetrics.lastScanDurationMs = runtimeMetrics.lastScanStartedAt
      ? Date.now() - new Date(runtimeMetrics.lastScanStartedAt).getTime()
      : 0;
    failScan?.(error);
    scannerInFlight = null;
    console.error("Dashboard scan backend failed:", error);
    res.status(500).json({ error: "Quantitative momentum scanner failed to compile live indicators" });
  }
});

app.get("/api/scanner-predictions/open", async (_req, res) => {
  try {
    const predictions = await listScannerPredictions("OPEN", 250);
    res.json({ predictions });
  } catch (error) {
    res.status(503).json({ error: "Failed to load open scanner predictions", detail: error instanceof Error ? error.message : String(error) });
  }
});

app.get("/api/scanner-predictions/completed", async (_req, res) => {
  try {
    const all = await listScannerPredictions(undefined, 500);
    const predictions = all.filter(item => item.status === "GOAL_ACHIEVED" || item.status === "STOP_HIT" || item.status === "EXPIRED");
    res.json({ predictions });
  } catch (error) {
    res.status(503).json({ error: "Failed to load completed scanner predictions", detail: error instanceof Error ? error.message : String(error) });
  }
});

app.get("/api/scanner-performance/summary", async (_req, res) => {
  try {
    const predictions = await listScannerPredictions(undefined, 750);
    res.json(summarizeScannerPerformance(predictions));
  } catch (error) {
    res.status(503).json({ error: "Failed to load scanner performance summary", detail: error instanceof Error ? error.message : String(error) });
  }
});

app.post("/api/scanner-predictions/evaluate", async (_req, res) => {
  try {
    const result = await evaluateOpenScannerPredictions();
    res.json(result);
  } catch (error) {
    res.status(503).json({ error: "Failed to evaluate scanner predictions", detail: error instanceof Error ? error.message : String(error) });
  }
});

// 3. POST /api/analyze
// Takes calculated stock details and calls Gemini AI to get deep strategist predictions
app.post("/api/analyze", async (req, res) => {
  const { ticker, currentPrice, sector } = req.body;

  if (!ticker) {
    return res.status(400).json({ error: "Ticker parameter is required" });
  }

  try {
  // Fetch full history to compute robust indicators
  const history = await fetchLiveChart(ticker);
  const indicators = calculateIndicators(history, ticker);
  const { rsi, sma20, avgVolume20, isBreakout, macd, bollingerBands, stochastic, sentiment } = indicators;
  const latest = history[history.length - 1] || { volume: 0, close: currentPrice, open: currentPrice };
  const prev = history[history.length - 2] || latest;
  const volume = latest.volume;
  const changePercent = prev.close !== 0 ? parseFloat((((latest.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;

  // Generate quantitative local rules if AI key is missing or failed
  const baseSupport = bollingerBands.lowerBand || currentPrice * 0.96;
  const baseResistance = bollingerBands.upperBand || currentPrice * 1.05;

  let localAction: 'BUY' | 'HOLD' | 'AVOID' = 'HOLD';
  let localConfidence = 5;

  // Technical crossovers & patterns
  const isMacdBullish = macd.macdLine > macd.signalLine;
  const isStochBullish = stochastic.percentK > stochastic.percentD;
  const isStochOversoldCrossover = stochastic.status === "Oversold Bullish Crossover";
  const isNearBollingerLower = bollingerBands.percentB < 0.35;
  
  // Refined BUY criteria: Breakout with RSI sweet spot OR oversold rebound with stochastic trigger
  let buyScore = 0;
  if (isBreakout && rsi >= 40 && rsi <= 60) buyScore += 3;
  if (isMacdBullish) buyScore += 1.5;
  if (isStochBullish) buyScore += 1;
  if (isStochOversoldCrossover) buyScore += 2;
  if (isNearBollingerLower) buyScore += 1;
  if (sentiment.sentiment === 'POSITIVE') buyScore += 2;
  else if (sentiment.sentiment === 'NEGATIVE') buyScore -= 3;

  let localReason = "";

  if (rsi > 70 || stochastic.percentK > 85) {
    localAction = 'HOLD';
    localConfidence = Math.max(3, Math.min(8, 6 + (sentiment.sentiment === 'POSITIVE' ? 1 : sentiment.sentiment === 'NEGATIVE' ? -2 : 0)));
    localReason = `Strategist Alert: Overextended overbought profile. RSI-14 is ${rsi} & Stochastic %K is ${stochastic.percentK}%, signaling potential exhaustion. News sentiment is ${sentiment.sentiment} with headlines such as "${sentiment.headlines[0] || ''}". Advise HOLDing positions. Technical support sits at ₹${baseSupport.toFixed(2)}, expect selling pressure around ₹${baseResistance.toFixed(2)}. Avoid chasing fresh entries.`;
  } else if (rsi < 35 && sentiment.sentiment === 'NEGATIVE') {
    localAction = 'AVOID';
    localConfidence = Math.max(1, Math.min(4, 3 + (sentiment.sentiment === 'NEGATIVE' ? -1 : 0)));
    localReason = `Strategist Alert: Bearish markdown structures dominate. RSI of ${rsi} shows deep weakness, exacerbated by negative news headlines like "${sentiment.headlines[0] || ''}". MACD line (${macd.macdLine}) lies below Signal line (${macd.signalLine}), confirming accelerating downward momentum. Bollinger lower limit touched. Recommend AVOID to conserve capital.`;
  } else if (buyScore >= 5 && rsi <= 65) {
    localAction = 'BUY';
    localConfidence = Math.max(5, Math.min(10, 7 + (sentiment.sentiment === 'POSITIVE' ? 2 : sentiment.sentiment === 'NEGATIVE' ? -3 : 0)));
    localReason = `Breakout and Momentum Aligned: High-conviction BUY. Key indicators match clean breakout criteria: stock is trading above its SMA-20 (₹${sma20.toFixed(2)}) with strong volume backing. MACD indicates a bullish crossover (${macd.status}) with positive momentum. Stochastic Oscillator supports this with positive momentum (%K: ${stochastic.percentK}%, %D: ${stochastic.percentD}%). Sentiment analysis is positive: "${sentiment.headlines[0] || ''}". Technical support at ₹${baseSupport.toFixed(2)}, expecting resistance breakout targets towards ₹${baseResistance.toFixed(2)}.`;
  } else {
    localAction = 'HOLD';
    localConfidence = Math.max(3, Math.min(7, 5 + (sentiment.sentiment === 'POSITIVE' ? 1 : sentiment.sentiment === 'NEGATIVE' ? -1 : 0)));
    localReason = `Consolidation zone: Asset is rangebound near SMA-20 of ₹${sma20.toFixed(2)}. Bollinger Bands are narrowing into a squeeze. MACD is ${macd.status} with low volume, and Stochastic is neutral. News sentiment is ${sentiment.sentiment}, noting recent headline "${sentiment.headlines[0] || ''}". Recommend HOLD pending clearer breakout triggers. Support stands at ₹${baseSupport.toFixed(2)}, resistance at ₹${baseResistance.toFixed(2)}.`;
  }

  if (!ai) {
    // Return high-quality analytical report generated locally
    return res.json({
      ticker,
      action: localAction,
      confidence: localConfidence,
      reason: localReason + " [Report computed using Quant Rule-Engine]",
      supportLevel: parseFloat(baseSupport.toFixed(2)),
      resistanceLevel: parseFloat(baseResistance.toFixed(2)),
      apiUsed: "Local Quantitative Model"
    });
  }

  try {
    const prompt = `You are a Senior Quantitative Analyst & Indian Equity Strategist.
Analyze the following NSE/BSE stock metrics for ${ticker}:
- Current Price: INR ${currentPrice}
- 20-day Simple Moving Average (SMA-20): INR ${sma20}
- Current Volume: ${volume}
- 20-day Average Daily Volume: ${avgVolume20}
- Relative Strength Index (RSI-14): ${rsi}
- Technical Breakout Identified: ${isBreakout ? 'YES' : 'NO'}
- Daily Return Change: ${changePercent}%
- Sector category: ${sector || 'General'}

ADVANCED TECHNICAL INDICATORS (OHLCV DATA):
- MACD Line: ${macd.macdLine}
- MACD Signal Line: ${macd.signalLine}
- MACD Histogram: ${macd.histogram}
- MACD Trend Status: ${macd.status}
- Bollinger Bands: Upper Band = ₹${bollingerBands.upperBand}, Middle Band = ₹${bollingerBands.middleBand}, Lower Band = ₹${bollingerBands.lowerBand}, position within bands (%B) = ${bollingerBands.percentB}
- Stochastic Oscillator: %K = ${stochastic.percentK}%, %D = ${stochastic.percentD}%
- Stochastic status: ${stochastic.status}

RECENT FINANCIAL NEWS HEADLINES (Indian Sources like Economic Times, Livemint, Moneycontrol):
${sentiment.headlines.map(line => `- "${line}"`).join("\n")}
- Synthesized News Sentiment Score: ${sentiment.sentiment} (Score weight: ${sentiment.score})

CRITICAL TRADING CONSTRAINTS & INSTRUCTIONS:
1. Integrate the calculations of MACD, Bollinger Bands, and Stochastic Oscillator along with RSI and volume ratios into your trading assessment.
2. Refine your recommendation ('BUY', 'HOLD', 'AVOID') considering crossovers and divergences.
   - True breakout requires: (Price > SMA-20 + High Volume ratio >= 1.5x) AND (RSI is in sweet spot 40-60 to avoid oversold/overbought overruns) AND (MACD shows positive crossover or positive histogram) AND (non-negative news).
   - Oversold bounce BUY triggers when: Price rebounds near Bollinger Lower Band (%B < 0.35) AND Stochastic shows an oversold bullish crossover below 25 AND news sentiment is positive.
   - recommend HOLD if price is overextended (RSI > 60 or Stochastic %K > 80) or consolidating.
   - recommend AVOID if the stock is in a bearish down-channel, below key ema/sma structures, or news is negative.
3. Perform news Sentiment Analysis. Prioritize and analyze headlines from reputable Indian sources. Assign a sentiment score and incorporate these findings in the reason. Adjust the setup quality score accordingly.
4. Calculate a heuristic 'Setup Quality Score' on a scale of 1 to 10. Do not describe it as a calibrated probability.
5. Output ONLY a valid JSON response with keys: ticker, action, confidence, and reason. Ensure NO trailing commas and conform strictly to JSON.

Format the output as a valid JSON response:
{
  "ticker": "${ticker}",
  "action": "BUY" | "HOLD" | "AVOID",
  "confidence": <integer 1 to 10>,
  "reason": "<explain deep observations from MACD trends, Bollinger ranges, Stochastic oscillator values, and Indian financial news headlines with associated sentiment metrics>"
}`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          required: ["ticker", "action", "confidence", "reason"],
          properties: {
            ticker: { type: Type.STRING },
            action: { type: Type.STRING, enum: ["BUY", "HOLD", "AVOID"] },
            confidence: { type: Type.INTEGER },
            reason: { type: Type.STRING }
          }
        }
      }
    });

    const parsed = JSON.parse(response.text.trim());
    return res.json({
      ticker: parsed.ticker,
      action: parsed.action,
      confidence: parsed.confidence,
      reason: parsed.reason,
      supportLevel: parseFloat(baseSupport.toFixed(2)),
      resistanceLevel: parseFloat(baseResistance.toFixed(2)),
      apiUsed: "Gemini 3.5 Analytical Suite"
    });
  } catch (error) {
    console.error(`Gemini analysis failed for ${ticker}:`, error);
    // Return calculation engine standard response fallback
    return res.json({
      ticker,
      action: localAction,
      confidence: localConfidence,
      reason: localReason + " [Seeded mathematical fallback compiled due to API connectivity]",
      supportLevel: parseFloat(baseSupport.toFixed(2)),
      resistanceLevel: parseFloat(baseResistance.toFixed(2)),
      apiUsed: "Quant Fallback Engine"
    });
  }
  } catch (error) {
    console.error(`Analyze endpoint failed for ${ticker}:`, error);
    return res.status(503).json({
      ticker,
      action: "HOLD",
      confidence: 1,
      reason: "Live OHLCV data is unavailable for this ticker right now. No AI analysis was generated because FinPulse does not use simulated fallback candles.",
      apiUsed: "Live Data Guard"
    });
  }
});

app.get("/api/live-news/:ticker", async (req, res) => {
  const ticker = String(req.params.ticker || "").trim().toUpperCase();
  if (!ticker) {
    return res.status(400).json({ error: "Ticker parameter is required" });
  }

  try {
    const news = await getCachedNews(ticker);
    return res.json(news);
  } catch {
    return res.json(getFallbackNews(ticker));
  }
});

app.get("/api/catalyst-status/:scanId", (req, res) => {
  cleanupCatalystScanRegistry();
  const scanId = String(req.params.scanId || "");
  const scanEntry = scanCatalystRegistry.get(scanId);
  if (!scanEntry) {
    res.status(404).json({
      scanId,
      error: "Catalyst scan not found or expired",
      catalysts: {}
    });
    return;
  }

  const catalysts = scanEntry.tickers.reduce<Record<string, { catalystNewsReason: string; catalystStatus: CatalystStatus }>>((acc, ticker) => {
    acc[ticker] = getCatalystResponse(ticker);
    return acc;
  }, {});

  res.json({
    scanId,
    queuedTickers: scanEntry.tickers.length,
    activeCatalystWorkers,
    queueLength: catalystQueue.length,
    catalysts
  });
});

app.get("/api/health", async (_req, res) => {
  const database = await getDatabaseHealth();
  res.json({
    ...getRuntimeHealth(),
    server: "healthy",
    database: database.status,
    ...(database.message ? { message: database.message } : {})
  });
});

// Serve frontend build output or hook into Vite dev server
const setupVite = async () => {
  if (process.env.NODE_ENV !== "production") {
    console.log("Injecting Vite dev middleware...");
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
};

ensurePortAvailable(PORT).then(isAvailable => {
  if (!isAvailable) return;
  setupVite().then(() => {
    const server = app.listen(PORT, "0.0.0.0", () => {
      console.log(`FinPulse backend operational on http://0.0.0.0:${PORT}`);
    });
    server.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        console.log(`FinPulse dev server already running on http://localhost:${PORT}.`);
        return;
      }
      throw error;
    });
  });
});
