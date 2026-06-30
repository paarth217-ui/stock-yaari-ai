import React, { FormEvent, MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  Bell,
  BellRing,
  Bot,
  Building2,
  BriefcaseBusiness,
  ChevronRight,
  Database,
  FileText,
  Heart,
  Home,
  ListPlus,
  MessageCircle,
  Newspaper,
  PackagePlus,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  UserPlus,
  X,
  Zap
} from "lucide-react";
import { Holding, MarketSummary, ScannerPerformanceSummary, ScannerPrediction, StockData } from "../types";
import { useAuth } from "../auth/AuthContext";
import PaperOrderModal, { PaperOrderDirection, PaperProductType } from "./paperTrading/PaperOrderModal";
import PaperTradingPage, { PaperUiPosition, PaperUiTrade } from "../pages/PaperTrading";
import PendingOrdersPanel from "./PendingOrdersPanel";
import { calculatePartialSell } from "../services/positionMath";

interface Props {
  stocks: StockData[];
  selectedTicker: string;
  marketSummary: MarketSummary | null;
  watchlist: string[];
  userTickers?: string[];
  loading: boolean;
  paperBalance: number;
  holdings: Holding[];
  pendingLimitOrders?: Array<{ id: string; ticker: string; targetPrice: number; quantity: number; createdAt: string }>;
  stocksLatestPrices: Record<string, { currentPrice: number; name: string }>;
  onSelectTicker: (ticker: string) => void | boolean | Promise<void | boolean>;
  onAddWatchlist: (ticker: string) => void;
  onRemoveWatchlist: (ticker: string) => void;
  onOpenPaperBuy: (ticker: string, price: number) => void;
  onSellPosition?: (ticker: string, quantity: number, price: number) => void;
  onCancelLimitOrder?: (id: string) => void;
  onPaperBalanceChange?: (balance: number) => void;
  onRefresh: () => void;
  newsData?: unknown;
  newsLoading?: boolean;
}

interface HeaderSearchSuggestion {
  symbol: string;
  name: string;
}

const navItems = [
  { label: "Dashboard", icon: Home, section: "dashboard" },
  { label: "Top Picks", icon: Target, section: "topPicks" },
  { label: "Scanner Performance", icon: Activity, section: "scannerPerformance" },
  { label: "Bear Signals", icon: TrendingDown, section: "bearSignals", badge: "NEW" },
  { label: "Watchlist", icon: Heart, section: "watchlist" },
  { label: "Markets", icon: BarChart3, section: "markets" },
  { label: "News", icon: Newspaper, section: "news" },
  { label: "Notifications", icon: BellRing, section: "notifications" },
  { label: "Paper Trading", icon: Zap, section: "paperTrading" },
  { label: "Portfolio", icon: BriefcaseBusiness, section: "portfolio" },
  { label: "Settings", icon: Settings, section: "settings" }
] as const;

type DashboardSection = typeof navItems[number]["section"] | "stockDetail" | "ai";
const MAX_MOMENTUM_UNIVERSE = 300;
const PICKS_API_KEY = "YOUR_KEY_HERE";

type TopPicksTab = "intraday" | "weekly" | "lowVol" | "breakouts";
type WatchlistSortKey = "ticker" | "price" | "change" | "rsi";
type NotificationCategory = "Trading" | "Portfolio" | "News" | "System" | "Risk";
type NotificationPriority = "High" | "Medium" | "Low";
type NotificationStatusFilter = "all" | "read" | "unread";
type SettingsToggleKey = "priceAlerts" | "scannerSignals" | "squareOffWarnings" | "newsAlerts" | "autoSquareOff";

type SettingsPreferenceState = Record<SettingsToggleKey, boolean> & {
  defaultCapital: number;
  defaultLeverage: "1x" | "2x" | "3x";
};

const SETTINGS_PREFS_KEY = "stock_yaari_settings_preferences";
const SETTINGS_PROFILE_KEY = "stock_yaari_settings_profile_name";

const defaultSettingsPreferences: SettingsPreferenceState = {
  priceAlerts: true,
  scannerSignals: true,
  squareOffWarnings: true,
  newsAlerts: true,
  defaultCapital: 10000,
  defaultLeverage: "3x",
  autoSquareOff: true
};

function readSettingsPreferences(): SettingsPreferenceState {
  try {
    const saved = localStorage.getItem(SETTINGS_PREFS_KEY);
    if (!saved) return defaultSettingsPreferences;
    return { ...defaultSettingsPreferences, ...JSON.parse(saved) } as SettingsPreferenceState;
  } catch {
    localStorage.removeItem(SETTINGS_PREFS_KEY);
    return defaultSettingsPreferences;
  }
}

type AppNotification = {
  id: string;
  title: string;
  message: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  time: string;
  actionLabel: string;
  ticker?: string;
};

type QuickActionKey =
  | "user"
  | "commodity"
  | "asset"
  | "portfolio"
  | "watchlist"
  | "alert"
  | "template"
  | "source"
  | "client"
  | "role";

const quickActions: Array<{ key: QuickActionKey; label: string; description: string; Icon: typeof Plus; permitted: boolean }> = [
  { key: "user", label: "Add New User", description: "Create platform user", Icon: UserPlus, permitted: true },
  { key: "commodity", label: "Add New Commodity", description: "Track commodity asset", Icon: PackagePlus, permitted: true },
  { key: "asset", label: "Add New Stock / Asset", description: "Add symbol to universe", Icon: TrendingUp, permitted: true },
  { key: "portfolio", label: "Add New Portfolio", description: "Create model portfolio", Icon: BriefcaseBusiness, permitted: true },
  { key: "watchlist", label: "Add New Watchlist", description: "Create watchlist group", Icon: ListPlus, permitted: true },
  { key: "alert", label: "Add New Alert Rule", description: "Trigger price or signal alert", Icon: BellRing, permitted: true },
  { key: "template", label: "Add New Notification Template", description: "Reusable message template", Icon: FileText, permitted: true },
  { key: "source", label: "Add New Data Source / API", description: "Connect feed placeholder", Icon: Database, permitted: true },
  { key: "client", label: "Add New Client / Organisation", description: "Create client entity", Icon: Building2, permitted: true },
  { key: "role", label: "Add New Role / Permission", description: "Permission profile", Icon: ShieldCheck, permitted: true }
];

function getPaperTradingUserId(): string {
  const stored = localStorage.getItem("stock_yaari_paper_user_id");
  if (stored) return stored;
  const generated = crypto.randomUUID();
  localStorage.setItem("stock_yaari_paper_user_id", generated);
  return generated;
}

const buildChatPrompt = (
  userQuestion: string,
  stockSymbol: string,
  stockData: any
) => `
You are FinPulse AI Analyst for Indian NSE stocks.
Current stock: ${stockSymbol}
Stock data: ${JSON.stringify({
  price: stockData.price,
  dayChange: stockData.dayChange,
  rvol: stockData.rvol,
  rsi: stockData.rsi,
  adx: stockData.adx,
  greenSignalScore: stockData.greenSignalScore,
  greenSignalLevel: stockData.greenSignalLevel,
  candlestickPattern: stockData.candlestickPattern,
  tier: stockData.tier,
  entryQuality: stockData.entryQuality,
  delivery: stockData.delivery,
  entry: stockData.entry,
  stopLoss: stockData.stopLoss,
  target: stockData.target,
})}

User question: "${userQuestion}"

Answer SPECIFICALLY about what the user asked.
Keep answer under 4 sentences.
Be direct and actionable.

If asked about:
- "idea" or "should I buy" -> give buy/avoid verdict with reason
- "compare" -> compare this stock to market/sector
- "bear signal" or "bearish" -> explain bearish risks
- "target" or "price" -> give specific price targets
- "risk" -> explain specific risks for this stock
- "entry" -> suggest entry strategy
- anything else -> answer that specific question

Do NOT give a generic market overview.
Do NOT repeat the same response for different questions.
`;

const chatQuickPrompts = [
  "Should I buy?",
  "What are the risks?",
  "Best entry point?",
  "Price target?",
  "Compare to Nifty"
];

type SectorHeatmapStock = Pick<ScannedStock, "ticker" | "changePercent"> & Partial<ScannedStock>;

type SectorLeaderView = {
  sector: string;
  avgChange: number;
  avgScore: number;
  count: number;
  leaders: SectorHeatmapStock[];
};

type SectorHeatmapPeriod = "day" | "week" | "month" | "quarter" | "year";

type SectorHeatmapResponse = {
  period: SectorHeatmapPeriod;
  lookbackDays: number;
  timestamp: string;
  sectors: Array<{
    sectorName: string;
    changePercent: number;
    stockCount: number;
    sectorScore: number;
    topMovers: Array<{ ticker: string; changePercent: number; currentPrice: number }>;
  }>;
};

type TreemapTile = SectorLeaderView & {
  x: number;
  y: number;
  width: number;
  height: number;
  value: number;
  rank: number;
};

const getSectorHeatColor = (change: number) => {
  if (change >= 4) return "bg-emerald-700/95 text-white";
  if (change >= 2) return "bg-emerald-600/90 text-white";
  if (change >= 0.5) return "bg-emerald-500/75 text-[#03130b]";
  if (change > -0.5) return "bg-slate-600/70 text-white";
  if (change > -2) return "bg-red-500/75 text-white";
  if (change > -4) return "bg-red-700/85 text-white";
  return "bg-red-950/95 text-white";
};

const getSectorMetricValue = (sector: SectorLeaderView, metric: string) => {
  if (metric === "relativeStrength") return Math.max(1, sector.avgScore);
  if (metric === "momentumScore") {
    const leaderScore = sector.leaders.reduce((sum, stock) => sum + (stock.momentumScore || 0), 0);
    return Math.max(1, leaderScore / Math.max(sector.leaders.length, 1));
  }
  if (metric === "volumeExpansion") {
    const leaderRvol = sector.leaders.reduce((sum, stock) => sum + (stock.volumeRatio || 0), 0);
    return Math.max(1, (leaderRvol / Math.max(sector.leaders.length, 1)) * 20);
  }
  return Math.max(1, Math.abs(sector.avgChange) * 20 + sector.count);
};

const buildSectorTreemap = (sectors: SectorLeaderView[], metric: string): TreemapTile[] => {
  const sorted = sectors
    .map((sector, index) => ({
      ...sector,
      value: getSectorMetricValue(sector, metric),
      rank: index + 1
    }))
    .sort((a, b) => (b.avgScore - a.avgScore) || (b.avgChange - a.avgChange));

  const layout = (
    items: Array<SectorLeaderView & { value: number; rank: number }>,
    x: number,
    y: number,
    width: number,
    height: number
  ): TreemapTile[] => {
    if (items.length === 0) return [];
    if (items.length === 1) return [{ ...items[0], x, y, width, height }];

    const total = items.reduce((sum, item) => sum + item.value, 0) || 1;
    let running = 0;
    let splitIndex = 1;
    for (let index = 0; index < items.length; index += 1) {
      running += items[index].value;
      if (running >= total / 2) {
        splitIndex = index + 1;
        break;
      }
    }
    splitIndex = Math.min(Math.max(splitIndex, 1), items.length - 1);

    const first = items.slice(0, splitIndex);
    const second = items.slice(splitIndex);
    const firstTotal = first.reduce((sum, item) => sum + item.value, 0);
    const ratio = firstTotal / total;

    if (width >= height) {
      const firstWidth = width * ratio;
      return [
        ...layout(first, x, y, firstWidth, height),
        ...layout(second, x + firstWidth, y, width - firstWidth, height)
      ];
    }

    const firstHeight = height * ratio;
    return [
      ...layout(first, x, y, width, firstHeight),
      ...layout(second, x, y + firstHeight, width, height - firstHeight)
    ];
  };

  return layout(sorted, 0, 0, 100, 100);
};

type CompactPickRow = {
  symbol: string;
  company: string;
  sector: string;
  price: number;
  dayChg: number;
  rvol: number;
  momentumScore: number;
  swingScore?: number;
  stabilityScore?: number;
  breakoutScore?: number;
  delivery?: number;
  clv?: number;
  intradayPct?: number;
  swingPct?: number;
  entry?: number;
  target?: number;
  rr?: number;
  sugBuy?: number;
  adx?: number;
  plusDI?: number;
  minusDI?: number;
  rsi?: number;
  aboveVWAP?: boolean;
  aboveEMA20?: boolean;
  weeklyRvol?: number;
  weeklyClv?: number;
  weeklyAboveEMA20?: boolean;
  weeklyEMA20AboveEMA50?: boolean;
  weeklyAdx?: number;
  atr?: number;
  atrPct?: number;
  atrEstimated?: boolean;
  deliveryShare?: number;
  signalBar?: number;
  signalBarLabel?: string;
  greenSignalScore?: number;
  greenSignalLevel?: string;
  greenSignalReasons?: string[];
  candlestickPattern?: string;
  patternStrength?: string;
  prevDirection?: string;
  stopLoss?: number;
  canslimTag?: string;
  breakoutStage: "PRE-BREAKOUT" | "BREAKOUT" | "POST-BREAKOUT";
  volumeConfirmed: boolean;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  qualificationTier?: "Tier A" | "Tier B" | "Tier C" | "Rejected";
  entryQuality?: "A+" | "A" | "B" | "C" | "D" | "Extended";
};

interface ScannedStock {
  rank: number;
  ticker: string;
  name: string;
  sector: string;
  currentPrice: number;
  changePercent: number;
  volumeRatio: number;
  deliveryPercentage?: number;
  clv?: number;
  rsi: number;
  isBreakout: boolean;
  momentumScore: number;
  finalScore?: number;
  confidenceScore?: number;
  setupQualityScore?: number;
  qualificationTier?: "Tier A" | "Tier B" | "Tier C" | "Rejected";
  combinedRankScore?: number;
  expectedIntradayGain?: number;
  expectedSwingGain?: number;
  suggestedBuyPrice?: number;
  entryPrice?: number;
  stopLoss: number;
  targetPrice?: number;
  target2?: number;
  riskRewardRatio: number;
  riskReward?: string;
  breakoutProbability?: number;
  setupProbabilityScore?: number;
  breakoutType?: string;
  trendStatus?: string;
  near52WeekHigh?: boolean;
  aboveEMA20?: boolean;
  aboveEMA50?: boolean;
  aboveEMA200?: boolean;
  emaStackBullish?: boolean;
  oneWeekUptrend?: boolean;
  monthlyUptrend?: boolean;
  threeMonthUptrend?: boolean;
  rsAverage?: number;
  rs1M?: number;
  rs3M?: number;
  sectorRelativeStrengthVsNifty?: string;
  adx?: { adx: number | null; plusDI: number | null; minusDI: number | null; status: string; insufficientData?: boolean };
  weeklyRvol?: number;
  weeklyClv?: number;
  weeklyAboveEMA20?: boolean;
  weeklyEMA20AboveEMA50?: boolean;
  weeklyAdx?: { adx: number | null; plusDI: number | null; minusDI: number | null; status: string; insufficientData?: boolean };
  atrPercent?: number;
  atr?: number;
  atrEstimated?: boolean;
  atrSource?: string;
  dataCompletenessScore?: number;
  dataProviderUsed?: string;
  accumRating?: string;
  institutionalAccumulationActive?: boolean;
  riskLabel?: "LOW RISK" | "MEDIUM RISK" | "HIGH RISK";
  entryQuality?: "A+" | "A" | "B" | "C" | "D" | "Extended";
  entryQualityReason?: string;
  priceAboveEma20Pct?: number;
  distanceFrom52WeekHighPct?: number;
  momentumTrend?: { score1h: number; score4h: number; score1d: number; label: "Rising" | "Weakening" | "Stable" };
  signalBar?: number;
  signalBarLabel?: string;
  greenSignalScore?: number;
  greenSignalLevel?: string;
  greenSignalReasons?: string[];
  candlestickPattern?: string;
  patternStrength?: string;
  prevDirection?: string;
  vwap?: number;
  currentCandlestickPattern?: string;
  previousCandlestickPattern?: string;
  bullishCandlestickPattern?: boolean;
  aboveVWAP?: boolean;
}

type TableCandidate = Partial<ScannedStock> & {
  ticker: string;
  tableScore: number;
};

interface ScannerResponse {
  scanId?: string;
  timestamp: string;
  scannedCount: number;
  passedCount: number;
  marketSession?: {
    isOpen: boolean;
    isTradingDay: boolean;
    isPreOpen: boolean;
    isAfterClose: boolean;
    phase: "OPEN" | "PRE_OPEN" | "AFTER_CLOSE" | "CLOSED";
    statusLabel: string;
    shouldAutoRefresh: boolean;
    freezeScanner: boolean;
    checkedAt: string;
    timezone: string;
    reason: string;
  };
  scannerLifecycle?: {
    state: "ACTIVE" | "FROZEN";
    message: string;
  };
  cacheState?: {
    servedFromCache: boolean;
    fullScanTtlSeconds: number;
    fullScanStartedAt?: string;
    generatedAt?: string;
    servedAt?: string;
  };
  scanQuality?: {
    universe: number;
    liveDataSuccess: number;
    liveDataFailed: number;
    coveragePercent: number;
    minimumRequired: number;
    providerChain: string[];
    providerCounts?: Record<string, number>;
    averageApiResponseTimeMs?: number;
  };
  systemHealth?: {
    stocksConsidered: number;
    stocksSuccessfullyFetched: number;
    stocksRejectedDataFailure: number;
    stocksRejectedLiquidity: number;
    stocksRejectedMomentum: number;
    stocksRejectedVolatility: number;
    fetchSuccessRate: number;
    screeningEfficiency: number;
    dataProviderUsed: string;
    averageApiResponseTimeMs: number;
    lastScanTimestamp: string;
  };
  universeHealth?: {
    stage?: string;
    stage2?: string;
    universeSource?: string;
    nseUniverseCount?: number;
    totalStocksDiscovered: number;
    coreUniverseCount: number;
    dynamicUniverseCount: number;
    watchlistCount: number;
    top300CandidateCount?: number;
    top500CandidateCount: number;
    stage2CandidateFloor?: number;
    stage2CandidateCap?: number;
    stage2FloorQualifiedCount?: number;
    final300ScannerCount: number;
    dataFailures: number;
    fetchSuccessRate: number;
    quickFilters?: {
      minPrice: number;
      minAdtvCr: number;
      minAverageVolume: number;
      minMarketCapCr: number;
      marketCapStage?: string;
      quoteMissing: number;
      priceFiltered?: number;
      liquidityFiltered: number;
      volumeFiltered: number;
      marketCapFiltered: number;
    };
    lastDiscoveryTimestamp: string;
    promotedCoreCount: number;
  };
  results: ScannedStock[];
  tables?: {
    intradayMomentum: TableCandidate[];
    weeklySwing: TableCandidate[];
    lowVolatilityMomentum: TableCandidate[];
    nearQualification: TableCandidate[];
    emergingBreakouts: TableCandidate[];
    institutionalAccumulation: TableCandidate[];
  };
  nearQualification?: ScannedStock[];
  sectors: Array<{
    sector: string;
    avgPriceChangePct: number;
    weeklyChangePct: number;
    niftyRelativeStrength: number;
    sectorStrengthScore: number;
    tickerCount: number;
    tickers: string[];
    avgSectorRS?: number;
  }>;
  marketRegime: {
    status: "Risk-On" | "Risk-Off";
    regimeLabel?: string;
    detectorLabel?: string;
    activeThresholds?: {
      rsiMin: number;
      adxMin: number;
      volumeRatioMin: number;
      label: string;
    };
    niftyPrice: number;
    niftyChangePercent: number;
    statusText: string;
  };
  emergingBreakouts?: ScannedStock[];
  institutionalAccumulation?: ScannedStock[];
  scannerPerformance?: {
    totalTracked: number;
    completedSamples: number;
    hitRate30Day: number;
    averageWinner: number;
    averageLoser: number;
    winLossRatio: number;
    status: string;
  };
}

function formatPrice(value?: number, currency = "INR") {
  if (value === undefined || Number.isNaN(value)) return "--";
  const prefix = currency === "USD" ? "$" : "Rs ";
  return `${prefix}${value.toLocaleString(currency === "USD" ? "en-US" : "en-IN", {
    maximumFractionDigits: 2,
    minimumFractionDigits: value > 100 ? 2 : 0
  })}`;
}

function getLogoText(stock: { ticker: string }) {
  return stock.ticker.replace(".NS", "").replace(".BO", "").slice(0, 2).toUpperCase();
}

function stripExchangeSuffix(ticker: string) {
  return ticker.replace(".NS", "").replace(".BO", "").toUpperCase();
}

function toNseTicker(ticker: string) {
  const cleanTicker = ticker.trim().toUpperCase();
  return /\.(NS|BO)$/i.test(cleanTicker) ? cleanTicker : `${cleanTicker}.NS`;
}

function tickersMatch(left: string, right: string) {
  return left.toUpperCase() === right.toUpperCase() || stripExchangeSuffix(left) === stripExchangeSuffix(right);
}

type PortfolioAction = {
  decision: "BUY MORE" | "HOLD" | "SELL";
  score: number;
  confidence: number;
  target?: number;
  stopLoss?: number;
  pnlPct: number;
  targetDistance?: number;
  stopDistance?: number;
  expectedUpside?: number;
  currentRiskReward?: number;
  risk: "Low" | "Medium" | "High" | "Unavailable";
  reason: string;
  trendScore: number;
  upsideScore: number;
  momentumScore: number;
  riskScore: number;
};

function calculatePortfolioAction(stock: StockData | undefined, scannerStock: ScannedStock | undefined, currentPrice: number, averageBuyPrice: number): PortfolioAction {
  const hasTrend = Boolean(stock && Number.isFinite(stock.sma20) && stock.sma20 > 0);
  const hasRsi = Boolean(stock && Number.isFinite(stock.rsi));
  const hasAtr = Boolean(stock && Number.isFinite(stock.atr) && Number(stock.atr) > 0);
  const hasVolume = Boolean(stock && Number.isFinite(stock.volumeRatio));
  const dataQuality = [hasTrend, hasRsi, hasAtr, hasVolume].filter(Boolean).length / 4;

  if (!stock || dataQuality < 0.5) {
    return {
      decision: "HOLD", score: 0, confidence: Math.round(dataQuality * 100), risk: "Unavailable", pnlPct: ((currentPrice - averageBuyPrice) / averageBuyPrice) * 100,
      reason: "Insufficient live indicator coverage to generate a reliable portfolio action.",
      trendScore: 0, upsideScore: 0, momentumScore: 0, riskScore: 0
    };
  }

  const atr = hasAtr ? Number(stock.atr) : 0;
  const atrPct = atr > 0 ? (atr / currentPrice) * 100 : Number(stock.atrPercent || 0);
  const target = scannerStock?.target2 || scannerStock?.targetPrice || (atr > 0 ? averageBuyPrice + atr * 3 : undefined);
  const stopLoss = scannerStock?.stopLoss || (atr > 0 ? averageBuyPrice - atr * 1.5 : undefined);
  const pnlPct = ((currentPrice - averageBuyPrice) / averageBuyPrice) * 100;
  const expectedUpside = target ? ((target - currentPrice) / currentPrice) * 100 : undefined;
  const targetDistance = expectedUpside;
  const stopDistance = stopLoss ? ((currentPrice - stopLoss) / currentPrice) * 100 : undefined;
  const currentRiskReward = target && stopLoss && currentPrice > stopLoss ? (target - currentPrice) / (currentPrice - stopLoss) : undefined;
  const adx = stock.adx?.adx ?? scannerStock?.adx?.adx;
  const aboveEma = scannerStock?.aboveEMA20 ?? (hasTrend && currentPrice > stock.sma20);
  const aboveVwap = scannerStock?.aboveVWAP ?? (scannerStock?.vwap ? currentPrice > scannerStock.vwap : false);
  const bullishTrend = Boolean(aboveEma && aboveVwap && stock.changePercent >= 0);
  const volumeExpansion = stock.volumeRatio >= 1.5;
  const extended = atr > 0 && hasTrend && currentPrice > stock.sma20 + atr * 2.5;

  const trendScore = Math.max(0, Math.min(100,
    (currentPrice > stock.sma20 ? 72 : 28) + (stock.changePercent > 0 ? 18 : -12) + (stock.macd?.histogram && stock.macd.histogram > 0 ? 10 : 0)
  ));
  const momentumScore = Math.max(0, Math.min(100,
    (stock.rsi >= 55 && stock.rsi <= 72 ? 65 : stock.rsi > 72 ? 38 : stock.rsi < 45 ? 25 : 48)
    + (stock.volumeRatio >= 1.5 ? 20 : stock.volumeRatio >= 1 ? 10 : 0)
    + (stock.changePercent > 0 ? 15 : 0)
  ));
  const upsideScore = expectedUpside === undefined ? 35 : Math.max(0, Math.min(100, 45 + expectedUpside * 6));
  const riskScore = Math.max(0, Math.min(100,
    (atrPct > 0 && atrPct <= 2 ? 88 : atrPct <= 4 ? 65 : atrPct > 4 ? 35 : 45) - (extended ? 25 : 0)
  ));
  const score = Math.round(trendScore * 0.4 + upsideScore * 0.25 + momentumScore * 0.2 + riskScore * 0.15);
  const buyMore = bullishTrend && Number(adx || 0) > 25 && volumeExpansion && stock.rsi < 75 && Number(expectedUpside || 0) > 15 && Number(currentRiskReward || 0) > 2 && !extended;
  const sell = !bullishTrend || (stopDistance !== undefined && stopDistance <= 2) || (stock.changePercent < 0 && stock.rsi < 45);
  const decision: PortfolioAction["decision"] = buyMore ? "BUY MORE" : sell ? "SELL" : "HOLD";
  const risk: PortfolioAction["risk"] = riskScore >= 75 ? "Low" : riskScore >= 45 ? "Medium" : "High";
  const confidence = Math.max(25, Math.min(96, Math.round(dataQuality * 75 + Math.abs(score - 60) * 0.35)));
  const reason = decision === "BUY MORE"
    ? "Trend, ADX and volume confirm strength, while remaining upside and current risk-reward support adding."
    : decision === "SELL"
      ? "Trend or momentum has weakened and the live risk profile no longer supports the position."
      : stock.rsi > 72 || extended
        ? "Momentum remains positive, but price is overheated or extended; avoid adding at this level."
        : expectedUpside !== undefined && expectedUpside < 5
          ? "The setup remains constructive, but ATR-based upside from the current price is limited."
          : "Trend remains constructive, while current upside and risk support holding rather than adding.";

  return { decision, score, confidence, target, stopLoss, pnlPct, targetDistance, stopDistance, expectedUpside, currentRiskReward, risk, reason, trendScore, upsideScore, momentumScore, riskScore };
}

function PortfolioActionPanel({ action }: { action: PortfolioAction }) {
  const verdictClass = action.decision === "BUY MORE" ? "text-emerald-300 border-emerald-400/30 bg-emerald-400/10" : action.decision === "SELL" ? "text-red-300 border-red-400/30 bg-red-400/10" : "text-amber-200 border-amber-300/30 bg-amber-300/10";
  const actionText = action.decision === "BUY MORE" ? "Add only while trend, VWAP and breakout support remain intact." : action.decision === "SELL" ? "Reduce or exit the position; do not average down." : "Hold the existing position. Add only after a fresh confirmed breakout.";
  return (
    <div className="col-span-2 border-t border-white/10 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] font-black uppercase tracking-[0.2em] text-cyan-400">Portfolio Action</span>
        <div className="flex items-center gap-2"><span className={`rounded-lg border px-2 py-1 text-xs font-black ${verdictClass}`}>{action.decision}</span><span className="text-xs text-slate-400">Setup Quality <strong className="text-white">{action.confidence}/100</strong></span></div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3 lg:grid-cols-6">
        <span className="rounded-lg bg-white/[0.04] p-2 text-slate-400">Score <strong className="block text-white">{action.score}/100</strong></span>
        <span className="rounded-lg bg-white/[0.04] p-2 text-slate-400">P&L <strong className={action.pnlPct >= 0 ? "block text-emerald-300" : "block text-red-300"}>{action.pnlPct >= 0 ? "+" : ""}{action.pnlPct.toFixed(2)}%</strong></span>
        <span className="rounded-lg bg-white/[0.04] p-2 text-slate-400">Upside Left <strong className="block text-white">{action.expectedUpside === undefined ? "--" : `${action.expectedUpside >= 0 ? "+" : ""}${action.expectedUpside.toFixed(2)}%`}</strong></span>
        <span className="rounded-lg bg-white/[0.04] p-2 text-slate-400">Target <strong className="block text-white">{formatPrice(action.target)}</strong></span>
        <span className="rounded-lg bg-white/[0.04] p-2 text-slate-400">Current R:R <strong className="block text-white">{action.currentRiskReward === undefined ? "--" : `${action.currentRiskReward.toFixed(2)}:1`}</strong></span>
        <span className="rounded-lg bg-white/[0.04] p-2 text-slate-400">Risk <strong className="block text-white">{action.risk}</strong></span>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-300"><strong className="text-slate-500">Reason: </strong>{action.reason}</p>
      <p className="mt-1 text-xs font-bold text-cyan-200"><strong className="text-slate-500">Action: </strong>{actionText}</p>
      <div className="mt-2 flex flex-wrap gap-2 text-[9px] font-mono text-slate-500"><span>Trend {action.trendScore}/100</span><span>Upside {action.upsideScore}/100</span><span>Momentum {action.momentumScore}/100</span><span>Risk quality {action.riskScore}/100</span></div>
    </div>
  );
}

function getAiScore(stock: StockData) {
  let score = 48;
  if (stock.changePercent > 0) score += 10;
  if (stock.isBreakout) score += 16;
  if (stock.volumeRatio >= 1.5) score += 14;
  if (stock.rsi >= 45 && stock.rsi <= 68) score += 10;
  if (stock.macd?.status?.toLowerCase().includes("bull")) score += 8;
  if (stock.sentiment?.sentiment === "POSITIVE") score += 6;
  if (stock.rsi > 74) score -= 10;
  if (stock.changePercent < -1.5) score -= 8;
  return Math.max(28, Math.min(97, Math.round(score)));
}

function getSignal(score: number) {
  if (score >= 86) return "Strong Buy";
  if (score >= 74) return "Buy";
  if (score >= 62) return "Watch";
  return "Hold";
}

function getRisk(stock: StockData) {
  if (stock.rsi > 72 || stock.volumeRatio < 0.65) return "Elevated";
  if (stock.volumeRatio >= 1.5 && stock.rsi < 68) return "Controlled";
  return "Moderate";
}

function getWeeklySwingScore(stock: ScannedStock) {
  const trend = [stock.aboveEMA20, stock.aboveEMA50, stock.aboveEMA200, stock.emaStackBullish].filter(Boolean).length * 10;
  const relative = Math.max(0, Math.min(25, 12 + (stock.rsAverage || 0)));
  const volume = Math.max(0, Math.min(20, stock.volumeRatio * 7));
  const riskReward = Math.max(0, Math.min(15, stock.riskRewardRatio * 5));
  const sector = Math.max(0, Math.min(15, (stock.rs1M || 0) + 10));
  return Math.max(0, Math.min(100, Math.round(trend + relative + volume + riskReward + sector)));
}

function getVolumeSurgePercent(stock: ScannedStock) {
  return Math.round(Math.max(0, (stock.volumeRatio - 1) * 100));
}

function getScannerExplanation(stock: ScannedStock) {
  const trigger = stock.breakoutType && stock.breakoutType !== "None"
    ? stock.breakoutType
    : stock.near52WeekHigh ? "Within 15% of 52-week high" : "Relative strength continuation";
  const risk = (stock.atrPercent || 0) > 3.5
    ? "ATR near upper risk band"
    : stock.rsi > 70 ? "RSI approaching overbought zone" : "Watch failed volume follow-through";
  return {
    qualifies: `Score ${stock.momentumScore}/100 with ${stock.volumeRatio.toFixed(2)}x volume and RSI ${stock.rsi.toFixed(1)}.`,
    trigger,
    risk
  };
}

type DossierStatus = "positive" | "neutral" | "warning" | "danger" | "unavailable";

type DossierMetric = {
  label: string;
  value: string;
  score?: number;
  status: DossierStatus;
  why: string;
  evidence: string;
};

