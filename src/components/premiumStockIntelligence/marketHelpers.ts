import type { StockData } from "../../types";

type ScannerScoreInput = {
  aboveEMA20?: boolean;
  aboveEMA50?: boolean;
  aboveEMA200?: boolean;
  emaStackBullish?: boolean;
  rsAverage?: number;
  rs1M?: number;
  volumeRatio: number;
  riskRewardRatio: number;
  momentumScore: number;
  rsi: number;
  breakoutType?: string;
  near52WeekHigh?: boolean;
  atrPercent?: number;
};

export function formatPrice(value?: number, currency = "INR") {
  if (value === undefined || Number.isNaN(value)) return "--";
  const prefix = currency === "USD" ? "$" : "Rs ";
  return `${prefix}${value.toLocaleString(currency === "USD" ? "en-US" : "en-IN", {
    maximumFractionDigits: 2,
    minimumFractionDigits: value > 100 ? 2 : 0
  })}`;
}

export function getLogoText(stock: { ticker: string }) {
  return stock.ticker.replace(".NS", "").replace(".BO", "").slice(0, 2).toUpperCase();
}

export function stripExchangeSuffix(ticker: string) {
  return ticker.replace(".NS", "").replace(".BO", "").toUpperCase();
}

export function toNseTicker(ticker: string) {
  const cleanTicker = ticker.trim().toUpperCase();
  return /\.(NS|BO)$/i.test(cleanTicker) ? cleanTicker : `${cleanTicker}.NS`;
}

export function tickersMatch(left: string, right: string) {
  return left.toUpperCase() === right.toUpperCase() || stripExchangeSuffix(left) === stripExchangeSuffix(right);
}

export function getAiScore(stock: StockData) {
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

export function getSignal(score: number) {
  if (score >= 86) return "Strong Buy";
  if (score >= 74) return "Buy";
  if (score >= 62) return "Watch";
  return "Hold";
}

export function getRisk(stock: StockData) {
  if (stock.rsi > 72 || stock.volumeRatio < 0.65) return "Elevated";
  if (stock.volumeRatio >= 1.5 && stock.rsi < 68) return "Controlled";
  return "Moderate";
}

export function getWeeklySwingScore(stock: ScannerScoreInput) {
  const trend = [stock.aboveEMA20, stock.aboveEMA50, stock.aboveEMA200, stock.emaStackBullish].filter(Boolean).length * 10;
  const relative = Math.max(0, Math.min(25, 12 + (stock.rsAverage || 0)));
  const volume = Math.max(0, Math.min(20, stock.volumeRatio * 7));
  const riskReward = Math.max(0, Math.min(15, stock.riskRewardRatio * 5));
  const sector = Math.max(0, Math.min(15, (stock.rs1M || 0) + 10));
  return Math.max(0, Math.min(100, Math.round(trend + relative + volume + riskReward + sector)));
}

export function getVolumeSurgePercent(stock: { volumeRatio: number }) {
  return Math.round(Math.max(0, (stock.volumeRatio - 1) * 100));
}

export function getScannerExplanation(stock: ScannerScoreInput) {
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

export function calculateEMA(values: number[], period: number) {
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

export function calculateRSISeries(values: number[], period = 14) {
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
