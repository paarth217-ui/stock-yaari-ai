export interface HistoricalPoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface StockData {
  ticker: string;
  name: string;
  currentPrice: number;
  changePercent: number;
  changeAmount: number;
  open: number;
  high: number;
  low: number;
  close: number;
  previousClose?: number;
  volume: number;
  avgVolume20: number;
  volumeRatio: number;
  rsi: number;
  sma20: number;
  isBreakout: boolean;
  history: HistoricalPoint[];
  sector?: string;
  currency?: string;
  marketCap?: number;
  suggestedBuyPrice?: number;
  catalystNewsReason?: string;
  macd?: { macdLine: number; signalLine: number; histogram: number; status: string };
  bollingerBands?: { upperBand: number; middleBand: number; lowerBand: number; percentB: number };
  stochastic?: { percentK: number; percentD: number; status: string };
  sentiment?: { headlines: string[]; sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE'; score: number };
  atr?: number;
  atrEstimated?: boolean;
  atrSource?: string;
  adx?: { adx: number | null; plusDI: number | null; minusDI: number | null; status: string; insufficientData?: boolean };
  atrPercent?: number;
  atrContraction?: boolean;
}

export interface AIAnalysis {
  ticker: string;
  action: 'BUY' | 'HOLD' | 'AVOID';
  confidence: number;
  reason: string;
  supportLevel?: number;
  resistanceLevel?: number;
}

export interface Holding {
  ticker: string;
  name: string;
  quantity: number;
  averageBuyPrice: number;
  buyDate: string;
}

export interface PaperTransaction {
  id: string;
  type: "BUY" | "SELL" | "DAILY_CREDIT";
  ticker: string;
  name: string;
  quantity: number;
  price: number;
  value: number;
  date: string;
}

export interface AISignalLog {
  id: string;
  ticker: string;
  date: string;
  score: number;
  recommendation: string;
  priceAtSignal: number;
}

export interface EquityCurvePoint {
  date: string;
  value: number;
  description?: string;
}

export interface MarketSummary {
  nifty: { price: number; change: number; changePercent: number };
  sensex: { price: number; change: number; changePercent: number };
  bankNifty?: { price: number; change: number; changePercent: number };
  indiaVix?: { price: number; change: number; changePercent: number };
  copper: { price: number; change: number; changePercent: number };
  timestamp: string;
}
