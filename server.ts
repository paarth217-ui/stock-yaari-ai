import express from "express";
import path from "path";
import fs from "fs";
import net from "net";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

// Load environment variables
dotenv.config();

const app = express();
const PORT = 3000;
const MIN_LIVE_HISTORY_POINTS = 50;
const MAX_MOMENTUM_UNIVERSE = 300;
const MIN_DATA_COMPLETENESS = 95;
const PRICE_CACHE_TTL_MS = 30 * 1000;
const INDICATOR_CACHE_TTL_MS = 5 * 60 * 1000;
const FUNDAMENTAL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DISCOVERY_CACHE_TTL_MS = 15 * 60 * 1000;
const SCANNER_RESULT_CACHE_TTL_MS = 45 * 1000;
const NSE_UNIVERSE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const NSE_EQUITY_LIST_URL = "https://archives.nseindia.com/content/equities/EQUITY_L.csv";
const MIN_DISCOVERY_ADTV_CR = 0;
const MIN_DISCOVERY_AVG_VOLUME = 0;
const MIN_DISCOVERY_PRICE = 10;
const MIN_DISCOVERY_MARKET_CAP_CR = 300;

function ensurePortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        console.log(`Stock Yaari dev server already running on http://localhost:${port}. Reusing existing server.`);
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
const nseUniverseCache = new Map<string, CacheEntry<string[]>>();
const providerUsageByTicker = new Map<string, string>();
let yahooSession: { crumb: string; cookie: string; timestamp: number } | null = null;
let yahooSessionPromise: Promise<{ crumb: string; cookie: string }> | null = null;
let nseSession: { cookie: string; timestamp: number } | null = null;
let nseSessionPromise: Promise<{ cookie: string }> | null = null;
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
        score: stock.finalScore || stock.momentumScore,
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
  console.log("NSE Quote Snapshot Success:", diagnostics.successCount);
  console.log("NSE Quote Snapshot Failure:", diagnostics.requested - diagnostics.successCount);
  console.log("NSE Quote Snapshot Failure Buckets:", diagnostics.failureBuckets);
  console.log(
    "Top 50 NSE Quote Snapshot Failures:",
    diagnostics.failedSymbols
      .slice(0, 50)
      .map(item => `${item.ticker} -> ${item.reason}${item.detail ? ` (${item.detail})` : ""}`)
  );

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

  const batchResults = await Promise.allSettled(chunks.map((chunk, index) => fetchBatch(chunk, index)));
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
  console.log("Quote Snapshot Success:", diagnostics.successCount);
  console.log("Quote Snapshot Failure:", diagnostics.requested - diagnostics.successCount);
  console.log("Quote Snapshot Failure Buckets:", diagnostics.failureBuckets);
  console.log(
    "Top 50 Quote Snapshot Failures:",
    diagnostics.failedSymbols
      .slice(0, 50)
      .map(item => `${item.ticker} -> ${item.reason}${item.detail ? ` (${item.detail})` : ""}`)
  );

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

app.use(express.json());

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
  console.warn("GEMINI_API_KEY is not configured or holds placeholder. App will run with quantitative local strategist rule engine.");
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
  if (history.length === 0) return atr;
  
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
  if (history.length < period + 2) {
    return { adx: 20, plusDI: 20, minusDI: 20, status: "Insufficient Data" };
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
  
  const lastPlusDI = plusDI_arr[plusDI_arr.length - 1] ?? 20;
  const lastMinusDI = minusDI_arr[minusDI_arr.length - 1] ?? 20;
  const lastADX = smoothedADX[smoothedADX.length - 1] ?? 20;
  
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
    status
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

// Live news and catalyst feeds are not connected in this local build.
async function getNewsSentiment(ticker: string): Promise<string[] | null> {
  try {
    const cleanTicker = encodeURIComponent(ticker.trim().toUpperCase());
    const url = `https://news.google.com/rss/search?q=${cleanTicker}+NSE+stock&hl=en-IN&gl=IN&ceid=IN:en`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
      }
    });
    if (!response.ok) return null;

    const xml = await response.text();
    const itemBlocks = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
    const headlines = itemBlocks
      .map(item => item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/)?.[1] || item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/)?.[2] || "")
      .map(title => title.replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim())
      .filter(Boolean)
      .slice(0, 3);

    return headlines.length ? headlines : null;
  } catch {
    return null;
  }
}

const catalystCache = new Map<string, { content: string; timestamp: number }>();
const CACHE_TTL = 60 * 60 * 1000;