function clampScore(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function getMetricStatus(score: number): DossierStatus {
  if (score >= 75) return "positive";
  if (score >= 55) return "neutral";
  if (score >= 35) return "warning";
  return "danger";
}

function getStatusClasses(status: DossierStatus) {
  if (status === "positive") return "border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-300";
  if (status === "warning") return "border-amber-400/20 bg-amber-400/[0.08] text-amber-200";
  if (status === "danger") return "border-red-400/20 bg-red-400/[0.08] text-red-300";
  if (status === "unavailable") return "border-slate-500/20 bg-slate-500/[0.08] text-slate-400";
  return "border-[#00B7FF]/20 bg-[#00B7FF]/[0.08] text-[#00B7FF]";
}

function getInstitutionalDossier(stock: StockData | null, pick: ScannedStock | null, marketSummary: MarketSummary | null) {
  const ticker = stock?.ticker || pick?.ticker || "";
  const price = stock?.currentPrice ?? pick?.currentPrice ?? 0;
  const rvol = stock?.volumeRatio ?? pick?.volumeRatio ?? 0;
  const rsi = stock?.rsi ?? pick?.rsi ?? 0;
  const adx = stock?.adx?.adx ?? pick?.adx?.adx ?? 0;
  const atrPct = stock?.atrPercent ?? pick?.atrPercent ?? 0;
  const dataQuality = clampScore(pick?.dataCompletenessScore ?? (stock?.history?.length ? Math.min(100, 55 + stock.history.length) : 0));
  const momentumScore = clampScore(pick?.finalScore ?? pick?.momentumScore ?? (stock ? getAiScore(stock) : 0));
  const confidenceScore = clampScore(pick?.confidenceScore ?? momentumScore);
  const aboveEma20 = pick?.aboveEMA20 ?? (stock ? price > stock.sma20 : false);
  const emaSignals = [aboveEma20, pick?.aboveEMA50, pick?.aboveEMA200, pick?.emaStackBullish].filter(Boolean).length;
  const trendScore = clampScore(emaSignals * 18 + (adx >= 25 ? 24 : adx >= 20 ? 14 : 0) + (rsi >= 55 && rsi <= 75 ? 18 : rsi >= 45 ? 8 : 0));
  const liquidityScore = clampScore(Math.min(70, rvol * 24) + Math.min(30, ((stock?.avgVolume20 || 0) / 500000) * 30));
  const riskControlScore = clampScore(100 - Math.max(0, atrPct - 1.5) * 18 - (rsi > 75 ? 18 : 0) - (pick?.entryQuality === "Extended" ? 22 : 0));
  const forensicMarketScore = clampScore(
    55
    + (pick?.clv !== undefined && pick.clv >= 0.7 ? 14 : pick?.clv !== undefined && pick.clv < 0.45 ? -16 : 0)
    + (rvol >= 2 ? 12 : rvol >= 1.2 ? 4 : -12)
    + (atrPct > 4 ? -18 : atrPct >= 1.5 ? 8 : 0)
    + (pick?.entryQuality === "Extended" ? -18 : 0)
  );
  const compositeScore = clampScore(
    dataQuality * 0.2
    + momentumScore * 0.25
    + confidenceScore * 0.15
    + trendScore * 0.15
    + liquidityScore * 0.15
    + riskControlScore * 0.05
    + forensicMarketScore * 0.05
  );
  const verdict = compositeScore >= 82
    ? "Institutional momentum candidate. Live trend, liquidity and data quality support continued monitoring."
    : compositeScore >= 68
      ? "Actionable watchlist candidate. Setup is usable, but wait for confirmation before chasing."
      : "Research-only candidate. Current evidence is not strong enough for high-conviction execution.";
  const riskFlags = [
    atrPct > 4 ? "ATR is above the scanner comfort band, so position sizing should be reduced." : "",
    rsi > 75 ? "RSI is overheated, increasing pullback risk." : "",
    rvol < 1.2 ? "Relative volume is weak, so institutional participation is not yet confirmed." : "",
    pick?.clv !== undefined && pick.clv < 0.5 ? "Close location value is weak, suggesting possible supply or absorption." : "",
    pick?.entryQuality === "Extended" ? "Entry is extended versus VWAP, so chasing risk is elevated." : "",
    !stock ? "Full chart history is still loading. Dossier excludes unavailable live-detail fields until fetched." : ""
  ].filter(Boolean);
  const marketBias = marketSummary
    ? marketSummary.nifty.changePercent >= 0
      ? `NIFTY tailwind is positive at ${marketSummary.nifty.changePercent.toFixed(2)}%.`
      : `NIFTY headwind is negative at ${marketSummary.nifty.changePercent.toFixed(2)}%.`
    : "Market summary is unavailable.";

  const metrics: DossierMetric[] = [
    {
      label: "Composite Conviction",
      value: `${compositeScore}/100`,
      score: compositeScore,
      status: getMetricStatus(compositeScore),
      why: "Combines live data quality, momentum, confidence, trend, liquidity, risk control and price-volume integrity.",
      evidence: `Data ${dataQuality}/100, momentum ${momentumScore}/100, setup quality ${confidenceScore}/100.`
    },
    {
      label: "Quant Momentum",
      value: `${momentumScore}/100`,
      score: momentumScore,
      status: getMetricStatus(momentumScore),
      why: "Momentum ranks whether price, RSI, volume and breakout evidence are strong enough to deserve attention.",
      evidence: `RSI ${rsi ? rsi.toFixed(1) : "--"}, RVOL ${rvol ? rvol.toFixed(2) : "--"}x, trigger ${pick?.breakoutType || "live trend"}.`
    },
    {
      label: "Trend Quality",
      value: `${trendScore}/100`,
      score: trendScore,
      status: getMetricStatus(trendScore),
      why: "Institutional trend-following systems prefer stocks above key moving averages with confirmed ADX strength.",
      evidence: `EMA20 ${aboveEma20 ? "above" : "not confirmed"}, ADX ${adx ? adx.toFixed(1) : "--"}.`
    },
    {
      label: "Liquidity Depth",
      value: `${liquidityScore}/100`,
      score: liquidityScore,
      status: getMetricStatus(liquidityScore),
      why: "Liquid stocks are harder to manipulate and easier to enter or exit without severe slippage.",
      evidence: `RVOL ${rvol ? rvol.toFixed(2) : "--"}x, avg volume ${stock?.avgVolume20 ? Math.round(stock.avgVolume20).toLocaleString("en-IN") : "unavailable"}.`
    },
    {
      label: "Risk Control",
      value: `${riskControlScore}/100`,
      score: riskControlScore,
      status: getMetricStatus(riskControlScore),
      why: "Avoids overextended entries where volatility, RSI or VWAP stretch can erase an otherwise good thesis.",
      evidence: `ATR ${atrPct ? atrPct.toFixed(2) : "--"}%, entry ${pick?.entryQuality || "unclassified"}.`
    },
    {
      label: "Forensic Market Integrity",
      value: `${forensicMarketScore}/100`,
      score: forensicMarketScore,
      status: getMetricStatus(forensicMarketScore),
      why: "Looks for price-volume behavior that supports a real move instead of a thin, one-candle spike.",
      evidence: `CLV ${pick?.clv !== undefined ? pick.clv.toFixed(2) : "unavailable"}, RVOL ${rvol ? rvol.toFixed(2) : "--"}x.`
    },
    {
      label: "Forensic Accounting",
      value: "Unavailable",
      status: "unavailable",
      why: "Needs live financial statements, cash-flow quality and auditor history before any accounting-risk view is trustworthy.",
      evidence: "Financial statement feed is not connected. No accounting fraud or earnings-quality claim is made."
    },
    {
      label: "Governance and Insider Layer",
      value: "Unavailable",
      status: "unavailable",
      why: "Governance and insider analysis requires exchange filings, pledges, promoter changes and disclosure events.",
      evidence: "NSE/BSE filings feed is not connected. Values are intentionally not fabricated."
    }
  ];

  return {
    ticker,
    compositeScore,
    verdict,
    riskFlags: riskFlags.length ? riskFlags : ["No major live price-volume risk flag detected from connected data."],
    marketBias,
    metrics
  };
}

function InstitutionalDossier({ stock, pick, marketSummary }: { stock: StockData | null; pick: ScannedStock | null; marketSummary: MarketSummary | null }) {
  const dossier = getInstitutionalDossier(stock, pick, marketSummary);
  const liveMetrics = dossier.metrics.filter(metric => metric.status !== "unavailable");
  const unavailableMetrics = dossier.metrics.filter(metric => metric.status === "unavailable");
  const quantMetric = dossier.metrics.find(metric => metric.label === "Quant Momentum");
  const trendMetric = dossier.metrics.find(metric => metric.label === "Trend Quality");
  const liquidityMetric = dossier.metrics.find(metric => metric.label === "Liquidity Depth");
  const riskMetric = dossier.metrics.find(metric => metric.label === "Risk Control");
  const marketIntegrityMetric = dossier.metrics.find(metric => metric.label === "Forensic Market Integrity");
  const terminalKpis = [
    ...liveMetrics,
    ...unavailableMetrics
  ];
  return (
    <section className="overflow-hidden rounded-[24px] border border-[#00B7FF]/20 bg-[#07111f] text-slate-100 shadow-[0_24px_90px_rgba(0,0,0,.28)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0A1728] px-4 py-3">
        <div>
          <span className="font-mono text-sm font-black uppercase tracking-[0.22em] text-[#1d4ed8]">{stripExchangeSuffix(dossier.ticker)}</span>
          <span className="ml-3 font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400">Institution Intelligence Terminal</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="rounded border border-emerald-400/30 bg-emerald-400/[0.08] px-2 py-1 font-mono text-[10px] font-black uppercase tracking-widest text-emerald-300">Live market data</span>
          <span className="rounded border border-white/10 bg-white/[0.04] px-2 py-1 font-mono text-[10px] font-black uppercase tracking-widest text-slate-300">No fabricated filings</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 p-4 md:grid-cols-4">
        {terminalKpis.map(metric => (
          <div key={metric.label} className="rounded-xl border border-white/10 bg-[#0A1728] p-3">
            <p className="font-mono text-[9px] font-semibold uppercase tracking-[0.18em] text-slate-500">{metric.label}</p>
            <div className="mt-1 flex items-end justify-between gap-2">
              <strong className={`font-mono text-xl ${metric.status === "positive" ? "text-emerald-400" : metric.status === "warning" ? "text-amber-300" : metric.status === "danger" ? "text-red-300" : metric.status === "unavailable" ? "text-slate-500" : "text-[#00B7FF]"}`}>{metric.value}</strong>
              {metric.score !== undefined && <span className="font-mono text-[10px] text-slate-400">score</span>}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{metric.evidence}</p>
          </div>
        ))}
      </div>

      <div className="border-y border-white/10 bg-[#081322] px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-400">01 - Verdict engine</span>
          <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-black uppercase tracking-widest ${dossier.compositeScore >= 75 ? "border-emerald-400/30 bg-emerald-400/[0.08] text-emerald-300" : dossier.compositeScore >= 55 ? "border-amber-400/30 bg-amber-400/[0.08] text-amber-200" : "border-red-400/30 bg-red-400/[0.08] text-red-300"}`}>{dossier.compositeScore}/100</span>
        </div>
      </div>

      <div className="p-4">
        <div className={`rounded-xl border-l-4 p-3 ${dossier.compositeScore >= 75 ? "border-l-emerald-400 bg-emerald-400/[0.06]" : dossier.compositeScore >= 55 ? "border-l-amber-300 bg-amber-400/[0.06]" : "border-l-red-300 bg-red-400/[0.06]"}`}>
          <p className={`font-mono text-[11px] font-black uppercase tracking-widest ${dossier.compositeScore >= 75 ? "text-emerald-300" : dossier.compositeScore >= 55 ? "text-amber-200" : "text-red-300"}`}>Plain-English conclusion</p>
          <p className="mt-2 text-xs leading-6 text-slate-300">{dossier.verdict}</p>
          <p className="mt-2 text-[11px] font-semibold text-slate-500">{dossier.marketBias}</p>
        </div>
      </div>

      <div className="border-y border-white/10 bg-[#081322] px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-400">02 - Connected-data intelligence layers</span>
          <span className="rounded border border-[#00B7FF]/30 bg-[#00B7FF]/10 px-2 py-0.5 font-mono text-[10px] font-black uppercase tracking-widest text-[#00B7FF]">price-volume verified</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 p-4 xl:grid-cols-3">
        {[quantMetric, trendMetric, liquidityMetric, riskMetric, marketIntegrityMetric].filter(Boolean).map(metric => (
          <div key={metric!.label} className="rounded-xl border border-white/10 bg-[#0A1728] p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-[10px] font-black uppercase tracking-widest text-[#00B7FF]">{metric!.label}</p>
              <span className={`rounded px-2 py-0.5 font-mono text-[9px] font-black uppercase ${getStatusClasses(metric!.status)}`}>{metric!.status}</span>
            </div>
            <div className="mt-3 h-2 rounded bg-white/10">
              <div className={`h-2 rounded ${metric!.status === "positive" ? "bg-emerald-400" : metric!.status === "warning" ? "bg-amber-300" : metric!.status === "danger" ? "bg-red-300" : "bg-[#00B7FF]"}`} style={{ width: `${metric!.score || 0}%` }} />
            </div>
            <p className="mt-3 text-xs leading-6 text-slate-300"><strong className="text-white">Why it matters:</strong> {metric!.why}</p>
            <p className="mt-2 font-mono text-[10px] leading-5 text-slate-500">{metric!.evidence}</p>
          </div>
        ))}
      </div>

      <div className="border-y border-white/10 bg-[#081322] px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-400">03 - Forensic risk flags</span>
          <span className="rounded border border-amber-400/30 bg-amber-400/[0.08] px-2 py-0.5 font-mono text-[10px] font-black uppercase tracking-widest text-amber-200">review</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 p-4 lg:grid-cols-[1fr_0.9fr]">
        <div className="space-y-2">
          {dossier.riskFlags.map(flag => (
            <div key={flag} className="rounded-xl border-l-4 border-l-amber-300 bg-amber-400/[0.06] px-3 py-2">
              <p className="font-mono text-[10px] font-black uppercase tracking-widest text-amber-200">Finding</p>
              <p className="mt-1 text-xs leading-6 text-slate-300">{flag}</p>
            </div>
          ))}
        </div>
        <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0A1728]">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/10">
                <th className="px-3 py-2 text-left font-mono text-[9px] font-semibold uppercase tracking-widest text-slate-500">Layer</th>
                <th className="px-3 py-2 text-left font-mono text-[9px] font-semibold uppercase tracking-widest text-slate-500">Status</th>
                <th className="px-3 py-2 text-left font-mono text-[9px] font-semibold uppercase tracking-widest text-slate-500">Reason</th>
              </tr>
            </thead>
            <tbody>
              {unavailableMetrics.map(metric => (
                <tr key={metric.label} className="border-b border-white/5 last:border-b-0">
                  <td className="px-3 py-2 font-semibold text-slate-200">{metric.label}</td>
                  <td className="px-3 py-2 font-mono text-[10px] uppercase text-slate-500">{metric.value}</td>
                  <td className="px-3 py-2 leading-5 text-slate-400">{metric.evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <details className="group border-t border-white/10 bg-[#0A1728] px-4 py-3">
        <summary className="cursor-pointer list-none font-mono text-[11px] font-black uppercase tracking-widest text-[#00B7FF]">
          Methodology and future forensic modules
          <span className="ml-2 text-slate-400 group-open:hidden">OPEN</span>
          <span className="ml-2 hidden text-slate-400 group-open:inline">CLOSE</span>
        </summary>
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="rounded-xl border border-white/10 bg-[#07111f] p-3">
            <p className="font-mono text-[10px] font-black uppercase tracking-widest text-slate-400">Scoring methodology</p>
            <p className="mt-2 text-xs leading-6 text-slate-300">
              Composite score = 20% data quality, 25% momentum, 15% confidence, 15% trend, 15% liquidity, 5% risk control and 5% market-integrity behavior.
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#07111f] p-3">
            <p className="font-mono text-[10px] font-black uppercase tracking-widest text-slate-400">Not yet connected</p>
            <p className="mt-2 text-xs leading-6 text-slate-300">
              Beneish M-Score, Sloan accruals, Piotroski F-Score, related-party mapping, auditor history, pledge data, insider trades and valuation models need real filings or fundamentals feeds before display.
            </p>
          </div>
        </div>
      </details>

      <div className="flex flex-wrap gap-2 border-t border-white/10 bg-[#081322] px-4 py-3">
        <span className="rounded border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[10px] font-black uppercase tracking-widest text-slate-300">Altman Z coming after fundamentals feed</span>
        <span className="rounded border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[10px] font-black uppercase tracking-widest text-slate-300">Beneish unavailable until statements connected</span>
        <span className="rounded border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[10px] font-black uppercase tracking-widest text-slate-300">FII/DII not fabricated</span>
      </div>
    </section>
  );
}

function getRiskClasses(risk?: string) {
  if (risk === "LOW RISK") return "border-emerald-400/20 bg-emerald-400/[0.08] text-emerald-300";
  if (risk === "HIGH RISK") return "border-red-400/20 bg-red-400/[0.08] text-red-300";
  return "border-amber-400/20 bg-amber-400/[0.08] text-amber-200";
}

function getEntryQualityClasses(entry?: string) {
  if (entry === "A+") return "bg-emerald-400 text-black";
  if (entry === "A") return "bg-[#00B7FF] text-black";
  if (entry === "B") return "bg-amber-300 text-black";
  if (entry === "C" || entry === "D" || entry === "Extended") return "bg-red-400 text-black";
  return "bg-amber-300 text-black";
}

const BULLISH_CANDLE_PATTERNS = [
  "Morning Star",
  "Morning Doji Star",
  "Three White Soldiers",
  "Bullish Engulfing",
  "Hammer",
  "Inverted Hammer",
  "Piercing Line",
  "Three Inside Up",
  "Three Outside Up",
  "Bullish Harami",
  "Dragonfly Doji",
  "Tweezer Bottom"
];
const BEARISH_CANDLE_PATTERNS = [
  "Shooting Star",
  "Bearish Engulfing",
  "Evening Star",
  "Evening Doji Star",
  "Three Black Crows",
  "Bearish Harami",
  "Dark Cloud Cover",
  "Tweezer Top"
];
const NEUTRAL_CANDLE_PATTERNS = ["Doji", "Long-Legged Doji", "Gravestone Doji", "Spinning Top"];

function normalizePatternName(pattern?: string | null) {
  const clean = String(pattern || "").trim();
  if (!clean || clean.toLowerCase() === "none" || clean.toLowerCase() === "n/a") return "None Found";
  return clean;
}

function getPatternStrength(pattern?: string | null) {
  const clean = normalizePatternName(pattern);
  if (clean === "Three White Soldiers") return "High Confidence Bullish Continuation";
  if (["Morning Star", "Morning Doji Star", "Bullish Engulfing", "Piercing Line", "Three Inside Up", "Three Outside Up"].includes(clean)) {
    return "Strong Bullish Reversal";
  }
  if (["Hammer", "Inverted Hammer", "Dragonfly Doji", "Tweezer Bottom", "Bullish Harami"].includes(clean)) {
    return "Bullish Reversal Watch";
  }
  if (BULLISH_CANDLE_PATTERNS.includes(clean)) return "Bullish Pattern Confirmed";
  if (BEARISH_CANDLE_PATTERNS.includes(clean)) return "Potential Reversal Warning";
  if (NEUTRAL_CANDLE_PATTERNS.includes(clean)) return "Neutral Indecision Pattern";
  return "No significant candlestick pattern detected";
}

function getPreviousDirection(pattern?: string | null) {
  const clean = String(pattern || "").toLowerCase();
  if (clean.includes("bull")) return "Bullish";
  if (clean.includes("bear")) return "Bearish";
  return "Neutral";
}

function getRsiState(rsi?: number) {
  if (rsi === undefined || Number.isNaN(rsi)) return "Unavailable";
  if (rsi > 72) return "Overbought";
  if (rsi >= 45) return "Momentum";
  return "Weak";
}

function getAdxState(adx?: number) {
  if (adx === undefined || Number.isNaN(adx)) return "Unavailable";
  return adx >= 25 ? "Trending" : "Weak Trend";
}

function getGreenSignalColor(score?: number) {
  if ((score ?? 0) >= 70) return "bg-emerald-400";
  if ((score ?? 0) >= 50) return "bg-amber-300";
  return "bg-gray-500";
}

function isPositiveReason(reason: string) {
  return reason.startsWith("✓") || reason.toUpperCase().startsWith("PASS:");
}

function isNegativeReason(reason: string) {
  return reason.startsWith("✗") || reason.toUpperCase().startsWith("FAIL:");
}

function getLocalNseMarketSession(now = new Date()) {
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

  return {
    isOpen,
    statusLabel: isOpen ? "Market Open" : "Market Closed",
    checkedAt: now.toISOString(),
    reason: isOpen
      ? "NSE regular session is active."
      : isPreOpen
        ? "NSE regular session has not opened yet."
        : isAfterClose
          ? "NSE regular session is closed."
          : "NSE regular session is closed for the weekend."
  };
}

function getSmartRefreshMs() {
  if (getLocalNseMarketSession().isOpen) return 20 * 1000;
  return 60 * 1000;
}

function getWhySelectedBullets(stock: ScannedStock) {
  return [
    `RSI ${stock.rsi.toFixed(1)}`,
    `ADX ${stock.adx?.adx?.toFixed(1) || "--"}`,
    `Volume +${getVolumeSurgePercent(stock)}%`,
    stock.near52WeekHigh ? "Near 52W High" : "Relative strength leader",
    stock.isBreakout ? "Fresh Breakout" : stock.entryQualityReason || "Trend continuation setup"
  ];
}

function getStrategyMetrics(stock: StockData) {
  const contraction = stock.atrContraction || (
    stock.bollingerBands?.percentB !== undefined &&
    stock.bollingerBands.percentB > 0.25 &&
    stock.bollingerBands.percentB < 0.75
  );
  const atr = Math.max(stock.atr || stock.currentPrice * 0.025, stock.currentPrice * 0.005);
  const anchoredBuy = stock.previousClose
    ? stock.previousClose * 0.98
    : stock.open
      ? stock.open - atr * 0.5
      : undefined;
  return {
    contraction: contraction ? "Contraction Active" : "No Contraction",
    suggestedBuyPrice: stock.suggestedBuyPrice ?? (anchoredBuy ? parseFloat(Math.max(0.01, anchoredBuy).toFixed(2)) : undefined)
  };
}

function getAtrTradePlan(stock: StockData, scannerStock?: ScannedStock | null) {
  const atr = Math.max(stock.atr || scannerStock?.atr || stock.currentPrice * 0.025, stock.currentPrice * 0.005);
  const latestLows = (stock.history || []).slice(-10).map(point => point.low).filter(Number.isFinite);
  const structuralLow = latestLows.length ? Math.min(...latestLows) : stock.currentPrice - atr * 1.5;
  const anchoredBuy = stock.previousClose
    ? stock.previousClose * 0.98
    : stock.open
      ? stock.open - atr * 0.5
      : undefined;
  const entry = scannerStock?.entryPrice || stock.suggestedBuyPrice || (anchoredBuy ? Math.max(0.01, anchoredBuy) : Math.max(stock.sma20 || 0, stock.currentPrice - atr * 0.35));
  const atrStop = entry - atr * 1.5;
  const stopLoss = Math.max(0.01, Math.max(atrStop, structuralLow));
  const target1 = entry + atr * 2;
  const target2 = entry + atr * 3;
  const rr = (target1 - entry) / Math.max(entry - stopLoss, 0.01);
  return {
    entry: parseFloat(entry.toFixed(2)),
    stopLoss: parseFloat(stopLoss.toFixed(2)),
    target1: parseFloat(target1.toFixed(2)),
    target2: parseFloat(target2.toFixed(2)),
    rr: parseFloat(rr.toFixed(1)),
    atr: parseFloat(atr.toFixed(2)),
    holdingPeriod: "N/A"
  };
}

function buildDashboardPickFromStock(stock: StockData): ScannedStock {
  const plan = getAtrTradePlan(stock);
  const score = getAiScore(stock);
  return {
    rank: 0,
    ticker: stock.ticker,
    name: stock.name,
    sector: stock.sector || "Watchlist",
    currentPrice: stock.currentPrice,
    changePercent: stock.changePercent,
    volumeRatio: stock.volumeRatio,
    rsi: stock.rsi,
    isBreakout: stock.isBreakout,
    momentumScore: score,
    confidenceScore: score,
    entryPrice: plan.entry,
    stopLoss: plan.stopLoss,
    targetPrice: plan.target1,
    target2: plan.target2,
    riskRewardRatio: plan.rr,
    riskReward: `${plan.rr}:1`,
    breakoutType: stock.isBreakout ? "Live breakout confirmation" : "Watchlist live detail",
    trendStatus: stock.currentPrice > stock.sma20 ? "Bullish" : "Neutral",
    aboveEMA20: stock.currentPrice > stock.sma20,
    atrPercent: stock.atrPercent,
    atr: stock.atr,
    qualificationTier: score >= 85 ? "Tier A" : score >= 75 ? "Tier B" : score >= 65 ? "Tier C" : "Rejected"
  };
}

function calculateEMA(values: number[], period: number) {
  if (values.length === 0) return [];
  const multiplier = 2 / (period + 1);
  const ema: number[] = [];
  let previous = values.slice(0, Math.min(period, values.length)).reduce((sum, value) => sum + value, 0) / Math.min(period, values.length);
  values.forEach((value, index) => {
    previous = index === 0 ? value : (value - previous) * multiplier + previous;
    ema.push(previous);
  });
  return ema;
}

function calculateRSISeries(values: number[], period = 14) {
  return values.map((_, index) => {
    if (index < period) return 50;
    const slice = values.slice(index - period, index + 1);
    let gains = 0;
    let losses = 0;
    for (let i = 1; i < slice.length; i++) {
      const change = slice[i] - slice[i - 1];
      if (change >= 0) gains += change;
      else losses += Math.abs(change);
    }
    if (losses === 0) return 100;
    const rs = gains / losses;
    return 100 - (100 / (1 + rs));
  });
}

function MarketSparkline({ negative }: { negative: boolean }) {
  const color = negative ? "#EF4444" : "#22C55E";
  const points = negative
    ? "0,10 18,7 36,12 54,9 72,15 90,12 108,18 126,16 144,23 162,20 180,28"
    : "0,28 18,24 36,25 54,18 72,21 90,14 108,16 126,9 144,12 162,6 180,3";
  return (
    <svg viewBox="0 0 180 32" className="h-full w-full">
      <polyline points={points} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MiniSparkline({ stock, className = "" }: { stock?: StockData; className?: string }) {
  const points = stock?.history || [];
  if (points.length < 2) return <div className={`h-10 ${className}`} />;

  const width = 180;
  const height = 52;
  const closes = points.map(point => point.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const range = max - min || 1;
  const polyline = points.map((point, index) => {
    const x = (index / (points.length - 1)) * width;
    const y = height - ((point.close - min) / range) * height;
    return `${x},${y}`;
  }).join(" ");

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={`w-full h-full ${className}`}>
      <defs>
        <linearGradient id={`spark-${stock?.ticker || "placeholder"}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#22C55E" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#22C55E" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polyline points={polyline} fill="none" stroke={(stock?.changePercent || 0) >= 0 ? "#22C55E" : "#EF4444"} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

type BearSignal = {
  rank: number;
  ticker: string;
  name: string;
  sector: string;
  price: number;
  changePercent: number;
  crashScore: number;
  confidence: number;
  riskLevel: "High" | "Medium" | "Watch";
  strategy: "Buy Put" | "Bear Put Spread" | "Futures Short" | "Watch";
  strike: string;
  entryLevel: string;
  supportBreak: string;
  sentiment: string;
  fnoPositioning: string;
  reasons: string[];
  events: string[];
};

const bearSignals: BearSignal[] = [
  {
    rank: 1,
    ticker: "IDEA.NS",
    name: "Vodafone Idea",
    sector: "Telecom",
    price: 13.85,
    changePercent: -3.42,
    crashScore: 88,
    confidence: 91,
    riskLevel: "High",
    strategy: "Buy Put",
    strike: "14 PE",
    entryLevel: "Below Rs 13.70",
    supportBreak: "Rs 13.60",
    sentiment: "Negative sentiment risk",
    fnoPositioning: "Short build-up",
    reasons: ["Price below key EMAs", "Lower-high lower-low pattern", "RSI below 40", "MACD bearish crossover", "Volume selling pressure", "Weak F&O positioning"],
    events: ["Weekly expiry", "Debt update watch"]
  },
  {
    rank: 2,
    ticker: "BANDHANBNK.NS",
    name: "Bandhan Bank",
    sector: "Private Bank",
    price: 171.4,
    changePercent: -2.18,
    crashScore: 84,
    confidence: 87,
    riskLevel: "High",
    strategy: "Bear Put Spread",
    strike: "170/160 PE",
    entryLevel: "Below Rs 169.50",
    supportBreak: "Rs 168.80",
    sentiment: "Weak credit-quality narrative",
    fnoPositioning: "Fresh shorts",
    reasons: ["Price below key EMAs", "RSI below 40", "Volume selling pressure", "F&O short build-up", "Negative news sentiment"],
    events: ["Results reaction watch", "Expiry OI shift"]
  },
  {
    rank: 3,
    ticker: "ZEEL.NS",
    name: "Zee Entertainment",
    sector: "Media",
    price: 128.25,
    changePercent: -1.76,
    crashScore: 81,
    confidence: 83,
    riskLevel: "Medium",
    strategy: "Buy Put",
    strike: "125 PE",
    entryLevel: "Below Rs 126.90",
    supportBreak: "Rs 126.50",
    sentiment: "Negative sentiment risk",
    fnoPositioning: "Short rollover",
    reasons: ["Lower-high lower-low pattern", "MACD bearish crossover", "Volume selling pressure", "Negative news sentiment"],
    events: ["Board update watch", "Media sector weakness"]
  },
  {
    rank: 4,
    ticker: "PNB.NS",
    name: "Punjab National Bank",
    sector: "PSU Bank",
    price: 119.65,
    changePercent: -1.29,
    crashScore: 77,
    confidence: 80,
    riskLevel: "Medium",
    strategy: "Futures Short",
    strike: "Below Rs 118",
    entryLevel: "Below Rs 118.80",
    supportBreak: "Rs 118.20",
    sentiment: "Bearish technical structure",
    fnoPositioning: "Short build-up",
    reasons: ["Price below key EMAs", "Lower-high lower-low pattern", "F&O short build-up", "Volume selling pressure"],
    events: ["Banking breadth watch", "Weekly expiry"]
  },
  {
    rank: 5,
    ticker: "INDIACEM.NS",
    name: "India Cements",
    sector: "Cement",
    price: 209.7,
    changePercent: -0.94,
    crashScore: 73,
    confidence: 76,
    riskLevel: "Watch",
    strategy: "Watch",
    strike: "200 PE watch",
    entryLevel: "Below Rs 207.50",
    supportBreak: "Rs 207.00",
    sentiment: "Breakdown watch",
    fnoPositioning: "Put writing unwinding",
    reasons: ["MACD bearish crossover", "RSI below 40", "Volume selling pressure", "Breakdown watch"],
    events: ["Cement sector rotation", "OI confirmation pending"]
  }
];

function DownsideSparkline({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 44" className={`h-full w-full ${className}`} preserveAspectRatio="none">
      <path d="M0 10 L20 12 L40 9 L60 18 L80 15 L100 25 L120 23 L140 34 L160 38" fill="none" stroke="#FB7185" strokeWidth="3" />
      <path d="M0 10 L20 12 L40 9 L60 18 L80 15 L100 25 L120 23 L140 34 L160 38 L160 44 L0 44Z" fill="url(#bearFill)" opacity="0.35" />
      <defs>
        <linearGradient id="bearFill" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#FB7185" />
          <stop offset="1" stopColor="#FB7185" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function BearSignalCard({ signal, selected, onSelect }: { key?: string; signal: BearSignal; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`h-[112px] min-w-[184px] flex-1 rounded-2xl border p-2.5 text-left transition hover:-translate-y-0.5 ${selected ? "border-rose-400/60 bg-rose-400/[0.08] shadow-[0_0_28px_rgba(251,113,133,.14)]" : "border-white/10 bg-[#081322] hover:border-rose-400/40"}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-rose-500 text-xs font-black text-white">{signal.rank}</span>
        <strong className={signal.changePercent < 0 ? "text-rose-300" : "text-emerald-400"}>{signal.changePercent.toFixed(2)}%</strong>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <strong className="block truncate text-base text-white">{stripExchangeSuffix(signal.ticker)}</strong>
          <span className="text-xs text-slate-400">{formatPrice(signal.price)}</span>
        </div>
        <span className="rounded-xl border border-rose-400/20 bg-rose-400/[0.08] px-2 py-1 text-[10px] font-black text-rose-200">{signal.strategy}</span>
      </div>
      <div className="mt-1 h-7"><DownsideSparkline /></div>
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500">Crash Score</span>
        <strong className="text-rose-300">{signal.crashScore}/100</strong>
      </div>
    </button>
  );
}

function FOMiniTable({ title, rows }: { title: string; rows: Array<[string, string, string]> }) {
  return (
    <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-2">
      <h4 className="mb-1 text-[11px] font-black uppercase tracking-wider text-slate-300">{title}</h4>
      <div className="space-y-1">
        {rows.map(row => (
          <div key={`${title}-${row.join("-")}`} className="grid grid-cols-[1fr_auto_auto] gap-2 rounded-2xl bg-[#081322]/70 px-2 py-1.5 text-[10px]">
            <span className="truncate text-slate-300">{row[0]}</span>
            <strong className="text-white">{row[1]}</strong>
            <span className="text-rose-300">{row[2]}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function normalizeScannerToPick(stock: ScannedStock): CompactPickRow {
  const hasAdx = typeof stock.adx === "object";
  const target = stock.target2 || stock.targetPrice;
  const atrEstimated = stock.atrEstimated ?? !(typeof stock.atr === "number" && stock.atr > 0);
  const atr = Math.max(stock.atr ?? stock.currentPrice * 0.025, stock.currentPrice * 0.005);
  const entry = stock.entryPrice ?? Math.max(0.01, stock.currentPrice - atr * 0.35);
  const fallbackTarget = entry + atr * 2;
  const fallbackStop = Math.max(0.01, entry - atr * 1.5);
  const fallbackRr = (fallbackTarget - entry) / Math.max(entry - fallbackStop, 0.01);
  return {
    symbol: stripExchangeSuffix(stock.ticker),
    company: stock.name,
    sector: stock.sector || "General",
    price: stock.currentPrice,
    dayChg: stock.changePercent,
    rvol: stock.volumeRatio || 1,
    momentumScore: stock.momentumScore,
    swingScore: stock.expectedSwingGain ?? stock.momentumScore,
    stabilityScore: stock.confidenceScore ?? stock.momentumScore,
    breakoutScore: stock.breakoutProbability,
    delivery: stock.deliveryPercentage ?? 0,
    clv: stock.clv ?? 0,
    intradayPct: stock.expectedIntradayGain ?? stock.changePercent,
    swingPct: stock.expectedSwingGain ?? stock.changePercent,
    entry,
    target: target ?? fallbackTarget,
    rr: stock.riskRewardRatio ?? fallbackRr,
    sugBuy: stock.suggestedBuyPrice ?? entry,
    stopLoss: stock.stopLoss ?? fallbackStop,
    adx: hasAdx ? stock.adx?.adx : undefined,
    plusDI: hasAdx ? stock.adx?.plusDI : undefined,
    minusDI: hasAdx ? stock.adx?.minusDI : undefined,
    rsi: stock.rsi,
    aboveVWAP: stock.aboveVWAP ?? (stock.vwap ? stock.currentPrice > stock.vwap : undefined),
    aboveEMA20: stock.aboveEMA20,
    weeklyRvol: stock.weeklyRvol,
    weeklyClv: stock.weeklyClv,
    weeklyAboveEMA20: stock.weeklyAboveEMA20,
    weeklyEMA20AboveEMA50: stock.weeklyEMA20AboveEMA50,
    weeklyAdx: stock.weeklyAdx?.adx,
    atr: stock.atr,
    atrPct: stock.atrPercent,
    atrEstimated,
    deliveryShare: stock.deliveryPercentage,
    signalBar: stock.signalBar,
    signalBarLabel: stock.signalBarLabel,
    greenSignalScore: stock.greenSignalScore,
    greenSignalLevel: stock.greenSignalLevel,
    greenSignalReasons: stock.greenSignalReasons,
    candlestickPattern: normalizePatternName(stock.candlestickPattern || stock.currentCandlestickPattern),
    patternStrength: stock.patternStrength || getPatternStrength(stock.candlestickPattern || stock.currentCandlestickPattern),
    prevDirection: stock.prevDirection || getPreviousDirection(stock.previousCandlestickPattern),
    canslimTag: stock.breakoutType && stock.breakoutType !== "None" ? stock.breakoutType : stock.accumRating,
    breakoutStage: stock.isBreakout ? "BREAKOUT" : stock.near52WeekHigh ? "PRE-BREAKOUT" : "POST-BREAKOUT",
    volumeConfirmed: stock.volumeRatio >= 1.5,
    riskLevel: stock.riskLabel === "HIGH RISK" ? "HIGH" : stock.riskLabel === "LOW RISK" ? "LOW" : "MEDIUM",
    qualificationTier: stock.qualificationTier,
    entryQuality: stock.entryQuality
  };
}

function formatSignalBarLabel(label?: string) {
  return label === "DELIVERY %" ? "ACCUMULATION PROXY %" : label ?? "SIGNAL";
}

function scoreForTopPickTab(row: CompactPickRow, tab: TopPicksTab) {
  if (tab === "weekly") return row.swingScore;
  if (tab === "lowVol") return row.stabilityScore;
  if (tab === "breakouts") return row.breakoutScore;
  return row.momentumScore;
}

function labelForTopPickTab(tab: TopPicksTab) {
  if (tab === "weekly") return "SWING PROB %";
  if (tab === "lowVol") return "STABILITY SCORE";
  if (tab === "breakouts") return "BREAKOUT PROB %";
  return "MOMENTUM %";
}

function signalStrength(score?: number) {
  if (score === undefined) return "--";
  if (score >= 82) return "STRONG";
  if (score >= 70) return "MODERATE";
  return "WEAK";
}

function rvolBadge(rvol: number) {
  if (rvol > 2) return "STRONG";
  if (rvol >= 1.5) return "MODERATE";
  return "LOW";
}

function medal(rank: number) {
  if (rank === 1) return "🥇";
  if (rank === 2) return "🥈";
  if (rank === 3) return "🥉";
  return `#${rank}`;
}

function DiagnoseBars({ row }: { row: CompactPickRow }) {
  const values = [
    { label: "ADX", value: row.adx, color: "#00B7FF" },
    { label: "+DI", value: row.plusDI, color: "#22C55E" },
    { label: "-DI", value: row.minusDI, color: "#EF4444" }
  ].filter((item): item is { label: string; value: number; color: string } => typeof item.value === "number");
  if (!values.length) {
    return <div className="grid h-[55px] w-20 place-items-center rounded-xl border border-dashed border-white/10 text-center text-[10px] text-slate-500">ADX data unavailable</div>;
  }
  return (
    <svg viewBox="0 0 80 55" className="h-[55px] w-20">
      {values.map((item, index) => {
        const height = Math.max(4, Math.min(50, (item.value / 60) * 50));
        const x = index * 26;
        return (
          <g key={item.label}>
            <text x={x + 9} y={8} textAnchor="middle" fill="#CBD5E1" fontSize="9">{Math.round(item.value)}</text>
            <rect x={x} y={54 - height} width="18" height={height} rx="4" fill={item.color} opacity="0.9" />
          </g>
        );
      })}
    </svg>
  );
}

function AtrSparkline() {
  const points = "0,24 15,22 30,23 45,21 60,20 75,22 90,21 105,20 120,19";
  return (
    <svg viewBox="0 0 120 40" className="h-10 w-[120px]">
      <polyline points={points} fill="none" stroke="#00B7FF" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="120" cy="19" r="3" fill="#00B7FF" />
    </svg>
  );
}

function DiagnosePanel({ row }: { row: CompactPickRow }) {
  const hasAdx = typeof row.adx === "number";
  const trendStatus = hasAdx && typeof row.plusDI === "number" && typeof row.minusDI === "number"
    ? row.adx > 25 && row.plusDI > row.minusDI
      ? "STRONG BULLISH TREND"
      : row.adx > 25 && row.minusDI > row.plusDI
        ? "STRONG BEARISH TREND"
        : row.adx >= 20
          ? "DEVELOPING TREND"
          : "NO CLEAR TREND"
    : "ADX data unavailable";
  const hasAtr = typeof row.atr === "number" || typeof row.atrPct === "number";
  return (
    <tr>
      <td colSpan={12} className="px-0 py-2">
        <div className="grid grid-cols-4 gap-2 rounded-3xl border border-[#00B7FF]/20 bg-[#081322] p-2">
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-2">
            <h4 className="text-xs font-black text-[#00B7FF]">Trend Strength (ADX)</h4>
            <div className="mt-2 flex items-end justify-between gap-2"><DiagnoseBars row={row} /><div className="text-[11px] text-slate-300">ADX {row.adx?.toFixed(1) || "--"}<br />+DI {row.plusDI?.toFixed(1) || "--"}<br />-DI {row.minusDI?.toFixed(1) || "--"}</div></div>
            <span className="mt-2 inline-block rounded-xl bg-emerald-400/[0.10] px-2 py-1 text-[10px] font-black text-emerald-300">{trendStatus}</span>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-2">
            <h4 className="text-xs font-black text-[#00B7FF]">Volatility Contraction</h4>
            <div className="mt-2 flex items-center justify-between gap-2">{hasAtr ? <AtrSparkline /> : <div className="grid h-10 w-[120px] place-items-center rounded-xl border border-dashed border-white/10 text-[10px] text-slate-500">ATR unavailable</div>}<div className="text-[11px] text-slate-300">ATR {row.atr !== undefined ? formatPrice(row.atr) : "--"}<br />ATR% {row.atrPct !== undefined ? row.atrPct.toFixed(2) : "--"}</div></div>
            <span className="mt-2 inline-block rounded-xl bg-[#00B7FF]/[0.10] px-2 py-1 text-[10px] font-black text-[#BFEFFF]">{row.atrEstimated ? "Estimated ATR proxy" : hasAtr ? "Wilder ATR from scanner feed" : "ATR data unavailable"}</span>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-2">
            <h4 className="text-xs font-black text-[#00B7FF]">Money Flow (FII/DII)</h4>
            <p className="mt-3 text-[11px] text-slate-300">Accumulation Proxy %: {row.deliveryShare !== undefined ? `${row.deliveryShare.toFixed(0)}%` : "--"}<br />Institutional flow data not available from current feed.</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-2">
            <h4 className="text-xs font-black text-[#00B7FF]">Fundamental Catalyst</h4>
            <p className="mt-2 text-[11px] text-slate-300">{row.canslimTag || "Fundamental data not available from current feed."}</p>
          </div>
        </div>
      </td>
    </tr>
  );
}

type ChartTimeframe = "1D" | "1W" | "1M" | "3M" | "1Y";
const CHART_CACHE_TTL_MS = 5 * 60 * 1000;
const chartDataCache = new Map<string, { timestamp: number; data: StockData }>();

function PriceChart({ stock }: { stock: StockData }) {
  const [timeframe, setTimeframe] = useState<ChartTimeframe>("3M");
  const [chartStock, setChartStock] = useState<StockData>(stock);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [zoomRange, setZoomRange] = useState<{ start: number; end: number } | null>(null);
  const dragStartRef = useRef<number | null>(null);
  const pinchStartDistanceRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;

    const fetchDetailChart = async () => {
      try {
        setChartLoading(true);
        setChartError(null);
        const cacheKey = `${stock.ticker.toUpperCase()}|${timeframe}`;
        const cached = chartDataCache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < CHART_CACHE_TTL_MS) {
          setChartStock(cached.data);
          setChartLoading(false);
          return;
        }
        const response = await fetch(`/api/stock-detail?ticker=${encodeURIComponent(stock.ticker)}&timeframe=${timeframe}`);
        if (!response.ok) {
          const failure = await response.json().catch(() => null);
          throw new Error(failure?.error || "Live chart fetch failed");
        }
        const detail: StockData = await response.json();
        chartDataCache.set(cacheKey, { timestamp: Date.now(), data: detail });
        if (!cancelled) setChartStock(detail);
      } catch (error) {
        if (!cancelled) {
          setChartStock(stock);
          setChartError(error instanceof Error ? error.message : "Unable to fetch live chart");
        }
      } finally {
        if (!cancelled) setChartLoading(false);
      }
    };

    setHoverIndex(null);
    setZoomRange(null);
    fetchDetailChart();
    return () => {
      cancelled = true;
    };
  }, [stock.ticker, timeframe]);

  useEffect(() => {
    setChartStock(stock);
  }, [stock]);

  const sourceHistory = chartStock.history || stock.history || [];
  const history = zoomRange
    ? sourceHistory.slice(zoomRange.start, zoomRange.end + 1)
    : sourceHistory;

  if (history.length < 2) {
    return <div className="h-72 rounded-2xl border border-dashed border-white/10 bg-white/[0.02]" />;
  }

  const width = 820;
  const height = 560;
  const closes = history.map(point => point.close).filter(Number.isFinite);
  const ema20 = calculateEMA(closes, 20);
  const ema50 = calculateEMA(closes, 50);
  const ema200 = calculateEMA(closes, 200);
  const rsiSeries = calculateRSISeries(closes);
  const ema12 = calculateEMA(closes, 12);
  const ema26 = calculateEMA(closes, 26);
  const macdSeries = ema12.map((value, index) => value - (ema26[index] || value));
  const signalSeries = calculateEMA(macdSeries, 9);
  const lows = history.map(point => point.low).filter(Number.isFinite);
  const highs = history.map(point => point.high).filter(Number.isFinite);
  const min = Math.min(...lows, ...ema20, ...ema50, ...ema200) * 0.985;
  const max = Math.max(...highs, ...ema20, ...ema50, ...ema200) * 1.015;
  const range = max - min || 1;
  const chartLeft = 62;
  const chartRight = width - 86;
  const priceTop = 22;
  const priceHeight = 255;
  const volumeTop = 300;
  const volumeHeight = 58;
  const rsiTop = 386;
  const rsiHeight = 62;
  const macdTop = 482;
  const macdHeight = 64;
  const xFor = (index: number, length: number) => chartLeft + (index / Math.max(length - 1, 1)) * (chartRight - chartLeft);
  const yForPrice = (value: number) => priceTop + (1 - (value - min) / range) * priceHeight;
  const indicatorPath = (values: number[], top: number, paneHeight: number, minVal: number, maxVal: number) => values
    .map((value, index) => ({ value, index }))
    .filter(point => Number.isFinite(point.value))
    .map((point, pathIndex) => {
      const x = xFor(point.index, values.length);
      const y = top + (1 - (point.value - minVal) / ((maxVal - minVal) || 1)) * paneHeight;
      return `${pathIndex === 0 ? "M" : "L"}${x},${y}`;
    }).join(" ");
  const pricePathFor = (values: number[]) => values
    .map((value, index) => ({ value, index }))
    .filter(point => Number.isFinite(point.value))
    .map((point, pathIndex) => {
      const x = xFor(point.index, values.length);
      const y = yForPrice(point.value);
      return `${pathIndex === 0 ? "M" : "L"}${x},${y}`;
    }).join(" ");
  const rsiPath = indicatorPath(rsiSeries, rsiTop, rsiHeight, 0, 100);
  const macdFinite = [...macdSeries, ...signalSeries].filter(Number.isFinite);
  const macdMin = macdFinite.length ? Math.min(...macdFinite) : -1;
  const macdMax = macdFinite.length ? Math.max(...macdFinite) : 1;
  const macdRange = (macdMax - macdMin) || 1;
  const macdZeroY = macdTop + (1 - (0 - macdMin) / macdRange) * macdHeight;
  const macdPath = indicatorPath(macdSeries, macdTop, macdHeight, macdMin, macdMax);
  const signalPath = indicatorPath(signalSeries, macdTop, macdHeight, macdMin, macdMax);
  const maxVolume = Math.max(...history.map(point => point.volume || 0), 1);
  const priceTicks = [max, min + range * 0.66, min + range * 0.33, min];
  const dateTicks = [0, Math.floor((history.length - 1) / 2), history.length - 1];
  const currentPrice = history[history.length - 1].close;
  const currentPriceY = yForPrice(currentPrice);
  const candleWidth = Math.max(3, Math.min(12, (chartRight - chartLeft) / Math.max(history.length, 1) * 0.58));
  const formatAxisPrice = (value: number) => `Rs ${value.toLocaleString("en-IN", { maximumFractionDigits: value > 100 ? 0 : 1 })}`;
  const formatAxisDate = (value: string) => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
  };
  const hovered = hoverIndex !== null ? history[hoverIndex] : null;
  const hoverX = hoverIndex !== null ? xFor(hoverIndex, history.length) : null;
  const fullIndexFromX = (clientX: number, rectLeft: number, rectWidth: number, length: number) => {
    const svgX = ((clientX - rectLeft) / rectWidth) * width;
    const bounded = Math.max(chartLeft, Math.min(chartRight, svgX));
    return Math.round(((bounded - chartLeft) / (chartRight - chartLeft)) * Math.max(length - 1, 1));
  };
  const handlePointerMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setHoverIndex(fullIndexFromX(event.clientX, rect.left, rect.width, history.length));
  };
  const handlePointerDown = (event: ReactMouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    dragStartRef.current = fullIndexFromX(event.clientX, rect.left, rect.width, sourceHistory.length);
  };
  const handlePointerUp = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (dragStartRef.current === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const dragEnd = fullIndexFromX(event.clientX, rect.left, rect.width, sourceHistory.length);
    const start = Math.min(dragStartRef.current, dragEnd);
    const end = Math.max(dragStartRef.current, dragEnd);
    dragStartRef.current = null;
    if (end - start >= 4) setZoomRange({ start, end });
  };
  const handleTouchMove = (event: ReactTouchEvent<SVGSVGElement>) => {
    if (event.touches.length >= 2 && pinchStartDistanceRef.current) {
      const [first, second] = [event.touches[0], event.touches[1]];
      const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
      const fullLength = sourceHistory.length;
      if (fullLength > 8 && distance > pinchStartDistanceRef.current * 1.18) {
        const center = zoomRange ? Math.round((zoomRange.start + zoomRange.end) / 2) : Math.floor(fullLength / 2);
        const span = Math.max(8, Math.floor((zoomRange ? zoomRange.end - zoomRange.start : fullLength - 1) * 0.65));
        setZoomRange({ start: Math.max(0, center - Math.floor(span / 2)), end: Math.min(fullLength - 1, center + Math.floor(span / 2)) });
        pinchStartDistanceRef.current = distance;
      } else if (distance < pinchStartDistanceRef.current * 0.82) {
        setZoomRange(null);
        pinchStartDistanceRef.current = distance;
      }
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setHoverIndex(fullIndexFromX(touch.clientX, rect.left, rect.width, history.length));
  };
  const handleTouchStart = (event: ReactTouchEvent<SVGSVGElement>) => {
    if (event.touches.length >= 2) {
      const [first, second] = [event.touches[0], event.touches[1]];
      pinchStartDistanceRef.current = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
    }
  };

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0a0f1e] p-4 shadow-[0_24px_70px_rgba(0,0,0,0.22)]">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-white">TradingView-style candlestick chart</h3>
          <p className="text-xs text-slate-400">Drag to zoom, double-click to reset. Cached per ticker/timeframe for 5 minutes.</p>
        </div>
        <div className="flex rounded-xl border border-white/10 bg-white/[0.03] p-1 text-[11px] font-bold text-slate-400">
          {(["1D", "1W", "1M", "3M", "1Y"] as const).map(item => (
            <button
              key={item}
              type="button"
              aria-label={`Show ${item} live chart`}
              data-chart-timeframe={item}
              onClick={() => setTimeframe(item)}
              className={`rounded-lg px-3 py-1 transition ${timeframe === item ? "bg-[#0B63CE] text-white" : "hover:bg-white/[0.06] hover:text-white"}`}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      {(chartLoading || chartError) && (
        <div className="mb-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-400">
          {chartLoading ? `Fetching live Yahoo chart for ${stock.ticker} (${timeframe})...` : `Showing cached scanner chart: ${chartError}`}
        </div>
      )}
      <div className="mb-2 min-h-[44px] rounded-xl border border-white/10 bg-[#050A16] px-3 py-2 text-xs text-slate-300">
        {hovered ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <strong className="text-white">{formatAxisDate(hovered.date)}</strong>
            <span>O <strong>{formatAxisPrice(hovered.open)}</strong></span>
            <span>H <strong>{formatAxisPrice(hovered.high)}</strong></span>
            <span>L <strong>{formatAxisPrice(hovered.low)}</strong></span>
            <span className={hovered.close >= hovered.open ? "text-emerald-400" : "text-red-400"}>C <strong>{formatAxisPrice(hovered.close)}</strong></span>
            <span>Vol <strong>{(hovered.volume || 0).toLocaleString("en-IN")}</strong></span>
          </div>
        ) : (
          <span className="text-slate-500">Hover over candles to inspect exact date, OHLC and volume. The tooltip stays above the plot so candles are never hidden.</span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[540px] w-full cursor-crosshair select-none touch-pan-y"
        onMouseMove={handlePointerMove}
        onMouseLeave={() => setHoverIndex(null)}
        onMouseDown={handlePointerDown}
        onMouseUp={handlePointerUp}
        onDoubleClick={() => setZoomRange(null)}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
      >
        {[0, 1, 2, 3, 4].map(i => (
          <line key={i} x1={chartLeft} x2={chartRight} y1={priceTop + i * (priceHeight / 4)} y2={priceTop + i * (priceHeight / 4)} stroke="#1a2040" />
        ))}
        {[0, 1, 2, 3].map(i => (
          <line key={`v-${i}`} x1={chartLeft + i * ((chartRight - chartLeft) / 3)} x2={chartLeft + i * ((chartRight - chartLeft) / 3)} y1={priceTop} y2={macdTop + macdHeight} stroke="#111735" />
        ))}
        {priceTicks.map(value => (
          <text key={`price-${value}`} x={chartRight + 8} y={yForPrice(value) + 4} fill="#94A3B8" fontSize="10">{formatAxisPrice(value)}</text>
        ))}
        <text x="18" y="18" fill="#94A3B8" fontSize="11">Candles + EMA20/50/200</text>
        {history.map((bar, index) => {
          const x = xFor(index, history.length);
          const up = bar.close >= bar.open;
          const color = up ? "#22C55E" : "#EF4444";
          const yHigh = yForPrice(bar.high);
          const yLow = yForPrice(bar.low);
          const yOpen = yForPrice(bar.open);
          const yClose = yForPrice(bar.close);
          const bodyY = Math.min(yOpen, yClose);
          const bodyHeight = Math.max(2, Math.abs(yClose - yOpen));
          return (
            <g key={`${bar.date}-${index}`}>
              <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth="1.2" />
              <rect x={x - candleWidth / 2} y={bodyY} width={candleWidth} height={bodyHeight} rx="1.5" fill={color} />
            </g>
          );
        })}
        <path d={pricePathFor(ema20)} fill="none" stroke="#22C55E" strokeWidth="1.5" strokeOpacity="0.85" />
        <path d={pricePathFor(ema50)} fill="none" stroke="#3B82F6" strokeWidth="1.5" strokeOpacity="0.85" />
        <path d={pricePathFor(ema200)} fill="none" stroke="#F59E0B" strokeWidth="1.4" strokeOpacity="0.85" />
        <line x1={chartLeft} x2={chartRight} y1={currentPriceY} y2={currentPriceY} stroke="#E2E8F0" strokeDasharray="5 5" strokeOpacity="0.5" />
        <rect x={chartRight + 5} y={currentPriceY - 10} width="72" height="19" rx="5" fill="#0B63CE" />
        <text x={chartRight + 10} y={currentPriceY + 4} fill="white" fontSize="10">{formatAxisPrice(currentPrice)}</text>
        <line x1={chartLeft} x2={chartRight} y1={volumeTop - 12} y2={volumeTop - 12} stroke="#1a2040" />
        <text x="18" y={volumeTop - 18} fill="#94A3B8" fontSize="11">Volume</text>
        {history.map((bar, index) => {
          const x = xFor(index, history.length);
          const barHeight = Math.max(2, ((bar.volume || 0) / maxVolume) * volumeHeight);
          return <rect key={`vol-${bar.date}-${index}`} x={x - candleWidth / 2} y={volumeTop + volumeHeight - barHeight} width={candleWidth} height={barHeight} rx="1.5" fill={bar.close >= bar.open ? "#22C55E" : "#EF4444"} opacity="0.62" />;
        })}
        {dateTicks.map(index => (
          <text key={`date-${index}`} x={xFor(index, history.length) - 18} y={height - 6} fill="#94A3B8" fontSize="10">{formatAxisDate(history[index].date)}</text>
        ))}
        <g>
          <line x1={chartLeft} x2={chartRight} y1={rsiTop - 18} y2={rsiTop - 18} stroke="#1a2040" />
          <text x="18" y={rsiTop - 22} fill="#94A3B8" fontSize="11">RSI (14)</text>
          <line x1={chartLeft} x2={chartRight} y1={rsiTop + (1 - 70 / 100) * rsiHeight} y2={rsiTop + (1 - 70 / 100) * rsiHeight} stroke="#EF4444" strokeDasharray="5 5" strokeOpacity="0.6" />
          <line x1={chartLeft} x2={chartRight} y1={rsiTop + (1 - 30 / 100) * rsiHeight} y2={rsiTop + (1 - 30 / 100) * rsiHeight} stroke="#22C55E" strokeDasharray="5 5" strokeOpacity="0.6" />
          <path d={rsiPath} fill="none" stroke="#22C55E" strokeWidth="2" strokeLinecap="round" />
          <text x={width - 88} y={rsiTop - 22} fill="#E2E8F0" fontSize="11">RSI {chartStock.rsi.toFixed(1)}</text>
        </g>
        <g>
          <line x1={chartLeft} x2={chartRight} y1={macdTop - 18} y2={macdTop - 18} stroke="#1a2040" />
          <text x="18" y={macdTop - 22} fill="#94A3B8" fontSize="11">MACD + Signal</text>
          <line x1={chartLeft} x2={chartRight} y1={macdZeroY} y2={macdZeroY} stroke="#1a2040" />
          {macdSeries.map((value, index) => {
            const x = xFor(index, macdSeries.length);
            const histogram = value - (signalSeries[index] || 0);
            const y = macdTop + (1 - (histogram - macdMin) / macdRange) * macdHeight;
            return <rect key={`hist-${index}`} x={x - candleWidth / 3} y={Math.min(y, macdZeroY)} width={Math.max(1, candleWidth * 0.66)} height={Math.max(1, Math.abs(y - macdZeroY))} fill={histogram >= 0 ? "#22C55E" : "#EF4444"} opacity="0.55" />;
          })}
          <path d={macdPath} fill="none" stroke="#00B7FF" strokeWidth="2" strokeLinecap="round" />
          <path d={signalPath} fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" />
          <text x={width - 164} y={macdTop - 22} fill="#00B7FF" fontSize="11">MACD</text>
          <text x={width - 104} y={macdTop - 22} fill="#F59E0B" fontSize="11">Signal</text>
        </g>
        {hovered && hoverX !== null && (
          <g>
            <line x1={hoverX} x2={hoverX} y1={priceTop} y2={macdTop + macdHeight} stroke="#E2E8F0" strokeDasharray="4 4" strokeOpacity="0.45" />
            <line x1={chartLeft} x2={chartRight} y1={yForPrice(hovered.close)} y2={yForPrice(hovered.close)} stroke="#E2E8F0" strokeDasharray="4 4" strokeOpacity="0.3" />
          </g>
        )}
      </svg>
    </div>
  );
}

function ScannerTable({
  title,
  stocks,
  scoreLabel,
  scoreFor,
  onSelectTicker,
  onAddWatchlist
}: {
  title: string;
  stocks: ScannedStock[];
  scoreLabel: string;
  scoreFor: (stock: ScannedStock) => number;
  onSelectTicker: (ticker: string) => void | boolean | Promise<void | boolean>;
  onAddWatchlist: (ticker: string) => void;
}) {
  return (
    <section className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h3 className="text-lg font-black">{title}</h3>
        <span className="rounded-2xl border border-white/10 px-3 py-1.5 text-xs font-bold text-slate-400">{stocks.length} qualified</span>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-[1180px] w-full border-separate border-spacing-y-2 text-left text-xs">
          <thead className="text-slate-500">
            <tr>
              {["#", "Tier", "Stock", "NSE Symbol", "Price", "Sector", scoreLabel, "Setup Quality", "Risk", "Entry", "Trade Setup", "Vol Surge", "RSI", "ADX", "ATR %", "Trend", "Why Selected", "Action"].map(header => (
                <th key={header} className="px-3 py-2 font-black uppercase tracking-wider">{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stocks.map((stock, index) => {
              const explanation = getScannerExplanation(stock);
              return (
                <tr key={`${title}-${stock.ticker}-${index}`} className="align-top">
                  <td className="rounded-l-2xl bg-white/[0.04] px-3 py-3 font-black text-[#00B7FF]">{index + 1}</td>
                  <td className="bg-white/[0.04] px-3 py-3"><span className="rounded-xl bg-[#00B7FF]/10 px-2 py-1 font-black text-[#00B7FF]">{stock.qualificationTier || "Tier B"}</span></td>
                  <td className="bg-white/[0.04] px-3 py-3">
                    <button onClick={() => onSelectTicker(stock.ticker)} className="text-left">
                      <strong className="block text-white">{stock.name}</strong>
                      <span className="mt-1 block max-w-[260px] text-[11px] leading-relaxed text-slate-400">Why: {explanation.qualifies}</span>
                      <span className="mt-1 block text-[11px] text-emerald-300">Trigger: {explanation.trigger}</span>
                      <span className="mt-1 block text-[11px] text-amber-300">Risk: {explanation.risk}</span>
                    </button>
                  </td>
                  <td className="bg-white/[0.04] px-3 py-3 font-mono font-black text-white">{stock.ticker.replace(".NS", "")}</td>
                  <td className="bg-white/[0.04] px-3 py-3">{formatPrice(stock.currentPrice)}</td>
                  <td className="bg-white/[0.04] px-3 py-3">{stock.sector}</td>
                  <td className="bg-white/[0.04] px-3 py-3"><strong className="text-emerald-400">{scoreFor(stock)}/100</strong></td>
                  <td className="bg-white/[0.04] px-3 py-3"><strong className="text-[#00B7FF]">{stock.setupQualityScore ?? stock.confidenceScore ?? scoreFor(stock)}/100</strong></td>
                  <td className="bg-white/[0.04] px-3 py-3"><span className={`rounded-xl border px-2 py-1 text-[10px] font-black ${getRiskClasses(stock.riskLabel)}`}>{stock.riskLabel || "MEDIUM RISK"}</span></td>
                  <td className="bg-white/[0.04] px-3 py-3"><span className={`rounded-xl px-2 py-1 text-[11px] font-black ${getEntryQualityClasses(stock.entryQuality)}`}>{stock.entryQuality || "B"}</span></td>
                  <td className="bg-white/[0.04] px-3 py-3">
                    <div className="min-w-[130px] rounded-2xl border border-white/10 bg-[#06101D]/80 p-3">
                      <strong className="block text-white">Entry: {formatPrice(stock.entryPrice)}</strong>
                      <span className="block text-amber-300">SL: {formatPrice(stock.stopLoss)}</span>
                      <span className="block text-emerald-300">T1: {formatPrice(stock.targetPrice)}</span>
                      <span className="block text-emerald-300">T2: {formatPrice(stock.target2 || stock.targetPrice * 1.04)}</span>
                      <span className="block text-slate-400">RR: {stock.riskRewardRatio.toFixed(1)}</span>
                    </div>
                  </td>
                  <td className="bg-white/[0.04] px-3 py-3">+{getVolumeSurgePercent(stock)}%</td>
                  <td className="bg-white/[0.04] px-3 py-3">{stock.rsi.toFixed(1)}</td>
                  <td className="bg-white/[0.04] px-3 py-3">{stock.adx?.adx?.toFixed(1) || "--"}</td>
                  <td className="bg-white/[0.04] px-3 py-3">{stock.atrPercent?.toFixed(2) || "--"}%</td>
                  <td className="bg-white/[0.04] px-3 py-3">
                    <span className="rounded-xl bg-emerald-400/10 px-2 py-1 font-bold text-emerald-300">{stock.trendStatus || "Bullish"}</span>
                    <span className={`mt-2 block text-[11px] font-bold ${stock.momentumTrend?.label === "Weakening" ? "text-red-300" : stock.momentumTrend?.label === "Rising" ? "text-emerald-300" : "text-slate-400"}`}>
                      Momentum {stock.momentumTrend?.label === "Rising" ? "up" : stock.momentumTrend?.label === "Weakening" ? "down" : "flat"} {stock.momentumTrend?.label || "Stable"}
                    </span>
                  </td>
                  <td className="bg-white/[0.04] px-3 py-3">
                    <div className="min-w-[210px] space-y-1 text-[11px] text-slate-300">
                      {getWhySelectedBullets(stock).map(item => <div key={item}>OK {item}</div>)}
                    </div>
                  </td>
                  <td className="rounded-r-2xl bg-white/[0.04] px-3 py-3">
                    <button onClick={() => onAddWatchlist(stock.ticker)} className="rounded-xl bg-[#00B7FF] px-3 py-2 font-black text-black">Watch</button>
                  </td>
                </tr>
              );
            })}
            {stocks.length === 0 && (
              <tr>
                <td colSpan={18} className="rounded-2xl border border-dashed border-white/10 bg-white/[0.03] p-6 text-center text-slate-400">
                  No stocks currently pass this strict filter with score above 75/100.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function PremiumStockIntelligence({
  stocks,
  selectedTicker,
  marketSummary,
  watchlist,
  userTickers = [],
  loading,
  paperBalance,
  holdings,
  stocksLatestPrices,
  onSelectTicker,
  onAddWatchlist,
  onRemoveWatchlist,
  onOpenPaperBuy,
  onSellPosition,
  onPaperBalanceChange,
  onRefresh
}: Props) {
  const auth = useAuth();
  const getSectionFromPath = (): DashboardSection => {
    if (window.location.pathname === "/paper-trading") return "paperTrading";
    if (window.location.pathname === "/settings") return "settings";
    return "dashboard";
  };
  const [query, setQuery] = useState("");
  const [searchSuggestions, setSearchSuggestions] = useState<HeaderSearchSuggestion[]>([]);
  const [showSearchSuggestions, setShowSearchSuggestions] = useState(false);
  const searchRequestRef = useRef(0);
  const [chatOpen, setChatOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<DashboardSection>(getSectionFromPath);
  const [detailReturnSection, setDetailReturnSection] = useState<DashboardSection>("dashboard");
  const [detailLoadError, setDetailLoadError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [watchTicker, setWatchTicker] = useState("");
  const [chatMessages, setChatMessages] = useState([
    {
      role: "assistant",
      text: "Ask why a stock is in Top 5, compare tickers, or summarize today's market outlook."
    }
  ]);
  const chatResponseCacheRef = useRef<Record<string, string>>({});
  const [scannerData, setScannerData] = useState<ScannerResponse | null>(null);
  const [scannerLoading, setScannerLoading] = useState(false);
  const [scannerRefreshing, setScannerRefreshing] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [lastScannerSync, setLastScannerSync] = useState<string | null>(null);
  const scannerRefreshInFlightRef = useRef(false);
  const [scannerPerformanceSummary, setScannerPerformanceSummary] = useState<ScannerPerformanceSummary | null>(null);
  const [openScannerPredictions, setOpenScannerPredictions] = useState<ScannerPrediction[]>([]);
  const [completedScannerPredictions, setCompletedScannerPredictions] = useState<ScannerPrediction[]>([]);
  const [scannerPerformanceLoading, setScannerPerformanceLoading] = useState(false);
  const [scannerPerformanceError, setScannerPerformanceError] = useState<string | null>(null);
  const [scannerEvaluationLoading, setScannerEvaluationLoading] = useState(false);
  const [dashboardPreviewStock, setDashboardPreviewStock] = useState<StockData | null>(null);
  const [selectedBearTicker, setSelectedBearTicker] = useState(bearSignals[0].ticker);
  const [bearCopilotExpanded, setBearCopilotExpanded] = useState(false);
  const [activeTopPicksTab, setActiveTopPicksTab] = useState<TopPicksTab>("intraday");
  const [watchlistSortKey, setWatchlistSortKey] = useState<WatchlistSortKey>("ticker");
  const [watchlistSortAsc, setWatchlistSortAsc] = useState(true);
  const [sectorPeriod, setSectorPeriod] = useState<SectorHeatmapPeriod>("day");
  const [sectorHeatmapData, setSectorHeatmapData] = useState<SectorHeatmapResponse | null>(null);
  const [sectorHeatmapLoading, setSectorHeatmapLoading] = useState(false);
  const [sectorMetric, setSectorMetric] = useState("performance");
  const [sectorSearch, setSectorSearch] = useState("");
  const [openCatalystSymbol, setOpenCatalystSymbol] = useState<string | null>(null);
  const [openDiagnoseSymbol, setOpenDiagnoseSymbol] = useState<string | null>(null);
  const [selectedTopPickSymbol, setSelectedTopPickSymbol] = useState<string | null>(null);
  const [catalystCache, setCatalystCache] = useState<Record<string, string>>({});
  const [loadingCatalyst, setLoadingCatalyst] = useState<string | null>(null);
  const [paperPortfolioRefresh, setPaperPortfolioRefresh] = useState(0);
  const [paperOrder, setPaperOrder] = useState<{ symbol: string; direction: PaperOrderDirection; productType: PaperProductType; price: number } | null>(null);
  const [buyChoice, setBuyChoice] = useState<{ symbol: string; price: number } | null>(null);
  const [localPaperPositions, setLocalPaperPositions] = useState<PaperUiPosition[]>([]);
  const [localPaperTrades, setLocalPaperTrades] = useState<PaperUiTrade[]>([]);
  const [profileName, setProfileName] = useState(() => localStorage.getItem(SETTINGS_PROFILE_KEY) || auth.user?.fullName || "");
  const [settingsPrefs, setSettingsPrefs] = useState<SettingsPreferenceState>(readSettingsPreferences);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });

  const recordLocalPaperOrder = (order: { symbol: string; direction: PaperOrderDirection; quantity: number; price: number; marginRequired: number }) => {
    const positionType = order.direction === "BUY" ? "LONG" : "SHORT";
    const now = new Date().toISOString();
    const id = `local-${Date.now()}-${order.symbol}`;
    setLocalPaperPositions(prev => [
      {
        id,
        symbol: stripExchangeSuffix(order.symbol),
        position_type: positionType,
        quantity: order.quantity,
        avg_entry_price: order.price,
        current_price: order.price,
        unrealised_pnl: 0,
        margin_blocked: order.marginRequired
      },
      ...prev
    ]);
    setLocalPaperTrades(prev => [
      {
        id: `trade-${id}`,
        symbol: stripExchangeSuffix(order.symbol),
        trade_type: order.direction,
        quantity: order.quantity,
        price: order.price,
        realised_pnl: 0,
        auto_squared_off: false,
        created_at: now
      },
      ...prev
    ]);
  };

  const exitLocalPaperPosition = (position: PaperUiPosition) => {
    const marginReleased = Number(position.margin_blocked || 0);
    const exitType = position.position_type === "LONG" ? "SELL" : "COVER";
    onPaperBalanceChange?.(paperBalance + marginReleased);
    setLocalPaperPositions(prev => prev.filter(item => item.id !== position.id));
    setLocalPaperTrades(prev => [
      {
        id: `trade-exit-${Date.now()}-${position.symbol}`,
        symbol: position.symbol,
        trade_type: exitType,
        quantity: Number(position.quantity),
        price: Number(position.current_price || position.avg_entry_price),
        realised_pnl: Number(position.unrealised_pnl || 0),
        auto_squared_off: false,
        created_at: new Date().toISOString()
      },
      ...prev
    ]);
  };
  const [portfolioSellOrder, setPortfolioSellOrder] = useState<{ ticker: string; ownedQuantity: number; currentPrice: number } | null>(null);
  const [portfolioSellQuantity, setPortfolioSellQuantity] = useState("1");
  const [portfolioSellError, setPortfolioSellError] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationSearch, setNotificationSearch] = useState("");
  const [notificationCategory, setNotificationCategory] = useState<"all" | NotificationCategory>("all");
  const [notificationPriority, setNotificationPriority] = useState<"all" | NotificationPriority>("all");
  const [notificationStatus, setNotificationStatus] = useState<NotificationStatusFilter>("all");
  const [readNotificationIds, setReadNotificationIds] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("stock_yaari_read_notifications") || "[]"));
    } catch {
      return new Set();
    }
  });
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [quickActionSearch, setQuickActionSearch] = useState("");
  const [activeQuickAction, setActiveQuickAction] = useState<typeof quickActions[number] | null>(null);
  const [quickActionName, setQuickActionName] = useState("");
  const [quickActionSuccess, setQuickActionSuccess] = useState<string | null>(null);

  const markNotificationsRead = (ids: string[]) => {
    setReadNotificationIds(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.add(id));
      localStorage.setItem("stock_yaari_read_notifications", JSON.stringify(Array.from(next)));
      return next;
    });
  };

  useEffect(() => {
    const handlePopState = () => setActiveSection(getSectionFromPath());
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    localStorage.setItem(SETTINGS_PREFS_KEY, JSON.stringify(settingsPrefs));
  }, [settingsPrefs]);

  useEffect(() => {
    const search = query.trim();
    if (search.length < 2) {
      setSearchSuggestions([]);
      setShowSearchSuggestions(false);
      return;
    }

    const requestId = ++searchRequestRef.current;
    const timeoutId = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(search)}`);
        if (!response.ok) throw new Error("Search suggestions failed");
        const matches = await response.json() as HeaderSearchSuggestion[];
        if (requestId !== searchRequestRef.current) return;
        setSearchSuggestions(matches);
        setShowSearchSuggestions(true);
      } catch {
        if (requestId !== searchRequestRef.current) return;
        setSearchSuggestions([]);
        setShowSearchSuggestions(false);
      }
    }, 180);

    return () => window.clearTimeout(timeoutId);
  }, [query]);

  const fetchMomentumScanner = async (silent = false) => {
    if (scannerRefreshInFlightRef.current) return null;
    scannerRefreshInFlightRef.current = true;
    setScannerRefreshing(true);
    try {
      if (!silent) setScannerLoading(true);
      setScannerError(null);
      const mergedUserTickers = Array.from(new Set([...watchlist, ...userTickers]));
      const userTickersParam = encodeURIComponent(mergedUserTickers.join(","));
      const res = await fetch(`/api/momentum-stocks?userTickers=${userTickersParam}`);
      if (!res.ok) {
        const failure = await res.json().catch(() => null);
        throw new Error(failure?.error || "Momentum scanner API failed");
      }
      const result: ScannerResponse = await res.json();
      setScannerData(result);
      setLastScannerSync(new Date().toLocaleTimeString());
      return result;
    } catch (error) {
      setScannerError(error instanceof Error ? error.message : "Momentum scanner sync failed");
      return null;
    } finally {
      scannerRefreshInFlightRef.current = false;
      setScannerRefreshing(false);
      setScannerLoading(false);
    }
  };

  const refreshScannerPerformance = async () => {
    setScannerPerformanceLoading(true);
    setScannerPerformanceError(null);
    try {
      const [summaryResult, openResult, completedResult] = await Promise.all([
        fetch("/api/scanner-performance/summary"),
        fetch("/api/scanner-predictions/open"),
        fetch("/api/scanner-predictions/completed")
      ]);
      if (!summaryResult.ok) throw new Error("Scanner performance summary unavailable");
      const summary = await summaryResult.json() as ScannerPerformanceSummary;
      const openPayload = openResult.ok ? await openResult.json() as { predictions?: ScannerPrediction[] } : { predictions: [] };
      const completedPayload = completedResult.ok ? await completedResult.json() as { predictions?: ScannerPrediction[] } : { predictions: [] };
      setScannerPerformanceSummary(summary);
      setOpenScannerPredictions(openPayload.predictions || []);
      setCompletedScannerPredictions(completedPayload.predictions || []);
    } catch (error) {
      setScannerPerformanceError(error instanceof Error ? error.message : "Scanner performance unavailable");
    } finally {
      setScannerPerformanceLoading(false);
    }
  };

  const evaluateScannerPredictions = async () => {
    setScannerEvaluationLoading(true);
    setScannerPerformanceError(null);
    try {
      const response = await fetch("/api/scanner-predictions/evaluate", { method: "POST" });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error || "Prediction evaluation failed");
      }
      await refreshScannerPerformance();
    } catch (error) {
      setScannerPerformanceError(error instanceof Error ? error.message : "Prediction evaluation failed");
    } finally {
      setScannerEvaluationLoading(false);
    }
  };

  useEffect(() => {
    let stopped = false;
    let timeoutId: number | undefined;

    // Scanner calls can run longer than the refresh interval on busy market data.
    // Schedule the next cycle only after the current one finishes so requests never overlap.
    const scheduleNextScan = () => {
      timeoutId = window.setTimeout(async () => {
        if (stopped) return;
        const completedScan = await fetchMomentumScanner(true);
        const scannerShouldContinue = completedScan?.marketSession?.shouldAutoRefresh ?? true;
        if (completedScan && scannerShouldContinue && !stopped) onRefresh();
        if (!stopped && scannerShouldContinue) scheduleNextScan();
      }, getSmartRefreshMs());
    };

    void (async () => {
      const initialScan = await fetchMomentumScanner(false);
      if (!stopped && (initialScan?.marketSession?.shouldAutoRefresh ?? true)) {
        scheduleNextScan();
      }
    })();
    return () => {
      stopped = true;
      if (timeoutId) window.clearTimeout(timeoutId);
    };
  }, []);

  useEffect(() => {
    if (activeSection === "scannerPerformance") void refreshScannerPerformance();
  }, [activeSection, scannerData?.scanId]);

  useEffect(() => {
    if (activeSection !== "markets") return;
    let cancelled = false;

    const fetchSectorHeatmap = async () => {
      try {
        setSectorHeatmapLoading(true);
        const response = await fetch(`/api/markets/heatmap?period=${sectorPeriod}`);
        if (!response.ok) throw new Error("Sector heatmap request failed");
        const data = await response.json() as SectorHeatmapResponse;
        if (!cancelled) setSectorHeatmapData(data);
      } catch (error) {
        if (!cancelled) console.warn("Sector heatmap period sync failed:", error);
      } finally {
        if (!cancelled) setSectorHeatmapLoading(false);
      }
    };

    fetchSectorHeatmap();
    return () => {
      cancelled = true;
    };
  }, [activeSection, sectorPeriod]);

  useEffect(() => {
    if (activeSection !== "stockDetail" || stocks.some(stock => tickersMatch(stock.ticker, selectedTicker))) {
      setDetailLoadError(null);
      return;
    }

    setDetailLoadError(null);
    const timeoutId = window.setTimeout(() => {
      setDetailLoadError("Could not load stock data. Please retry.");
    }, 25000);

    return () => window.clearTimeout(timeoutId);
  }, [activeSection, selectedTicker, stocks]);

  const allRankedStocks = useMemo(() => {
    return [...stocks]
      .map(stock => ({ stock, aiScore: getAiScore(stock) }))
      .sort((a, b) => b.aiScore - a.aiScore);
  }, [stocks]);
  const rankedStocks = allRankedStocks.slice(0, 5);
  const scannerResults = scannerData?.results || [];
  const topScannerPicks = scannerResults.slice(0, 5);
  const topIntradayStocks = [...scannerResults].sort((a, b) => b.momentumScore - a.momentumScore).slice(0, 10);
  const topWeeklyStocks = [...scannerResults]
    .filter(stock => typeof stock.expectedSwingGain === "number")
    .sort((a, b) => (b.expectedSwingGain || 0) - (a.expectedSwingGain || 0))
    .slice(0, 10);
  const lowVolatilityHighMomentum = [...scannerResults]
    .filter(stock => (stock.atrPercent || 99) >= 1.5 && (stock.atrPercent || 99) <= 3.2)
    .sort((a, b) => b.momentumScore - a.momentumScore)
    .slice(0, 5);
  const nearQualificationStocks = scannerData?.nearQualification || [];
  const getActiveTabStocks = () => {
    if (!scannerData) return [];
    switch (activeTopPicksTab) {
      case "intraday":
        return scannerData.tables?.intradayMomentum ?? [];
      case "weekly":
        return scannerData.tables?.weeklySwing ?? [];
      case "lowVol":
        return scannerData.tables?.lowVolatilityMomentum ?? [];
      case "breakouts":
        return scannerData.tables?.emergingBreakouts ?? [];
      default:
        return [];
    }
  };
  const compactPickBaseRows = useMemo(() => getActiveTabStocks().map(normalizeScannerToPick), [scannerData, activeTopPicksTab]);
  const scannerStatusLabel = scannerRefreshing
    ? "Refreshing scanner"
    : scannerData?.marketSession && !scannerData.marketSession.isOpen
      ? "Market closed - snapshot frozen"
    : scannerData?.cacheState?.servedFromCache
      ? "Cached scanner data"
      : scannerData
        ? "Fresh scanner data"
        : "Scanner not loaded";
  const scannerStatusDetail = scannerData
    ? `${scannerData.passedCount} passed from ${scannerData.scannedCount} scanned`
    : "Run Scan to load live candidates";
  const scannerPerformanceOverall = scannerPerformanceSummary?.overall;
  const observedHitRateText = scannerPerformanceOverall?.observedHitRate === null || scannerPerformanceOverall?.observedHitRate === undefined
    ? "Unavailable"
    : `${scannerPerformanceOverall.observedHitRate.toFixed(1)}%`;
  const categoryPerformanceRows = scannerPerformanceSummary?.byCategory || [];
  const completedPredictionCount = scannerPerformanceOverall?.completedPredictions ?? 0;
  const completedBestWinners = completedPredictionCount > 0
    ? (scannerPerformanceOverall?.bestWinners || []).filter(item => item.status !== "OPEN").slice(0, 3)
    : [];
  const completedWorstFailures = completedPredictionCount > 0
    ? (scannerPerformanceOverall?.worstFailures || []).filter(item => item.status !== "OPEN").slice(0, 3)
    : [];
  const formatPredictionStatus = (status: ScannerPrediction["status"]) => {
    switch (status) {
      case "GOAL_ACHIEVED": return "Goal Achieved";
      case "STOP_HIT": return "Stop Hit";
      case "EXPIRED": return "Expired";
      case "OPEN": return "Still Open";
      default: return status;
    }
  };
  const localMarketSession = getLocalNseMarketSession();
  const marketIsOpen = scannerData?.marketSession?.isOpen ?? localMarketSession.isOpen;
  const marketStatusLabel = scannerData?.marketSession?.statusLabel || localMarketSession.statusLabel;
  const marketStatusReason = scannerData?.marketSession?.reason || localMarketSession.reason;
  const scannerLifecycleMessage = scannerData?.scannerLifecycle?.message;
  const weeklyGateDiagnostics = useMemo(() => {
    const counts = { gate1WeeklyRvol: 0, gate2WeeklyClv: 0, gate3WeeklyTrend: 0 };
    const first20Failures: Array<{ symbol: string; gate: string; reason: string }> = [];

    compactPickBaseRows.forEach(row => {
      let gate = "";
      let reason = "";

      if ((row.weeklyRvol ?? 0) < 1.5) {
        counts.gate1WeeklyRvol += 1;
        gate = "Gate 1";
        reason = `weekly RVOL ${(row.weeklyRvol ?? 0).toFixed(2)} < 1.50`;
      } else if ((row.weeklyClv ?? 0) < 0.50) {
        counts.gate2WeeklyClv += 1;
        gate = "Gate 2";
        reason = `weekly CLV ${(row.weeklyClv ?? 0).toFixed(2)} < 0.50`;
      } else if (!(row.weeklyAboveEMA20 === true && row.weeklyEMA20AboveEMA50 === true && (row.weeklyAdx ?? 0) >= 25)) {
        counts.gate3WeeklyTrend += 1;
        gate = "Gate 3";
        reason = `weekly trend failed: close>EMA20=${row.weeklyAboveEMA20 === true}, EMA20>EMA50=${row.weeklyEMA20AboveEMA50 === true}, ADX ${(row.weeklyAdx ?? 0).toFixed(2)} < 25`;
      }

      if (gate && first20Failures.length < 20) {
        first20Failures.push({ symbol: row.symbol, gate, reason });
      }
    });

    return { counts, first20Failures };
  }, [compactPickBaseRows]);
  useEffect(() => {
    if (!scannerData) return;
    if (localStorage.getItem("DEBUG_SCANNER") === "true") {
      console.log("[Weekly Swing Gate Diagnostics]", weeklyGateDiagnostics);
    }
  }, [scannerData?.timestamp, weeklyGateDiagnostics]);
  const compactTabRows = compactPickBaseRows;
  const selectedTopPickRow = selectedTopPickSymbol
    ? compactTabRows.find(row => row.symbol === selectedTopPickSymbol) || null
    : null;
  const topPicksTabs: Array<{ id: TopPicksTab; label: string; count: number }> = [
    { id: "intraday", label: "📈 Top 10 Intraday Momentum", count: 10 },
    { id: "weekly", label: "📊 Top 15 Weekly Swing Momentum", count: 15 },
    { id: "lowVol", label: "🔒 Top 10 Low-Vol High-Momentum", count: 10 },
    { id: "breakouts", label: "🚀 Top 10 Emerging Breakouts", count: 10 }
  ];
  const avoidVolatileStocks = scannerResults
    .filter(stock => Math.abs(stock.changePercent) > 6 || (stock.atrPercent || 0) > 4)
    .slice(0, 5);
  const sectorLeaders = useMemo(() => {
    if (sectorHeatmapData?.sectors?.length) {
      return sectorHeatmapData.sectors.map(sector => ({
        sector: sector.sectorName,
        avgChange: sector.changePercent,
        avgScore: sector.sectorScore,
        count: sector.stockCount,
        leaders: sector.topMovers.map(mover => {
          const scannerStock = scannerResults.find(stock => tickersMatch(stock.ticker, mover.ticker));
          return scannerStock
            ? { ...scannerStock, changePercent: mover.changePercent }
            : { ticker: mover.ticker, changePercent: mover.changePercent };
        })
      }));
    }
    return (scannerData?.sectors ?? []).map(sector => {
      const leaders = sector.tickers
        .map(ticker => scannerResults.find(stock => tickersMatch(stock.ticker, ticker)))
        .filter((stock): stock is ScannedStock => Boolean(stock))
        .sort((a, b) => (b.changePercent - a.changePercent) || ((b.momentumScore ?? 0) - (a.momentumScore ?? 0)))
        .slice(0, 3);

      return {
        sector: sector.sector,
        avgChange: sector.avgPriceChangePct,
        avgScore: sector.sectorStrengthScore,
        count: sector.tickerCount,
        leaders
      };
    });
  }, [sectorHeatmapData, scannerData?.sectors, scannerResults]);
  const visibleSectorLeaders = useMemo(() => {
    const search = sectorSearch.trim().toLowerCase();
    return sectorLeaders
      .filter(sector => !search || sector.sector.toLowerCase().includes(search))
      .sort((a, b) => (b.avgScore - a.avgScore) || (b.avgChange - a.avgChange));
  }, [sectorLeaders, sectorSearch]);
  const sectorTreemapTiles = useMemo(() => buildSectorTreemap(visibleSectorLeaders, sectorMetric), [visibleSectorLeaders, sectorMetric]);

  const activeStock = stocks.find(stock => stock.ticker === selectedTicker) || null;
  const activeScannerStock = scannerResults.find(stock => tickersMatch(stock.ticker, selectedTicker)) || null;
  const selectedBearSignal = bearSignals.find(signal => tickersMatch(signal.ticker, selectedBearTicker)) || bearSignals[0];
  const dashboardFocusPick = activeSection === "dashboard"
    ? activeScannerStock || (activeStock ? buildDashboardPickFromStock(activeStock) : null) || topScannerPicks[0] || null
    : null;
  const dashboardFocusStock = dashboardFocusPick
    ? stocks.find(stock => tickersMatch(stock.ticker, dashboardFocusPick.ticker))
      || (dashboardPreviewStock && tickersMatch(dashboardPreviewStock.ticker, dashboardFocusPick.ticker) ? dashboardPreviewStock : null)
    : null;
  const dashboardFocusPlan = dashboardFocusStock ? getAtrTradePlan(dashboardFocusStock, dashboardFocusPick) : null;
  const dashboardFocusScore = dashboardFocusPick?.momentumScore || (dashboardFocusStock ? getAiScore(dashboardFocusStock) : 0);
  const dashboardFocusConfidence = dashboardFocusPick?.setupQualityScore ?? dashboardFocusPick?.confidenceScore ?? dashboardFocusScore;
  const dashboardFocusTrend = dashboardFocusPick
    ? dashboardFocusPick.emaStackBullish && dashboardFocusPick.aboveEMA20 && dashboardFocusPick.aboveEMA50 && dashboardFocusPick.aboveEMA200
      ? "Bullish"
      : dashboardFocusPick.aboveEMA20 || dashboardFocusPick.aboveEMA50
        ? "Neutral"
        : "Bearish"
    : dashboardFocusStock
      ? dashboardFocusStock.currentPrice > dashboardFocusStock.sma20
        ? "Bullish"
        : "Bearish"
      : "Neutral";
  const dashboardFocusTrigger = dashboardFocusPick?.breakoutType && dashboardFocusPick.breakoutType !== "None"
    ? dashboardFocusPick.breakoutType
    : dashboardFocusPick?.near52WeekHigh
      ? "Near 52-week high continuation"
      : dashboardFocusStock?.isBreakout
        ? "Live breakout confirmation"
        : "Trend continuation";
  const activeDetailPlan = activeStock ? getAtrTradePlan(activeStock, activeScannerStock) : null;
  const activeDetailScore = activeScannerStock?.momentumScore || (activeStock ? getAiScore(activeStock) : 0);
  const activeConfidenceScore = activeScannerStock?.setupQualityScore ?? activeScannerStock?.confidenceScore ?? activeDetailScore;
  const activeTrendLabel = activeScannerStock
    ? activeScannerStock.emaStackBullish && activeScannerStock.aboveEMA20 && activeScannerStock.aboveEMA50 && activeScannerStock.aboveEMA200
      ? "Bullish"
      : activeScannerStock.aboveEMA20 || activeScannerStock.aboveEMA50
        ? "Neutral"
        : "Bearish"
    : activeStock
      ? activeStock.currentPrice > activeStock.sma20
        ? "Bullish"
        : "Bearish"
      : "Neutral";
  const activeTriggerReason = activeScannerStock?.breakoutType && activeScannerStock.breakoutType !== "None"
    ? activeScannerStock.breakoutType
    : activeScannerStock?.near52WeekHigh
      ? "Near 52-week high continuation"
      : activeStock?.isBreakout
        ? "Live breakout confirmation"
        : "Trend continuation";
  const activeScore = activeStock ? getAiScore(activeStock) : 0;
  const marketSentimentLabel = (marketSummary?.nifty.changePercent || 0) > 0.5
    ? "Positive"
    : (marketSummary?.nifty.changePercent || 0) < -0.5
      ? "Negative"
      : "Neutral";
  const marketSentimentClass = marketSentimentLabel === "Positive"
    ? "text-emerald-400"
    : marketSentimentLabel === "Negative"
      ? "text-red-400"
      : "text-amber-300";

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    const ticker = query.trim().toUpperCase();
    onSelectTicker(ticker);
    setQuery("");
    setSearchSuggestions([]);
    setShowSearchSuggestions(false);
  };

  const handleSearchSuggestionSelect = (ticker: string) => {
    onSelectTicker(ticker);
    setQuery("");
    setSearchSuggestions([]);
    setShowSearchSuggestions(false);
  };

  const handleWatchlistSubmit = (event: FormEvent) => {
    event.preventDefault();
    const ticker = watchTicker.trim().toUpperCase();
    if (!ticker) return;
    onAddWatchlist(ticker);
    onSelectTicker(ticker);
    setWatchTicker("");
  };

  const kpis = [
    { label: "Nifty 50", value: marketSummary?.nifty.price, change: marketSummary?.nifty.changePercent, currency: "INR" },
    { label: "Sensex", value: marketSummary?.sensex.price, change: marketSummary?.sensex.changePercent, currency: "INR" },
    { label: "Bank Nifty", value: marketSummary?.bankNifty?.price, change: marketSummary?.bankNifty?.changePercent, currency: "INR" },
    { label: "India VIX", value: marketSummary?.indiaVix?.price, change: marketSummary?.indiaVix?.changePercent, currency: "INDEX" }
  ];

  const reasons = activeStock ? [
    { label: "RSI bullish zone", active: activeStock.rsi >= 45 && activeStock.rsi <= 68 },
    { label: "MACD trend confirmation", active: !!activeStock.macd?.status?.toLowerCase().includes("bull") },
    { label: "Breakout confirmed", active: activeStock.isBreakout },
    { label: `Volume ${activeStock.volumeRatio.toFixed(2)}x average`, active: activeStock.volumeRatio >= 1.2 },
    { label: `${activeStock.sentiment?.sentiment || "Neutral"} news sentiment`, active: activeStock.sentiment?.sentiment === "POSITIVE" },
    { label: "Live OHLCV data validated", active: activeStock.history.length >= 30 }
  ] : [];

  const positiveNews = activeStock?.sentiment?.headlines?.slice(0, 2) || [];
  const dashboardFocusReasons = dashboardFocusStock ? [
    { label: `RSI ${dashboardFocusStock.rsi.toFixed(1)} in momentum zone`, active: dashboardFocusStock.rsi >= 45 && dashboardFocusStock.rsi <= 75 },
    { label: `ADX ${dashboardFocusPick?.adx?.adx?.toFixed(1) || "--"} confirms trend strength`, active: (dashboardFocusPick?.adx?.adx || 0) >= 20 },
    { label: `Volume ${dashboardFocusStock.volumeRatio.toFixed(2)}x average`, active: dashboardFocusStock.volumeRatio >= 1.2 },
    { label: dashboardFocusPick?.near52WeekHigh ? "Near 52-week high" : "Price structure validated", active: !!dashboardFocusPick?.near52WeekHigh || dashboardFocusStock.isBreakout },
    { label: `Trigger: ${dashboardFocusTrigger}`, active: true }
  ] : [];
  const dashboardFocusNews = dashboardFocusStock?.sentiment?.headlines?.slice(0, 2) || [];

  useEffect(() => {
    if (activeSection !== "dashboard") return;
    const firstPick = topScannerPicks[0];
    if (!firstPick || tickersMatch(selectedTicker, firstPick.ticker)) return;
    onSelectTicker(firstPick.ticker);
  }, [scannerData?.timestamp, activeSection]);

  useEffect(() => {
    if (activeSection !== "dashboard" || !dashboardFocusPick) return;
    if (stocks.some(stock => tickersMatch(stock.ticker, dashboardFocusPick.ticker))) return;
    if (dashboardPreviewStock && tickersMatch(dashboardPreviewStock.ticker, dashboardFocusPick.ticker)) return;

    let cancelled = false;
    fetch(`/api/stock-detail?ticker=${encodeURIComponent(dashboardFocusPick.ticker)}&timeframe=3M`)
      .then(response => {
        if (!response.ok) throw new Error("Dashboard detail fetch failed");
        return response.json() as Promise<StockData>;
      })
      .then(detail => {
        if (!cancelled) setDashboardPreviewStock(detail);
      })
      .catch(() => {
        if (!cancelled) setDashboardPreviewStock(null);
      });

    return () => {
      cancelled = true;
    };
  }, [activeSection, dashboardFocusPick?.ticker, dashboardPreviewStock?.ticker, stocks]);

  useEffect(() => {
    if (activeSection !== "topPicks") return;
    const handleKey = (event: KeyboardEvent) => {
      const row = compactTabRows[0];
      if (event.key === "Escape") {
        setOpenCatalystSymbol(null);
        setOpenDiagnoseSymbol(null);
      }
      if (!row) return;
      if (event.key.toLowerCase() === "d") toggleDiagnose(row);
      if (event.key.toLowerCase() === "n") void toggleCatalyst(row);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [activeSection, activeTopPicksTab, compactTabRows, openCatalystSymbol]);
  const enrichedHoldings = holdings.map(holding => {
    const live = stocksLatestPrices[holding.ticker];
    const marketStock = stocks.find(stock => tickersMatch(stock.ticker, holding.ticker));
    const scannerStock = scannerResults.find(stock => tickersMatch(stock.ticker, holding.ticker));
    const currentPrice = live?.currentPrice || holding.averageBuyPrice;
    const value = currentPrice * holding.quantity;
    const invested = holding.averageBuyPrice * holding.quantity;
    const pnl = value - invested;
    return {
      ...holding,
      currentPrice,
      value,
      invested,
      pnl,
      returnPct: invested > 0 ? (pnl / invested) * 100 : 0,
      dayChangePct: marketStock?.changePercent,
      portfolioAction: calculatePortfolioAction(marketStock, scannerStock, currentPrice, holding.averageBuyPrice)
    };
  });
  const portfolioValue = enrichedHoldings.reduce((sum, holding) => sum + holding.value, 0);
  const portfolioPnl = enrichedHoldings.reduce((sum, holding) => sum + holding.pnl, 0);
  const portfolioHealth = Math.max(35, Math.min(96, Math.round(72 + (portfolioPnl >= 0 ? 10 : -10) + Math.min(enrichedHoldings.length, 8))));
  const appNotifications = useMemo<AppNotification[]>(() => {
    const now = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    const topRows = [
      ...(scannerData?.tables?.intradayMomentum || []).slice(0, 4),
      ...(scannerData?.tables?.weeklySwing || []).slice(0, 3)
    ];
    const scannerAlerts = topRows.map((row, index) => {
      const ticker = stripExchangeSuffix(row.ticker || row.symbol || "STOCK");
      const displayName = row.name || row.companyName || ticker;
      return {
        id: `scanner-${ticker}-${Math.round(row.finalScore ?? row.momentumScore ?? index)}`,
        title: `${displayName} scanner alert`,
        message: `${row.signalBarLabel || "Momentum"} at ${Math.round(row.signalBar ?? row.finalScore ?? 0)}%. ${row.greenSignalLevel || row.signal || "Monitor setup"}.`,
        category: "Trading" as NotificationCategory,
        priority: (index < 2 ? "High" : "Medium") as NotificationPriority,
        time: now,
        actionLabel: "Open stock",
        ticker
      };
    });
    const portfolioAlerts = enrichedHoldings
      .filter(holding => Math.abs(holding.portfolioAction.pnlPct) >= 2 || holding.portfolioAction.decision === "SELL")
      .slice(0, 4)
      .map(holding => ({
        id: `portfolio-${holding.ticker}-${holding.portfolioAction.decision}`,
        title: `${stripExchangeSuffix(holding.ticker)} portfolio action`,
        message: `${holding.portfolioAction.decision}: ${holding.portfolioAction.reason}`,
        category: "Portfolio" as NotificationCategory,
        priority: (holding.portfolioAction.decision === "SELL" ? "High" : "Medium") as NotificationPriority,
        time: now,
        actionLabel: "Review holding",
        ticker: holding.ticker
      }));
    const systemAlerts: AppNotification[] = scannerError ? [{
      id: "system-scanner-error",
      title: "Scanner warning",
      message: scannerError,
      category: "System",
      priority: "High",
      time: now,
      actionLabel: "Retry scan"
    }] : [];
    return [...systemAlerts, ...scannerAlerts, ...portfolioAlerts].slice(0, 30);
  }, [scannerData, enrichedHoldings, scannerError]);
  const unreadNotifications = appNotifications.filter(note => !readNotificationIds.has(note.id));
  const visibleNotifications = appNotifications.filter(note => {
    const queryText = notificationSearch.trim().toLowerCase();
    const matchesSearch = !queryText || `${note.title} ${note.message} ${note.ticker || ""}`.toLowerCase().includes(queryText);
    const matchesCategory = notificationCategory === "all" || note.category === notificationCategory;
    const matchesPriority = notificationPriority === "all" || note.priority === notificationPriority;
    const matchesStatus = notificationStatus === "all" || (notificationStatus === "read" ? readNotificationIds.has(note.id) : !readNotificationIds.has(note.id));
    return matchesSearch && matchesCategory && matchesPriority && matchesStatus;
  });
  const permittedQuickActions = quickActions.filter(action => action.permitted && `${action.label} ${action.description}`.toLowerCase().includes(quickActionSearch.trim().toLowerCase()));

  const navigate = (section: DashboardSection) => {
    setActiveSection(section);
    const nextPath = section === "paperTrading" ? "/paper-trading" : section === "settings" ? "/settings" : "/";
    if (window.location.pathname !== nextPath) window.history.pushState({}, "", nextPath);
    if (section === "ai") setChatOpen(true);
  };

  const updateSettingsToggle = (key: SettingsToggleKey) => {
    setSettingsPrefs(prev => ({ ...prev, [key]: !prev[key] }));
    setSettingsMessage("Preference saved.");
  };

  const saveProfileSettings = (event: FormEvent) => {
    event.preventDefault();
    localStorage.setItem(SETTINGS_PROFILE_KEY, profileName.trim());
    setSettingsMessage("Profile saved locally.");
  };

  const saveTradingPreferences = (event: FormEvent) => {
    event.preventDefault();
    setSettingsMessage("Trading preferences saved.");
  };

  const updatePasswordSettings = (event: FormEvent) => {
    event.preventDefault();
    if (passwordForm.newPassword.length < 10) {
      setPasswordMessage("New password must be at least 10 characters.");
      return;
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordMessage("New passwords do not match.");
      return;
    }
    setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    setPasswordMessage("Password form validated. Backend update endpoint is not connected yet.");
  };

  const confirmDeleteAccount = () => {
    if (window.confirm("Delete this account? This action needs the account deletion endpoint before it can be completed.")) {
      setSettingsMessage("Account deletion endpoint is not available yet.");
    }
  };

  const openStockDetail = async (ticker: string) => {
    const normalizedTicker = toNseTicker(ticker);
    setDetailReturnSection(activeSection === "stockDetail" ? detailReturnSection : activeSection);
    setDetailLoadError(null);
    setActiveSection("stockDetail");
    try {
      const loaded = await onSelectTicker(normalizedTicker);
      if (loaded === false) {
        setDetailLoadError(`Could not load live detail for ${stripExchangeSuffix(normalizedTicker)}.`);
      }
    } catch (error) {
      console.error("Stock detail selection failed:", error);
      setDetailLoadError(`Could not load live detail for ${stripExchangeSuffix(normalizedTicker)}.`);
    }
  };

  const selectDashboardPick = async (ticker: string) => {
    await onSelectTicker(toNseTicker(ticker));
    setActiveSection("dashboard");
  };

  const toggleCatalyst = async (row: CompactPickRow) => {
    setOpenDiagnoseSymbol(null);
    if (openCatalystSymbol === row.symbol) {
      setOpenCatalystSymbol(null);
      return;
    }
    setOpenCatalystSymbol(row.symbol);
    if (catalystCache[row.symbol]) return;
    setCatalystCache(prev => ({ ...prev, [row.symbol]: "No news headlines available for this stock." }));
  };

  const toggleDiagnose = (row: CompactPickRow) => {
    setOpenCatalystSymbol(null);
    setOpenDiagnoseSymbol(prev => prev === row.symbol ? null : row.symbol);
  };

  const getChatStockContext = () => {
    const sourceStock = activeStock;
    const sourceScan = activeScannerStock;
    const plan = activeDetailPlan;
    return {
      price: sourceStock?.currentPrice ?? sourceScan?.currentPrice,
      dayChange: sourceStock?.changePercent ?? sourceScan?.changePercent,
      rvol: sourceStock?.volumeRatio ?? sourceScan?.volumeRatio,
      rsi: sourceStock?.rsi ?? sourceScan?.rsi,
      adx: sourceStock?.adx?.adx ?? sourceScan?.adx?.adx,
      greenSignalScore: sourceScan?.greenSignalScore,
      greenSignalLevel: sourceScan?.greenSignalLevel,
      candlestickPattern: sourceScan?.candlestickPattern || sourceScan?.currentCandlestickPattern,
      tier: sourceScan?.qualificationTier,
      entryQuality: sourceScan?.entryQuality,
      delivery: sourceScan?.deliveryPercentage,
      entry: plan?.entry ?? sourceScan?.entryPrice ?? sourceScan?.suggestedBuyPrice,
      stopLoss: plan?.stopLoss ?? sourceScan?.stopLoss,
      target: plan?.target1 ?? sourceScan?.targetPrice,
      sector: sourceStock?.sector ?? sourceScan?.sector,
      riskLabel: sourceScan?.riskLabel,
      name: sourceStock?.name ?? sourceScan?.name
    };
  };

  const getSpecificChatAnswer = (userQuestion: string, stockSymbol: string, stockData: ReturnType<typeof getChatStockContext>) => {
    const question = userQuestion.toLowerCase();
    const verdict = (stockData.greenSignalScore ?? activeDetailScore) >= 70 && (stockData.rsi ?? 0) <= 72 ? "buy candidate" : "watch/avoid for now";
    const targetText = stockData.target ? formatPrice(stockData.target, activeStock?.currency) : "target is unavailable from live scanner data";
    const entryText = stockData.entry ? formatPrice(stockData.entry, activeStock?.currency) : "wait for a scanner-confirmed entry";
    const stopText = stockData.stopLoss ? formatPrice(stockData.stopLoss, activeStock?.currency) : "no live stop loss available";
    const riskParts = [
      (stockData.rsi ?? 0) > 72 ? `RSI ${Number(stockData.rsi).toFixed(0)} is overbought` : null,
      (stockData.rvol ?? 0) < 1.5 ? `RVOL ${Number(stockData.rvol ?? 0).toFixed(2)}x is not strong` : null,
      stockData.riskLabel ? `risk label is ${stockData.riskLabel}` : null,
      stockData.stopLoss ? `invalidates below ${stopText}` : null
    ].filter(Boolean);

    if (question.includes("idea") || question.includes("should i buy") || question.includes("buy")) {
      return `${stockSymbol} is a ${verdict}: price is ${formatPrice(stockData.price, activeStock?.currency)}, RVOL is ${Number(stockData.rvol ?? 0).toFixed(2)}x, RSI is ${Number(stockData.rsi ?? 0).toFixed(1)}, and Technical Setup Grade is ${stockData.greenSignalScore ?? "--"}/100. Use ${entryText} as the preferred entry area and keep risk controlled near ${stopText}.`;
    }
    if (question.includes("compare")) {
      const niftyChange = marketSummary?.nifty.changePercent ?? 0;
      const stockChange = stockData.dayChange ?? 0;
      const spread = stockChange - niftyChange;
      return `${stockSymbol} is ${spread >= 0 ? "outperforming" : "underperforming"} Nifty by ${spread.toFixed(2)} percentage points today. Stock change is ${stockChange.toFixed(2)}% versus Nifty ${niftyChange.toFixed(2)}%, with RVOL ${Number(stockData.rvol ?? 0).toFixed(2)}x showing ${spread >= 0 ? "better relative momentum" : "weaker relative strength"}.`;
    }
    if (question.includes("bear") || question.includes("bearish")) {
      return `${stockSymbol} bearish risk rises if it loses VWAP/EMA support or breaks below ${stopText}. Current risk markers are ${riskParts.length ? riskParts.join(", ") : "not severe from the available live scanner fields"}.`;
    }
    if (question.includes("target") || question.includes("price")) {
      return `${stockSymbol} live trade plan target is ${targetText}. The current price is ${formatPrice(stockData.price, activeStock?.currency)}, with entry near ${entryText} and stop near ${stopText}.`;
    }
    if (question.includes("risk")) {
      return `${stockSymbol} key risks: ${riskParts.length ? riskParts.join(", ") : "no major scanner risk flag is active right now"}. Keep position size smaller if price is extended from entry or RVOL fades.`;
    }
    if (question.includes("entry")) {
      return `Best entry for ${stockSymbol} is near ${entryText}, ideally after price holds above VWAP/EMA support with RVOL staying above 1.5x. Avoid chasing if it moves far above the entry zone without a pullback.`;
    }
    return `${stockSymbol} is showing ${stockData.greenSignalLevel || "live scanner"} status with score ${stockData.greenSignalScore ?? activeDetailScore}/100, RVOL ${Number(stockData.rvol ?? 0).toFixed(2)}x, RSI ${Number(stockData.rsi ?? 0).toFixed(1)}, and entry near ${entryText}. Ask about entry, target, risk, bearish case, or comparison for a sharper answer.`;
  };

  const submitChatQuestion = (questionText: string) => {
    const prompt = questionText.trim();
    if (!prompt) return;
    const stockSymbol = (activeStock?.ticker || activeScannerStock?.ticker || selectedTicker || "MARKET").replace(".NS", "").toUpperCase();
    const stockData = getChatStockContext();
    const cacheKey = `${stockSymbol}_${prompt.trim().toLowerCase()}`;
    const answer = chatResponseCacheRef.current[cacheKey] || (() => {
      buildChatPrompt(prompt, stockSymbol, stockData);
      const generated = activeStock || activeScannerStock
        ? getSpecificChatAnswer(prompt, stockSymbol, stockData)
        : "I am waiting for live stock data before making a stock-specific recommendation.";
      chatResponseCacheRef.current[cacheKey] = generated;
      return generated;
    })();
    setChatMessages(prev => [...prev, { role: "user", text: prompt }, { role: "assistant", text: answer }]);
    setChatInput("");
  };

  const handleChatSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitChatQuestion(chatInput);
  };

  return (
    <div className="min-h-screen bg-[#08111f] text-slate-100">
      <div className="flex">
        <aside className="hidden h-screen w-64 shrink-0 border-r border-white/10 bg-[#06101D]/90 p-5 lg:sticky lg:top-0 lg:block">
          <div className="mb-8 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-2xl border border-[#00B7FF]/30 bg-[#00B7FF]/10">
              <img src="/finpulse-mark.png" alt="FinPulse" className="h-full w-full object-cover" />
            </div>
            <div>
              <h1 className="text-lg font-black tracking-tight">FinPulse</h1>
              <p className="text-xs text-slate-400">AI Stock Intelligence</p>
            </div>
          </div>
          <nav className="space-y-1">
            {navItems.map((item, index) => {
              const Icon = item.icon;
              const active = activeSection === item.section;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => navigate(item.section)}
                  className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold transition ${active ? "bg-[#0B63CE]/30 text-white ring-1 ring-[#00B7FF]/20" : "text-slate-400 hover:bg-white/[0.04] hover:text-white"}`}
                >
                  <Icon size={18} />
                  <span className="min-w-0 flex-1 text-left">{item.label}</span>
                  {"badge" in item && item.badge && (
                    <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[9px] font-black text-white">{item.badge}</span>
                  )}
                </button>
              );
            })}
          </nav>
          <div className="mt-8 rounded-3xl border border-[#7357FF]/30 bg-[#111B3A] p-4">
            <p className="text-xs font-bold uppercase tracking-widest text-[#9EA8FF]">Portfolio AI</p>
            <h3 className="mt-2 text-xl font-black">Rs {paperBalance.toLocaleString("en-IN", { maximumFractionDigits: 0 })}</h3>
            <p className="mt-1 text-xs text-slate-400">Virtual cash available for paper trades.</p>
            <button onClick={() => navigate("portfolio")} className="mt-4 w-full rounded-2xl bg-[#2563EB] py-2.5 text-sm font-bold text-white">Open Portfolio</button>
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-3 pb-24 md:p-4">
          <header className="mb-3">
            <div className="flex items-center gap-3">
              <div className="shrink-0 text-left">
                <div className={`flex items-center gap-2 text-sm font-semibold ${marketIsOpen ? "text-emerald-400" : "text-amber-300"}`}>
                  <span className={`h-2 w-2 rounded-full ${marketIsOpen ? "bg-emerald-400" : "bg-amber-300"}`} /> {marketStatusLabel}
                </div>
                <p className="whitespace-nowrap text-xs text-slate-500" title={marketStatusReason}>{new Date(scannerData?.marketSession?.checkedAt || localMarketSession.checkedAt || marketSummary?.timestamp || Date.now()).toLocaleString()}</p>
              </div>
              <div className="ml-auto flex min-w-0 items-center justify-end gap-3">
              <div className="flex shrink-0 items-center gap-2">
              <div className="relative">
                <button onClick={() => setPlusMenuOpen(open => !open)} className="rounded-2xl border border-[#00B7FF]/30 bg-[#00B7FF]/10 p-3 text-[#00B7FF]" title="Quick add"><Plus size={18} /></button>
              </div>
              <div className="relative">
                <button onClick={() => setNotificationsOpen(open => !open)} className="relative rounded-2xl border border-white/10 bg-white/[0.04] p-3 text-slate-300" title="Notifications">
                  <Bell size={18} />
                  {unreadNotifications.length > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-black text-white">{unreadNotifications.length}</span>}
                </button>
                {notificationsOpen && (
                  <div className="absolute right-0 top-[calc(100%+10px)] z-[110] w-[min(420px,calc(100vw-28px))] rounded-2xl border border-white/10 bg-[#081524]/98 p-3 text-left shadow-[0_24px_90px_rgba(0,0,0,.65)] backdrop-blur-xl">
                    <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#00B7FF]">Notification Centre</p>
                        <p className="text-xs text-slate-400">{unreadNotifications.length} unread alerts</p>
                      </div>
                      <button onClick={() => markNotificationsRead(appNotifications.map(note => note.id))} className="rounded-lg border border-white/10 px-2 py-1 text-[10px] font-bold text-slate-300">Mark as Read</button>
                    </div>
                    <div className="max-h-80 overflow-y-auto py-2">
                      {appNotifications.slice(0, 6).map(note => (
                        <button
                          key={note.id}
                          onClick={() => {
                            markNotificationsRead([note.id]);
                            if (note.ticker) void openStockDetail(note.ticker);
                            setNotificationsOpen(false);
                          }}
                          className={`mb-2 w-full rounded-xl border p-3 text-left transition hover:bg-white/[0.06] ${readNotificationIds.has(note.id) ? "border-white/5 bg-white/[0.02]" : "border-[#00B7FF]/20 bg-[#00B7FF]/[0.05]"}`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <strong className="text-sm text-white">{note.title}</strong>
                            <span className={`rounded px-2 py-0.5 text-[9px] font-black ${note.priority === "High" ? "bg-red-400/15 text-red-300" : note.priority === "Medium" ? "bg-amber-400/15 text-amber-200" : "bg-slate-400/15 text-slate-300"}`}>{note.priority}</span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs text-slate-400">{note.message}</p>
                          <div className="mt-2 flex items-center justify-between text-[10px] uppercase tracking-widest text-slate-500"><span>{note.category}</span><span>{note.time}</span></div>
                        </button>
                      ))}
                      {appNotifications.length === 0 && <p className="rounded-xl border border-dashed border-white/10 p-4 text-xs text-slate-500">No active notifications. Scanner alerts will appear here when real data qualifies.</p>}
                    </div>
                    <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
                      <button onClick={() => { setActiveSection("notifications"); setNotificationsOpen(false); }} className="rounded-xl bg-[#00B7FF] py-2 text-xs font-black text-black">View All</button>
                      <button onClick={() => { setActiveSection("notifications"); setNotificationsOpen(false); }} className="rounded-xl border border-white/10 py-2 text-xs font-bold text-slate-300">Settings</button>
                    </div>
                  </div>
                )}
              </div>
              <button onClick={onRefresh} className="rounded-2xl bg-[#0B63CE] px-4 py-3 text-sm font-bold text-white">{loading ? "Syncing" : "Refresh"}</button>
              </div>
              <div className="relative ml-auto shrink-0">
                <button type="button" onClick={() => setUserMenuOpen(open => !open)} className="flex min-w-0 items-center gap-3 rounded-2xl border border-[#00FFD1]/20 bg-[#00FFD1]/10 px-3 py-2 text-left shadow-[0_18px_45px_rgba(0,0,0,.24)]">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#00FFD1] text-sm font-black text-black">
                    {(auth.user?.fullName || "User").trim().charAt(0).toUpperCase() || "U"}
                  </span>
                  <span className="min-w-0">
                    <span className="block max-w-[150px] truncate text-sm font-black text-white">{auth.user?.fullName || "User"}</span>
                    <span className="block text-[10px] font-bold uppercase tracking-widest text-[#00FFD1]">{auth.user?.role || "USER"}</span>
                  </span>
                  <ChevronRight size={16} className={`text-[#00FFD1] transition-transform ${userMenuOpen ? "-rotate-90" : "rotate-90"}`} />
                </button>
                {userMenuOpen && (
                  <div className="absolute right-0 top-[calc(100%+10px)] z-[120] w-64 rounded-2xl border border-white/10 bg-[#081524]/98 p-3 text-left shadow-[0_24px_90px_rgba(0,0,0,.65)] backdrop-blur-xl">
                    <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#00FFD1] text-sm font-black text-black">
                        {(auth.user?.fullName || "User").trim().charAt(0).toUpperCase() || "U"}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-black text-white">{auth.user?.fullName || "User"}</span>
                        <span className="block truncate text-xs text-slate-400">{auth.user?.email || "Signed in"}</span>
                        <span className="mt-1 block text-[10px] font-bold uppercase tracking-widest text-[#00FFD1]">{auth.user?.role || "USER"}</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        void auth.logout();
                      }}
                      className="mt-3 w-full rounded-xl border border-red-400/30 px-3 py-2 text-left text-sm font-bold text-red-300 transition hover:bg-red-500/10"
                    >
                      Logout
                    </button>
                  </div>
                )}
              </div>
              </div>
            </div>
            <form onSubmit={handleSubmit} className="relative mt-3 flex h-12 min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 shadow-[0_20px_80px_rgba(0,0,0,.25)]">
              <Search size={18} className="text-slate-400" />
              <input
                value={query}
                onChange={event => setQuery(event.target.value)}
                onFocus={() => searchSuggestions.length > 0 && setShowSearchSuggestions(true)}
                onBlur={() => window.setTimeout(() => setShowSearchSuggestions(false), 120)}
                onKeyDown={event => {
                  if (event.key === "Escape") setShowSearchSuggestions(false);
                }}
                placeholder="Search stocks, indices, sectors, or news..."
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-slate-500"
              />
              <span className="hidden rounded-lg border border-white/10 px-2 py-1 text-xs text-slate-500 sm:block">Ctrl /</span>
              {showSearchSuggestions && searchSuggestions.length > 0 && (
                <div className="absolute left-0 right-0 top-[calc(100%+8px)] z-[100] max-h-80 overflow-y-auto rounded-2xl border border-[#00B7FF]/25 bg-[#081524]/95 p-1.5 shadow-[0_24px_70px_rgba(0,0,0,.7)] backdrop-blur-xl">
                  {searchSuggestions.map(suggestion => (
                    <button
                      key={suggestion.symbol}
                      type="button"
                      onMouseDown={event => event.preventDefault()}
                      onClick={() => handleSearchSuggestionSelect(suggestion.symbol)}
                      className="flex w-full items-center justify-between gap-4 rounded-xl px-3 py-2.5 text-left transition hover:bg-white/[0.07]"
                    >
                      <span className="min-w-0">
                        <strong className="block text-sm text-white">{suggestion.symbol}</strong>
                        <span className="block truncate text-xs text-slate-400">{suggestion.name}</span>
                      </span>
                      <span className="shrink-0 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-bold text-[#00B7FF]">
                        NSE
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </form>
          </header>

          {activeSection === "paperTrading" ? (
            <PaperTradingPage
              sharedCash={paperBalance}
              onSharedCashChange={balance => onPaperBalanceChange?.(balance)}
              refreshKey={paperPortfolioRefresh}
              localPositions={localPaperPositions}
              localTrades={localPaperTrades}
              onLocalExit={exitLocalPaperPosition}
            />
          ) : activeSection === "settings" ? (
            <section className="max-w-5xl space-y-5">
              <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5 shadow-[0_26px_90px_rgba(0,0,0,.28)]">
                <p className="text-xs font-black uppercase tracking-widest text-[#00FFD1]">Settings</p>
                <h2 className="mt-1 text-3xl font-black text-white">Account and trading controls</h2>
                <p className="mt-1 text-sm text-slate-400">Profile, notifications, trading defaults and session controls for this workspace.</p>
                {settingsMessage && <p className="mt-4 rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.08] px-4 py-3 text-sm font-bold text-emerald-300">{settingsMessage}</p>}
              </div>

              <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                <h3 className="text-lg font-black text-[#00FFD1]">Profile</h3>
                <div className="mt-5 grid gap-5 xl:grid-cols-2">
                  <form onSubmit={saveProfileSettings} className="space-y-4">
                    <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Display name
                      <input value={profileName} onChange={event => setProfileName(event.target.value)} className="mt-2 w-full rounded-2xl border border-white/10 bg-[#07111f] px-4 py-3 text-sm text-white outline-none focus:border-[#00FFD1]/50" />
                    </label>
                    <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Email address
                      <input value={auth.user?.email || ""} readOnly className="mt-2 w-full cursor-not-allowed rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-slate-500 outline-none" />
                    </label>
                    <button type="submit" className="rounded-2xl bg-[#00FFD1] px-4 py-3 text-sm font-black text-black">Save Profile</button>
                  </form>
                  <form onSubmit={updatePasswordSettings} className="space-y-4 rounded-3xl border border-white/10 bg-[#081322] p-4">
                    <p className="text-sm font-black text-white">Change password</p>
                    {passwordMessage && <p className="rounded-xl border border-[#00B7FF]/20 bg-[#00B7FF]/10 px-3 py-2 text-xs font-bold text-[#BFEFFF]">{passwordMessage}</p>}
                    <input type="password" value={passwordForm.currentPassword} onChange={event => setPasswordForm(prev => ({ ...prev, currentPassword: event.target.value }))} placeholder="Current password" className="w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white outline-none focus:border-[#00FFD1]/50" />
                    <input type="password" value={passwordForm.newPassword} onChange={event => setPasswordForm(prev => ({ ...prev, newPassword: event.target.value }))} placeholder="New password" className="w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white outline-none focus:border-[#00FFD1]/50" />
                    <input type="password" value={passwordForm.confirmPassword} onChange={event => setPasswordForm(prev => ({ ...prev, confirmPassword: event.target.value }))} placeholder="Confirm new password" className="w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white outline-none focus:border-[#00FFD1]/50" />
                    <button type="submit" className="rounded-2xl border border-[#00FFD1]/40 px-4 py-3 text-sm font-black text-[#00FFD1] hover:bg-[#00FFD1]/10">Update Password</button>
                  </form>
                </div>
              </div>

              <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                <h3 className="text-lg font-black text-[#00FFD1]">Notifications</h3>
                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  {[
                    ["priceAlerts", "Price alerts", "Triggered when watched stocks cross saved levels."],
                    ["scannerSignals", "Scanner signals", "Top Picks and Bear Signals hits."],
                    ["squareOffWarnings", "Auto square-off warnings", "15 min warning before 3:20 PM."],
                    ["newsAlerts", "News alerts", "Market and stock catalyst updates."]
                  ].map(([key, label, helper]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => updateSettingsToggle(key as SettingsToggleKey)}
                      className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#081322] p-4 text-left"
                    >
                      <span>
                        <strong className="block text-sm text-white">{label}</strong>
                        <span className="mt-1 block text-xs text-slate-400">{helper}</span>
                      </span>
                      <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${settingsPrefs[key as SettingsToggleKey] ? "bg-[#00FFD1]" : "bg-slate-700"}`}>
                        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${settingsPrefs[key as SettingsToggleKey] ? "left-6" : "left-1"}`} />
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <form onSubmit={saveTradingPreferences} className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                <h3 className="text-lg font-black text-[#00FFD1]">Trading Preferences</h3>
                <div className="mt-4 grid gap-4 md:grid-cols-3">
                  <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Default capital per trade
                    <input type="number" min="0" step="500" value={settingsPrefs.defaultCapital} onChange={event => setSettingsPrefs(prev => ({ ...prev, defaultCapital: Number(event.target.value) || 0 }))} className="mt-2 w-full rounded-2xl border border-white/10 bg-[#07111f] px-4 py-3 text-sm text-white outline-none focus:border-[#00FFD1]/50" />
                  </label>
                  <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Default leverage
                    <select value={settingsPrefs.defaultLeverage} onChange={event => setSettingsPrefs(prev => ({ ...prev, defaultLeverage: event.target.value as "1x" | "2x" | "3x" }))} className="mt-2 w-full rounded-2xl border border-white/10 bg-[#07111f] px-4 py-3 text-sm text-white outline-none focus:border-[#00FFD1]/50">
                      <option value="1x">1x</option>
                      <option value="2x">2x</option>
                      <option value="3x">3x</option>
                    </select>
                  </label>
                  <button type="button" onClick={() => updateSettingsToggle("autoSquareOff")} className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#081322] p-4 text-left">
                    <span><strong className="block text-sm text-white">Auto square-off</strong><span className="mt-1 block text-xs text-slate-400">Default ON for intraday protection.</span></span>
                    <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${settingsPrefs.autoSquareOff ? "bg-[#00FFD1]" : "bg-slate-700"}`}>
                      <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${settingsPrefs.autoSquareOff ? "left-6" : "left-1"}`} />
                    </span>
                  </button>
                </div>
                <button type="submit" className="mt-5 rounded-2xl bg-[#00FFD1] px-4 py-3 text-sm font-black text-black">Save Trading Preferences</button>
              </form>

              <div className="rounded-[28px] border border-red-500/30 bg-red-950/10 p-5">
                <h3 className="text-lg font-black text-red-300">Danger Zone</h3>
                <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                  <button type="button" onClick={() => void auth.logoutAllDevices()} className="rounded-2xl border border-red-400/40 px-4 py-3 text-sm font-black text-red-300 hover:bg-red-500/10">Logout All Sessions</button>
                  <button type="button" onClick={confirmDeleteAccount} className="rounded-2xl bg-red-500 px-4 py-3 text-sm font-black text-white hover:bg-red-400">Delete Account</button>
                </div>
              </div>
            </section>
          ) : activeSection === "notifications" ? (
            <section className="space-y-5">
              <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5 shadow-[0_26px_90px_rgba(0,0,0,.28)]">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Notification & Alert Centre</p>
                    <h2 className="mt-1 text-3xl font-black">All platform alerts</h2>
                    <p className="mt-1 text-sm text-slate-400">In-app alerts, read status, priority filters and quick actions. SMS, WhatsApp, email and push are represented as configurable channels.</p>
                  </div>
                  <button onClick={() => markNotificationsRead(appNotifications.map(note => note.id))} className="rounded-2xl bg-[#00B7FF] px-4 py-3 text-sm font-black text-black">Mark All Read</button>
                </div>
              </div>

              <div className="grid gap-3 rounded-[24px] border border-white/10 bg-[#081524] p-4 md:grid-cols-5">
                <input value={notificationSearch} onChange={event => setNotificationSearch(event.target.value)} placeholder="Search alerts..." className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none md:col-span-2" />
                <select value={notificationCategory} onChange={event => setNotificationCategory(event.target.value as "all" | NotificationCategory)} className="rounded-xl border border-white/10 bg-[#07111f] px-3 py-2 text-sm outline-none">
                  <option value="all">All categories</option>
                  {(["Trading", "Portfolio", "News", "System", "Risk"] as NotificationCategory[]).map(category => <option key={category} value={category}>{category}</option>)}
                </select>
                <select value={notificationPriority} onChange={event => setNotificationPriority(event.target.value as "all" | NotificationPriority)} className="rounded-xl border border-white/10 bg-[#07111f] px-3 py-2 text-sm outline-none">
                  <option value="all">All priorities</option>
                  {(["High", "Medium", "Low"] as NotificationPriority[]).map(priority => <option key={priority} value={priority}>{priority}</option>)}
                </select>
                <select value={notificationStatus} onChange={event => setNotificationStatus(event.target.value as NotificationStatusFilter)} className="rounded-xl border border-white/10 bg-[#07111f] px-3 py-2 text-sm outline-none">
                  <option value="all">All status</option>
                  <option value="unread">Unread</option>
                  <option value="read">Read</option>
                </select>
              </div>

              <div className="rounded-[28px] border border-white/10 bg-[#081524] p-4">
                <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                  {[
                    ["Unread", unreadNotifications.length],
                    ["All Alerts", appNotifications.length],
                    ["High Priority", appNotifications.filter(note => note.priority === "High").length],
                    ["Channels", 5]
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">{label}</span>
                      <strong className="mt-1 block text-2xl text-white">{value}</strong>
                    </div>
                  ))}
                </div>
                <div className="space-y-2">
                  {visibleNotifications.map(note => (
                    <div key={note.id} className={`rounded-2xl border p-4 ${readNotificationIds.has(note.id) ? "border-white/10 bg-white/[0.02]" : "border-[#00B7FF]/20 bg-[#00B7FF]/[0.05]"}`}>
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-white">{note.title}</strong>
                            <span className="rounded-lg border border-white/10 px-2 py-0.5 text-[10px] text-slate-300">{note.category}</span>
                            <span className={`rounded-lg px-2 py-0.5 text-[10px] font-black ${note.priority === "High" ? "bg-red-400/15 text-red-300" : note.priority === "Medium" ? "bg-amber-400/15 text-amber-200" : "bg-slate-400/15 text-slate-300"}`}>{note.priority}</span>
                            {!readNotificationIds.has(note.id) && <span className="rounded-lg bg-emerald-400/15 px-2 py-0.5 text-[10px] font-black text-emerald-300">UNREAD</span>}
                          </div>
                          <p className="mt-2 text-sm text-slate-400">{note.message}</p>
                          <p className="mt-1 text-[10px] uppercase tracking-widest text-slate-500">{note.time} · In-app · SMS · WhatsApp · Email · Push</p>
                        </div>
                        <div className="flex shrink-0 gap-2">
                          <button onClick={() => markNotificationsRead([note.id])} className="rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-slate-300">Mark as Read</button>
                          <button onClick={() => note.ticker ? void openStockDetail(note.ticker) : onRefresh()} className="rounded-xl bg-[#00B7FF] px-3 py-2 text-xs font-black text-black">{note.actionLabel}</button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {visibleNotifications.length === 0 && <p className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-500">No notifications match the selected filters.</p>}
                </div>
              </div>
            </section>
          ) : activeSection === "portfolio" ? (
            <section className="space-y-5">
              <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5 shadow-[0_26px_90px_rgba(0,0,0,.28)]">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Portfolio Intelligence</p>
                    <h2 className="mt-1 text-3xl font-black">AI Portfolio Health Dashboard</h2>
                    <p className="mt-1 text-sm text-slate-400">Sector exposure, risk, winners, losers and live paper-trading recommendations.</p>
                  </div>
                  <div className="grid h-28 w-28 place-items-center rounded-full border-[12px] border-emerald-400 text-center">
                    <div><strong className="block text-3xl">{portfolioHealth}</strong><span className="text-xs text-slate-400">/100</span></div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                {[
                  ["Total Value", `Rs ${(portfolioValue + paperBalance).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`, "All holdings + cash"],
                  ["Available Cash", `Rs ${paperBalance.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`, "Paper balance"],
                  ["Today's P&L", `${portfolioPnl >= 0 ? "+" : ""}Rs ${portfolioPnl.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`, portfolioPnl >= 0 ? "Positive drift" : "Risk drawdown"],
                  ["Holdings", `${enrichedHoldings.length}`, "Active positions"]
                ].map(([label, value, sub]) => (
                  <div key={label} className="rounded-3xl border border-white/10 bg-[#0A1728]/80 p-5">
                    <p className="text-xs font-bold uppercase text-slate-400">{label}</p>
                    <strong className={`mt-2 block text-2xl ${label === "Today's P&L" && portfolioPnl < 0 ? "text-red-400" : "text-white"}`}>{value}</strong>
                    <span className="text-xs text-slate-500">{sub}</span>
                  </div>
                ))}
              </div>

              <PendingOrdersPanel refreshKey={paperPortfolioRefresh} />

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <h3 className="mb-4 text-lg font-black">Live Holdings</h3>
                  {enrichedHoldings.length === 0 ? (
                    <div className="rounded-3xl border border-dashed border-white/10 bg-white/[0.03] p-10 text-center">
                      <BriefcaseBusiness className="mx-auto text-slate-500" size={34} />
                      <p className="mt-3 font-bold text-white">No active positions yet</p>
                      <p className="mt-1 text-sm text-slate-400">Use Top Picks or the AI Trade Plan to execute a paper buy.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {enrichedHoldings.map(holding => (
                        <div key={holding.ticker} className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 rounded-2xl border border-white/10 bg-[#081322] px-5 py-4">
                          <div className="min-w-0">
                            <strong className="block truncate text-base font-black text-white">{stripExchangeSuffix(holding.ticker)}</strong>
                            <p className="mt-2 text-sm text-slate-400">Invested <span className="font-mono text-slate-200">Rs {holding.invested.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span></p>
                            <p className="mt-1 text-sm text-slate-400">Qty. <span className="font-mono text-slate-200">{holding.quantity}</span></p>
                          </div>
                          <div className="min-w-[190px] text-right">
                            <strong className={`block font-mono text-base ${holding.pnl >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                              {holding.pnl >= 0 ? "+" : ""}Rs {holding.pnl.toLocaleString("en-IN", { maximumFractionDigits: 2 })} ({holding.returnPct >= 0 ? "+" : ""}{holding.returnPct.toFixed(2)}%)
                            </strong>
                            <p className="mt-2 text-sm text-slate-400"><span className="font-mono text-slate-200">{holding.averageBuyPrice.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span> Avg.</p>
                            <p className="mt-1 text-sm text-slate-400">
                              <span className="font-mono text-slate-200">{holding.currentPrice.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
                              {holding.dayChangePct !== undefined && <span className={`ml-2 font-mono ${holding.dayChangePct >= 0 ? "text-emerald-400" : "text-red-400"}`}>({holding.dayChangePct >= 0 ? "+" : ""}{holding.dayChangePct.toFixed(2)}%)</span>} LTP
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setPortfolioSellOrder({ ticker: holding.ticker, ownedQuantity: holding.quantity, currentPrice: holding.currentPrice });
                                setPortfolioSellQuantity("1");
                                setPortfolioSellError(null);
                              }}
                              className="mt-3 rounded-lg border border-red-500/30 bg-red-500/15 px-3 py-1.5 text-[10px] font-black text-red-400 transition hover:bg-red-500/30"
                            >SELL</button>
                          </div>
                          <PortfolioActionPanel action={holding.portfolioAction} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                    <h3 className="text-lg font-black">AI Recommendations</h3>
                    <div className="mt-4 space-y-3 text-sm">
                      <div className="rounded-2xl bg-emerald-400/[0.06] p-3 text-emerald-300">Keep cash reserve above 20% during weak index breadth.</div>
                      <div className="rounded-2xl bg-[#00B7FF]/[0.08] p-3 text-[#BFEFFF]">Add only high-volume Top 5 picks with live data coverage.</div>
                      <div className="rounded-2xl bg-amber-400/[0.08] p-3 text-amber-200">Avoid averaging down in elevated-risk positions.</div>
                    </div>
                  </div>
                  <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                    <h3 className="text-lg font-black">Risk Exposure</h3>
                    <div className="mt-4 h-4 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full w-[55%] bg-emerald-400" />
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-400">
                      <span>Large Cap 55%</span><span>Mid Cap 25%</span><span>Small Cap 12%</span><span>Cash 8%</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          ) : activeSection === "bearSignals" ? (
            <section className="grid min-h-[calc(100vh-112px)] grid-cols-1 gap-2 overflow-auto xl:h-[calc(100vh-112px)] xl:grid-cols-[minmax(0,1fr)_340px] xl:overflow-hidden">
              <div className="min-h-0 space-y-2 overflow-hidden">
                <div className="rounded-[24px] border border-rose-400/20 bg-[#081322] p-3 shadow-[0_18px_70px_rgba(0,0,0,.22)]">
                  <div className="mb-2 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                    <div>
                      <p className="text-xs font-black uppercase tracking-widest text-rose-300">AI Downside Opportunity Module</p>
                      <h2 className="text-2xl font-black">Bear Signals Command Centre</h2>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs font-black">
                      {["Top Picks - Buy Side", "Bear Signals - Short Side", "Reversal Buy - Post Crash"].map(tab => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => tab.includes("Bear") ? navigate("bearSignals") : tab.includes("Top") ? navigate("dashboard") : undefined}
                          className={`rounded-2xl border px-3 py-2 ${tab.includes("Bear") ? "border-rose-400/40 bg-rose-400/[0.10] text-rose-200" : "border-white/10 bg-white/[0.04] text-slate-300"}`}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {bearSignals.map(signal => (
                      <BearSignalCard
                        key={signal.ticker}
                        signal={signal}
                        selected={tickersMatch(signal.ticker, selectedBearSignal.ticker)}
                        onSelect={() => setSelectedBearTicker(signal.ticker)}
                      />
                    ))}
                  </div>
                </div>

                <div className="grid min-h-0 grid-cols-1 gap-2 overflow-hidden rounded-[24px] border border-white/10 bg-[#081322] p-3 xl:grid-cols-[280px_minmax(0,1fr)_300px]">
                  <div className="min-h-0 rounded-2xl border border-white/10 bg-[#0A1728]/80 p-3">
                    <div className="flex items-center gap-3">
                      <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-rose-500 to-[#0B63CE] text-lg font-black text-white">{stripExchangeSuffix(selectedBearSignal.ticker).slice(0, 2)}</div>
                      <div className="min-w-0">
                        <h3 className="truncate text-lg font-black">{selectedBearSignal.name}</h3>
                        <p className="text-xs text-slate-400">{selectedBearSignal.ticker} | {selectedBearSignal.sector}</p>
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-400">Price</span><strong className="text-white">{formatPrice(selectedBearSignal.price)}</strong></div>
                      <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-400">Change</span><strong className="text-rose-300">{selectedBearSignal.changePercent.toFixed(2)}%</strong></div>
                      <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-400">Risk</span><strong className="text-amber-200">{selectedBearSignal.riskLevel}</strong></div>
                      <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-400">Entry</span><strong className="text-[#00B7FF]">{selectedBearSignal.entryLevel}</strong></div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
                      {["Overview", "Technical", "F&O Data", "AI Analysis", "News", "Financials"].map((tab, index) => (
                        <span key={tab} className={`rounded-xl px-2 py-1 font-black ${index === 0 ? "bg-rose-400/[0.12] text-rose-200" : "bg-white/[0.04] text-slate-400"}`}>{tab}</span>
                      ))}
                    </div>
                  </div>

                  <div className="min-h-0 rounded-2xl border border-white/10 bg-[#0A1728]/80 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-sm font-black">Compact Price Chart</h3>
                      <span className="text-xs text-slate-500">EMA20 / EMA50 / EMA200 + Volume</span>
                    </div>
                    <div className="h-[126px] rounded-2xl border border-white/10 bg-[#081322] p-3">
                      <DownsideSparkline className="h-[74px]" />
                      <div className="mt-2 grid grid-cols-12 gap-1">
                        {Array.from({ length: 12 }).map((_, index) => (
                          <span key={index} className={`h-${index % 3 === 0 ? "8" : "5"} rounded-t ${index % 2 === 0 ? "bg-rose-400/70" : "bg-emerald-400/40"}`} />
                        ))}
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                      <span className="rounded-2xl bg-emerald-400/[0.08] p-2 text-emerald-300">EMA20 falling</span>
                      <span className="rounded-2xl bg-[#00B7FF]/[0.08] p-2 text-[#00B7FF]">EMA50 resistance</span>
                      <span className="rounded-2xl bg-amber-400/[0.08] p-2 text-amber-200">EMA200 overhead</span>
                    </div>
                  </div>

                  <div className="min-h-0 rounded-2xl border border-white/10 bg-[#0A1728]/80 p-3">
                    <h3 className="mb-3 flex items-center gap-2 text-sm font-black"><TrendingDown size={16} className="text-rose-300" /> AI Crash Analysis</h3>
                    <div className="flex items-center gap-3">
                      <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full border-[8px] border-rose-400 text-center">
                        <div><strong className="block text-2xl">{selectedBearSignal.crashScore}</strong><span className="text-[10px] text-slate-400">/100</span></div>
                      </div>
                      <div>
                        <strong className="text-lg text-rose-200">High downside vulnerability</strong>
                        <p className="text-xs text-slate-400">Setup Quality {selectedBearSignal.confidence}%</p>
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                      {selectedBearSignal.reasons.map(reason => (
                        <span key={reason} className="rounded-2xl border border-rose-400/10 bg-rose-400/[0.05] px-3 py-2 text-slate-200">
                          {reason}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid h-[86px] grid-cols-2 gap-2 overflow-hidden md:grid-cols-4">
                  {[
                    ["Market Heatmap", "Weak pockets: PSU banks, Media", "text-rose-300"],
                    ["Market Breadth", "Advance/Decline 0.82", "text-amber-200"],
                    ["Top Gainers / Losers", "Losers breadth expanding", "text-rose-300"],
                    ["Upcoming F&O Events", "Expiry and results watch", "text-[#00B7FF]"]
                  ].map(([label, value, color]) => (
                    <div key={label} className="rounded-2xl border border-white/10 bg-[#081322] p-3">
                      <p className="text-xs text-slate-400">{label}</p>
                      <strong className={`mt-2 block text-sm ${color}`}>{value}</strong>
                    </div>
                  ))}
                </div>
              </div>

              <aside className="min-h-0 overflow-hidden rounded-[24px] border border-white/10 bg-[#081322] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-base font-black"><Bot className="text-[#00B7FF]" /> AI Copilot</h3>
                  <span className="rounded-full bg-rose-400/[0.10] px-3 py-1 text-xs font-black text-rose-200">Short-side</span>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-xs text-slate-300">
                  <p className="font-bold text-white">{stripExchangeSuffix(selectedBearSignal.ticker)}: {selectedBearSignal.strategy} candidate with {selectedBearSignal.confidence}% confidence.</p>
                  <p className="mt-1 text-[11px] text-slate-400">Main reason: {selectedBearSignal.reasons[0]}. Compliance note: downside vulnerability, not certainty.</p>
                  <button
                    type="button"
                    onClick={() => setBearCopilotExpanded(value => !value)}
                    className="mt-2 rounded-xl border border-white/10 px-2 py-1 text-[10px] font-black text-[#00B7FF] hover:bg-white/[0.05]"
                  >
                    {bearCopilotExpanded ? "Hide Details" : "Show Details"}
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button onClick={() => setChatOpen(true)} className="rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-black text-[#00B7FF]">Compare Stock</button>
                  <button onClick={() => setChatOpen(true)} className="rounded-2xl border border-rose-400/20 bg-rose-400/[0.08] px-3 py-2 text-xs font-black text-rose-200">Safer Spread</button>
                </div>
                <div className="mt-2 rounded-2xl border border-rose-400/20 bg-rose-400/[0.06] p-3">
                  <h4 className="text-sm font-black text-rose-100">Suggested Put Strategy</h4>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                    <div><span className="block text-slate-400">Strategy</span><strong>{selectedBearSignal.strategy}</strong></div>
                    <div><span className="block text-slate-400">Strike</span><strong>{selectedBearSignal.strike}</strong></div>
                    <div><span className="block text-slate-400">Support</span><strong>{selectedBearSignal.supportBreak}</strong></div>
                    <div><span className="block text-slate-400">Positioning</span><strong>{selectedBearSignal.fnoPositioning}</strong></div>
                  </div>
                </div>
                {bearCopilotExpanded && (
                  <div className="mt-2 space-y-2">
                    <FOMiniTable title="F&O Short Build-up" rows={[
                      [stripExchangeSuffix(selectedBearSignal.ticker), "+18% OI", "Short"],
                      ["Sector basket", "+9% OI", "Weak"],
                      ["Index hedge", "+6% OI", "Active"]
                    ]} />
                    <FOMiniTable title="Highest Put Volume" rows={[
                      [selectedBearSignal.strike, "1.8x", "High"],
                      ["ATM PE", "1.3x", "Rising"],
                      ["OTM hedge", "1.1x", "Watch"]
                    ]} />
                    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                      <h4 className="mb-2 text-xs font-black uppercase tracking-wider text-slate-300">Important Events</h4>
                      <div className="flex flex-wrap gap-2">
                        {selectedBearSignal.events.map(event => (
                          <span key={event} className="rounded-xl bg-white/[0.05] px-2 py-1 text-[11px] text-slate-300">{event}</span>
                        ))}
                      </div>
                    </div>
                    <div className="rounded-2xl border border-dashed border-white/10 p-2 text-[10px] text-slate-500">
                      API placeholder: connect NSE/BSE F&O chain, option OI, IV, expiry calendar and verified news sentiment here.
                    </div>
                  </div>
                )}
              </aside>
            </section>
          ) : activeSection === "scannerPerformance" ? (
            <section className="space-y-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-cyan-400">Scanner Performance</p>
                  <h2 className="text-2xl font-bold text-white">Observed Outcome Registry</h2>
                  <p className="mt-1 text-xs text-slate-500">Observed scanner history only. Not calibrated probability.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshScannerPerformance()}
                    disabled={scannerPerformanceLoading}
                    className="rounded-xl border border-white/10 px-3 py-2 text-xs font-black text-slate-300 disabled:opacity-50"
                  >
                    {scannerPerformanceLoading ? "Loading..." : "Refresh"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void evaluateScannerPredictions()}
                    disabled={scannerEvaluationLoading}
                    className="rounded-xl bg-cyan-500 px-3 py-2 text-xs font-black text-black disabled:opacity-50"
                  >
                    {scannerEvaluationLoading ? "Evaluating..." : "Evaluate Now"}
                  </button>
                </div>
              </div>

              {scannerPerformanceError && (
                <div className="rounded-xl border border-amber-400/20 bg-amber-400/[0.08] p-3 text-xs text-amber-200">{scannerPerformanceError}</div>
              )}

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  ["Overall Observed Hit Rate", observedHitRateText],
                  ["Completed Predictions", scannerPerformanceOverall?.completedPredictions ?? 0],
                  ["Open Predictions", scannerPerformanceOverall?.openPredictions ?? openScannerPredictions.length],
                  ["Sample Size", scannerPerformanceOverall?.sampleSize ?? 0]
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-gray-800 bg-[#0d1117] p-3">
                    <p className="text-[10px] uppercase tracking-widest text-slate-500">{label}</p>
                    <strong className="mt-1 block text-lg text-white">{value}</strong>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1.2fr_0.8fr]">
                <div className="overflow-hidden rounded-lg border border-gray-800 bg-[#0d1117]">
                  <table className="w-full text-xs">
                    <thead className="bg-white/[0.03] text-left uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2 text-right">Observed Hit Rate</th>
                        <th className="px-3 py-2 text-right">Completed</th>
                        <th className="px-3 py-2 text-right">Open</th>
                      </tr>
                    </thead>
                    <tbody>
                      {categoryPerformanceRows.slice(0, 8).map(row => (
                        <tr key={row.category} className="border-t border-white/10">
                          <td className="px-3 py-2 font-bold text-slate-200">{row.category}</td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-300">{row.observedHitRate === null ? "Unavailable" : `${row.observedHitRate.toFixed(1)}%`}</td>
                          <td className="px-3 py-2 text-right font-mono text-slate-300">{row.completedPredictions}</td>
                          <td className="px-3 py-2 text-right font-mono text-slate-300">{row.openPredictions}</td>
                        </tr>
                      ))}
                      {categoryPerformanceRows.length === 0 && (
                        <tr><td colSpan={4} className="px-3 py-5 text-center text-slate-500">No evaluated scanner history yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-1">
                  {[
                    ["Best Winners", "text-emerald-300", completedBestWinners, "No completed winners yet.", "No completed winners found."],
                    ["Worst Failures", "text-red-300", completedWorstFailures, "No completed failures yet.", "No completed failures found."]
                  ].map(([title, colorClass, rows, emptyZero, emptySome]) => (
                    <div key={title as string} className="rounded-lg border border-gray-800 bg-[#0d1117] p-3">
                      <p className={`text-xs font-black uppercase tracking-widest ${colorClass}`}>{title as string}</p>
                      <div className="mt-2 space-y-2">
                        {(rows as ScannerPrediction[]).map(item => (
                          <div key={item.predictionId} className="flex items-center justify-between gap-2 text-xs">
                            <span className="truncate text-slate-200">{item.symbol}</span>
                            <strong className="font-mono text-slate-200">{item.currentReturnPct?.toFixed(2) ?? "--"}%</strong>
                          </div>
                        ))}
                        {(rows as ScannerPrediction[]).length === 0 && (
                          <p className="text-xs text-slate-500">{completedPredictionCount === 0 ? emptyZero as string : emptySome as string}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                <div className="rounded-lg border border-gray-800 bg-[#0d1117] p-3">
                  <p className="mb-2 text-xs font-black uppercase tracking-widest text-cyan-300">Open Predictions</p>
                  <div className="max-h-56 overflow-auto">
                    {openScannerPredictions.slice(0, 12).map(item => (
                      <div key={item.predictionId} className="grid grid-cols-[1fr_auto_auto] gap-2 border-t border-white/10 py-2 text-xs first:border-t-0">
                        <span className="truncate font-bold text-slate-200">{item.symbol}</span>
                        <span className="text-slate-500">{item.category}</span>
                        <span className="text-cyan-300">{formatPredictionStatus(item.status)}</span>
                      </div>
                    ))}
                    {openScannerPredictions.length === 0 && <p className="text-xs text-slate-500">No open prediction records.</p>}
                  </div>
                </div>
                <div className="rounded-lg border border-gray-800 bg-[#0d1117] p-3">
                  <p className="mb-2 text-xs font-black uppercase tracking-widest text-slate-300">Completed Predictions</p>
                  <div className="max-h-56 overflow-auto">
                    {completedScannerPredictions.slice(0, 12).map(item => (
                      <div key={item.predictionId} className="grid grid-cols-[1fr_auto_auto] gap-2 border-t border-white/10 py-2 text-xs first:border-t-0">
                        <span className="truncate font-bold text-slate-200">{item.symbol}</span>
                        <span className={item.status === "GOAL_ACHIEVED" ? "text-emerald-300" : item.status === "STOP_HIT" ? "text-red-300" : "text-amber-200"}>{formatPredictionStatus(item.status)}</span>
                        <span className="font-mono text-slate-300">{item.currentReturnPct?.toFixed(2) ?? "--"}%</span>
                      </div>
                    ))}
                    {completedScannerPredictions.length === 0 && <p className="text-xs text-slate-500">No completed prediction records yet.</p>}
                  </div>
                </div>
              </div>
            </section>
          ) : activeSection === "topPicks" ? (
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-widest text-cyan-400">Institutional Momentum Finder</p>
                  <h2 className="text-2xl font-bold text-white">Top Picks Scanner</h2>
                  <p className="mt-1 text-xs text-gray-400">Compact ranked table with inline catalyst and diagnose panels. Live scanner data is used when available.</p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-3">
                  <div className="text-right">
                    <p className={`text-xs font-black uppercase tracking-widest ${scannerRefreshing ? "text-amber-300" : !marketIsOpen ? "text-amber-300" : scannerData?.cacheState?.servedFromCache ? "text-cyan-300" : scannerData ? "text-emerald-300" : "text-slate-500"}`}>
                      {scannerStatusLabel}
                    </p>
                    <p className="text-[11px] text-gray-500">
                      {lastScannerSync ? `Last completed: ${lastScannerSync}` : scannerStatusDetail}
                      {lastScannerSync && <span className="ml-2">{scannerStatusDetail}</span>}
                    </p>
                    {scannerLifecycleMessage && (
                      <p className="mt-1 max-w-sm text-[11px] text-slate-500">{scannerLifecycleMessage}</p>
                    )}
                  </div>
                  <button
                    onClick={() => fetchMomentumScanner(false)}
                    disabled={scannerLoading || scannerRefreshing}
                    className="shrink-0 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-bold text-black transition-all hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {scannerLoading || scannerRefreshing ? "Scanning..." : "Run Scan"}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {topPicksTabs.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveTopPicksTab(tab.id);
                      setOpenCatalystSymbol(null);
                      setOpenDiagnoseSymbol(null);
                      setSelectedTopPickSymbol(null);
                    }}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all ${
                      activeTopPicksTab === tab.id
                        ? "border-blue-500 bg-blue-600 text-white"
                        : "border-gray-700 bg-[#0d1117] text-gray-400 hover:border-gray-500"
                    }`}
                  >
                    {tab.label}
                    <span className="rounded bg-black/30 px-1.5 py-0.5 text-xs">{tab.count}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
                <div className="rounded-lg border border-gray-800 bg-[#0d1117] p-3">
                  <p className="mb-1 text-xs font-semibold text-cyan-400">Tier Logic</p>
                  <p className="text-xs text-gray-400">Tier A: final score &gt;= 85. Tier B: 75-84. Tier C: 70-74 emerging setup. Rejected: below 70.</p>
                </div>
                <div className="rounded-lg border border-gray-800 bg-[#0d1117] p-3">
                  <p className="mb-1 text-xs font-semibold text-cyan-400">Entry Quality</p>
                  <p className="text-xs text-gray-400">A+: strong breakout with RVOL &gt;= 3.0 and close in top 20% of day range. A: good momentum with RVOL &gt;= 2.0. B: moderate volume with RVOL &gt;= 1.5. C/D: RVOL &lt; 1.5, high failure rate, avoid.</p>
                </div>
                <div className="rounded-lg border border-gray-800 bg-[#0d1117] p-3">
                  <p className="mb-1 text-xs font-semibold text-cyan-400">Swing Upside</p>
                  <p className="text-xs text-gray-400">Calculated from live ATR trade plan: Target 2 minus entry, divided by entry. No fixed 18% cap.</p>
                </div>
              </div>

              <div className={selectedTopPickRow ? "grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,3fr)_minmax(300px,2fr)]" : ""}>
                <div className="overflow-hidden rounded-lg border border-gray-800 bg-[#0d1117]">
                <div className="max-h-[calc(100vh-200px)] overflow-auto">
                  <table className="w-full min-w-[1320px] text-xs">
                    <thead>
                      <tr className="border-b border-gray-800 text-left uppercase tracking-wider text-gray-500">
                        <th className="px-3 py-2">Rank</th>
                        <th className="px-3 py-2">Symbol & Sector</th>
                        <th className="px-3 py-2 text-right">Price</th>
                        <th className="px-3 py-2 text-right">Day Chg%</th>
                        <th className="px-3 py-2 text-right">RVOL</th>
                        <th className="px-3 py-2 text-center">Signal Bar</th>
                        <th className="px-3 py-2 text-right">Accum Proxy%</th>
                        <th className="px-3 py-2 text-right">Intraday%</th>
                        <th className="px-3 py-2 text-right">Swing% (5D)</th>
                        <th className="px-3 py-2 text-right">Entry / Target</th>
                        <th className="px-3 py-2 text-right">R:R</th>
                        <th className="px-3 py-2 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {compactTabRows.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="px-3 py-8 text-center text-gray-600">
                            {scannerLoading
                              ? "Scanning market..."
                              : scannerData
                                ? `No ${topPicksTabs.find(tab => tab.id === activeTopPicksTab)?.label.replace(/^[^\s]+\s*/, "") || "stocks"} passed this tab. Try another tab or rerun scan after the next refresh.`
                                : "Click Run Scan to load results"}
                          </td>
                        </tr>
                      ) : (
                        compactTabRows.map((row, index) => {
                          const rank = index + 1;
                          const score = scoreForTopPickTab(row, activeTopPicksTab) ?? 0;
                          const entry = row.entry ?? row.price;
                          const target = row.target ?? row.price;
                          const rr = row.rr ?? 0;
                          const delivery = row.delivery ?? 0;
                          const clv = row.clv ?? 0;
                          const intradayPct = row.intradayPct ?? row.dayChg;
                          const swingPct = row.swingPct ?? 0;
                          const isInZone = row.price >= entry;
                          const rrClass = rr >= 3 ? "text-emerald-400" : rr >= 2 ? "text-amber-300" : "text-red-300";
                          const intradayDim = activeTopPicksTab === "weekly" ? "opacity-40" : "";
                          const swingDim = activeTopPicksTab === "intraday" ? "opacity-40" : "";

                          return (
                            <React.Fragment key={row.symbol}>
                              <tr
                                onClick={() => setSelectedTopPickSymbol(row.symbol)}
                                className={`cursor-pointer border-b border-gray-800/50 text-slate-200 transition-colors hover:bg-white/[0.05] ${selectedTopPickSymbol === row.symbol ? "bg-cyan-400/[0.06]" : ""}`}
                              >
                                <td className="px-3 py-2 font-mono text-gray-500">{medal(rank)}</td>
                                <td className="px-3 py-2">
                                  <button onClick={(event) => { event.stopPropagation(); setSelectedTopPickSymbol(row.symbol); }} className="block text-left">
                                    <div className="font-bold text-white">{row.symbol}</div>
                                    <div className="text-gray-500">{row.sector}</div>
                                    <span className="mt-1 inline-block rounded-xl bg-[#00B7FF]/10 px-2 py-0.5 text-[10px] font-black text-[#00B7FF]">SUG BUY: {formatPrice(row.sugBuy ?? entry)}</span>
                                    <span className="ml-1 inline-block rounded-xl bg-white/[0.07] px-2 py-0.5 text-[10px] font-black text-slate-200">{row.qualificationTier || "Tier B"}</span>
                                    <span className={`ml-1 inline-block rounded-xl px-2 py-0.5 text-[10px] font-black ${getEntryQualityClasses(row.entryQuality)}`}>Entry {row.entryQuality || "B"}</span>
                                  </button>
                                </td>
                                <td className="px-3 py-2 text-right font-mono text-white">{formatPrice(row.price)}</td>
                                <td className={`px-3 py-2 text-right font-mono ${row.dayChg >= 0 ? "text-green-400" : "text-red-400"}`}>
                                  {row.dayChg >= 0 ? "+" : ""}{row.dayChg.toFixed(2)}%
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <span className={`rounded px-1.5 py-0.5 font-mono text-xs ${row.rvol >= 3 ? "border border-green-500/40 bg-green-500/20 text-green-400" : row.rvol >= 2 ? "border border-blue-500/40 bg-blue-500/20 text-blue-400" : row.rvol >= 1.5 ? "border border-yellow-500/40 bg-yellow-500/20 text-yellow-400" : "border border-gray-600 bg-gray-500/20 text-gray-400"}`}>
                                    {row.rvol.toFixed(2)}x
                                  </span>
                                </td>
                                <td className="px-3 py-2">
                                  <div className="mb-1 text-xs text-gray-500">
                                    {formatSignalBarLabel(row.signalBarLabel)}
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-gray-800">
                                    <div
                                      className={`h-1.5 rounded-full transition-all ${
                                        (row.signalBar ?? 0) >= 70 ? "bg-green-400" :
                                        (row.signalBar ?? 0) >= 40 ? "bg-cyan-400" :
                                        "bg-gray-600"
                                      }`}
                                      style={{ width: `${Math.min(row.signalBar ?? 0, 100)}%` }}
                                    />
                                  </div>
                                  <div className="mt-1 font-mono text-xs text-gray-400">
                                    {Math.round(row.signalBar ?? 0)}%
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-right text-gray-300">
                                  {delivery.toFixed(1)}%
                                  <span className="block text-[10px] text-slate-500">CLV: {clv.toFixed(2)}</span>
                                </td>
                                <td className={`px-3 py-2 text-right font-black ${intradayDim} ${intradayPct >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                                  {intradayPct >= 0 ? "+" : ""}{intradayPct.toFixed(1)}%
                                </td>
                                <td className={`px-3 py-2 text-right font-black ${swingDim} ${swingPct >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                                  {swingPct >= 0 ? "+" : ""}{swingPct.toFixed(1)}%
                                </td>
                                <td className="px-3 py-2 text-right font-mono text-gray-300">
                                  {isInZone ? (
                                    <span className="rounded-xl bg-emerald-400/10 px-2 py-1 text-[10px] font-black text-emerald-300">IN ZONE</span>
                                  ) : (
                                    <>
                                      <span className="block">IN: {formatPrice(entry)}</span>
                                      <span className="block text-slate-500">TG: {formatPrice(target)}</span>
                                    </>
                                  )}
                                </td>
                                <td className={`px-3 py-2 text-right font-black ${rrClass}`}>{rr.toFixed(1)}:1</td>
                                <td className="px-3 py-2 text-center">
                                  <div className="flex flex-wrap items-center justify-center gap-1">
                                    <button onClick={(event) => { event.stopPropagation(); void openStockDetail(row.symbol); }} className="rounded-xl border border-white/10 px-2 py-1 text-[10px] font-black text-slate-300">VIEW</button>
                                    <button onClick={(event) => { event.stopPropagation(); onAddWatchlist(toNseTicker(row.symbol)); }} className="rounded-xl border border-white/10 px-2 py-1 text-[10px] font-black text-[#00B7FF]">+</button>
                                    <button onClick={(event) => { event.stopPropagation(); void toggleCatalyst(row); }} className="rounded-xl border border-white/10 px-2 py-1 text-[10px] font-black text-amber-200">NEWS</button>
                                    <button onClick={(event) => { event.stopPropagation(); toggleDiagnose(row); }} className="rounded-xl bg-[#00B7FF] px-2 py-1 text-[10px] font-black text-black">DIAGNOSE</button>
                                    {activeTopPicksTab === "intraday" && (
                                      <>
                                        <button onClick={(event) => { event.stopPropagation(); setBuyChoice({ symbol: row.symbol, price: row.price }); }} className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-2 py-1 text-[10px] font-black text-emerald-300">↑ BUY</button>
                                        <button onClick={(event) => { event.stopPropagation(); setPaperOrder({ symbol: row.symbol, direction: "SHORT", price: row.price }); }} className="rounded-xl border border-rose-400/30 bg-rose-400/10 px-2 py-1 text-[10px] font-black text-rose-300">↓ PAPER SHORT</button>
                                      </>
                                    )}
                                  </div>
                                </td>
                              </tr>
                              {openCatalystSymbol === row.symbol && (
                                <tr>
                                  <td colSpan={12} className="px-0 py-1">
                                    <div className="rounded-2xl border border-amber-400/20 bg-amber-400/[0.08] px-4 py-3 text-sm text-amber-100 transition-all duration-150">
                                      <strong>📢 CATALYST — </strong>{loadingCatalyst === row.symbol ? "Fetching catalyst..." : catalystCache[row.symbol] || "Fetching catalyst..."}
                                    </div>
                                  </td>
                                </tr>
                              )}
                              {openDiagnoseSymbol === row.symbol && <DiagnosePanel row={row} />}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              {selectedTopPickRow && (
                <aside className="min-w-0 rounded-lg border border-cyan-400/20 bg-[#07111f] p-4 shadow-[0_24px_90px_rgba(0,0,0,.24)]">
                  <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-[0.24em] text-cyan-400">Mini Stock Detail</p>
                      <h3 className="mt-1 truncate text-2xl font-black text-white">{selectedTopPickRow.symbol}</h3>
                      <p className="truncate text-xs text-slate-400">{selectedTopPickRow.company}</p>
                      <p className="mt-1 text-xs text-slate-500">{selectedTopPickRow.sector}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedTopPickSymbol(null)}
                      className="rounded-xl border border-white/10 px-2 py-1 text-[10px] font-black text-slate-400 hover:text-white"
                    >
                      CLOSE
                    </button>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                      <p className="text-[10px] uppercase tracking-widest text-slate-500">Price</p>
                      <strong className="mt-1 block font-mono text-lg text-white">{formatPrice(selectedTopPickRow.price)}</strong>
                      <span className={`text-xs font-black ${selectedTopPickRow.dayChg >= 0 ? "text-emerald-300" : "text-red-300"}`}>
                        {selectedTopPickRow.dayChg >= 0 ? "+" : ""}{selectedTopPickRow.dayChg.toFixed(2)}%
                      </span>
                    </div>
                    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                      <p className="text-[10px] uppercase tracking-widest text-slate-500">Score</p>
                      <strong className="mt-1 block font-mono text-lg text-[#00B7FF]">{Math.round(scoreForTopPickTab(selectedTopPickRow, activeTopPicksTab) ?? 0)}/100</strong>
                      <span className="text-xs text-slate-400">{activeTopPicksTab.toUpperCase()}</span>
                    </div>
                  </div>

                  <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">{formatSignalBarLabel(selectedTopPickRow.signalBarLabel)}</span>
                      <strong className="font-mono text-sm text-white">{Math.round(selectedTopPickRow.signalBar ?? 0)}%</strong>
                    </div>
                    <div className="mt-2 h-2 rounded-full bg-gray-800">
                      <div
                        className={`h-2 rounded-full ${
                          (selectedTopPickRow.signalBar ?? 0) >= 70 ? "bg-green-400" :
                          (selectedTopPickRow.signalBar ?? 0) >= 40 ? "bg-cyan-400" :
                          "bg-gray-600"
                        }`}
                        style={{ width: `${Math.min(selectedTopPickRow.signalBar ?? 0, 100)}%` }}
                      />
                    </div>
                  </div>

                  <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">Technical Setup Grade</span>
                      <strong className="text-xs font-black text-white">{selectedTopPickRow.greenSignalLevel || "UNRATED"} / {Math.round(selectedTopPickRow.greenSignalScore ?? 0)}/100</strong>
                    </div>
                    <div className="h-2 rounded-full bg-gray-800">
                      <div className={`h-2 rounded-full ${getGreenSignalColor(selectedTopPickRow.greenSignalScore)}`} style={{ width: `${Math.min(selectedTopPickRow.greenSignalScore ?? 0, 100)}%` }} />
                    </div>
                    {(selectedTopPickRow.greenSignalReasons?.length ?? 0) > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {selectedTopPickRow.greenSignalReasons?.slice(0, 4).map((reason, index) => (
                          <span key={`${reason}-${index}`} className={`rounded-lg border px-2 py-1 text-[9px] font-black ${isPositiveReason(reason) ? "border-emerald-400/20 text-emerald-300" : isNegativeReason(reason) ? "border-red-400/15 text-slate-500" : "border-white/10 text-slate-500"}`}>
                            {reason}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">Entry</span><strong className="text-[#00B7FF]">{formatPrice(selectedTopPickRow.entry ?? selectedTopPickRow.price)}</strong></div>
                    <div className="rounded-xl bg-red-400/[0.08] p-3"><span className="block text-red-200">Stop Loss</span><strong className="text-red-300">{formatPrice(selectedTopPickRow.stopLoss ?? selectedTopPickRow.price)}</strong></div>
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">Target</span><strong className="text-emerald-300">{formatPrice(selectedTopPickRow.target ?? selectedTopPickRow.price)}</strong></div>
                  </div>

                  <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.035] p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Candlestick Pattern</p>
                        <h4 className="mt-1 text-base font-black text-white">🕯️ {normalizePatternName(selectedTopPickRow.candlestickPattern)}</h4>
                        <p className="text-xs text-slate-400">{selectedTopPickRow.patternStrength || getPatternStrength(selectedTopPickRow.candlestickPattern)}</p>
                      </div>
                      <span className="rounded-xl border border-cyan-400/20 px-2 py-1 text-[10px] font-black text-cyan-300">
                        {selectedTopPickRow.prevDirection || "Neutral"}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                      <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-500">Pattern Strength</span><strong className="text-slate-200">{selectedTopPickRow.patternStrength || getPatternStrength(selectedTopPickRow.candlestickPattern)}</strong></div>
                      <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-500">Previous Candle Direction</span><strong className="text-slate-200">{selectedTopPickRow.prevDirection || "Neutral"}</strong></div>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">ADX</span><strong className="text-white">{selectedTopPickRow.adx?.toFixed(1) || "--"}</strong><span className="block text-[10px] text-cyan-300">{getAdxState(selectedTopPickRow.adx)}</span></div>
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">RSI</span><strong className="text-white">{selectedTopPickRow.rsi?.toFixed(1) || "--"}</strong><span className="block text-[10px] text-cyan-300">{getRsiState(selectedTopPickRow.rsi)}</span></div>
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">VWAP</span><strong className={selectedTopPickRow.aboveVWAP ? "text-emerald-300" : "text-red-300"}>{selectedTopPickRow.aboveVWAP ? "ABOVE" : "BELOW"}</strong><span className="block text-[10px] text-slate-400">{selectedTopPickRow.aboveVWAP ? "Bullish" : "Bearish"}</span></div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">RVOL</span><strong className="text-white">{selectedTopPickRow.rvol.toFixed(2)}x</strong></div>
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">Accum Proxy</span><strong className="text-white">{(selectedTopPickRow.delivery ?? 0).toFixed(1)}%</strong></div>
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">CLV</span><strong className="text-white">{(selectedTopPickRow.clv ?? 0).toFixed(2)}</strong></div>
                    <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-slate-500">R:R</span><strong className="text-white">{(selectedTopPickRow.rr ?? 0).toFixed(1)}:1</strong></div>
                  </div>

                  <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.035] p-3">
                    <div className="flex flex-wrap gap-2">
                      <span className="rounded-xl bg-white/[0.07] px-2 py-1 text-[10px] font-black text-slate-200">{selectedTopPickRow.qualificationTier || "Tier B"}</span>
                      <span className={`rounded-xl px-2 py-1 text-[10px] font-black ${getEntryQualityClasses(selectedTopPickRow.entryQuality)}`}>Entry {selectedTopPickRow.entryQuality || "B"}</span>
                      <span className={`rounded-xl px-2 py-1 text-[10px] font-black ${selectedTopPickRow.riskLevel === "HIGH" ? "bg-red-400 text-black" : selectedTopPickRow.riskLevel === "LOW" ? "bg-emerald-400 text-black" : "bg-amber-300 text-black"}`}>{selectedTopPickRow.riskLevel} RISK</span>
                    </div>
                    <p className="mt-3 text-xs leading-relaxed text-slate-400">
                      {selectedTopPickRow.canslimTag || selectedTopPickRow.breakoutStage} setup with {selectedTopPickRow.rvol.toFixed(2)}x RVOL and {selectedTopPickRow.swingPct >= 0 ? "+" : ""}{selectedTopPickRow.swingPct.toFixed(1)}% swing potential.
                    </p>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button onClick={() => void openStockDetail(selectedTopPickRow.symbol)} className="rounded-2xl bg-[#00B7FF] px-3 py-2 text-xs font-black text-black">View Full Detail</button>
                    <button onClick={() => onAddWatchlist(toNseTicker(selectedTopPickRow.symbol))} className="rounded-2xl border border-white/10 px-3 py-2 text-xs font-black text-slate-200">Add Watchlist</button>
                  </div>
                </aside>
              )}
              </div>
            </section>
          ) : activeSection === "watchlist" ? (
            <section className="space-y-3">
              <div className="rounded-[24px] border border-[#00B7FF]/20 bg-[#081322] p-4 shadow-[0_24px_90px_rgba(0,0,0,.22)]">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Watchlist Cockpit</p>
                    <h2 className="text-2xl font-black">Trading Watchlist</h2>
                    <p className="text-sm text-slate-400">Compact scan list. Click any stock to open it on the dashboard.</p>
                  </div>
                  <form onSubmit={handleWatchlistSubmit} className="flex min-w-0 gap-2">
                    <input
                      value={watchTicker}
                      onChange={event => setWatchTicker(event.target.value)}
                      className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm outline-none placeholder:text-slate-500"
                      placeholder="Add RELIANCE, SBIN, TCS.NS..."
                    />
                    <button className="rounded-2xl bg-[#00B7FF] px-5 text-sm font-black text-black">Add</button>
                  </form>
                </div>
              </div>
              <div className="overflow-hidden rounded-[24px] border border-white/10 bg-[#0A1728]/80">
                <div className="grid grid-cols-[1.5fr_1fr_1fr_0.8fr_0.9fr_80px] gap-2 border-b border-white/10 bg-white/[0.035] px-4 py-2 text-[10px] font-black uppercase tracking-wider text-slate-500">
                  {[
                    ["ticker", "Stock"],
                    ["price", "Price"],
                    ["change", "Change"],
                    ["rsi", "RSI"]
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        const nextKey = key as WatchlistSortKey;
                        setWatchlistSortAsc(watchlistSortKey === nextKey ? !watchlistSortAsc : true);
                        setWatchlistSortKey(nextKey);
                      }}
                      className="text-left hover:text-[#00B7FF]"
                    >
                      {label} {watchlistSortKey === key ? (watchlistSortAsc ? "↑" : "↓") : ""}
                    </button>
                  ))}
                  <span>Volume</span>
                  <span className="text-right">Action</span>
                </div>
                <div className="max-h-[calc(100vh-260px)] overflow-auto">
                  {[...watchlist]
                    .map(ticker => {
                      const stock = stocks.find(item => tickersMatch(item.ticker, ticker));
                      const scannerStock = scannerResults.find(item => tickersMatch(item.ticker, ticker));
                      return { ticker, stock, scannerStock };
                    })
                    .sort((a, b) => {
                      const direction = watchlistSortAsc ? 1 : -1;
                      if (watchlistSortKey === "price") return (((a.stock?.currentPrice ?? 0) - (b.stock?.currentPrice ?? 0)) * direction);
                      if (watchlistSortKey === "change") return (((a.stock?.changePercent ?? -999) - (b.stock?.changePercent ?? -999)) * direction);
                      if (watchlistSortKey === "rsi") return (((a.stock?.rsi ?? -1) - (b.stock?.rsi ?? -1)) * direction);
                      return stripExchangeSuffix(a.ticker).localeCompare(stripExchangeSuffix(b.ticker)) * direction;
                    })
                    .map(({ ticker, stock, scannerStock }) => {
                      const displayTicker = stock?.ticker || scannerStock?.ticker || ticker;
                      const isUp = (stock?.changePercent || 0) >= 0;
                      return (
                        <div
                          key={ticker}
                          role="button"
                          tabIndex={0}
                          onClick={() => selectDashboardPick(displayTicker)}
                          onKeyDown={event => {
                            if (event.key === "Enter") selectDashboardPick(displayTicker);
                          }}
                          className="grid cursor-pointer grid-cols-[1.5fr_1fr_1fr_0.8fr_0.9fr_80px] items-center gap-2 border-b border-white/[0.06] px-4 py-2 text-sm transition hover:bg-[#00B7FF]/[0.055]"
                        >
                          <div className="min-w-0">
                            <strong className="block truncate text-white">{stripExchangeSuffix(displayTicker)}</strong>
                            <span className="block truncate text-[11px] text-slate-500">{stock?.name || scannerStock?.name || "Waiting for live sync"}</span>
                          </div>
                          <strong className="text-slate-100">{stock ? formatPrice(stock.currentPrice, stock.currency) : "--"}</strong>
                          <div className={stock ? (isUp ? "text-emerald-400" : "text-red-400") : "text-slate-500"}>
                            <strong className="block">{stock ? `${isUp ? "+" : ""}${formatPrice(stock.changeAmount, stock.currency)}` : "--"}</strong>
                            <span className="text-[11px]">{stock ? `${isUp ? "+" : ""}${stock.changePercent.toFixed(2)}%` : "sync pending"}</span>
                          </div>
                          <strong className="text-slate-200">{stock ? stock.rsi.toFixed(1) : "--"}</strong>
                          <span className="text-xs text-slate-400">{stock ? stock.volume.toLocaleString("en-IN") : "--"}</span>
                          <button
                            type="button"
                            onClick={event => {
                              event.stopPropagation();
                              onRemoveWatchlist(ticker);
                            }}
                            className="justify-self-end rounded-xl border border-red-400/20 px-2 py-1 text-[10px] font-black text-red-300 hover:bg-red-400/10"
                          >
                            Remove
                          </button>
                        </div>
                      );
                    })}
                  {watchlist.length === 0 && (
                    <div className="p-6 text-sm text-slate-400">No watchlist stocks yet. Add a ticker above to start tracking it.</div>
                  )}
                </div>
              </div>
            </section>
          ) : (
          <>
          {activeSection === "markets" && (
            <section className="mb-5 rounded-[28px] border border-[#00B7FF]/20 bg-[#081322] p-4 shadow-[0_24px_90px_rgba(0,0,0,.26)]">
              <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Markets</p>
                  <h2 className="text-2xl font-black">Sector Heatmap</h2>
                  <p className="text-sm text-slate-400">Treemap view of sector leadership and weakness from the live scanner universe.</p>
                </div>
                <span className="rounded-2xl border border-white/10 px-3 py-2 text-xs font-bold text-slate-400">{visibleSectorLeaders.length} sectors tracked</span>
              </div>
              <div className="mb-3 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                <div className="flex flex-wrap gap-2">
                  {(["day", "week", "month", "quarter", "year"] as SectorHeatmapPeriod[]).map(period => (
                    <button
                      key={period}
                      type="button"
                      onClick={() => setSectorPeriod(period)}
                      className={`rounded-xl border px-3 py-2 text-xs font-black capitalize transition ${sectorPeriod === period ? "border-[#00B7FF]/60 bg-[#00B7FF]/20 text-[#BFEFFF]" : "border-white/10 bg-white/[0.04] text-slate-400 hover:text-white"}`}
                    >
                      {period}
                    </button>
                  ))}
                </div>
                {sectorHeatmapLoading && <span className="text-xs font-bold text-[#00B7FF]">Updating period data...</span>}
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                  <input
                    value={sectorSearch}
                    onChange={event => setSectorSearch(event.target.value)}
                    className="min-w-0 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs outline-none placeholder:text-slate-500"
                    placeholder="Search sector..."
                  />
                  <select
                    value={sectorMetric}
                    onChange={event => setSectorMetric(event.target.value)}
                    className="rounded-xl border border-white/10 bg-[#0A1728] px-3 py-2 text-xs font-bold text-slate-200 outline-none"
                  >
                    <option value="performance">Performance %</option>
                    <option value="relativeStrength">Relative Strength</option>
                    <option value="momentumScore">Momentum Score</option>
                    <option value="volumeExpansion">Volume Expansion</option>
                  </select>
                </div>
              </div>
              <div className="relative h-[68vh] min-h-[520px] overflow-auto rounded-2xl border border-white/10 bg-[#08111f] p-0.5 md:overflow-hidden">
                {sectorTreemapTiles.map(tile => {
                  const cellArea = tile.width * tile.height;
                  const large = cellArea > 850;
                  const medium = cellArea > 420;
                  const sectorFontSize = Math.max(9, Math.min(14, cellArea / 800));
                  const bullish = tile.leaders.filter(stock => stock.changePercent >= 0).length;
                  const bearish = tile.leaders.length - bullish;
                  const topGainers = tile.leaders
                    .filter(stock => stock.changePercent >= 0)
                    .slice(0, 3)
                    .map(stock => `${stock.ticker.replace(".NS", "").replace(".BO", "")} +${stock.changePercent.toFixed(2)}%`);
                  const topLosers = tile.leaders
                    .filter(stock => stock.changePercent < 0)
                    .slice(0, 3)
                    .map(stock => `${stock.ticker.replace(".NS", "").replace(".BO", "")} ${stock.changePercent.toFixed(2)}%`);
                  const tooltip = [
                    `${tile.sector}`,
                    `Sector Strength: ${tile.avgChange >= 0 ? "+" : ""}${tile.avgChange.toFixed(2)}%`,
                    `Sector Rank: #${tile.rank}`,
                    `Bullish Stocks: ${bullish}`,
                    `Bearish Stocks: ${bearish}`,
                    `Average RS Score: ${Math.round(tile.avgScore)}/100`,
                    `Top Gainers: ${topGainers.join(", ") || "None"}`,
                    `Top Losers: ${topLosers.join(", ") || "None"}`
                  ].join("\n");

                  return (
                    <div
                      key={tile.sector}
                      title={tooltip}
                      aria-label={`${tile.sector}: ${tile.avgChange >= 0 ? "+" : ""}${tile.avgChange.toFixed(2)}%, ${tile.count} stocks`}
                      className={`absolute overflow-hidden rounded-lg border border-white/[0.08] shadow-inner transition-all duration-500 hover:z-10 hover:scale-[1.01] hover:border-white/30 ${medium ? "p-3" : "p-1"} ${getSectorHeatColor(tile.avgChange)}`}
                      style={{
                        left: `${tile.x}%`,
                        top: `${tile.y}%`,
                        width: `${tile.width}%`,
                        height: `${tile.height}%`
                      }}
                    >
                      <div className="flex h-full min-h-0 flex-col justify-center">
                        <div className="min-w-0 text-center">
                          <h3
                            title={tile.sector}
                            className="block w-full break-words font-black uppercase tracking-normal"
                            style={{ fontSize: `${sectorFontSize}px`, lineHeight: 1.1, overflowWrap: "anywhere" }}
                          >
                            {tile.sector}
                          </h3>
                          {medium && (
                            <strong className={`mt-1 block font-mono ${large ? "text-3xl" : "text-lg"}`}>
                              {tile.avgChange >= 0 ? "+" : ""}{tile.avgChange.toFixed(2)}%
                            </strong>
                          )}
                          {large && <p className="mt-1 text-xs font-bold opacity-80">{tile.count} stocks</p>}
                        </div>
                        {large && (
                          <div className="mt-3 space-y-1">
                            {tile.leaders.slice(0, 3).map(stock => (
                              <button
                                key={`${tile.sector}-${stock.ticker}`}
                                type="button"
                                onClick={() => openStockDetail(stock.ticker)}
                                className="flex w-full items-center justify-between rounded-md bg-black/15 px-2 py-1 text-left text-xs font-black backdrop-blur transition hover:bg-black/25"
                              >
                                <span>{stock.ticker.replace(".NS", "").replace(".BO", "")}</span>
                                <span>{stock.changePercent >= 0 ? "+" : ""}{stock.changePercent.toFixed(2)}%</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {sectorTreemapTiles.length === 0 && (
                  <div className="grid h-full place-items-center rounded-2xl border border-dashed border-white/10 text-sm text-slate-500">
                    No sector data matched this search.
                  </div>
                )}
              </div>
            </section>
          )}

          {activeSection === "watchlist" && (
            <section className="mb-5 rounded-[28px] border border-[#00B7FF]/20 bg-[#081322] p-5 shadow-[0_24px_90px_rgba(0,0,0,.26)]">
              <div className="mb-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Watchlist</p>
                  <h2 className="text-2xl font-black">Track Any Stock Later</h2>
                  <p className="text-sm text-slate-400">Add symbols like RELIANCE, TCS.NS, HDFCBANK.NS or AAPL. The app will sync live data when available.</p>
                </div>
                <form onSubmit={handleWatchlistSubmit} className="flex min-w-0 gap-2">
                  <input
                    value={watchTicker}
                    onChange={event => setWatchTicker(event.target.value)}
                    className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm outline-none placeholder:text-slate-500"
                    placeholder="Add ticker to watchlist..."
                  />
                  <button className="rounded-2xl bg-[#00B7FF] px-5 text-sm font-black text-black">Add</button>
                </form>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {watchlist.map(ticker => {
                  const stock = stocks.find(item => tickersMatch(item.ticker, ticker));
                  const metrics = stock ? getStrategyMetrics(stock) : null;
                  return (
                    <div key={ticker} className="rounded-3xl border border-white/10 bg-[#0A1728]/80 p-4">
                      <div className="mb-3 flex items-start justify-between gap-3">
                        <button onClick={() => openStockDetail(stock?.ticker || ticker)} className="text-left">
                          <strong className="block text-white">{ticker}</strong>
                          <span className="text-xs text-slate-500">{stock?.name || "Waiting for live sync"}</span>
                        </button>
                        <button onClick={() => onRemoveWatchlist(ticker)} className="rounded-xl border border-red-400/20 px-3 py-1 text-xs font-bold text-red-300">Remove</button>
                      </div>
                      {stock ? (
                        <>
                          <MiniSparkline stock={stock} className="h-12" />
                          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                            <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-500">Price</span><strong>{formatPrice(stock.currentPrice, stock.currency)}</strong></div>
                            <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-500">Change</span><strong className={stock.changePercent >= 0 ? "text-emerald-400" : "text-red-400"}>{stock.changePercent >= 0 ? "+" : ""}{stock.changePercent.toFixed(2)}%</strong></div>
                            <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-500">Buy Price</span><strong>{formatPrice(metrics?.suggestedBuyPrice, stock.currency)}</strong></div>
                          </div>
                        </>
                      ) : (
                        <p className="rounded-2xl border border-dashed border-white/10 p-4 text-sm text-slate-400">This ticker has been saved. Use Refresh to sync live data.</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {activeSection === "dashboard" && (
          <>
          <section className="space-y-3">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {kpis.map(kpi => (
                <div key={kpi.label} className="rounded-3xl border border-white/10 bg-[#0A1728]/80 p-4 shadow-[0_18px_60px_rgba(0,0,0,.22)]">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-400">{kpi.label}</p>
                    <Activity size={14} className={kpi.change !== undefined && kpi.change < 0 ? "text-red-400" : "text-emerald-400"} />
                  </div>
                  <div className="mt-3 text-xl font-black text-white">{kpi.value ? formatPrice(kpi.value, kpi.currency) : "--"}</div>
                  <p className={`mt-1 text-sm font-bold ${(kpi.change || 0) >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                    {(kpi.change || 0) >= 0 ? "+" : ""}{(kpi.change || 0).toFixed(2)}%
                  </p>
                  <div className="mt-2 h-9"><MarketSparkline negative={(kpi.change || 0) < 0} /></div>
                </div>
              ))}
            </div>
            <div className="rounded-3xl border border-white/10 bg-[#0A1728]/80 p-4">
              <div className="flex items-center gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Market Sentiment</p>
                  <h3 className="text-xl font-black text-emerald-400">Positive</h3>
                  <p className="text-sm text-slate-400">AI outlook: selective risk-on momentum.</p>
                </div>
              </div>
            </div>
          </section>

          <section className="mt-5 rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-4 shadow-[0_26px_90px_rgba(0,0,0,.28)]">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="flex items-center gap-2 text-xl font-black tracking-tight"><Sparkles className="text-[#00B7FF]" /> Today's Top 5 AI Picks</h2>
                <p className="text-sm text-slate-400">Institutional scanner ranked by liquidity, trend, RS, volume, ADX, RSI, ATR and live OHLCV validation.</p>
              </div>
              <button onClick={() => navigate("topPicks")} className="hidden items-center gap-2 rounded-2xl border border-white/10 px-4 py-2 text-sm font-bold text-[#00B7FF] md:flex">View All Picks <ChevronRight size={16} /></button>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-1">
              {scannerLoading && topScannerPicks.length === 0 && [1, 2, 3, 4, 5].map(item => (
                <div key={item} className="h-[118px] min-w-[190px] flex-1 animate-pulse rounded-3xl border border-white/10 bg-[#081322] p-3">
                  <div className="h-7 w-20 rounded-2xl bg-white/10" />
                  <div className="mt-3 h-10 rounded-2xl bg-white/5" />
                  <div className="mt-3 h-5 rounded-2xl bg-white/10" />
                </div>
              ))}
              {!scannerLoading && topScannerPicks.length === 0 && (
                <div className="rounded-3xl border border-amber-400/20 bg-amber-400/[0.06] p-5 text-sm text-amber-100 xl:col-span-5">
                  No stock passed the strict institutional momentum filters above 75/100 yet. The scan will keep running every 20 seconds with no simulated fallback.
                </div>
              )}
              {topScannerPicks.map((stock, index) => {
                const isSelected = dashboardFocusPick && tickersMatch(stock.ticker, dashboardFocusPick.ticker);
                return (
                  <button
                    key={stock.ticker}
                    type="button"
                    onClick={() => selectDashboardPick(stock.ticker)}
                    className={`group flex h-[132px] min-w-[190px] max-w-[240px] flex-1 flex-col overflow-hidden rounded-3xl border p-3 text-left transition hover:-translate-y-0.5 ${isSelected ? "border-emerald-400/60 bg-emerald-400/[0.06] shadow-[0_0_30px_rgba(34,197,94,.12)]" : "border-white/10 bg-[#081322] hover:border-[#00B7FF]/40"}`}
                  >
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black ${index === 0 ? "bg-emerald-400 text-black" : "bg-[#2563EB] text-white"}`}>{index + 1}</span>
                      <strong className={`min-w-0 truncate text-right text-sm ${stock.changePercent >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {stock.changePercent >= 0 ? "+" : ""}{stock.changePercent.toFixed(2)}%
                      </strong>
                    </div>
                    <strong className="mt-2 block min-w-0 truncate text-base leading-5 text-white">{stripExchangeSuffix(stock.ticker)}</strong>
                    <div className="mt-1 h-9 shrink-0 overflow-hidden">
                      {stocks.find(item => tickersMatch(item.ticker, stock.ticker)) || dashboardFocusStock ? (
                        <MiniSparkline stock={(stocks.find(item => tickersMatch(item.ticker, stock.ticker)) || dashboardFocusStock) as StockData} className="h-9" />
                      ) : (
                        <MarketSparkline negative={stock.changePercent < 0} />
                      )}
                    </div>
                    <div className="mt-auto grid min-w-0 grid-cols-[1fr_auto] items-end gap-2 overflow-hidden text-xs">
                      <span className="min-w-0 truncate text-slate-500">Score</span>
                      <strong className="min-w-0 max-w-full whitespace-normal break-words text-right text-sm leading-4 text-emerald-400">{stock.momentumScore}/100</strong>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {dashboardFocusPick && (
            <section className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(320px,340px)]">
              <div className="space-y-4">
                <div className="rounded-[28px] border border-[#00B7FF]/20 bg-[#081322] p-5 shadow-[0_24px_90px_rgba(0,0,0,.26)]">
                  <div className="mb-4 flex min-w-0 flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="grid h-14 w-14 shrink-0 place-items-center rounded-3xl bg-gradient-to-br from-[#F8C15C] to-[#0B63CE] text-lg font-black text-white">
                        {dashboardFocusStock ? getLogoText(dashboardFocusStock) : stripExchangeSuffix(dashboardFocusPick.ticker).slice(0, 2)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Dashboard Stock Intelligence</p>
                        <h2 className="truncate text-xl font-black lg:text-2xl">{dashboardFocusStock?.name || dashboardFocusPick.name}</h2>
                        <p className="truncate text-sm text-slate-400">{dashboardFocusPick.ticker} | {dashboardFocusStock?.sector || dashboardFocusPick.sector || "General"}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2 xl:flex-nowrap">
                      <div className="rounded-2xl bg-white/[0.04] px-3 py-2 text-right">
                        <span className="block text-xs text-slate-500">Current Price</span>
                        <strong className="text-lg text-white">{formatPrice(dashboardFocusStock?.currentPrice || dashboardFocusPick.currentPrice, dashboardFocusStock?.currency || "INR")}</strong>
                        <span className={`block text-xs font-black ${(dashboardFocusStock?.changePercent ?? dashboardFocusPick.changePercent) >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                          {(dashboardFocusStock?.changePercent ?? dashboardFocusPick.changePercent) >= 0 ? "+" : ""}{(dashboardFocusStock?.changePercent ?? dashboardFocusPick.changePercent).toFixed(2)}%
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => watchlist.includes(dashboardFocusPick.ticker) ? onRemoveWatchlist(dashboardFocusPick.ticker) : onAddWatchlist(dashboardFocusPick.ticker)}
                        className="whitespace-nowrap rounded-2xl border border-[#00B7FF]/30 bg-[#00B7FF]/10 px-3 py-2 text-xs font-black text-[#00B7FF] hover:bg-[#00B7FF]/15"
                      >
                        {watchlist.includes(dashboardFocusPick.ticker) ? "Remove Watchlist" : "Add to Watchlist"}
                      </button>
                      <button
                        type="button"
                        onClick={() => openStockDetail(dashboardFocusPick.ticker)}
                        className="whitespace-nowrap rounded-2xl bg-[#00B7FF] px-3 py-2 text-xs font-black text-black hover:bg-[#4ccfff]"
                      >
                        View Full Detail
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[1fr_330px]">
                    {dashboardFocusStock ? (
                      <PriceChart stock={dashboardFocusStock} />
                    ) : (
                      <div className="grid min-h-[560px] place-items-center rounded-[28px] border border-white/10 bg-[#0A0F1E] p-6 text-center">
                        <div>
                          <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-[#00B7FF] border-t-transparent" />
                          <h3 className="text-lg font-black text-white">Loading live chart for {stripExchangeSuffix(dashboardFocusPick.ticker)}</h3>
                          <p className="mt-2 text-sm text-slate-400">The dashboard preview only appears after real OHLCV data is fetched. No fake candles are shown.</p>
                        </div>
                      </div>
                    )}

                    <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-4">
                      <h3 className="mb-3 flex items-center gap-2 text-base font-black"><Bot className="text-[#00B7FF]" /> AI Analysis</h3>
                      <div className="flex items-center gap-3">
                        <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full border-[8px] border-emerald-400 text-center">
                          <div><strong className="block text-2xl">{dashboardFocusScore}</strong><span className="text-[10px] text-slate-400">/100</span></div>
                        </div>
                        <div className="min-w-0">
                          <h4 className="text-lg font-black text-emerald-400">{getSignal(dashboardFocusScore)}</h4>
                          <p className="text-xs text-slate-400">Setup Quality {dashboardFocusConfidence}/100</p>
                          <div className="mt-2 grid w-36 grid-cols-5 gap-1">
                            {[0, 1, 2, 3, 4].map(i => <span key={i} className={`h-3 rounded ${i < Math.max(1, Math.round(dashboardFocusConfidence / 20)) ? "bg-emerald-400" : "bg-white/10"}`} />)}
                          </div>
                        </div>
                      </div>
                      <div className="mt-4 border-t border-white/10 pt-3">
                        <p className="mb-2 text-sm font-black text-white">Why this stock?</p>
                        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-1">
                          {(dashboardFocusReasons.length ? dashboardFocusReasons : [
                            { label: `Momentum score ${dashboardFocusPick.momentumScore}/100`, active: true },
                            { label: `Setup quality score ${dashboardFocusPick.setupQualityScore ?? dashboardFocusPick.confidenceScore}/100`, active: true },
                            { label: `Tier ${dashboardFocusPick.qualificationTier || "B"} scanner result`, active: true }
                          ]).map(reason => (
                            <div key={reason.label} className="flex items-center gap-2 rounded-2xl bg-white/[0.03] px-3 py-2 text-xs">
                              <ShieldCheck size={14} className={reason.active ? "text-emerald-400" : "text-slate-600"} />
                              <span className={reason.active ? "text-slate-200" : "text-slate-500"}>{reason.label}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex gap-3 overflow-x-auto pb-1">
                    {[
                      ["Momentum", dashboardFocusStock ? dashboardFocusStock.rsi.toFixed(1) : `${dashboardFocusPick.momentumScore}`, dashboardFocusStock ? "RSI" : "Score"],
                      ["Trend", dashboardFocusTrend, "EMA alignment"],
                      ["Volume", dashboardFocusStock ? `${dashboardFocusStock.volumeRatio.toFixed(2)}x` : `+${getVolumeSurgePercent(dashboardFocusPick)}%`, "Rel Vol"],
                      ["Volatility", `${dashboardFocusPick.atrPercent?.toFixed(2) || dashboardFocusStock?.atrPercent?.toFixed?.(2) || "--"}%`, "ATR %"],
                      ["Risk Reward", `${dashboardFocusPlan?.rr || dashboardFocusPick.riskReward || "--"}`, "ATR plan"]
                    ].map(([label, value, sub]) => (
                      <div key={label} className="min-w-[150px] rounded-3xl border border-white/10 bg-[#0A1728]/80 p-4">
                        <p className="text-xs text-slate-400">{label}</p>
                        <strong className="mt-1 block text-xl text-white">{value}</strong>
                        <span className="text-xs text-emerald-400">{sub}</span>
                      </div>
                    ))}
                  </div>

                  <div className="mt-4 rounded-3xl border border-[#00B7FF]/20 bg-[#0A1728]/80 p-4">
                    {(() => {
                      const dossier = getInstitutionalDossier(dashboardFocusStock, dashboardFocusPick, marketSummary);
                      const conviction = dossier.metrics.find(metric => metric.label === "Composite Conviction")?.value || `${dashboardFocusConfidence}/100`;
                      return (
                        <>
                          <div className="flex flex-wrap items-center gap-2 text-sm font-black text-white">
                            <span>Conviction: <span className="font-mono text-[#00B7FF]">{conviction}</span></span>
                            <span className="text-slate-500">|</span>
                            <span>Verdict: <span className="text-emerald-400">{getSignal(dashboardFocusScore)}</span></span>
                          </div>
                          <p className="mt-2 text-sm leading-6 text-slate-300">
                            "Institutional momentum candidate. Live trend and liquidity support continued monitoring."
                          </p>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              <aside className="min-w-0 space-y-4 xl:min-w-[320px]">
                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-4">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-black"><Target className="text-[#00B7FF]" /> AI Trade Plan</h3>
                  <div className="grid grid-cols-1 gap-2 text-xs">
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Entry</span><strong className="text-[#00B7FF]">{formatPrice(dashboardFocusPlan?.entry || dashboardFocusPick.entryPrice, dashboardFocusStock?.currency || "INR")}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Stop Loss</span><strong className="text-amber-400">{formatPrice(dashboardFocusPlan?.stopLoss || dashboardFocusPick.stopLoss, dashboardFocusStock?.currency || "INR")}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Target 1</span><strong className="text-emerald-400">{formatPrice(dashboardFocusPlan?.target1 || dashboardFocusPick.target1, dashboardFocusStock?.currency || "INR")}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Target 2</span><strong className="text-emerald-400">{formatPrice(dashboardFocusPlan?.target2 || dashboardFocusPick.target2, dashboardFocusStock?.currency || "INR")}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Risk Reward</span><strong>{dashboardFocusPlan?.rr || dashboardFocusPick.riskReward || "--"}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Holding Period</span><strong>{dashboardFocusPlan?.holdingPeriod || "Swing"}</strong></div>
                  </div>
                  <button onClick={() => setBuyChoice({ symbol: dashboardFocusPick.ticker, price: dashboardFocusStock?.currentPrice || dashboardFocusPick.currentPrice })} className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3 text-sm font-black text-black">
                    <Zap size={16} /> Execute Paper Buy
                  </button>
                </div>

                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-4">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h3 className="text-sm font-black text-white">Technical Setup Grade</h3>
                    <span className="rounded-xl border border-emerald-400/20 px-2 py-1 text-[10px] font-black text-emerald-300">
                      {dashboardFocusPick.greenSignalLevel || "UNRATED"} · {Math.round(dashboardFocusPick.greenSignalScore ?? dashboardFocusScore)}/100
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-gray-800">
                    <div className={`h-2 rounded-full ${getGreenSignalColor(dashboardFocusPick.greenSignalScore ?? dashboardFocusScore)}`} style={{ width: `${Math.min(dashboardFocusPick.greenSignalScore ?? dashboardFocusScore, 100)}%` }} />
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                    <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-500">ADX</span><strong>{dashboardFocusPick.adx?.adx?.toFixed(1) || "--"}</strong><span className="block text-[10px] text-cyan-300">{getAdxState(dashboardFocusPick.adx?.adx)}</span></div>
                    <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-500">RSI</span><strong>{dashboardFocusPick.rsi?.toFixed(1) || dashboardFocusStock?.rsi?.toFixed(1) || "--"}</strong><span className="block text-[10px] text-cyan-300">{getRsiState(dashboardFocusPick.rsi ?? dashboardFocusStock?.rsi)}</span></div>
                    <div className="rounded-xl bg-white/[0.04] p-2"><span className="block text-slate-500">VWAP</span><strong className={dashboardFocusPick.aboveVWAP ? "text-emerald-300" : "text-red-300"}>{dashboardFocusPick.aboveVWAP ? "ABOVE" : "BELOW"}</strong><span className="block text-[10px] text-slate-400">{dashboardFocusPick.aboveVWAP ? "Bullish" : "Bearish"}</span></div>
                  </div>
                  <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.035] p-3">
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Candlestick Pattern</p>
                    <h4 className="mt-1 text-base font-black text-white">🕯️ {normalizePatternName(dashboardFocusPick.candlestickPattern || dashboardFocusPick.currentCandlestickPattern)}</h4>
                    <p className="text-xs text-slate-400">{dashboardFocusPick.patternStrength || getPatternStrength(dashboardFocusPick.candlestickPattern || dashboardFocusPick.currentCandlestickPattern)}</p>
                    <div className="mt-2 flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2 text-xs">
                      <span className="text-slate-500">Previous Candle Direction</span>
                      <strong>{dashboardFocusPick.prevDirection || getPreviousDirection(dashboardFocusPick.previousCandlestickPattern)}</strong>
                    </div>
                  </div>
                </div>

                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <h3 className="flex min-w-0 items-center gap-2 text-sm font-black"><Newspaper size={16} className="shrink-0 text-[#00B7FF]" /> <span className="min-w-0">News & Sentiment</span></h3>
                    <span className="max-w-full break-words text-xs font-black text-emerald-400">Positive {dashboardFocusStock?.sentiment?.score || 78}/100</span>
                  </div>
                  <div className="space-y-3">
                    {(dashboardFocusNews.length ? dashboardFocusNews : [
                      `${stripExchangeSuffix(dashboardFocusPick.ticker)} is ranked from live momentum, volume and trend confirmation.`,
                      `Trigger detected: ${dashboardFocusTrigger}.`
                    ]).slice(0, 2).map((headline, index) => (
                      <div key={`${headline}-${index}`} className="rounded-2xl border border-emerald-400/10 bg-emerald-400/[0.04] p-3">
                        <span className="text-[10px] font-black uppercase text-emerald-400">{index === 0 ? "Positive" : "Neutral"} | Impact {index === 0 ? "High" : "Medium"}</span>
                        <p className="mt-1 text-xs leading-relaxed text-slate-300">{headline}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-black">Watchlist ({watchlist.length})</h3>
                    <button onClick={() => navigate("watchlist")} className="text-xs font-black text-[#00B7FF]">View All</button>
                  </div>
                  <div className="space-y-2 text-xs">
                    {watchlist.slice(0, 5).map(ticker => {
                      const watched = stocks.find(item => tickersMatch(item.ticker, ticker));
                      return (
                        <button key={`dash-watch-${ticker}`} onClick={() => openStockDetail(watched?.ticker || ticker)} className="compact-fit-row w-full min-w-0 rounded-2xl bg-white/[0.04] p-3 text-left hover:bg-white/[0.07]">
                          <span>
                            <strong className="block text-white">{stripExchangeSuffix(watched?.ticker || ticker)}</strong>
                            <span className="block truncate text-slate-500">{watched?.name || "Saved ticker"}</span>
                          </span>
                          <strong className={watched && watched.changePercent >= 0 ? "text-emerald-400" : watched && watched.changePercent < 0 ? "text-red-400" : "text-slate-400"}>
                            {watched ? `${watched.changePercent >= 0 ? "+" : ""}${watched.changePercent.toFixed(2)}%` : "--"}
                          </strong>
                        </button>
                      );
                    })}
                    {watchlist.length === 0 && <p className="rounded-2xl border border-dashed border-white/10 p-3 text-slate-500">No watchlist stocks yet.</p>}
                  </div>
                </div>
              </aside>
            </section>
          )}
          </>
          )}

          {activeSection === "stockDetail" && !activeStock && (
            <section className="mt-5 rounded-[28px] border border-[#00B7FF]/20 bg-[#081322] p-8 shadow-[0_24px_90px_rgba(0,0,0,.26)]">
              <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Stock Detail Dashboard</p>
                  <h2 className="mt-2 text-2xl font-black">{detailLoadError || `Syncing live detail for ${stripExchangeSuffix(selectedTicker)}`}</h2>
                  <p className="mt-2 text-sm text-slate-400">
                    {detailLoadError
                      ? "This ticker may be slow or unavailable from the live data provider. The layout stays mounted and no fake candles are shown."
                      : "The parent layout stays mounted while real OHLCV loads. No simulated chart or fake indicators are displayed."}
                  </p>
                </div>
                {!detailLoadError && <div className="h-10 w-10 animate-spin rounded-full border-2 border-[#00B7FF] border-t-transparent" />}
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                {detailLoadError && (
                  <button
                    type="button"
                    onClick={() => {
                      setDetailLoadError(null);
                      onSelectTicker(selectedTicker);
                      onRefresh();
                    }}
                    className="rounded-2xl bg-[#00B7FF] px-4 py-2 text-sm font-black text-black hover:bg-cyan-300"
                  >
                    Retry Live Sync
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveSection(detailReturnSection === "stockDetail" ? "dashboard" : detailReturnSection)}
                  className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-black text-[#00B7FF] hover:bg-white/[0.08]"
                >
                  Back to Dashboard
                </button>
              </div>
            </section>
          )}

          {activeSection === "stockDetail" && activeStock && (
            <section className="mt-5 space-y-4">
              <div className="rounded-[28px] border border-[#00B7FF]/20 bg-[#081322] p-5 shadow-[0_24px_90px_rgba(0,0,0,.26)]">
                <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
                  <div className="flex min-w-0 items-start gap-4">
                    <button
                      type="button"
                      onClick={() => setActiveSection(detailReturnSection === "stockDetail" ? "dashboard" : detailReturnSection)}
                      className="mt-1 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm font-black text-[#00B7FF] hover:bg-white/[0.08]"
                    >
                      Back
                    </button>
                    <div className="grid h-16 w-16 shrink-0 place-items-center rounded-3xl bg-gradient-to-br from-[#F8C15C] to-[#0B63CE] text-xl font-black">{getLogoText(activeStock)}</div>
                    <div className="min-w-0">
                      <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Stock Detail Dashboard</p>
                      <h2 className="truncate text-3xl font-black">{activeStock.name}</h2>
                      <p className="text-sm text-slate-400">{activeStock.ticker} | {activeStock.sector || "General"}</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4 xl:min-w-[520px]">
                    <div className="rounded-2xl bg-white/[0.04] p-3">
                      <span className="block text-xs text-slate-500">Current Price</span>
                      <strong className="text-xl text-white">{formatPrice(activeStock.currentPrice, activeStock.currency)}</strong>
                      <span className={`block text-xs font-black ${activeStock.changePercent >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {activeStock.changePercent >= 0 ? "+" : ""}{activeStock.changePercent.toFixed(2)}%
                      </span>
                    </div>
                    <div className="rounded-2xl bg-white/[0.04] p-3">
                      <span className="block text-xs text-slate-500">Market Cap</span>
                      <strong>{activeStock.marketCap ? `${activeStock.marketCap.toLocaleString("en-IN")} Cr` : "Unavailable"}</strong>
                    </div>
                    <div className="rounded-2xl bg-white/[0.04] p-3">
                      <span className="block text-xs text-slate-500">Tier</span>
                      <strong className="text-[#00B7FF]">{activeScannerStock?.qualificationTier || "Unranked"}</strong>
                    </div>
                    <div className="rounded-2xl bg-white/[0.04] p-3">
                      <span className="block text-xs text-slate-500">Entry Quality</span>
                      <strong className={getEntryQualityClasses(activeScannerStock?.entryQuality).replace("bg-", "text-").replace(" text-black", "")}>{activeScannerStock?.entryQuality || "N/A"}</strong>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div>
                    <h3 className="text-lg font-black">FII / DII Holding Data</h3>
                    <p className="text-sm text-slate-400">FII/DII data unavailable. No holding percentages are shown because no real NSE holdings source is connected in this local build.</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.03] p-3"><span className="block text-xs text-slate-500">FII Holding</span><strong>Unavailable</strong></div>
                    <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.03] p-3"><span className="block text-xs text-slate-500">DII Holding</span><strong>Unavailable</strong></div>
                  </div>
                </div>
              </div>

              <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-4 shadow-[0_18px_70px_rgba(0,0,0,.22)]">
                <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-lg font-black">Top 5 Picks of the Day</h3>
                    <p className="truncate text-xs text-slate-400">Live scanner context stays visible while reviewing {stripExchangeSuffix(activeStock.ticker)}.</p>
                  </div>
                  <button onClick={() => navigate("topPicks")} className="shrink-0 rounded-2xl border border-white/10 px-3 py-2 text-xs font-black text-[#00B7FF]">View All Picks</button>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
                  {topScannerPicks.map((pick, index) => (
                    <button
                      key={`detail-top-${pick.ticker}`}
                      type="button"
                      onClick={() => openStockDetail(pick.ticker)}
                      className={`rounded-2xl border p-3 text-left transition hover:-translate-y-0.5 ${tickersMatch(pick.ticker, activeStock.ticker) ? "border-emerald-400/60 bg-emerald-400/[0.07]" : "border-white/10 bg-[#081322] hover:border-[#00B7FF]/40"}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="grid h-7 w-7 place-items-center rounded-full bg-[#2563EB] text-xs font-black text-white">{index + 1}</span>
                        <strong className={pick.changePercent >= 0 ? "text-emerald-400" : "text-red-400"}>{pick.changePercent >= 0 ? "+" : ""}{pick.changePercent.toFixed(2)}%</strong>
                      </div>
                      <strong className="mt-2 block truncate text-white">{stripExchangeSuffix(pick.ticker)}</strong>
                      <div className="mt-2 h-10">
                        <MiniSparkline stock={stocks.find(item => tickersMatch(item.ticker, pick.ticker)) || activeStock} className="h-10" />
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="text-slate-500">Score</span>
                        <strong className="text-emerald-400">{pick.momentumScore}/100</strong>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(320px,340px)]">
              <div className="hidden">
                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <div className="mb-5 flex items-center gap-4">
                    <div className="grid h-16 w-16 place-items-center rounded-3xl bg-gradient-to-br from-[#F8C15C] to-[#0B63CE] text-xl font-black">{getLogoText(activeStock)}</div>
                    <div>
                      <h2 className="text-xl font-black">{activeStock.name}</h2>
                      <p className="text-sm text-slate-400">{activeStock.ticker} | {activeStock.sector || "General"}</p>
                    </div>
                  </div>
                  <div className="space-y-3 text-sm">
                    <div className="flex justify-between"><span className="text-slate-400">Market Cap</span><strong>{activeStock.marketCap ? `${activeStock.marketCap.toLocaleString("en-IN")} Cr` : "Live data only"}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-400">Risk Level</span><strong className="text-amber-300">{activeScannerStock?.riskLabel || getRisk(activeStock)}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-400">Signal</span><strong className="text-emerald-400">{getSignal(activeDetailScore)}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-400">Tier</span><strong className="text-[#00B7FF]">{activeScannerStock?.qualificationTier || "Unranked"}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-400">Entry Quality</span><strong>{activeScannerStock?.entryQuality || "N/A"}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-400">Contraction</span><strong>{getStrategyMetrics(activeStock).contraction}</strong></div>
                    <div className="flex justify-between"><span className="text-slate-400">Suggested Buy</span><strong className="text-[#00B7FF]">{formatPrice(activeDetailPlan?.entry, activeStock.currency)}</strong></div>
                  </div>
                  <button
                    onClick={() => watchlist.includes(activeStock.ticker) ? onRemoveWatchlist(activeStock.ticker) : onAddWatchlist(activeStock.ticker)}
                    className="mt-5 w-full rounded-2xl border border-[#00B7FF]/30 bg-[#00B7FF]/10 py-3 text-sm font-black text-[#00B7FF]"
                  >
                    {watchlist.includes(activeStock.ticker) ? "Remove Watchlist" : "Add to Watchlist"}
                  </button>
                </div>

                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-black"><Newspaper size={16} className="text-[#00B7FF]" /> News & Sentiment</h3>
                  <div className="space-y-3">
                    {positiveNews.map((headline, index) => (
                      <div key={headline} className="rounded-2xl border border-emerald-400/10 bg-emerald-400/[0.04] p-3">
                        <span className="text-[10px] font-black uppercase text-emerald-400">{index === 0 ? "Positive" : "Neutral"} | Impact {index === 0 ? "High" : "Medium"}</span>
                        <p className="mt-1 text-xs leading-relaxed text-slate-300">{headline}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="min-w-0 space-y-4">
                <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[1fr_330px]">
                  <PriceChart stock={activeStock} />
                  <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                    <h3 className="mb-4 flex items-center gap-2 text-lg font-black"><Bot className="text-[#00B7FF]" /> AI Analysis</h3>
                    <div className="flex items-center gap-4">
                      <div className="grid h-28 w-28 shrink-0 place-items-center rounded-full border-[12px] border-emerald-400 text-center">
                        <strong className="text-3xl">{activeDetailScore}</strong>
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xl font-black text-emerald-400">{getSignal(activeDetailScore)}</h4>
                        <p className="text-sm text-slate-400">Setup Quality {activeConfidenceScore}/100</p>
                        <div className="mt-3 grid grid-cols-5 gap-1">
                          {[0, 1, 2, 3, 4].map(i => <span key={i} className="h-4 rounded bg-emerald-400" />)}
                        </div>
                      </div>
                    </div>
                    <div className="mt-5 border-t border-white/10 pt-4">
                      <p className="mb-3 text-sm font-black text-white">Why this stock?</p>
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 text-sm">
                          <ShieldCheck size={16} className="text-emerald-400" />
                          <span className="text-slate-200">Trigger: {activeTriggerReason}</span>
                        </div>
                        {reasons.map(reason => (
                          <div key={reason.label} className="flex items-center gap-2 text-sm">
                            <ShieldCheck size={16} className={reason.active ? "text-emerald-400" : "text-slate-600"} />
                            <span className={reason.active ? "text-slate-200" : "text-slate-500"}>{reason.label}</span>
                          </div>
                        ))}
                      </div>
                      {(activeScannerStock?.greenSignalScore !== undefined || activeScannerStock?.greenSignalLevel) && (
                        <div className="mt-4 border-t border-white/10 pt-3">
                          <span className="inline-flex rounded-xl border border-emerald-400/20 bg-emerald-400/[0.08] px-2 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                            Technical Setup Grade: {activeScannerStock?.greenSignalLevel || "UNRATED"} · {Math.round(activeScannerStock?.greenSignalScore ?? 0)}/100
                          </span>
                          {(activeScannerStock?.greenSignalReasons?.length ?? 0) > 0 && (
                            <div className="mt-2 flex flex-col gap-1">
                              {activeScannerStock?.greenSignalReasons?.map((reason, index) => {
                                const positive = isPositiveReason(reason);
                                return (
                                  <div
                                    key={`${reason}-${index}`}
                                    style={{
                                      color: positive ? "#00ff88" : "#666666",
                                      fontSize: "12px",
                                      lineHeight: 1.4,
                                      fontWeight: 500,
                                    }}
                                  >
                                    {reason}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                  {[
                    ["Momentum", `${activeStock.rsi.toFixed(1)}`, "RSI"],
                    ["Trend", activeTrendLabel, "EMA alignment"],
                    ["Volume", `${activeStock.volumeRatio.toFixed(2)}x`, "Rel Vol"],
                    ["Volatility", `${activeStock.atrPercent?.toFixed?.(2) || activeScannerStock?.atrPercent?.toFixed?.(2) || "--"}%`, "ATR %"],
                    ["Risk Reward", `${activeDetailPlan?.rr || "--"}`, "ATR plan"]
                  ].map(([label, value, sub]) => (
                    <div key={label} className="rounded-3xl border border-white/10 bg-[#0A1728]/80 p-4">
                      <p className="text-xs text-slate-400">{label}</p>
                      <strong className="mt-1 block text-xl text-white">{value}</strong>
                      <span className="text-xs text-emerald-400">{sub}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="min-w-0 space-y-4 xl:min-w-[320px]">
                <div className="hidden rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <h3 className="mb-4 flex items-center gap-2 text-lg font-black"><Bot className="text-[#00B7FF]" /> FinPulse AI Co-pilot</h3>
                  <div className="flex items-center gap-4">
                    <div className="grid h-28 w-28 place-items-center rounded-full border-[12px] border-emerald-400 text-center">
                      <strong className="text-3xl">{activeDetailScore}</strong>
                    </div>
                    <div>
                      <h4 className="text-xl font-black text-emerald-400">{getSignal(activeDetailScore)}</h4>
                      <p className="text-sm text-slate-400">Setup Quality {activeConfidenceScore}/100 from live scanner inputs</p>
                      <div className="mt-3 flex gap-1">
                        {[0, 1, 2, 3, 4].map(i => <span key={i} className="h-4 w-7 rounded bg-emerald-400" />)}
                      </div>
                    </div>
                  </div>
                  <div className="mt-5 space-y-2">
                    <div className="flex items-center gap-2 text-sm">
                      <ShieldCheck size={16} className="text-emerald-400" />
                      <span className="text-slate-200">Trigger: {activeTriggerReason}</span>
                    </div>
                    {reasons.map(reason => (
                      <div key={reason.label} className="flex items-center gap-2 text-sm">
                        <ShieldCheck size={16} className={reason.active ? "text-emerald-400" : "text-slate-600"} />
                        <span className={reason.active ? "text-slate-200" : "text-slate-500"}>{reason.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <h3 className="mb-4 flex items-center gap-2 text-sm font-black"><Target className="text-[#00B7FF]" /> AI Trade Plan</h3>
                  <div className="space-y-2 text-sm">
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Entry</span><strong className="text-[#00B7FF]">{formatPrice(activeDetailPlan?.entry, activeStock.currency)}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Stop Loss</span><strong className="text-amber-400">{formatPrice(activeDetailPlan?.stopLoss, activeStock.currency)}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Target 1</span><strong className="text-emerald-400">{formatPrice(activeDetailPlan?.target1, activeStock.currency)}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Target 2</span><strong className="text-emerald-400">{formatPrice(activeDetailPlan?.target2, activeStock.currency)}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Risk Reward</span><strong>{activeDetailPlan?.rr || "--"}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">ATR Used</span><strong>{formatPrice(activeDetailPlan?.atr, activeStock.currency)}</strong></div>
                    <div className="trade-plan-row rounded-2xl bg-white/[0.04] px-3 py-2"><span className="text-slate-400">Holding Period</span><strong>{activeDetailPlan?.holdingPeriod || "Swing"}</strong></div>
                  </div>
                  <button onClick={() => setBuyChoice({ symbol: activeStock.ticker, price: activeStock.currentPrice })} className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3 text-sm font-black text-black">
                    <Zap size={16} /> Execute Paper Buy
                  </button>
                </div>
                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <h3 className="flex min-w-0 items-center gap-2 text-sm font-black"><Newspaper size={16} className="shrink-0 text-[#00B7FF]" /> <span className="min-w-0">News & Sentiment</span></h3>
                    <span className="max-w-full break-words text-xs font-black text-emerald-400">Positive {activeStock.sentiment?.score || 78}/100</span>
                  </div>
                  <div className="space-y-3">
                    {(positiveNews.length ? positiveNews : activeStock.sentiment?.headlines || []).slice(0, 2).map((headline, index) => (
                      <div key={`${headline}-${index}`} className="rounded-2xl border border-emerald-400/10 bg-emerald-400/[0.04] p-3">
                        <span className="text-[10px] font-black uppercase text-emerald-400">{index === 0 ? "Positive" : "Neutral"} | Impact {index === 0 ? "High" : "Medium"}</span>
                        <p className="mt-1 text-xs leading-relaxed text-slate-300">{headline}</p>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-black">Watchlist ({watchlist.length})</h3>
                    <button onClick={() => navigate("watchlist")} className="text-xs font-black text-[#00B7FF]">View All</button>
                  </div>
                  <div className="space-y-2 text-xs">
                    {watchlist.slice(0, 5).map(ticker => {
                      const watched = stocks.find(item => tickersMatch(item.ticker, ticker));
                      return (
                        <button key={`detail-watch-${ticker}`} onClick={() => openStockDetail(watched?.ticker || ticker)} className="compact-fit-row w-full min-w-0 rounded-2xl bg-white/[0.04] p-3 text-left hover:bg-white/[0.07]">
                          <span>
                            <strong className="block text-white">{stripExchangeSuffix(watched?.ticker || ticker)}</strong>
                            <span className="block truncate text-slate-500">{watched?.name || "Saved ticker"}</span>
                          </span>
                          <strong className={watched && watched.changePercent >= 0 ? "text-emerald-400" : watched && watched.changePercent < 0 ? "text-red-400" : "text-slate-400"}>
                            {watched ? `${watched.changePercent >= 0 ? "+" : ""}${watched.changePercent.toFixed(2)}%` : "--"}
                          </strong>
                        </button>
                      );
                    })}
                    {watchlist.length === 0 && <p className="rounded-2xl border border-dashed border-white/10 p-3 text-slate-500">No watchlist stocks yet.</p>}
                  </div>
                </div>
              </div>
              </div>
            </section>
          )}
          </>
          )}
        </main>
      </div>

      <nav className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-6 border-t border-white/10 bg-[#06101D]/95 p-2 lg:hidden">
        {[
          { item: "Home", section: "dashboard" as const, icon: Home },
          { item: "Picks", section: "topPicks" as const, icon: Target },
          { item: "Bear", section: "bearSignals" as const, icon: TrendingDown },
          { item: "AI", section: "ai" as const, icon: Bot },
          { item: "Paper", section: "paperTrading" as const, icon: Zap },
          { item: "Portfolio", section: "portfolio" as const, icon: BriefcaseBusiness }
        ].map(({ item, section, icon: Icon }) => (
          <button key={item} onClick={() => navigate(section)} className={`flex flex-col items-center gap-1 rounded-2xl py-2 text-[11px] font-bold ${activeSection === section ? "text-[#00B7FF]" : "text-slate-400"}`}>
            <Icon size={18} />
            {item}
          </button>
        ))}
      </nav>

      <PaperOrderModal
        open={Boolean(paperOrder)}
        symbol={paperOrder?.symbol || ""}
        direction={paperOrder?.direction || "BUY"}
        productType={paperOrder?.productType || "INTRADAY"}
        initialPrice={paperOrder?.price || 0}
        onClose={() => setPaperOrder(null)}
        onPlaced={result => {
          setPaperPortfolioRefresh(value => value + 1);
          if (result.status === "AWAITING") setActiveSection("paperTrading");
          navigate("paperTrading");
        }}
      />

      {buyChoice && (
        <div className="fixed inset-0 z-[121] grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Choose buy type">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#081524] p-5 shadow-[0_30px_100px_rgba(0,0,0,.7)]">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.24em] text-cyan-400">Choose Order Type</p>
                <h2 className="mt-1 text-xl font-black text-white">{stripExchangeSuffix(buyChoice.symbol)} · BUY</h2>
                <p className="mt-1 text-xs text-slate-400">Use delivery for your portfolio holdings, or intraday for 3x paper simulation.</p>
              </div>
              <button onClick={() => setBuyChoice(null)} className="rounded-lg border border-white/10 p-2 text-slate-400 hover:text-white" aria-label="Close"><X size={16} /></button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <button
                onClick={() => {
                  setPaperOrder({ symbol: buyChoice.symbol, direction: "BUY", productType: "DELIVERY", price: buyChoice.price });
                  setBuyChoice(null);
                }}
                className="rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-left transition hover:bg-emerald-400/15"
              >
                <span className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-300">Delivery / Long-term</span>
                <strong className="mt-2 block text-lg text-white">Buy into Portfolio</strong>
                <span className="mt-2 block text-xs leading-5 text-slate-400">Uses your available cash and appears in Live Holdings with average buy price.</span>
              </button>
              <button
                onClick={() => {
                  setPaperOrder({ symbol: buyChoice.symbol, direction: "BUY", productType: "INTRADAY", price: buyChoice.price });
                  setBuyChoice(null);
                }}
                className="rounded-2xl border border-cyan-400/30 bg-cyan-400/10 p-4 text-left transition hover:bg-cyan-400/15"
              >
                <span className="text-[10px] font-black uppercase tracking-[0.18em] text-cyan-300">Intraday Paper</span>
                <strong className="mt-2 block text-lg text-white">3x Same-day Trade</strong>
                <span className="mt-2 block text-xs leading-5 text-slate-400">Uses the paper trading desk with shared cash, target-price orders and 3x intraday margin.</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {portfolioSellOrder && (
        <div className="fixed inset-0 z-[125] grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Sell holding">
          <div className="w-full max-w-md rounded-2xl border border-red-400/20 bg-[#081524] p-5 shadow-[0_30px_100px_rgba(0,0,0,.7)]">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div><p className="text-[10px] font-black uppercase tracking-[0.2em] text-red-300">Sell Holding</p><h3 className="mt-1 text-xl font-black text-white">{stripExchangeSuffix(portfolioSellOrder.ticker)}</h3><p className="text-xs text-slate-400">Owned: {portfolioSellOrder.ownedQuantity} · LTP: {formatPrice(portfolioSellOrder.currentPrice)}</p></div>
              <button onClick={() => setPortfolioSellOrder(null)} className="rounded-lg border border-white/10 p-2 text-slate-400"><X size={16} /></button>
            </div>
            <label className="mt-4 block text-xs font-bold text-slate-300">Quantity to sell
              <input type="number" min={1} max={portfolioSellOrder.ownedQuantity} step={1} value={portfolioSellQuantity} onChange={event => { setPortfolioSellQuantity(event.target.value); setPortfolioSellError(null); }} className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-3 font-mono text-white outline-none focus:border-red-400/50" />
            </label>
            <button onClick={() => setPortfolioSellQuantity(String(portfolioSellOrder.ownedQuantity))} className="mt-2 text-xs font-bold text-red-300">Sell all {portfolioSellOrder.ownedQuantity}</button>
            {portfolioSellError && <p className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-300">{portfolioSellError}</p>}
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button onClick={() => setPortfolioSellOrder(null)} className="rounded-xl border border-white/10 py-3 text-sm font-bold text-slate-300">Cancel</button>
              <button onClick={() => {
                try {
                  const requested = Number(portfolioSellQuantity);
                  const result = calculatePartialSell(portfolioSellOrder.ownedQuantity, requested);
                  console.log({ ownedQuantity: portfolioSellOrder.ownedQuantity, requestedSellQuantity: requested, executedSellQuantity: result.executedSellQuantity, remainingQuantity: result.remainingQuantity });
                  onSellPosition?.(portfolioSellOrder.ticker, result.executedSellQuantity, portfolioSellOrder.currentPrice);
                  setPortfolioSellOrder(null);
                } catch (error) {
                  setPortfolioSellError(error instanceof Error ? error.message : "Invalid sell quantity");
                }
              }} className="rounded-xl bg-red-400 py-3 text-sm font-black text-black">Confirm Sell</button>
            </div>
          </div>
        </div>
      )}

      {plusMenuOpen && (
        <div className="fixed bottom-40 right-5 z-[95] w-[min(360px,calc(100vw-28px))] rounded-[24px] border border-white/10 bg-[#081524]/98 p-3 shadow-[0_24px_90px_rgba(0,0,0,.65)] backdrop-blur-xl lg:bottom-28">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#00B7FF]">Universal Add</p>
              <p className="text-xs text-slate-400">Role-aware quick creation</p>
            </div>
            <button onClick={() => setPlusMenuOpen(false)} className="rounded-lg border border-white/10 p-2 text-slate-400"><X size={15} /></button>
          </div>
          <input value={quickActionSearch} onChange={event => setQuickActionSearch(event.target.value)} placeholder="Search action..." className="my-3 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none" />
          <div className="max-h-80 space-y-1 overflow-y-auto">
            {permittedQuickActions.map(action => (
              <button
                key={action.key}
                onClick={() => {
                  setActiveQuickAction(action);
                  setQuickActionName("");
                  setPlusMenuOpen(false);
                }}
                className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition hover:bg-white/[0.06]"
              >
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#00B7FF]/10 text-[#00B7FF]"><action.Icon size={16} /></span>
                <span className="min-w-0">
                  <strong className="block text-sm text-white">{action.label}</strong>
                  <span className="block truncate text-xs text-slate-400">{action.description}</span>
                </span>
              </button>
            ))}
          </div>
          {permittedQuickActions.length === 0 && <p className="rounded-xl border border-dashed border-white/10 p-4 text-xs text-slate-500">No permitted actions match this search.</p>}
        </div>
      )}

      {activeQuickAction && (
        <div className="fixed inset-0 z-[126] grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Quick add form">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#081524] p-5 shadow-[0_30px_100px_rgba(0,0,0,.7)]">
            <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.22em] text-[#00B7FF]">Quick Form</p>
                <h3 className="mt-1 text-xl font-black text-white">{activeQuickAction.label}</h3>
                <p className="mt-1 text-xs text-slate-400">Admin-controlled mandatory fields placeholder.</p>
              </div>
              <button onClick={() => setActiveQuickAction(null)} className="rounded-lg border border-white/10 p-2 text-slate-400"><X size={16} /></button>
            </div>
            <label className="mt-4 block text-xs font-bold text-slate-300">Name / Symbol / Identifier
              <input value={quickActionName} onChange={event => setQuickActionName(event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-3 text-white outline-none focus:border-[#00B7FF]/50" placeholder="Enter required value..." />
            </label>
            <div className="mt-4 rounded-xl border border-amber-400/20 bg-amber-400/10 p-3 text-xs text-amber-100">Draft save is available for incomplete records. Backend persistence can be connected per module.</div>
            <div className="mt-5 grid grid-cols-3 gap-2">
              <button onClick={() => setActiveQuickAction(null)} className="rounded-xl border border-white/10 py-3 text-xs font-bold text-slate-300">Cancel</button>
              <button onClick={() => { setQuickActionSuccess(`Draft saved for ${activeQuickAction.label}`); setActiveQuickAction(null); }} className="rounded-xl border border-[#00B7FF]/30 py-3 text-xs font-bold text-[#00B7FF]">Save Draft</button>
              <button onClick={() => { setQuickActionSuccess(`${activeQuickAction.label} saved${quickActionName ? `: ${quickActionName}` : ""}`); setActiveQuickAction(null); setQuickActionName(""); }} className="rounded-xl bg-[#00B7FF] py-3 text-xs font-black text-black">Save</button>
            </div>
            <button onClick={() => { setQuickActionSuccess(`${activeQuickAction.label} saved. Add another.`); setQuickActionName(""); }} className="mt-2 w-full rounded-xl border border-emerald-400/30 py-3 text-xs font-bold text-emerald-300">Save & Add Another</button>
          </div>
        </div>
      )}

      {quickActionSuccess && (
        <div className="fixed bottom-28 left-1/2 z-[130] -translate-x-1/2 rounded-2xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm font-bold text-emerald-200 shadow-[0_20px_80px_rgba(0,0,0,.45)]">
          {quickActionSuccess}
          <button onClick={() => setQuickActionSuccess(null)} className="ml-3 text-emerald-50">Dismiss</button>
        </div>
      )}

      <button onClick={() => setPlusMenuOpen(open => !open)} className="fixed bottom-40 right-5 z-50 grid h-14 w-14 place-items-center rounded-full bg-emerald-400 text-black shadow-[0_0_40px_rgba(52,211,153,.35)] lg:bottom-28" title="Universal add">
        <Plus size={24} />
      </button>

      <button onClick={() => setChatOpen(true)} className="fixed bottom-20 right-5 z-50 grid h-16 w-16 place-items-center rounded-full bg-[#00B7FF] text-black shadow-[0_0_40px_rgba(0,183,255,.35)] lg:bottom-6">
        <MessageCircle size={26} />
      </button>

      {chatOpen && (
        <div className="fixed bottom-24 right-5 z-50 w-[min(380px,calc(100vw-32px))] overflow-hidden rounded-[28px] border border-white/10 bg-[#08111f] shadow-[0_30px_120px_rgba(0,0,0,.55)]">
          <div className="flex items-center justify-between border-b border-white/10 p-4">
            <div className="flex items-center gap-2"><Bot className="text-[#00B7FF]" /><strong>FinPulse AI Analyst</strong></div>
            <button onClick={() => setChatOpen(false)}><X size={18} /></button>
          </div>
          <div className="max-h-80 space-y-3 overflow-y-auto p-4 text-sm">
            {chatMessages.map((message, index) => (
              <div
                key={`${message.role}-${index}`}
                className={`rounded-2xl p-3 ${message.role === "assistant" ? "bg-[#00B7FF]/10 text-[#BFEFFF]" : "bg-white/[0.06] text-slate-200"}`}
              >
                {message.text}
              </div>
            ))}
          </div>
          <form onSubmit={handleChatSubmit} className="border-t border-white/10 p-3">
            <div className="mb-3 flex flex-wrap gap-2">
              {chatQuickPrompts.map(prompt => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => submitChatQuestion(prompt)}
                  className="rounded-full border border-[#00B7FF]/20 bg-[#00B7FF]/10 px-3 py-1.5 text-[11px] font-bold text-[#BFEFFF] transition hover:border-[#00B7FF]/50 hover:bg-[#00B7FF]/20"
                >
                  {prompt}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={chatInput}
                onChange={event => setChatInput(event.target.value)}
                className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm outline-none placeholder:text-slate-500"
                placeholder={activeStock ? `Ask about ${activeStock.ticker.replace(".NS", "")}...` : "Ask the AI analyst..."}
              />
              <button className="rounded-2xl bg-[#00B7FF] px-4 text-sm font-black text-black">Ask</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
