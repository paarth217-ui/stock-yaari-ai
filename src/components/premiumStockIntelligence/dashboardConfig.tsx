import {
  Activity,
  BarChart3,
  BellRing,
  BriefcaseBusiness,
  Heart,
  Home,
  ListPlus,
  Newspaper,
  PackagePlus,
  Settings,
  Target,
  TrendingDown,
  TrendingUp,
  Zap,
  type LucideIcon
} from "lucide-react";

export const navItems = [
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

export type DashboardSection = typeof navItems[number]["section"] | "stockDetail" | "ai";

export const MAX_MOMENTUM_UNIVERSE = 300;
export const PICKS_API_KEY = "YOUR_KEY_HERE";

export type QuickActionKey =
  | "asset"
  | "watchlist"
  | "alert"
  | "paperOrder"
  | "compare"
  | "portfolio";

export const quickActions: Array<{ key: QuickActionKey; label: string; description: string; Icon: LucideIcon; permitted: boolean }> = [
  { key: "asset", label: "Track Stock", description: "Add symbol to your watch workflow", Icon: TrendingUp, permitted: true },
  { key: "watchlist", label: "Create Watchlist", description: "Group symbols for faster scanning", Icon: ListPlus, permitted: true },
  { key: "alert", label: "Create Alert", description: "Set a price or signal reminder", Icon: BellRing, permitted: true },
  { key: "paperOrder", label: "Paper Order", description: "Open the paper trading workspace", Icon: Zap, permitted: true },
  { key: "compare", label: "Compare Stocks", description: "Ask AI to compare ticker strength", Icon: PackagePlus, permitted: true },
  { key: "portfolio", label: "Open Portfolio", description: "Review cash, holdings and risk", Icon: BriefcaseBusiness, permitted: true }
];

export function buildChatPrompt(
  userQuestion: string,
  stockSymbol: string,
  stockData: any
) {
  return `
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
}

export const chatQuickPrompts = [
  "Should I buy?",
  "What are the risks?",
  "Best entry point?",
  "Price target?",
  "Compare to Nifty"
];