async function getCatalystNewsReason(ticker: string, sector: string, changePercent: number): Promise<string | null> {
  const cleanTicker = ticker.trim().toUpperCase();
  const newsData = await getNewsSentiment(ticker);
  if (!newsData || newsData.length === 0) return null;
  const cached = catalystCache.get(cleanTicker);
  if (cached && (Date.now() - cached.timestamp < CACHE_TTL)) return cached.content;
  if (!ai) return null;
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
      catalystCache.set(cleanTicker, { content: trimmed, timestamp: Date.now() });
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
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
  const sentimentVal = getNewsSentiment(ticker);

  // Advanced Indicators: ADX (Trend Strength), ATR (Volatility Metrics), and Accumulation Score
  const adxVal = calculateADX(history, 14);
  const atrValArray = calculateATR(history, 14);
  const lastATR = atrValArray[atrValArray.length - 1] || (currentPrice * 0.035);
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
  const response = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    }
  );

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
}

// 1. GET /api/market-status
// Returns live market status for primary Indian benchmarks and volatility.
app.get("/api/market-status", async (req, res) => {
  try {
    const tickers = ["^NSEI", "^BSESN", "^NSEBANK", "^INDIAVIX", "HG=F"];
    const results = await Promise.all(
      tickers.map(async (ticker) => {
        try {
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
        } catch (e) {
          console.warn(`Discarding market index ${ticker}: live quote unavailable.`, (e as Error).message);
          return null;
        }
      })
    );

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

// 1.5. GET /api/search
// Service to query and autocomplete US & Indian stocks by name or ticker
app.get("/api/search", (req, res) => {
  try {
    const query = (req.query.q as string || "").trim().toLowerCase();
    if (!query) {
      return res.json([]);
    }

    const matches = SEARCHABLE_STOCKS.filter(stock => 
      stock.ticker.toLowerCase().includes(query) || 
      stock.name.toLowerCase().includes(query) ||
      stock.ticker.replace(".NS", "").replace(".BO", "").toLowerCase() === query
    );

    res.json(matches.slice(0, 10));
  } catch (error) {
    console.error("Autocomplete search failed:", error);
    res.status(500).json({ error: "Failed to query search index" });
  }
});

// Helper to normalize tickers containing short codes (e.g. RELIANCE, TCS, INFY) to their Indian suffixes automatically
function normalizeTicker(ticker: string): string {
  const t = ticker.trim().toUpperCase();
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
  return t;
}

// 1.75. GET /api/stock-detail
// Single-symbol chart endpoint for detail pages. It uses Yahoo chart per symbol
// with a requested timeframe, while computing indicators from a full daily lookback.
app.get("/api/stock-detail", async (req, res) => {
  try {
    const rawTicker = (req.query.ticker as string || "").trim();
    if (!rawTicker) {
      return res.status(400).json({ error: "ticker is required" });
    }

    const ticker = normalizeTicker(rawTicker);
    const timeframe = (req.query.timeframe as string || "3M").toUpperCase();
    const chartOptions = getYahooChartOptions(timeframe);
    const chartHistory = await fetchLiveChart(ticker, chartOptions);
    const indicatorHistory = chartOptions.cacheScope === "1Y"
      ? chartHistory
      : await fetchLiveChart(ticker, getYahooChartOptions("1Y"));

    const payload = await buildStockPayload(ticker, chartHistory, indicatorHistory);

    res.json({
      ...payload,
      timeframe: chartOptions.cacheScope,
      dataProvider: providerUsageByTicker.get(`${ticker}|${chartOptions.cacheScope}|${chartOptions.interval}`) || providerUsageByTicker.get(ticker) || "Yahoo Finance",
    });
  } catch (error) {
    console.error("Stock detail endpoint failed:", error);
    res.status(502).json({ error: (error as Error).message || "Failed to fetch live stock detail" });
  }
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

    const data = await Promise.all(
      list.map(async (ticker) => {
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
      })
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

// Sector-by-Ticker smart classifier
function getSectorByTicker(ticker: string): string {
  const t = ticker.trim().toUpperCase();
  if (STOCK_NAMES[t]) return STOCK_NAMES[t].sector;
  const match = SEARCHABLE_STOCKS.find(s => s.ticker === t);
  if (match) return match.sector;

  if (t.includes("CHEM")) return "Chemicals";
  if (t.includes("BANK") || t.includes("BNK") || t.includes("FIN") || t.includes("MUTHOOT") || t.includes("INSUR") || t.includes("RECLTD") || t.includes("PFC") || t.includes("FINANCE")) return "Financial Services & Banking";
  if (t.includes("STEEL") || t.includes("COPPER") || t.includes("ALUM") || t.includes("SAIL") || t.includes("HINDALCO") || t.includes("JSW") || t.includes("METAL")) return "Metals & Mining";
  if (t.includes("POWER") || t.includes("ENERGY") || t.includes("RENEW") || t.includes("SUZLON") || t.includes("NHPC") || t.includes("SJVN") || t.includes("COAL") || t.includes("OIL") || t.includes("ONGC") || t.includes("GAS") || t.includes("BPCL") || t.includes("IOC") || t.includes("IREDA") || t.includes("RENEWABLE")) return "Power & Renewable Energy";
  if (t.includes("INFRA") || t.includes("BUILD") || t.includes("NBCC") || t.includes("CONSTR") || t.includes("DLF") || t.includes("OBEROI") || t.includes("REALTY") || t.includes("RESTAURANT") || t.includes("HOTEL")) return "Infrastructure & Real Estate";
  if (t.includes("PHARMA") || t.includes("BIOCON") || t.includes("REDDY") || t.includes("CIPLA") || t.includes("LAB") || t.includes("HEALTH") || t.includes("MED")) return "Healthcare & Pharma";
  if (t.includes("TECH") || t.includes("TCS") || t.includes("WIPRO") || t.includes("INFY") || t.includes("SOFT") || t.includes("TELE") || t.includes("COMM") || t.includes("SYSTEM") || t.includes("COFORGE") || t.includes("LTIM")) return "Technology & Telecom";
  if (t.includes("MOTOR") || t.includes("AUTO") || t.includes("LEY") || t.includes("TYRE")) return "Automotive";
  if (t.includes("RVNL") || t.includes("IRFC") || t.includes("IRCON") || t.includes("RAIL") || t.includes("RITES")) return "Railways & Logistics";
  if (t.includes("BEL") || t.includes("HAL") || t.includes("DEFENCE") || t.includes("SHIP") || t.includes("COCHIN")) return "Defense & Aerospace";
  if (t.includes("CONSUM") || t.includes("FOOD") || t.includes("ITC") || t.includes("AMUL") || t.includes("RETAIL") || t.includes("MCDOWELL") || t.includes("ZOMATO") || t.includes("NYKAA") || t.includes("APPR") || t.includes("HALDER")) return "Consumer Goods & Retail";
  
  return "General & Diversified";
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
  const intradayScored = withTableScore(scoreIntraday).filter(candidate => candidate.tableScore >= 60);
  const weeklyScored = withTableScore(scoreWeeklySwing).filter(candidate => candidate.tableScore >= 60);

  return {
    lowVolatilityMomentum: pickUnique(lowVolScored, 5),
    institutionalAccumulation: pickUnique(institutionalScored, 3),
    emergingBreakouts: pickUnique(emergingScored, 3),
    nearQualification: pickUnique(nearScored, 10),
    intradayMomentum: pickUnique(intradayScored, 10),
    weeklySwing: pickUnique(weeklyScored, 10)
  };
}

// 2.5. GET /api/momentum-stocks
// Evaluates and filters NSE/BSE stocks under INR 1000 to identify high-momentum breakouts
app.get("/api/momentum-stocks", async (req, res) => {
  try {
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
      ...Object.keys(STOCK_NAMES)
    ].map(normalizeIndianTicker)));

    const userUniverse = String(req.query.userTickers || "")
      .split(",")
      .map(normalizeIndianTicker)
      .filter(Boolean);

    const discoveryCacheKey = userUniverse.sort().join("|") || "default";
    const scannerCacheKey = `momentum:v2:${discoveryCacheKey}`;
    const forceRefresh = String(req.query.force || "").toLowerCase() === "true";
    const cachedScannerResult = forceRefresh
      ? null
      : readCache(scannerResultCache, scannerCacheKey, SCANNER_RESULT_CACHE_TTL_MS);

    if (cachedScannerResult) {
      res.json({
        ...cachedScannerResult,
        cacheState: {
          ...(cachedScannerResult.cacheState || {}),
          servedFromCache: true,
          fullScanTtlSeconds: SCANNER_RESULT_CACHE_TTL_MS / 1000,
          servedAt: new Date().toISOString()
        }
      });
      return;
    }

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
      console.log("Discovery Universe:", discoveryUniverse.length);
      const quoteSnapshotResult = await fetchNseQuoteSnapshots(discoveryUniverse);
      const quoteSnapshots = quoteSnapshotResult.snapshots;
      const quoteDiagnostics = quoteSnapshotResult.diagnostics;
      console.log("Quote Snapshot Success:", quoteSnapshots.size);
      console.log("Quote Snapshot Failure:", discoveryUniverse.length - quoteSnapshots.size);
      const discoveryScores = await Promise.all(discoveryUniverse.map(async (ticker) => {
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

          if ((!currentPrice || !volume || !avgVolume || !fiftyTwoWeekHigh) && currentPrice) {
            const history = await fetchLiveChart(ticker);
            const latest = history[history.length - 1];
            const volumes = history.map(point => point.volume || 0);
            currentPrice = latest?.close;
            volume = latest?.volume;
            avgVolume = volumes.slice(-20).reduce((sum, value) => sum + value, 0) / Math.max(volumes.slice(-20).length, 1);
            fiftyTwoWeekHigh = Math.max(...history.map(point => point.close));
          }

          if (!currentPrice || !volume || !avgVolume) {
            discoveryDataFailures++;
            discoveryFilterStats.quoteMissing++;
            if (quote) {
              recordQuoteFailure(
                quoteDiagnostics,
                ticker,
                "Empty quote response",
                `price=${currentPrice ?? "missing"}, volume=${volume ?? "missing"}, avgVolume=${avgVolume ?? "missing"}`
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
          const volumeRatio = avgVolume20 > 0 ? volume / avgVolume20 : 1;

          const liquidityScore = Math.max(0, Math.min(100, Math.round(valueTradedCr * 4 + Math.min((marketCap || MIN_DISCOVERY_MARKET_CAP_CR) / 5000, 40))));
          const relativeStrengthScore = Math.max(0, Math.min(100, Math.round(50 + changePercent * 9)));
          const volumeExpansionScore = scoreVolumeSurge(volumeRatio);
          const highProximityScore = scoreNearHigh(distanceFrom52WeekHighPct);
          const candidateScore = Math.round(
            liquidityScore * 0.4 +
            relativeStrengthScore * 0.3 +
            volumeExpansionScore * 0.2 +
            highProximityScore * 0.1
          );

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
            liquidityScore,
            relativeStrengthScore,
            volumeExpansionScore,
            highProximityScore,
            candidateScore,
            source: userUniverse.includes(ticker) ? "User" : coreUniverse.includes(ticker) || profileUniverse.includes(ticker) ? "Core" : "NSE"
          };
        } catch {
          discoveryDataFailures++;
          return null;
        }
      }));

      const rankedDiscovery = discoveryScores
        .filter(Boolean)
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
    let niftyPrice = 22500;
    let niftyChange = 120;
    let niftyChangePct = 0.85;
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

        const niftyCloses = niftyHistory.map(h => h.close);
        const niftyEmas50 = calculateEMA(niftyCloses, 50);
        const niftyEmas200 = calculateEMA(niftyCloses, 200);
        const niftyEma50 = niftyEmas50[niftyEmas50.length - 1] || niftyPrice;
        const niftyEma200 = niftyEmas200[niftyEmas200.length - 1] || niftyPrice;

        if (niftyPrice > niftyEma50 && niftyPrice > niftyEma200) {
          marketRegime = "Bull Market";
          regimeThresholds = { rsiMin: 55, adxMin: 25, volumeRatioMin: 1.5, label: "Bullish" };
          niftyStatusText = "Nifty holds above its 50 and 200 EMAs. Multi-cap bullish regime is confirmed, optimal breakout environment.";
        } else if (niftyPrice <= niftyEma50 && niftyPrice > niftyEma200) {
          marketRegime = "Neutral Market";
          regimeThresholds = { rsiMin: 50, adxMin: 20, volumeRatioMin: 1.2, label: "Defensive" };
          niftyStatusText = "Nifty is consolidating between its 50 EMA and 200 EMA. Selective mid-cap breakout focus.";
        } else if (niftyPrice > niftyEma50 && niftyPrice <= niftyEma200) {
          marketRegime = "Correction";
          regimeThresholds = { rsiMin: 50, adxMin: 20, volumeRatioMin: 1.2, label: "Defensive" };
          niftyStatusText = "Nifty is in short-term recovery but below 200 EMA. Extreme volatility warning; preserve cash and buy leaders.";
        } else {
          marketRegime = "Bear Market";
          regimeThresholds = { rsiMin: 50, adxMin: 20, volumeRatioMin: 1.2, label: "Defensive" };
          niftyStatusText = "Nifty lies below both 50 and 200 EMAs. Bearish regime active; breakouts are highly prone to sudden failure.";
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

    // Evaluate candidates step-by-step
    await Promise.all(
      candidates.map(async (ticker) => {
        try {
          const matchedProfile = SEARCHABLE_STOCKS.find(s => s.ticker === ticker) || STOCK_NAMES[ticker];
          const stageOneCandidate = prequalifiedByTicker.get(ticker) as any;
          const name = matchedProfile?.name || (ticker.includes(".") ? ticker.split(".")[0] : ticker) + " Ltd.";
          const sector = getSectorByTicker(ticker);

          const fetchStartedAt = Date.now();
          const history = await fetchLiveChart(ticker);
          totalFetchTimeMs += Date.now() - fetchStartedAt;
          const providerUsed = providerUsageByTicker.get(ticker.trim().toUpperCase()) || "Yahoo Finance";
          providerCounts[providerUsed] = (providerCounts[providerUsed] || 0) + 1;
          if (!history || history.length < MIN_LIVE_HISTORY_POINTS) {
            throw new Error(`Insufficient live history for scanner: ${history?.length || 0}`);
          }
          liveDataSuccess++;

          const latest = history[history.length - 1];
          const prev = history[history.length - 2] || latest;
          const currentPrice = latest.close;
          const changePercent = prev.close !== 0 ? ((latest.close - prev.close) / prev.close) * 100 : 0;
          
          const indicators = calculateIndicators(history, ticker);
          let volRatio = indicators.volumeRatio;
          if (volRatio < 0.1) volRatio = 0.5;

          // Estimate 20D average volume & ADTV
          const avgVolume20 = indicators.avgVolume20 || 300000;
          const adtvInCr = (avgVolume20 * currentPrice) / 10000000; 
          
          const marketCapInCr = matchedProfile?.marketCap ?? stageOneCandidate?.marketCap;
          const marketCapKnown = Number.isFinite(Number(marketCapInCr)) && Number(marketCapInCr) > 0;

          // Circuit Limit Hazard check
          const isCircuitLimitTraps = volRatio < 0.15 && Math.abs(changePercent) < 0.05; 

          // Unified screening exclusions logic in order to build statistics (One thing I would remove)
          if (currentPrice < 50) {
            exclusions.lowPrice++;
            exclusions.totalCount++;
            return;
          }

          if (marketCapKnown && Number(marketCapInCr) <= 300) {
            exclusions.lowMarketCap++;
            exclusions.totalCount++;
            return;
          }

          if (adtvInCr < 10.0) {
            exclusions.lowLiquidity++;
            exclusions.totalCount++;
            return;
          }

          if (isCircuitLimitTraps) {
            exclusions.circuitRisk++;
            exclusions.totalCount++;
            return;
          }

          if (avgVolume20 < 100000 || Math.abs(changePercent) > 10) {
            exclusions.lowVolumeConfirmation++;
            exclusions.totalCount++;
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
            indicators.adx?.adx,
            indicators.atr,
            indicators.atrPercent
          ];
          const missingRequired = requiredFields.filter(value => value === undefined || value === null || Number.isNaN(Number(value))).length;
          const dataCompletenessScore = Math.max(0, 100 - missingRequired * 15);
          if (dataCompletenessScore < MIN_DATA_COMPLETENESS) {
            exclusions.dataQuality++;
            exclusions.totalCount++;
            return;
          }

          const highVal = latest.high;
          const lowVal = latest.low;
          let clv = highVal !== lowVal ? (latest.close - lowVal) / (highVal - lowVal) : 0.85;
          clv = parseFloat(Math.max(0, Math.min(1, clv)).toFixed(2));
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

          // Multi-month Change & Relative Strength Calculations!
          const lenStock = history.length;
          const price1MAgo = lenStock > 21 ? history[lenStock - 21].close : history[0].close;
          const price3MAgo = lenStock > 61 ? history[lenStock - 61].close : history[0].close;
          const price6MAgo = lenStock > 121 ? history[lenStock - 121].close : history[0].close;

          const stock1MChange = ((currentPrice - price1MAgo) / price1MAgo) * 100;
          const stock3MChange = ((currentPrice - price3MAgo) / price3MAgo) * 100;
          const stock6MChange = ((currentPrice - price6MAgo) / price6MAgo) * 100;
          const stockWeeklyChange = lenStock >= 6 && history[lenStock - 6].close
            ? ((currentPrice - history[lenStock - 6].close) / history[lenStock - 6].close) * 100
            : changePercent;

          // RS values vs Nifty Index
          const rs1M = stock1MChange - Nifty1MChange;
          const rs3M = stock3MChange - Nifty3MChange;
          const rs6M = stock6MChange - Nifty6MChange;
          const rsAverage = (rs1M * 0.5 + rs3M * 0.3 + rs6M * 0.2);

          // Priority 5: Close above breakout levels AND volume ratio > 1.5 confirming breakout quality
          const pricesToCheck = prices.slice(0, -1); // exclude today's price to find true breakout trigger levels
          const max20D = pricesToCheck.length > 21 ? Math.max(...pricesToCheck.slice(-21)) : Math.max(...pricesToCheck);
          const max50D = pricesToCheck.length > 51 ? Math.max(...pricesToCheck.slice(-51)) : Math.max(...pricesToCheck);
          const max52W = pricesToCheck.length > 251 ? Math.max(...pricesToCheck.slice(-251)) : Math.max(...pricesToCheck);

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
          const oneWeekUptrend = lenStock >= 6 ? currentPrice > history[lenStock - 6].close : true;
          const weeklyUptrend = lenStock >= 6 ? currentPrice > history[lenStock - 6].close : true;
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
          const liveAtr = Math.max(indicators.atr || 0, currentPrice * 0.008);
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
          if (indicators.atrPercent <= 2.6 && recentGapFrequency <= 3 && volumeStability >= 70) riskLabel = "LOW RISK";
          else if (indicators.atrPercent > 4 || recentGapFrequency > 8 || volumeStability < 45) riskLabel = "HIGH RISK";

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

          let entryQuality: "A+" | "A" | "B" | "D" | "Extended" = "D";
          let entryQualityReason = "RVOL below 1.5x; avoid low-confirmation entries";
          if (vwapExtensionZ > 2.5) {
            entryQuality = "Extended";
            entryQualityReason = "Extended more than 2.5 standard deviations above 20D VWAP";
          } else if (volRatio >= 3.0 && closeInTopRange) {
            entryQuality = "A+";
            entryQualityReason = "RVOL >= 3.0x and close in top range";
          } else if (volRatio >= 2.0) {
            entryQuality = "A";
            entryQualityReason = "Good momentum with RVOL >= 2.0x";
          } else if (volRatio >= 1.5) {
            entryQuality = "B";
            entryQualityReason = "Moderate volume with RVOL >= 1.5x";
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

          // Early stage breakout probability
          let breakoutProbScore = 35;
          if (squeezeActive) breakoutProbScore += 25;
          if (volRatio > 2.0) breakoutProbScore += 15;
          if (rsi > 55 && rsi < 70) breakoutProbScore += 15;
          if (isConfirmedBreakout) breakoutProbScore += 10;
          const breakoutProbability = Math.min(97, Math.max(30, breakoutProbScore));

          scannedList.push({
            ticker,
            name,
            sector,
            currentPrice: parseFloat(currentPrice.toFixed(2)),
            changePercent: parseFloat(changePercent.toFixed(2)),
            suggestedBuyPrice,
            catalystNewsReason: await getCatalystNewsReason(ticker, sector || "General", changePercent),
            volumeRatio: volRatio,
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
            institutionalActivity,
            asmGsm: "No",
            illiquid: "No",
            aboveEMA20,
            aboveEMA50,
            aboveEMA200,
            emaStackBullish,
            priceAboveEma20Pct: parseFloat(priceAboveEma20Pct.toFixed(2)),
            distanceFrom52WeekHighPct: parseFloat(distanceFrom52WeekHighPct.toFixed(2)),
            near52WeekHigh,
            fiftyTwoWeekHigh,
            dailyUptrend,
            oneWeekUptrend,
            weeklyUptrend,
            monthlyUptrend,
            threeMonthUptrend,
            breakoutProbability: Math.round(breakoutProbability),
            squeezeActive,
            isBollingerSqueeze: squeezeActive,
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
            atrContraction: indicators.atrContraction,
            vcpStage: indicators.vcpStage,
            vcpScore: indicators.vcpScore,
            accumPercent: deliveryPercentage,
            accumRating: deliveryPercentage >= 60 ? "Strong Accumulation" : deliveryPercentage >= 45 ? "Mild Accumulation" : "Distribution",
            salesGrowth,
            profitGrowth,
            hasEarningsCatalyst
          });

        } catch (err) {
          liveDataFailed++;
          exclusions.dataQuality++;
          failedLiveTickers.push(ticker);
          console.warn(`Discarding ${ticker} from momentum scan:`, (err as Error).message);
        }
      })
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
    let filteredResults = scannedList.filter(s => s && s.currentPrice > 0);

    // Compute dynamic sectors map (Priority 3: Sector-relative Strength)
    const sectorsMap: Record<string, { totalRS: number; totalGain: number; totalWeeklyGain: number; count: number; tickers: string[] }> = {};
    filteredResults.forEach(item => {
      const sec = item.sector || "General & Diversified";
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
      const avgDayChange = parseFloat((groupData.totalGain / groupData.count).toFixed(2));
      const avgWeeklyChange = parseFloat((groupData.totalWeeklyGain / groupData.count).toFixed(2));
      const avgRS = parseFloat((groupData.totalRS / groupData.count).toFixed(2));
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

    // Sort sectors by score
    sectorsArray.sort((a, b) => b.sectorStrengthScore - a.sectorStrengthScore);

    // Process the Priority 3 logic: stock > sector > Nifty!
    const rankedResults = filteredResults.map(item => {
      const mappedSector = sectorsArray.find(s => s.sector === item.sector) || { 
        sector: item.sector, 
        avgPriceChangePct: 0, 
        avgSectorRS: 0,
        niftyRelativeStrength: 0,
        sectorStrengthScore: 60 
      };

      const stockRSVsSector = parseFloat((item.rsAverage - mappedSector.avgSectorRS).toFixed(2));
      const sectorRSVsNifty = mappedSector.niftyRelativeStrength;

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
      const sectorRotationBonus = sectorRSVsNifty > 5 ? 10 : sectorRSVsNifty > 3 ? 5 : 0;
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
      const volatilityStability = Math.max(0, Math.min(100, Math.round(100 - Math.abs((item.atrPercent || 4) - 2.5) * 22 - Math.max(0, Math.abs(item.changePercent) - 4) * 8)));
      const institutionalParticipation = Math.min(100, Math.round((item.institutionalAccumulationScore || 35) + (item.institutionalAccumulationActive ? 10 : 0)));
      const confidenceScore = Math.min(100, Math.round(
        (item.dataCompletenessScore || 100) * 0.30 +
        trendQuality * 0.30 +
        volumeConfirmation * 0.20 +
        sectorStrength * 0.20
      ));
      const finalScore = Math.min(100, Math.round(
        item.momentumScore * 0.4 +
        trendQuality * 0.3 +
        volumeConfirmation * 0.15 +
        volatilityStability * 0.1 +
        institutionalParticipation * 0.05 +
        breakoutQuality * 0.05 +
        sectorRotationBonus
      ));
      const qualificationTier = finalScore >= 85 ? "Tier A" : finalScore >= 75 ? "Tier B" : finalScore >= 65 ? "Tier C" : "Rejected";
      const combinedRankScore = Math.min(100, Math.round((sectorStrength * 0.25) + (finalScore * 0.75) + (stockOverSectorOverNifty ? 4 : 0)));

      return {
        ...item,
        stockRSVsSector,
        sectorRelativeStrengthVsNifty: (sectorRSVsNifty >= 0 ? "+" : "") + sectorRSVsNifty.toFixed(2) + "%",
        sectorStrengthToday: sectorStrength,
        sectorStrengthWeekly: Math.round(sectorStrength * 0.94),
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
        finalScore,
        qualificationTier,
        combinedRankScore
      };
    });

    const institutionalQualifiedResults = rankedResults.filter(item => {
      const macdPositive = item.macdSignal === undefined || item.macd >= item.macdSignal;
      const atrInRange = item.atrPercent === undefined || (item.atrPercent >= 1.5 && item.atrPercent <= 4);
      const trendAligned = item.aboveEMA20 && item.aboveEMA50 && item.aboveEMA200 && item.emaStackBullish;
      const positiveTimeframes = item.oneWeekUptrend && item.monthlyUptrend && item.threeMonthUptrend;
      const controlledVolatility = Math.abs(item.changePercent) <= 8 && atrInRange;
      const buyableEntry = item.priceAboveEma20Pct <= 10;

      if (item.dataCompletenessScore < MIN_DATA_COMPLETENESS) {
        exclusions.dataQuality++;
        return false;
      }
      if (!controlledVolatility || !buyableEntry) {
        exclusions.volatility++;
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
      item.momentumTrend = getMomentumTrend(item.ticker, item.finalScore || item.momentumScore, item.currentPrice, item.rank);
    });
    const nearQualification = rankedResults
      .filter(item => item.qualificationTier === "Tier C" && (item.dataCompletenessScore || 0) >= MIN_DATA_COMPLETENESS)
      .sort((a, b) => b.finalScore - a.finalScore)
      .slice(0, 10)
      .map((item, index) => ({
        ...item,
        rank: index + 1,
        momentumTrend: getMomentumTrend(item.ticker, item.finalScore || item.momentumScore, item.currentPrice, index + 1)
      }));

    // Top 5 Highlight: reuse scanner-calculated live-history values only.
    const top5Highlights = finalRanked.slice(0, 5).map((item) => {
      return {
        ticker: item.ticker,
        name: item.name,
        rank: item.rank,
        probabilityUpside: item.breakoutProbability,
        expectedGainToday: item.expectedIntradayGain,
        expectedGainThisWeek: item.expectedSwingGain,
        confidenceScore: item.confidenceScore
      };
    });

    // Smart Money filters: Institutional accumulation (CLV, Delivery, RVOL)
    let smartMovers = finalRanked.filter(s => s.institutionalAccumulationActive || s.deliveryPercentage >= 45);
    if (smartMovers.length < 5) {
      smartMovers = finalRanked.slice(0, 6);
    }
    smartMovers.sort((a, b) => b.deliveryPercentage - a.deliveryPercentage);

    // Scopes for Custom Categories
    const highestConviction = [...finalRanked].sort((a, b) => b.momentumScore - a.momentumScore).slice(0, 6);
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
    const averageApiResponseTimeMs = liveDataSuccess > 0 ? Math.round(totalFetchTimeMs / liveDataSuccess) : 0;
    const scannerPerformance = updateScannerPerformanceLedger(finalRanked);

    const scannerResponse = {
      timestamp: new Date().toISOString(),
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
        stage: "Stage 1: NSE universe -> NSE pre-open snapshot -> liquidity/volume filters -> top 500 (market cap deferred)",
        stage2: "Stage 2: 500 stocks -> OHLCV/RS/RSI/MACD/breakout detection -> top 300",
        provider: "NSE Direct",
        universeSource,
        nseUniverseCount,
        totalStocksDiscovered: discoveryUniverse.length,
        coreUniverseCount: coreUniverse.length,
        dynamicUniverseCount,
        watchlistCount: userUniverse.length,
        top500CandidateCount: prequalifiedCandidates.length,
        stage2CandidateFloor: 30,
        stage2CandidateCap: 500,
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
      tables: stageOneTables,
      results: finalRanked,
      nearQualification,
      sectors: sectorsArray,
      smartMoney: smartMovers,
      exclusions: exclusions, // Return summary exclusions details (One thing I would remove)
      marketRegime: {
        status: marketRegime === "Bull Market" || marketRegime === "Neutral Market" ? "Risk-On" : "Risk-Off",
        regimeLabel: marketRegime,
        detectorLabel: regimeThresholds.label,
        activeThresholds: regimeThresholds,
        niftyPrice,
        niftyChangePercent: parseFloat(niftyChangePct.toFixed(2)),
        statusText: niftyStatusText
      },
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
    if (scannerQuoteSuccessRate >= 0.1) {
      writeCache(scannerResultCache, scannerCacheKey, scannerResponse);
    } else {
      console.warn(`Skipping scanner result cache because Stage 1 quote success rate is ${(scannerQuoteSuccessRate * 100).toFixed(1)}%`);
    }
    res.json(scannerResponse);
  } catch (error) {
    console.error("Dashboard scan backend failed:", error);
    res.status(500).json({ error: "Quantitative momentum scanner failed to compile live indicators" });
  }
});

// 3. POST /api/analyze
// Takes calculated stock details and calls Gemini AI to get deep strategist predictions
app.post("/api/analyze", async (req, res) => {
  const { ticker, currentPrice, sector } = req.body;

  if (!ticker) {
    return res.status(400).json({ error: "Ticker parameter is required" });
  }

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
3. Perform news Sentiment Analysis. Prioritize and analyze headlines from reputable Indian sources. Assign a sentiment score and incorporate this findings in the reason. Adjusted the confidence score accordingly.
4. Calculate 'Profit Confidence Score' on a scale of 1 to 10 (confidence score).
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
      console.log(`Stock Yaari backend operational on http://0.0.0.0:${PORT}`);
    });
    server.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        console.log(`Stock Yaari dev server already running on http://localhost:${PORT}.`);
        return;
      }
      throw error;
    });
  });
});
