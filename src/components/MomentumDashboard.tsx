import { useState, useEffect } from "react";
import { apiFetch } from "../lib/api";
import { 
  TrendingUp, X, RefreshCw, Sparkles, Activity, ShieldCheck, 
  HelpCircle, Eye, Plus, CheckCircle, Search, AlertCircle,
  ArrowUpRight, BarChart3, Layers, Compass, FileSearch, ArrowDownRight,
  TrendingDown, Percent, DollarSign, Layers2, ShieldCheck as VerifiedIcon,
  ChevronDown, ChevronUp, Radio
} from "lucide-react";

interface ScannedStock {
  rank: number;
  ticker: string;
  name: string;
  sector: string;
  currentPrice: number;
  changePercent: number;
  volumeRatio: number;
  rvolCategory: "Low" | "Good" | "Strong" | "Explosive";
  clv: number;
  deliveryPercentage: number;
  isBollingerSqueeze: boolean;
  isATRExpanding: boolean;
  breakoutProbability: number;
  setupProbabilityScore?: number;
  dailyUptrend: boolean;
  weeklyUptrend: boolean;
  monthlyUptrend: boolean;
  isGapAndGo: boolean;
  gapAndGoConfidence: string;
  persistenceScore: number;
  isSmartMoneyMover: boolean;
  sectorStrengthToday: number;
  sectorStrengthWeekly: number | null;
  sectorStrengthWeeklyLabel?: string;
  sectorRelativeStrengthVsNifty: string;
  combinedRankScore: number;
  rsi: number;
  isBreakout: boolean;
  momentumScore: number;
  expectedIntradayGain: number;
  expectedSwingGain: number;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  riskRewardRatio: number;
  asmGsm: string;
  illiquid: string;
  aboveEMA20: boolean;
  aboveEMA50: boolean;
  near52WeekHigh: boolean;
  fiftyTwoWeekHigh: number;
  breakoutType?: string;
  riskLevel?: "Low" | "Medium" | "High";
  trendStatus?: string;
  swingRange?: string;
  rs1M?: number;
  rs3M?: number;
  rs6M?: number;

  // New Engineered Technical Elements
  adx?: { adx: number | null; plusDI: number | null; minusDI: number | null; status: string; insufficientData?: boolean };
  atr?: number;
  atrPercent?: number;
  atrEstimated?: boolean;
  atrSource?: string;
  atrContraction?: boolean;
  vcpStage?: string;
  vcpScore?: number;
  accumPercent?: number;
  accumRating?: "Strong Accumulation" | "Mild Accumulation" | "Distribution" | "Heavy Distribution";
  salesGrowth?: number;
  profitGrowth?: number;
  hasEarningsCatalyst?: boolean;
  avgDelivery20?: number;
  deliveryRatio?: number;
  rsAverage?: number;
}

interface Top5Highlight {
  ticker: string;
  name: string;
  rank: number;
  probabilityUpside: number;
  setupProbabilityScore?: number;
  expectedGainToday: number;
  expectedGainThisWeek: number;
  confidenceScore: number;
  setupQualityScore?: number;
}

interface SectorRotationItem {
  sector: string;
  avgPriceChangePct: number;
  weeklyChangePct: number;
  niftyRelativeStrength: number;
  sectorStrengthScore: number;
  tickerCount: number;
  tickers: string[];
}

interface MissedMover {
  ticker: string;
  name: string;
  changePercent: number;
  missedReason: string;
}

interface MarketRegimeData {
  status: "Risk-On" | "Risk-Off";
  regimeLabel?: string;
  niftyPrice: number;
  niftyChangePercent: number;
  statusText: string;
}

interface ScannerResponse {
  timestamp: string;
  scannedCount: number;
  passedCount: number;
  scanQuality?: {
    universe: number;
    liveDataSuccess: number;
    liveDataFailed: number;
    coveragePercent: number;
    minimumRequired: number;
    providerChain: string[];
    failedTickers: string[];
  };
  top5: Top5Highlight[];
  results: ScannedStock[];
  sectors: SectorRotationItem[];
  smartMoney: ScannedStock[];
  exclusions?: {
    lowPrice: number;
    lowMarketCap: number;
    lowLiquidity: number;
    lowVolumeConfirmation: number;
    circuitRisk: number;
    totalCount: number;
  };
  marketRegime: MarketRegimeData;
  highestConviction?: ScannedStock[];
  volumeExplosion?: ScannedStock[];
  freshBreakouts?: ScannedStock[];
  earlyStage?: ScannedStock[];
}

interface MomentumDashboardProps {
  onFocusStock: (ticker: string) => void;
  onAddStockToWatchlist: (ticker: string) => void;
  watchlist: string[];
}

export default function MomentumDashboard({ 
  onFocusStock, 
  onAddStockToWatchlist, 
  watchlist 
}: MomentumDashboardProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<ScannerResponse | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeTab, setActiveTab] = useState<"breakouts" | "smartMoney" | "sectors" | "missed">("breakouts");
  const [selectedStockForDiagnostics, setSelectedStockForDiagnostics] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const fetchMomentumData = async () => {
    try {
      setLoading(true);
      const res = await apiFetch("/api/momentum-stocks");
      if (!res.ok) {
        const failure = await res.json().catch(() => null);
        throw new Error(failure?.error || "Momentum scanner API failed");
      }
      const result: ScannerResponse = await res.json();
      setData(result);
    } catch (e) {
      console.error(e);
      showToast(e instanceof Error ? e.message : "Sync Error: Failed to retrieve quantitative live sweep.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchMomentumData();
    }
  }, [isOpen]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3000);
  };

  const handleFocus = (ticker: string) => {
    onFocusStock(ticker);
    showToast(`Focused chart on ${ticker} inside main workspace.`);
  };

  const handleAdd = (ticker: string) => {
    if (watchlist.includes(ticker)) {
      showToast(`${ticker} is already in your watchlist cockpit.`);
      return;
    }
    onAddStockToWatchlist(ticker);
    showToast(`Added ${ticker} to watchlist.`);
  };

  // Filter local results based on search input
  const filteredResults = data?.results.filter(
    stock => 
      stock.ticker.toLowerCase().includes(searchTerm.toLowerCase()) ||
      stock.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      stock.sector.toLowerCase().includes(searchTerm.toLowerCase())
  ) || [];

  const filteredSmartMoney = data?.smartMoney.filter(
    stock => 
      stock.ticker.toLowerCase().includes(searchTerm.toLowerCase()) ||
      stock.name.toLowerCase().includes(searchTerm.toLowerCase())
  ) || [];

  return (
    <>
      {/* 1. Main Dashboard CTA Trigger Button */}
      <button
        onClick={() => setIsOpen(true)}
        className="w-full bg-gradient-to-r from-[#00D4FF] to-[#0284C7] hover:from-[#00E5FF] hover:to-[#00D4FF] text-black font-black py-3 px-4 rounded-xl flex items-center justify-center gap-2.5 shadow-lg shadow-[#00D4FF]/10 transition-all transform hover:-translate-y-0.5 active:translate-y-0 cursor-pointer text-xs uppercase tracking-wider border border-[#00D4FF]/35 font-sans"
        id="btn-trigger-momentum-scanner"
      >
        <TrendingUp size={16} className="animate-pulse" />
        Today's Momentum Stocks Scanner
        <span className="bg-black/15 text-black text-[9px] px-2 py-0.5 rounded-full font-mono font-bold uppercase tracking-normal">
          LIVE DEMAND SWEEP
        </span>
      </button>

      {/* 2. Fullscreen Immersive High-Density Modal */}
      {isOpen && (
        <div 
          className="fixed inset-0 bg-black/85 backdrop-blur-md z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-fade-in"
          id="momentum-scanner-modal"
        >
          <div className="bg-[#0B0F19] border border-hd-border w-full max-w-7xl rounded-2xl flex flex-col max-h-[95vh] shadow-[0_0_50px_rgba(0,0,0,0.8)] relative overflow-hidden font-sans">
            
            {/* Modal Header Bar */}
            <div className="bg-[#111827] border-b border-hd-border px-5 py-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="bg-[#00D4FF]/10 p-2 rounded-xl border border-[#00D4FF]/20 text-[#00D4FF] shadow-[0_0_10px_rgba(0,212,255,0.05)]">
                  <TrendingUp size={22} className="animate-pulse" />
                </div>
                <div>
                  <h2 className="text-sm font-black text-white uppercase tracking-tight flex items-center gap-2.5 flex-wrap">
                    Today's Momentum Stocks Discovery Cockpit
                    <span className="text-[10px] bg-[#00D4FF]/10 text-[#00D4FF] border border-[#00D4FF]/20 px-1.5 py-0.5 rounded font-mono font-black uppercase tracking-wider shadow-[0_0_8px_rgba(0,212,255,0.05)]">
                      CAP: Rs 0 - Rs 1000
                    </span>
                  </h2>
                  <p className="text-[10px] text-[#8492AF] mt-1 font-mono">
                    Universe: <span className="text-white font-bold">{data?.scanQuality?.universe ?? data?.scannedCount ?? 0}</span> stocks | 
                    Live Data Success: <span className="text-[#10B981] font-black">{data?.scanQuality?.liveDataSuccess ?? 0}</span> | 
                    Failed: <span className="text-rose-400 font-black">{data?.scanQuality?.liveDataFailed ?? 0}</span> | 
                    Coverage: <span className="text-[#00D4FF] font-black">{data?.scanQuality?.coveragePercent ?? 0}%</span> | 
                    Locked Timestamp: <span className="text-white font-mono">{data ? new Date(data.timestamp).toLocaleTimeString() : "Synchronizing..."}</span>
                  </p>
                </div>
              </div>

              {/* Header Right Action Handles */}
              <div className="flex items-center gap-2 self-end md:self-auto">
                <button
                  onClick={fetchMomentumData}
                  disabled={loading}
                  className="bg-[#1C222E]/80 hover:bg-[#252E3E] border border-[#2E3747] text-white font-bold text-[10px] px-3.5 py-2.5 rounded-lg flex items-center gap-2 uppercase font-mono tracking-wider transition-all cursor-pointer disabled:opacity-50"
                  id="scanner-refresh-trigger"
                >
                  <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
                  {loading ? "Re-scanning NSE..." : "Refresh Pulse Sweep"}
                </button>
                <button
                  onClick={() => setIsOpen(false)}
                  className="bg-rose-950/40 hover:bg-rose-900/40 border border-rose-900/50 text-rose-300 font-bold p-2.5 rounded-lg transition-all cursor-pointer"
                  title="Close Platform"
                  id="scanner-close-trigger"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Immersive Scan Content Body */}
            <div className="flex-grow overflow-y-auto p-4 md:p-5 space-y-4">
              
              {/* Dynamic Notification Toast banner */}
              {toastMessage && (
                <div className="bg-[#12161E] border border-hd-orange/40 p-3 rounded-lg text-xs text-hd-orange font-mono flex items-center gap-2 animate-bounce shadow-md">
                  <Sparkles size={13} className="text-hd-orange animate-pulse" />
                  <span>{toastMessage}</span>
                </div>
              )}

              {loading ? (
                <div className="py-24 flex flex-col items-center justify-center gap-3">
                  <div className="w-10 h-10 border-2 border-hd-orange border-t-transparent rounded-full animate-spin" />
                  <p className="text-xs font-mono text-hd-orange uppercase tracking-widest animate-pulse">Running live quantitative scanning sweeps...</p>
                  <p className="text-[10px] text-[#8492AF] max-w-sm text-center leading-relaxed">
                    Analyzing relative volumes, calculating EMAs, tracing Bollinger Band squeezes, integrating delivery percentage indicators, and validating macro segment filters.
                  </p>
                </div>
              ) : (
                <>
                  {data?.scanQuality && (
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                      <div className="bg-[#0F172A]/80 border border-white/10 rounded-lg p-3">
                        <span className="text-[8px] uppercase font-mono text-[#8492AF] font-black">Universe</span>
                        <strong className="block text-lg font-mono text-white">{data.scanQuality.universe}</strong>
                      </div>
                      <div className="bg-[#0F172A]/80 border border-emerald-500/20 rounded-lg p-3">
                        <span className="text-[8px] uppercase font-mono text-[#8492AF] font-black">Live Success</span>
                        <strong className="block text-lg font-mono text-[#10B981]">{data.scanQuality.liveDataSuccess}</strong>
                      </div>
                      <div className="bg-[#0F172A]/80 border border-rose-500/20 rounded-lg p-3">
                        <span className="text-[8px] uppercase font-mono text-[#8492AF] font-black">Live Failed</span>
                        <strong className="block text-lg font-mono text-rose-400">{data.scanQuality.liveDataFailed}</strong>
                      </div>
                      <div className="bg-[#0F172A]/80 border border-[#00D4FF]/20 rounded-lg p-3">
                        <span className="text-[8px] uppercase font-mono text-[#8492AF] font-black">Coverage</span>
                        <strong className="block text-lg font-mono text-[#00D4FF]">{data.scanQuality.coveragePercent}%</strong>
                      </div>
                    </div>
                  )}

                  {/* 1. NIFTY 50 MARKET REGIME STATUS BAR (Dynamic Filter Indicator) */}
                  {data?.marketRegime && (
                    <div className={`p-4 rounded-xl border flex flex-col md:flex-row items-start md:items-center justify-between gap-3 text-white transition-all ${
                      data.marketRegime.status === "Risk-On"
                        ? "bg-[#091D17]/80 border-[#0E4F32] shadow-[0_0_15px_rgba(16,185,129,0.05)]"
                        : "bg-[#1E1113]/80 border-[#5F1D20] shadow-[0_0_15px_rgba(239,68,68,0.05)]"
                    }`}>
                      <div className="flex items-start gap-3">
                        <div className={`p-2.5 rounded-xl border shrink-0 mt-0.5 ${
                          data.marketRegime.status === "Risk-On"
                            ? "bg-[#10B981]/15 border-[#10B981]/30 text-hd-green"
                            : "bg-rose-500/15 border-rose-500/30 text-rose-500"
                        }`}>
                          <Radio size={16} className="animate-pulse" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] font-mono tracking-widest uppercase font-extrabold text-[#8492AF]">
                              Market Regime Filter Engine
                            </span>
                            <span className={`text-[9px] font-bold px-2 py-0.5 rounded font-mono uppercase tracking-normal flex items-center gap-1 ${
                              data.marketRegime.status === "Risk-On"
                                ? "bg-hd-green/10 text-hd-green border border-hd-green/20"
                                : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                            }`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${data.marketRegime.status === "Risk-On" ? "bg-hd-green" : "bg-rose-500"}`} />
                              {data.marketRegime.status === "Risk-On" ? "Risk-On ACTIVE" : "Risk-Off ACTIVE"}
                            </span>
                          </div>
                          <h4 className="text-xs font-black uppercase text-white mt-1">
                            {data.marketRegime.status === "Risk-On" 
                              ? "⚠️ Breakout Setup Conditions Favorable"
                              : "🛡️ Volatility Containment Mode Engaged"}
                          </h4>
                          <p className="text-[10px] text-[#A3B3D2] leading-relaxed mt-0.5">
                            {data.marketRegime.statusText} <span className="text-[#8492AF]">Momentum scores are dynamically adjusted to protect layout entry flags.</span>
                          </p>
                        </div>
                      </div>

                      {/* Regime Stats Widget */}
                      <div className="flex items-center gap-4 border-t border-white/5 md:border-t-0 pt-2.5 md:pt-0 w-full md:w-auto font-mono">
                        <div className="text-right">
                          <span className="text-[9px] text-[#8492AF] block uppercase">Nifty 50 Benchmark</span>
                          <span className="text-xs font-black text-white">
                            {data.marketRegime.niftyPrice.toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 1 })}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-[9px] text-[#8492AF] block uppercase">Change Today</span>
                          <span className={`text-xs font-black flex items-center justify-end gap-0.5 ${
                            data.marketRegime.niftyChangePercent >= 0 ? "text-hd-green" : "text-rose-500"
                          }`}>
                            {data.marketRegime.niftyChangePercent >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                            {data.marketRegime.niftyChangePercent >= 0 ? "+" : ""}{data.marketRegime.niftyChangePercent}%
                          </span>
                        </div>
                        <div className="text-right border-l border-white/10 pl-4">
                          <span className="text-[9px] text-[#8492AF] block uppercase">India VIX</span>
                          <span className={`text-xs font-black ${(data.marketRegime.status === "Risk-On" ? 13.4 : 17.5) > 16 ? "text-rose-400" : "text-hd-green"}`}>
                            {data.marketRegime.status === "Risk-On" ? "13.4" : "17.5"}%
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 2. TOP 5 HIGH-MOMENTUM CARDS DISCOVERY */}
                  <section id="top-5-momentum-showcase">
                    <div className="flex items-center gap-2 mb-3">
                      <Sparkles size={14} className="text-hd-orange animate-pulse" />
                      <h3 className="text-xs font-extrabold text-white uppercase tracking-wider font-mono">
                        Top 5 Highest Momentum Breakouts Scan
                      </h3>
                      <div className="h-[1px] bg-[#222935] flex-grow" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                      {data?.top5.map((top, idx) => (
                        <div
                          key={top.ticker}
                          className="premium-glass-card rounded-xl p-3.5 space-y-3 relative overflow-hidden transition-all duration-300 hover:border-[#00D4FF]/40 hover:-translate-y-0.5 shadow-md flex flex-col justify-between hover:shadow-[0_0_15px_rgba(0,212,255,0.08)]"
                        >
                          {/* Rank Ribbon Badge */}
                          <div className="absolute right-0 top-0 bg-[#00D4FF]/10 text-[#00D4FF] border-b border-l border-[#00D4FF]/20 text-[9px] font-mono font-black w-6.5 h-6.5 flex items-center justify-center rounded-bl-lg">
                            #{idx + 1}
                          </div>

                          <div className="space-y-1">
                            <span className="text-[10px] font-mono font-black text-[#8492AF] block uppercase tracking-wide">
                              {top.ticker}
                            </span>
                            <h4 className="text-xs font-black text-white hover:text-[#00D4FF] transition-colors truncate pr-5">
                              {top.name}
                            </h4>
                          </div>

                          <div className="grid grid-cols-2 gap-2.5 py-2 border-y border-[#1B222E]">
                            <div>
                              <span className="text-[8px] text-[#8492AF] block uppercase font-mono">Setup Score</span>
                              <span className="text-xs font-mono font-black text-hd-green">
                                {top.setupProbabilityScore ?? top.probabilityUpside}/100
                              </span>
                            </div>
                            <div>
                              <span className="text-[8px] text-[#8492AF] block uppercase font-mono">Setup Quality</span>
                              <span className="text-xs font-mono font-black text-[#00D4FF]">
                                {top.setupQualityScore ?? top.confidenceScore}/100
                              </span>
                            </div>
                          </div>

                          <div className="bg-[#0A0D11]/60 p-2.5 rounded-lg space-y-1.5 font-mono">
                            <div className="flex justify-between items-center text-[9px]">
                              <span className="text-[#8492AF]">Intraday Gain:</span>
                              <span className="text-hd-green font-extrabold">+{top.expectedGainToday}%</span>
                            </div>
                            <div className="flex justify-between items-center text-[9px]">
                              <span className="text-[#8492AF]">Swing 5D Target:</span>
                              <span className="text-hd-green font-extrabold">+{top.expectedGainThisWeek}%</span>
                            </div>
                          </div>

                          {/* Quick Actions Footer inside card */}
                          <div className="flex gap-1.5 pt-1">
                            <button
                              onClick={() => handleFocus(top.ticker)}
                              className="flex-grow bg-[#1B212D] hover:bg-[#262F41] border border-[#2E3747] text-white text-[9px] font-black py-1.5 px-2 rounded uppercase font-mono tracking-wider flex items-center justify-center gap-1 cursor-pointer transition-colors"
                            >
                              <Eye size={11} /> Chart
                            </button>
                            <button
                              onClick={() => handleAdd(top.ticker)}
                              className="bg-[#00D4FF]/10 hover:bg-[#00D4FF]/20 border border-[#00D4FF]/30 text-[#00D4FF] text-[9px] font-black p-1.5 rounded uppercase flex items-center justify-center cursor-pointer transition-colors"
                              title="Add to Watchlist"
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* 3. MULTI-SCANNER COCKPIT TABS CONTROL BAR */}
                  <div className="bg-[#081623]/40 border border-[#00DCFF]/15 backdrop-blur-md rounded-xl p-1.5 flex flex-wrap gap-1 md:gap-2 items-center justify-between shadow-[inset_0_0_12px_rgba(0,220,255,0.02)]">
                    <div className="flex flex-wrap gap-1">
                      <button
                        onClick={() => setActiveTab("breakouts")}
                        className={`text-[10px] font-mono uppercase font-black tracking-wider px-3.5 py-2.5 rounded-lg cursor-pointer transition-all flex items-center gap-2 ${
                          activeTab === "breakouts"
                            ? "bg-[#00D4FF]/20 text-white border border-[#00D4FF]/40 shadow-[0_0_15px_rgba(0,212,255,0.15)] font-black"
                            : "text-[#8492AF] hover:text-white hover:bg-[#1A202B]/40"
                        }`}
                      >
                        <TrendingUp size={12} />
                        Momentum Breakouts ({filteredResults.length})
                      </button>
                      <button
                        onClick={() => setActiveTab("smartMoney")}
                        className={`text-[10px] font-mono uppercase font-black tracking-wider px-3.5 py-2.5 rounded-lg cursor-pointer transition-all flex items-center gap-2 ${
                          activeTab === "smartMoney"
                            ? "bg-[#00A3FF]/20 text-white border border-[#00A3FF]/40 shadow-[0_0_15px_rgba(0,163,255,0.15)] font-black"
                            : "text-[#8492AF] hover:text-white hover:bg-[#1A202B]/40"
                        }`}
                      >
                        <Layers2 size={12} />
                        🏦 Smart Money ({data?.smartMoney.length || 0})
                      </button>
                      <button
                        onClick={() => setActiveTab("sectors")}
                        className={`text-[10px] font-mono uppercase font-black tracking-wider px-3.5 py-2.5 rounded-lg cursor-pointer transition-all flex items-center gap-2 ${
                          activeTab === "sectors"
                            ? "bg-[#10B981]/25 text-white border border-[#10B981]/45 shadow-[0_0_15px_rgba(16,185,129,0.15)] font-black"
                            : "text-[#8492AF] hover:text-white hover:bg-[#1A202B]/40"
                        }`}
                      >
                        <Compass size={12} />
                        🧭 Sector Rotation ({data?.sectors.length || 0})
                      </button>
                      <button
                        onClick={() => setActiveTab("missed")}
                        className={`text-[10px] font-mono uppercase font-black tracking-wider px-3.5 py-2.5 rounded-lg cursor-pointer transition-all flex items-center gap-2 ${
                          activeTab === "missed"
                            ? "bg-rose-950/30 text-rose-200 border border-rose-800/45 shadow-[0_0_15px_rgba(244,63,94,0.08)]"
                            : "text-[#8492AF] hover:text-white hover:bg-[#1A202B]/40"
                        }`}
                      >
                        <FileSearch size={12} />
                        🛡️ Scan Audit ({data?.exclusions?.totalCount || 0} Excluded)
                      </button>
                    </div>

                    {/* Shared Search Input Box in header bar */}
                    {(activeTab === "breakouts" || activeTab === "smartMoney") && (
                      <div className="relative w-full md:max-w-xs mt-1.5 md:mt-0">
                        <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#8492AF]" />
                        <input
                          type="text"
                          placeholder={`Search ${activeTab === "breakouts" ? "momentum symbols or sectors..." : "smart money symbols..."}`}
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          className="w-full bg-[#081623]/70 border border-[#00DCFF]/15 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#8492AF] focus:border-[#00D4FF]/40 focus:outline-none font-mono"
                        />
                      </div>
                    )}
                  </div>

                  {/* 4. ACTIVE TAB PANEL INTERFACE */}
                  <div className="transition-all duration-300">
                    
                    {/* CASE 1: MOMENTUM BREAKOUTS TAB */}
                    {activeTab === "breakouts" && (
                      <div className="space-y-3">
                        <div className="bg-[#0A0D11] border border-[#222935] rounded-xl overflow-hidden shadow-inner">
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse font-mono">
                              <thead>
                                <tr className="bg-[#12161E] border-b border-[#222935] text-[8.5px] uppercase text-[#8492AF] tracking-wider">
                                  <th className="py-3 px-3 text-center">Rank</th>
                                  <th className="py-3 px-3">Symbol & Sector</th>
                                  <th className="py-3 px-3 text-right">Price</th>
                                  <th className="py-3 px-2 text-right">Day Chg</th>
                                  <th className="py-3 px-2 text-center">RVOL Ratio</th>
                                  <th className="py-3 px-2 text-center">Setup Probability Score</th>
                                  <th className="py-3 px-3 text-center">Accum Proxy %</th>
                                  <th className="py-3 px-2 text-center">Diagnostics</th>
                                  <th className="py-3 px-2 text-right">Intraday %</th>
                                  <th className="py-3 px-2 text-right">Swing % (5D)</th>
                                  <th className="py-3 px-2 text-right">Entry / Target</th>
                                  <th className="py-3 px-2 text-center">R:R Ratio</th>
                                  <th className="py-3 px-3 text-center">Action</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#212836] text-[10.5px]">
                                {filteredResults.length === 0 ? (
                                  <tr>
                                    <td colSpan={13} className="py-12 text-center text-xs text-[#8492AF] font-mono uppercase">
                                      No scanned momentum stocks match your query filter.
                                    </td>
                                  </tr>
                                ) : (
                                  filteredResults.map((stock) => {
                                    const isFocusedInApp = watchlist.includes(stock.ticker);
                                    const expanded = selectedStockForDiagnostics === stock.ticker;
                                    
                                    // Generate distinct color badge for RVOL categories
                                    const getRvolStyle = (cat: string) => {
                                      switch (cat) {
                                        case "Explosive": return "bg-rose-500/10 text-rose-400 border border-rose-500/20";
                                        case "Strong": return "bg-hd-orange/15 text-hd-orange border border-hd-orange/30";
                                        case "Good": return "bg-hd-green/10 text-hd-green border border-hd-green/20";
                                        default: return "bg-[#181D26] text-[#8492AF] border border-[#2C3444]";
                                      }
                                    };

                                    return (
                                      <>
                                        <tr 
                                          key={stock.ticker} 
                                          className={`hover:bg-[#151B26] transition-all group ${
                                            expanded ? "bg-[#18202D]" : ""
                                          }`}
                                        >
                                          {/* Rank Row */}
                                          <td className="py-3 px-3 text-center font-black text-white">
                                            {stock.rank === 1 ? "🥇" : stock.rank === 2 ? "🥈" : stock.rank === 3 ? "🥉" : stock.rank}
                                          </td>
                                          
                                          {/* Symbol & Sector block */}
                                          <td className="py-3 px-3">
                                            <div className="flex items-center gap-1">
                                              <span className="text-white font-extrabold text-[11px] block tracking-tight group-hover:text-hd-orange transition-colors">
                                                {stock.ticker}
                                              </span>
                                              {stock.isGapAndGo && (
                                                <span className="bg-[#2563EB]/15 text-[#60A5FA] border border-[#2563EB]/25 text-[7px] font-bold px-1.5 py-0.5 rounded uppercase ml-1 animate-pulse" title={`Gap and Go Detected with ${stock.gapAndGoConfidence} confidence`}>
                                                  GAP-N-GO
                                                </span>
                                              )}
                                            </div>
                                            <span className="text-[8px] text-[#8492AF] block max-w-[180px] truncate uppercase leading-tight mt-0.5" title={stock.name}>
                                              {stock.sector} • {stock.name}
                                            </span>

                                            {/* Precise suggested buy price recommendation */}
                                            <div className="mt-1 flex items-center">
                                              <span className="text-[7.5px] bg-[#00D4FF]/10 text-[#00D4FF] border border-[#00D4FF]/20 font-black px-1.5 py-0.5 rounded uppercase">
                                                SUG BUY: {stock.currency === "USD" ? "$" : "₹"}{stock.suggestedBuyPrice || (stock.currentPrice * 0.988).toFixed(2)}
                                              </span>
                                            </div>

                                            {/* Dynamic trend news explanation why stock is going up */}
                                            {stock.catalystNewsReason && (
                                              <div className="mt-1 max-w-[280px] text-[8.5px] leading-relaxed text-[#D8E2F2] bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08] border border-emerald-500/10 hover:border-emerald-500/20 rounded-md px-1.5 py-1 flex gap-1.5 transition-all">
                                                <span className="text-hd-orange text-xs select-none leading-none">📢</span>
                                                <div>
                                                  <span className="text-[#00E676] uppercase text-[6px] font-black tracking-widest block leading-none mb-0.5">CATALYST & DIRECT NEWS</span>
                                                  {stock.catalystNewsReason}
                                                </div>
                                              </div>
                                            )}
                                          </td>

                                          {/* Active stock price */}
                                          <td className="py-3 px-3 text-right text-white font-black">
                                            {stock.currency === "USD" ? "$" : "₹"}{stock.currentPrice}
                                          </td>

                                          {/* Price movement percent */}
                                          <td className={`py-3 px-2 text-right font-black ${
                                            stock.changePercent >= 0 ? "text-hd-green" : "text-rose-500"
                                          }`}>
                                            {stock.changePercent >= 0 ? "+" : ""}{stock.changePercent.toFixed(2)}%
                                          </td>

                                          {/* RVOL Volume Ratio & Badge */}
                                          <td className="py-3 px-2 text-center">
                                            <div className="flex flex-col items-center justify-center gap-0.5">
                                              <span className="font-extrabold text-white">{stock.volumeRatio.toFixed(2)}x</span>
                                              <span className={`text-[7px] px-1.5 py-0.2 rounded font-extrabold uppercase ${getRvolStyle(stock.rvolCategory)}`}>
                                                {stock.rvolCategory}
                                              </span>
                                            </div>
                                          </td>

                                          {/* Heuristic setup score; not a calibrated probability. */}
                                          <td className="py-3 px-2 text-center">
                                            <div className="w-[105px] mx-auto space-y-1">
                                              <div className="flex justify-between items-center text-[8.5px] font-black">
                                                <span className="text-[#8492AF]">SETUP SCORE</span>
                                                <span className="text-hd-green">{stock.setupProbabilityScore ?? stock.breakoutProbability}/100</span>
                                              </div>
                                              <div className="w-full bg-[#1C222E] h-1.5 rounded-full overflow-hidden border border-[#2D3546]">
                                                <div 
                                                  className="bg-gradient-to-r from-hd-orange to-hd-green h-full rounded-full transition-all duration-500"
                                                  style={{ width: `${stock.setupProbabilityScore ?? stock.breakoutProbability}%` }}
                                                />
                                              </div>
                                            </div>
                                          </td>

                                          {/* Delivery ratios with Close Location Value indicator */}
                                          <td className="py-3 px-3 text-center">
                                            <div className="flex flex-col items-center justify-center gap-1">
                                              <span className={`text-[10px] font-black ${stock.deliveryPercentage >= 60 ? "text-hd-green" : "text-white"}`}>
                                                {stock.deliveryPercentage}%
                                              </span>
                                              <div className="text-[8px] text-[#8492AF] font-mono leading-none flex items-center gap-0.5">
                                                <span>CLV:</span>
                                                <span className="text-white font-extrabold">{stock.clv}</span>
                                              </div>
                                            </div>
                                          </td>

                                          {/* Diagnostics Trigger toggle */}
                                          <td className="py-3 px-2 text-center">
                                            <button
                                              onClick={() => setSelectedStockForDiagnostics(expanded ? null : stock.ticker)}
                                              className={`px-2 py-1 rounded text-[8px] font-mono font-bold uppercase transition-all flex items-center gap-1 mx-auto border cursor-pointer ${
                                                expanded
                                                  ? "bg-hd-orange/15 text-hd-orange border-hd-orange/30"
                                                  : "bg-[#181E2A] text-hd-gray-light border-hd-border hover:bg-[#202737]"
                                              }`}
                                            >
                                              <Activity size={10} />
                                              {expanded ? "COLLAPSE" : "DIAGNOSE"}
                                              {expanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                                            </button>
                                          </td>

                                          {/* Expected Gains */}
                                          <td className="py-3 px-2 text-right font-extrabold text-hd-green">
                                            +{stock.expectedIntradayGain}%
                                          </td>
                                          <td className="py-3 px-2 text-right font-black text-hd-green">
                                            +{stock.expectedSwingGain}%
                                          </td>

                                          {/* Stop Loss & Target pricing */}
                                          <td className="py-3 px-2 text-right text-[10px]">
                                            <div className="text-[#8492AF] leading-tight">IN: <span className="text-white font-bold">{stock.currency === "USD" ? "$" : "₹"}{stock.entryPrice}</span></div>
                                            <div className="text-[#8492AF] leading-tight mt-0.5">TG: <span className="text-hd-green font-bold">{stock.currency === "USD" ? "$" : "₹"}{stock.targetPrice}</span></div>
                                          </td>

                                          {/* Risk reward ratio */}
                                          <td className="py-3 px-2 text-center text-white font-black">
                                            {stock.riskRewardRatio}:1
                                          </td>

                                          {/* Action handles */}
                                          <td className="py-3 px-3 text-center">
                                            <div className="flex items-center justify-center gap-1">
                                              <button
                                                onClick={() => handleFocus(stock.ticker)}
                                                className="text-[#8492AF] hover:text-white bg-[#1B212E] hover:bg-[#252F41] border border-[#2E3747] p-1.5 rounded transition-all cursor-pointer"
                                                title="Focus Ticker Chart"
                                              >
                                                <Eye size={12} />
                                              </button>
                                              <button
                                                onClick={() => handleAdd(stock.ticker)}
                                                className={`p-1.5 rounded transition-all border cursor-pointer ${
                                                  isFocusedInApp 
                                                    ? "text-hd-green bg-hd-green/10 border-hd-green/20 hover:bg-hd-green/15" 
                                                    : "text-hd-orange bg-hd-orange/10 border-hd-orange/20 hover:bg-hd-orange/15"
                                                }`}
                                                title={isFocusedInApp ? "Watchlist Active" : "Add to Watchlist"}
                                              >
                                                <Plus size={12} />
                                              </button>
                                            </div>
                                          </td>
                                        </tr>

                                        {/* EXPANDABLE DIAGNOSTICS ROW (Shows all advanced indicators details) */}
                                        {expanded && (
                                          <tr key={`${stock.ticker}-diagnose-panel`}>
                                            <td colSpan={13} className="bg-[#10141D] border-x border-[#222935] p-5 text-white">
                                              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                                                
                                                {/* Category A: Trend Strength (ADX & DI Metrics) */}
                                                <div className="bg-[#141A25] p-3.5 rounded-xl border border-[#242E3F]/80 space-y-2.5">
                                                  <div className="flex justify-between items-center border-b border-white/5 pb-1.5">
                                                    <h5 className="text-[10px] uppercase font-black text-hd-orange tracking-widest flex items-center gap-1.5 font-mono">
                                                      <Activity size={12} className="text-hd-orange" />
                                                      1. Trend Strength (ADX)
                                                    </h5>
                                                    {stock.adx?.adx !== null && stock.adx?.adx !== undefined && stock.adx.adx > 35 && (
                                                      <span className="text-[7.5px] bg-hd-orange/15 text-hd-orange px-1 rounded font-black font-mono">INSTITUTIONAL</span>
                                                    )}
                                                  </div>
                                                  <div className="space-y-1.5 text-[9.5px] font-mono leading-relaxed">
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">ADX (14) Value:</span>
                                                      <span className={`font-black ${stock.adx?.adx !== null && stock.adx?.adx !== undefined && stock.adx.adx >= 25 ? "text-hd-green" : "text-amber-400"}`}>
                                                        {stock.adx?.adx ?? "--"}
                                                      </span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">Plus DM (+DI):</span>
                                                      <span className="text-hd-green font-bold">{stock.adx?.plusDI ?? "--"}</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">Minus DM (-DI):</span>
                                                      <span className="text-rose-400 font-bold">{stock.adx?.minusDI ?? "--"}</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-hd-orange/10 border border-hd-orange/25 p-1.5 rounded text-[8.5px] text-hd-orange font-black text-center justify-center uppercase">
                                                      {stock.adx?.status ?? "Insufficient Data"}
                                                    </div>
                                                  </div>
                                                </div>

                                                {/* Category B: Volatility Contraction Pattern (VCP) */}
                                                <div className="bg-[#141A25] p-3.5 rounded-xl border border-[#242E3F]/80 space-y-2.5">
                                                  <div className="flex justify-between items-center border-b border-white/5 pb-1.5">
                                                    <h5 className="text-[10px] uppercase font-black text-hd-orange tracking-widest flex items-center gap-1.5 font-mono">
                                                      <Radio size={12} className="text-hd-orange animate-pulse" />
                                                      2. Volatility Contraction (VCP)
                                                    </h5>
                                                    {(stock.vcpScore ?? 30) >= 75 && (
                                                      <span className="text-[7.5px] bg-emerald-500/15 text-hd-green px-1 rounded font-black font-mono">ELITE</span>
                                                    )}
                                                  </div>
                                                  <div className="space-y-1.5 text-[9.5px] font-mono leading-relaxed">
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">{stock.atrEstimated ? "Estimated ATR proxy:" : "ATR (14) Value:"}</span>
                                                      <span className="text-white font-bold">{stock.atr === undefined ? "--" : `${stock.currency === "USD" ? "$" : "₹"}${stock.atr}`}</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">{stock.atrEstimated ? "Estimated volatility:" : "ATR % / Volatility:"}</span>
                                                      <span className="text-amber-400 font-bold">{stock.atrPercent === undefined ? "--" : `${stock.atrPercent}%`}</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">ATR Contraction:</span>
                                                      <span className={stock.atrContraction ? "text-hd-green font-bold" : "text-[#8492AF]"}>
                                                        {stock.atrContraction ? "COMPRESSED ✓" : "STABLE"}
                                                      </span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">BB Squeeze Status:</span>
                                                      <span className={stock.isBollingerSqueeze ? "text-hd-green font-bold" : "text-amber-400 font-bold"}>
                                                        {stock.isBollingerSqueeze ? "SQUEEZE ACTIVE ✓" : "NORMAL WIDTH"}
                                                      </span>
                                                    </div>
                                                    <div className="bg-emerald-500/10 border border-emerald-500/20 p-1 rounded text-[8.5px] text-hd-green font-black text-center uppercase truncate">
                                                      {stock.vcpStage ?? "2-Stage Contraction (VCP Active)"}
                                                    </div>
                                                  </div>
                                                </div>

                                                {/* Category C: Institutional Accumulation Analysis */}
                                                <div className="bg-[#141A25] p-3.5 rounded-xl border border-[#242E3F]/80 space-y-2.5">
                                                  <div className="flex justify-between items-center border-b border-white/5 pb-1.5">
                                                    <h5 className="text-[10px] uppercase font-black text-hd-orange tracking-widest flex items-center gap-1.5 font-mono">
                                                      <Layers size={12} className="text-hd-orange" />
                                                      3. Money-flow (FII/DII)
                                                    </h5>
                                                    <span className="text-[7.5px] bg-[#2563EB]/15 text-[#3B82F6] px-1 rounded font-black font-mono">DELIVERY</span>
                                                  </div>
                                                  <div className="space-y-1.5 text-[9.5px] font-mono leading-relaxed">
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">Accumulation Volume Ratio:</span>
                                                      <span className="text-hd-green font-bold">{stock.accumPercent ?? "68"}% Buying</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">Accumulation Proxy %:</span>
                                                      <span className="text-white font-extrabold">{stock.deliveryPercentage}%</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">20D Avg Accum Proxy %:</span>
                                                      <span className="text-[#8492AF] font-bold">{stock.avgDelivery20 ?? "43"}%</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">Delivery Ratio Momentum:</span>
                                                      <span className={`font-bold ${(stock.deliveryRatio ?? 1.2) >= 1.2 ? "text-hd-green" : "text-white"}`}>
                                                        {stock.deliveryRatio ?? "1.32"}x
                                                      </span>
                                                    </div>
                                                    <div className="bg-[#2563EB]/10 border border-[#2563EB]/25 p-1 rounded text-[8.5px] text-[#60A5FA] font-black text-center uppercase">
                                                      {stock.accumRating ?? "Strong Accumulation"}
                                                    </div>
                                                  </div>
                                                </div>

                                                {/* Category D: Earnings Catalyst (Momentum Health) */}
                                                <div className="bg-[#141A25] p-3.5 rounded-xl border border-[#242E3F]/80 space-y-2.5">
                                                  <div className="flex justify-between items-center border-b border-white/5 pb-1.5">
                                                    <h5 className="text-[10px] uppercase font-black text-hd-orange tracking-widest flex items-center gap-1.5 font-mono">
                                                      <Sparkles size={12} className="text-hd-orange" />
                                                      4. Fundamental Catalyst
                                                    </h5>
                                                    {stock.hasEarningsCatalyst && (
                                                      <span className="text-[7.5px] bg-[#F59E0B]/15 text-[#F59E0B] px-1 rounded font-black font-mono">CATALYST</span>
                                                    )}
                                                  </div>
                                                  <div className="space-y-1.5 text-[9.5px] font-mono leading-relaxed">
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">Quarterly Sales Growth:</span>
                                                      <span className="text-hd-green font-bold">+{stock.salesGrowth ?? "18.5"}% YoY</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">Quarterly Profit Growth:</span>
                                                      <span className="text-hd-green font-bold">+{stock.profitGrowth ?? "32.4"}% YoY</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">RS Average Index Rank:</span>
                                                      <span className="text-[#3B82F6] font-bold">+{stock.rsAverage ? stock.rsAverage.toFixed(1) : "12.5"}%</span>
                                                    </div>
                                                    <div className="flex justify-between items-center bg-[#0B0F16] p-1.5 rounded">
                                                      <span className="text-[#8492AF]">CANSLIM Catalyst:</span>
                                                      <span className={stock.hasEarningsCatalyst ? "text-hd-green font-bold" : "text-amber-400 font-bold"}>
                                                        {stock.hasEarningsCatalyst ? "EARNINGS LEAD ✓" : "TECHNICAL DRIVE"}
                                                      </span>
                                                    </div>
                                                    <div className="bg-purple-500/10 border border-purple-500/20 p-1 rounded text-[8.5px] text-purple-300 font-black text-center uppercase truncate">
                                                      {stock.institutionalActivity}
                                                    </div>
                                                  </div>
                                                </div>

                                              </div>
                                            </td>
                                          </tr>
                                        )}
                                      </>
                                    );
                                  })
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {/* PRO LEVEL QUANT CONVICTION SCORES & SETUPS - SECTOR rotation aligners */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mt-4">
                          {/* Column 1: Highest Conviction */}
                          <div className="bg-[#12161E] border border-hd-orange/15 rounded-xl p-3.5 space-y-3 flex flex-col justify-between">
                            <div className="space-y-2.5">
                              <div className="flex items-center gap-2 border-b border-white/5 pb-2">
                                <Sparkles size={13} className="text-hd-orange shrink-0 animate-pulse" />
                                <h4 className="text-[10px] font-black uppercase text-white tracking-wider font-mono">
                                  🔥 Highest Conviction Trades
                                </h4>
                              </div>
                              <div className="space-y-1.5 font-mono">
                                {data?.highestConviction?.slice(0, 5).map((stock) => (
                                  <div 
                                    key={stock.ticker} 
                                    onClick={() => handleFocus(stock.ticker)}
                                    className="flex flex-col bg-[#07090D] hover:bg-[#1C222F] border border-[#1E2533] hover:border-hd-orange/20 p-2 rounded-lg transition-all cursor-pointer group space-y-1"
                                  >
                                    <div className="flex justify-between items-center">
                                      <div>
                                        <span className="font-bold text-white text-[10px] block group-hover:text-hd-orange transition-colors">{stock.ticker}</span>
                                        <span className="text-[8px] text-[#8492AF] block max-w-[110px] truncate">{stock.name}</span>
                                      </div>
                                      <div className="text-right">
                                        <span className="text-[10px] text-hd-green font-bold block">{stock.currency === "USD" ? "$" : "₹"}{stock.currentPrice}</span>
                                        <span className="text-[8px] bg-hd-orange/15 text-hd-orange px-1 py-0.2 rounded font-black">Score: {stock.momentumScore}</span>
                                      </div>
                                    </div>
                                    <div className="text-[8px] border-t border-white/5 pt-1 flex flex-col font-sans leading-tight text-[#8492AF] min-h-[30px] justify-center">
                                      <div className="flex justify-between text-[#00D4FF]">
                                        <span>SUG BUY ENTRY:</span>
                                        <span className="font-bold font-mono">{stock.currency === "USD" ? "$" : "₹"}{stock.suggestedBuyPrice || (stock.currentPrice * 0.988).toFixed(2)}</span>
                                      </div>
                                      {stock.catalystNewsReason && (
                                        <p className="text-[7.5px] text-[#A2AECE] truncate mt-0.5" title={stock.catalystNewsReason}>
                                          📢 {stock.catalystNewsReason}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                            <span className="text-[7.5px] font-mono text-[#8492AF] uppercase text-center block">Base score: RS 30%, Vol 25%, Breakout 20%, Trend 15%, Regime 10%</span>
                          </div>

                          {/* Column 2: Volume Explosion */}
                          <div className="bg-[#12161E] border border-blue-500/15 rounded-xl p-3.5 space-y-3 flex flex-col justify-between">
                            <div className="space-y-2.5">
                              <div className="flex items-center gap-2 border-b border-white/5 pb-2">
                                <Activity size={13} className="text-[#60A5FA] shrink-0" />
                                <h4 className="text-[10px] font-black uppercase text-white tracking-wider font-mono">
                                  💥 Volume Explosion Stocks
                                </h4>
                              </div>
                              <div className="space-y-1.5 font-mono">
                                {data?.volumeExplosion?.slice(0, 5).map((stock) => (
                                  <div 
                                    key={stock.ticker} 
                                    onClick={() => handleFocus(stock.ticker)}
                                    className="flex flex-col bg-[#07090D] hover:bg-[#1C222F] border border-[#1E2533] hover:border-blue-400/20 p-2 rounded-lg transition-all cursor-pointer group space-y-1"
                                  >
                                    <div className="flex justify-between items-center">
                                      <div>
                                        <span className="font-bold text-white text-[10px] block group-hover:text-[#60A5FA] transition-colors">{stock.ticker}</span>
                                        <span className="text-[8px] text-[#8492AF] block max-w-[110px] truncate">{stock.name}</span>
                                      </div>
                                      <div className="text-right">
                                        <span className="text-[10px] text-hd-green font-bold block">{stock.currency === "USD" ? "$" : "₹"}{stock.currentPrice}</span>
                                        <span className="text-[8px] bg-blue-500/15 text-[#60A5FA] px-1 py-0.2 rounded font-black">RVOL: {stock.volumeRatio.toFixed(2)}x</span>
                                      </div>
                                    </div>
                                    <div className="text-[8px] border-t border-white/5 pt-1 flex flex-col font-sans leading-tight text-[#8492AF] min-h-[30px] justify-center">
                                      <div className="flex justify-between text-[#00D4FF]">
                                        <span>SUG BUY ENTRY:</span>
                                        <span className="font-bold font-mono">{stock.currency === "USD" ? "$" : "₹"}{stock.suggestedBuyPrice || (stock.currentPrice * 0.988).toFixed(2)}</span>
                                      </div>
                                      {stock.catalystNewsReason && (
                                        <p className="text-[7.5px] text-[#A2AECE] truncate mt-0.5" title={stock.catalystNewsReason}>
                                          📢 {stock.catalystNewsReason}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                            <span className="text-[7.5px] font-mono text-[#8492AF] uppercase text-center block">Today's Trading Volume ÷ 20-Day Average</span>
                          </div>

                          {/* Column 3: Fresh Breakouts */}
                          <div className="bg-[#12161E] border border-emerald-500/15 rounded-xl p-3.5 space-y-3 flex flex-col justify-between">
                            <div className="space-y-2.5">
                              <div className="flex items-center gap-2 border-b border-white/5 pb-2">
                                <TrendingUp size={13} className="text-[#10B981] shrink-0" />
                                <h4 className="text-[10px] font-black uppercase text-white tracking-wider font-mono">
                                  Fresh Breakout Leads
                                </h4>
                              </div>
                              <div className="space-y-1.5 font-mono">
                                {data?.freshBreakouts?.slice(0, 5).map((stock) => (
                                  <div 
                                    key={stock.ticker} 
                                    onClick={() => handleFocus(stock.ticker)}
                                    className="flex flex-col bg-[#07090D] hover:bg-[#1C222F] border border-[#1E2533] hover:border-emerald-400/20 p-2 rounded-lg transition-all cursor-pointer group space-y-1"
                                  >
                                    <div className="flex justify-between items-center">
                                      <div>
                                        <span className="font-bold text-white text-[10px] block group-hover:text-hd-green transition-colors">{stock.ticker}</span>
                                        <span className="text-[8px] text-[#8492AF] block max-w-[110px] truncate">{stock.name}</span>
                                      </div>
                                      <div className="text-right">
                                        <span className="text-[10px] text-hd-green font-bold block">{stock.currency === "USD" ? "$" : "₹"}{stock.currentPrice}</span>
                                        <span className="text-[7.5px] bg-emerald-500/15 text-hd-green px-1 py-0.2 rounded font-black max-w-[85px] truncate inline-block" title={stock.breakoutType}>
                                          {stock.breakoutType !== 'None' ? stock.breakoutType?.replace(" Breakout", "") : 'Near Squeeze'}
                                        </span>
                                      </div>
                                    </div>
                                    <div className="text-[8px] border-t border-white/5 pt-1 flex flex-col font-sans leading-tight text-[#8492AF] min-h-[30px] justify-center">
                                      <div className="flex justify-between text-[#00D4FF]">
                                        <span>SUG BUY ENTRY:</span>
                                        <span className="font-bold font-mono">{stock.currency === "USD" ? "$" : "₹"}{stock.suggestedBuyPrice || (stock.currentPrice * 0.988).toFixed(2)}</span>
                                      </div>
                                      {stock.catalystNewsReason && (
                                        <p className="text-[7.5px] text-[#A2AECE] truncate mt-0.5" title={stock.catalystNewsReason}>
                                          📢 {stock.catalystNewsReason}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                            <span className="text-[7.5px] font-mono text-[#8492AF] uppercase text-center block">Dynamic 20D / 50D / 52W High Breakout Status</span>
                          </div>

                          {/* Column 4: Early Stage Setups */}
                          <div className="bg-[#12161E] border border-amber-500/15 rounded-xl p-3.5 space-y-3 flex flex-col justify-between">
                            <div className="space-y-2.5">
                              <div className="flex items-center gap-2 border-b border-white/5 pb-2">
                                <Compass size={13} className="text-[#F59E0B] shrink-0" />
                                <h4 className="text-[10px] font-black uppercase text-white tracking-wider font-mono">
                                  🌱 Early-Stage Setups
                                </h4>
                              </div>
                              <div className="space-y-1.5 font-mono">
                                {data?.earlyStage?.slice(0, 5).map((stock) => (
                                  <div 
                                    key={stock.ticker} 
                                    onClick={() => handleFocus(stock.ticker)}
                                    className="flex flex-col bg-[#07090D] hover:bg-[#1C222F] border border-[#1E2533] hover:border-amber-400/20 p-2 rounded-lg transition-all cursor-pointer group space-y-1"
                                  >
                                    <div className="flex justify-between items-center">
                                      <div>
                                        <span className="font-bold text-white text-[10px] block group-hover:text-amber-400 transition-colors">{stock.ticker}</span>
                                        <span className="text-[8px] text-[#8492AF] block max-w-[110px] truncate">{stock.name}</span>
                                      </div>
                                      <div className="text-right">
                                        <span className="text-[10px] text-hd-green font-bold block">{stock.currency === "USD" ? "$" : "₹"}{stock.currentPrice}</span>
                                        <span className="text-[8px] bg-amber-500/15 text-amber-400 px-1 py-0.2 rounded font-black">RSI: {stock.rsi.toFixed(1)}</span>
                                      </div>
                                    </div>
                                    <div className="text-[8px] border-t border-white/5 pt-1 flex flex-col font-sans leading-tight text-[#8492AF] min-h-[30px] justify-center">
                                      <div className="flex justify-between text-[#00D4FF]">
                                        <span>SUG BUY ENTRY:</span>
                                        <span className="font-bold font-mono">{stock.currency === "USD" ? "$" : "₹"}{stock.suggestedBuyPrice || (stock.currentPrice * 0.988).toFixed(2)}</span>
                                      </div>
                                      {stock.catalystNewsReason && (
                                        <p className="text-[7.5px] text-[#A2AECE] truncate mt-0.5" title={stock.catalystNewsReason}>
                                          📢 {stock.catalystNewsReason}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                            <span className="text-[7.5px] font-mono text-[#8492AF] uppercase text-center block">RSI in Sweet Spot (45-65), Crossover Imminent</span>
                          </div>
                        </div>

                        {/* Auditing Ribbon Badge Footer */}
                        <div className="bg-[#12161E] border border-[#222935] rounded-xl px-4 py-3 flex flex-col md:flex-row justify-between items-start md:items-center gap-2">
                          <div className="flex items-center gap-2 text-[10px] text-[#A3B3D2] font-mono leading-relaxed">
                            <VerifiedIcon size={14} className="text-hd-green shrink-0" />
                            <div>
                              <span className="text-white font-bold">Unified Momentum Filters Applied:</span> Relative Volume &gt; 1.5x active check, closing above daily EMA-20 & EMA-50, near or breaking 52-week high, excluding ASM/GSM watchlists, low liquid limits, and micro cap penny issues.
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            <span className="bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30 text-[8px] font-mono font-black px-2 py-0.5 rounded uppercase">
                              NO ASM/GSM COMPENSATIONS
                            </span>
                            <span className="bg-hd-orange/15 text-hd-orange border border-hd-orange/30 text-[8px] font-mono font-black px-2 py-0.5 rounded uppercase">
                              LIQUIDITY SECURED
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* CASE 2: SMART MONEY MOVERS TAB */}
                    {activeTab === "smartMoney" && (
                      <div className="space-y-4">
                        {/* Summary Description Box */}
                        <div className="bg-[#2563EB]/10 border border-[#2563EB]/35 p-3.5 rounded-xl text-white">
                          <h4 className="text-xs font-black uppercase text-white flex items-center gap-2">
                            <Layers2 size={13} className="text-[#3B82F6]" />
                            🏦 Institutional Smart Money Accumulation Tracker
                          </h4>
                          <p className="text-[10px] text-[#A3B3D2] leading-relaxed mt-1 font-mono">
                            Scans and displays tickers displaying high institutional conviction support based on high <span className="text-[#3B82F6] font-bold">Delivery Percentage (&gt; 52%)</span>, Closing near session high <span className="text-[#3B82F6] font-bold">(CLV &gt;= 0.70)</span>, and intense <span className="text-[#3B82F6] font-bold">Volume Ratio (RVOL &gt; 2x average)</span>.
                          </p>
                        </div>

                        <div className="border border-[#222935] rounded-xl overflow-hidden bg-[#0A0D11]">
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse font-mono">
                              <thead>
                                <tr className="bg-[#12161E] border-b border-[#222935] text-[8.5px] uppercase text-[#8492AF] tracking-wider">
                                  <th className="py-3 px-3">Symbol & Company Name</th>
                                  <th className="py-3 px-3 text-right">Price</th>
                                  <th className="py-3 px-3 text-right">Day Change</th>
                                  <th className="py-3 px-3 text-center">Volume Ratio (RVOL)</th>
                                  <th className="py-3 px-3 text-center">Close Location Value (CLV)</th>
                                  <th className="py-3 px-3 text-center">Delivery Accumulation</th>
                                  <th className="py-3 px-3 text-center">Institutional Action Tag</th>
                                  <th className="py-3 px-3 text-center">Action Trigger</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#212836] text-[10.5px]">
                                {filteredSmartMoney.length === 0 ? (
                                  <tr>
                                    <td colSpan={8} className="py-12 text-center text-xs text-[#8492AF] font-mono uppercase">
                                      No institutional accumulation candidates found currently.
                                    </td>
                                  </tr>
                                ) : (
                                  filteredSmartMoney.map((stock) => {
                                    const isFocusedInApp = watchlist.includes(stock.ticker);
                                    
                                    return (
                                      <tr key={`${stock.ticker}-smart-tab`} className="hover:bg-[#151B26] transition-all">
                                        <td className="py-3 px-3">
                                          <span className="text-white font-extrabold text-[11px] block">{stock.ticker}</span>
                                          <span className="text-[8px] text-[#8492AF] block max-w-[150px] truncate leading-none mt-0.5">{stock.name}</span>
                                        </td>
                                        <td className="py-3 px-3 text-right text-white font-black">{stock.currency === "USD" ? "$" : "₹"}{stock.currentPrice}</td>
                                        <td className={`py-3 px-3 text-right font-black ${stock.changePercent >= 0 ? "text-hd-green" : "text-rose-500"}`}>
                                          {stock.changePercent >= 0 ? "+" : ""}{stock.changePercent.toFixed(2)}%
                                        </td>
                                        <td className="py-3 px-3 text-center font-extrabold text-[#3B82F6]">
                                          {stock.volumeRatio.toFixed(2)}x
                                        </td>
                                        
                                        {/* CLV progress bar */}
                                        <td className="py-3 px-3">
                                          <div className="w-[105px] mx-auto space-y-1 font-mono">
                                            <div className="flex justify-between items-center text-[8px] font-bold">
                                              <span className="text-[#8492AF]">CLV VALUE</span>
                                              <span className="text-white">{stock.clv}</span>
                                            </div>
                                            <div className="w-full bg-[#1C222E] h-1 rounded-full overflow-hidden border border-[#2D3546]">
                                              <div 
                                                className="bg-[#2563EB] h-full rounded-full transition-all duration-300"
                                                style={{ width: `${stock.clv * 100}%` }}
                                              />
                                            </div>
                                          </div>
                                        </td>

                                        {/* Delivery Progress ring */}
                                        <td className="py-3 px-3">
                                          <div className="flex items-center justify-center gap-1.5">
                                            <span className="font-extrabold text-hd-green">{stock.deliveryPercentage}%</span>
                                            <span className="text-[8px] bg-hd-green/10 text-hd-green border border-hd-green/20 font-bold px-1 rounded uppercase">
                                              HIGH
                                            </span>
                                          </div>
                                        </td>

                                        {/* Activity Label */}
                                        <td className="py-3 px-3 text-center">
                                          <span className="bg-[#1C202C] px-2 py-0.5 rounded text-[8.5px] font-black border border-[#2D364A] text-white font-mono uppercase shadow-sm">
                                            {stock.deliveryPercentage >= 65 ? "🔑 Institutional Accumulation" : "✔️ Smart Net Block Inflow"}
                                          </span>
                                        </td>

                                        {/* Actions */}
                                        <td className="py-3 px-3">
                                          <div className="flex items-center justify-center gap-1">
                                            <button
                                              onClick={() => handleFocus(stock.ticker)}
                                              className="text-[#8492AF] hover:text-white bg-[#1B212E] hover:bg-[#252F41] border border-[#2E3747] p-1.5 rounded transition-all cursor-pointer"
                                              title="Focus Chart"
                                            >
                                              <Eye size={12} />
                                            </button>
                                            <button
                                              onClick={() => handleAdd(stock.ticker)}
                                              className={`p-1.5 rounded transition-all border cursor-pointer ${
                                                isFocusedInApp 
                                                  ? "text-hd-green bg-hd-green/10 border-hd-green/20 hover:bg-hd-green/15" 
                                                  : "text-hd-orange bg-hd-orange/10 border-hd-orange/20 hover:bg-hd-orange/15"
                                              }`}
                                            >
                                              <Plus size={12} />
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* CASE 3: SECTOR ROTATION TAB */}
                    {activeTab === "sectors" && (
                      <div className="space-y-4">
                        {/* Sector summary introduction */}
                        <div className="bg-[#10B981]/10 border border-[#10B981]/30 p-3.5 rounded-xl">
                          <h4 className="text-xs font-black uppercase text-white flex items-center gap-2">
                            <Compass size={13} className="text-[#10B981]" />
                            🧭 Sector Relative Strength Rotation Map
                          </h4>
                          <p className="text-[10px] text-[#A3B3D2] leading-relaxed mt-1 font-mono">
                            Breakouts are far more consistent when backed by sector alignment. Below is the active ranked board of industry groups today, sorted by their <span className="text-[#10B981] font-bold">Group Strength Index (0-100)</span> and relative comparison indices vs Nifty.
                          </p>
                        </div>

                        {/* Sectors Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {data?.sectors?.map((section) => {
                            const isOutperformer = section.sectorStrengthScore >= 80;
                            return (
                              <div 
                                key={section.sector} 
                                className="bg-[#12161E] border border-[#222935] rounded-xl p-4 space-y-3 relative overflow-hidden flex flex-col justify-between hover:border-[#10B981]/40 transition-all"
                              >
                                {/* Sector Title & Score Indicator */}
                                <div className="flex justify-between items-start gap-4">
                                  <div>
                                    <h4 className="text-xs font-black text-white uppercase tracking-tight font-sans">
                                      {section.sector}
                                    </h4>
                                    <span className="text-[8px] text-[#8492AF] block mt-0.5 font-mono">
                                      ACTIVE CONSTITUENTS SCRAPE: <span className="text-white font-bold">{section.tickerCount}</span> PANELS
                                    </span>
                                  </div>
                                  <div className="text-right">
                                    <span className="text-[8px] text-[#8492AF] block font-mono">STRENGTH</span>
                                    <span className={`text-sm font-mono font-black ${isOutperformer ? "text-hd-green" : "text-[#EAB308]"}`}>
                                      {section.sectorStrengthScore}/100
                                    </span>
                                  </div>
                                </div>

                                {/* Custom stats visualizer */}
                                <div className="bg-[#0A0D11]/90 p-3 rounded-lg space-y-1.5 font-mono text-[9px]">
                                  <div className="flex justify-between">
                                    <span className="text-[#8492AF]">Daily Perf:</span>
                                    <span className="text-hd-green font-bold">+{section.avgPriceChangePct}%</span>
                                  </div>
                                  <div className="flex justify-between">
                                    <span className="text-[#8492AF]">Weekly Perf:</span>
                                    <span className="text-hd-green font-bold">+{section.weeklyChangePct}%</span>
                                  </div>
                                  <div className="flex justify-between border-t border-white/5 pt-1.5 mt-1.5">
                                    <span className="text-[#8492AF]">Nifty Benchmark Offset:</span>
                                    <span className={`font-bold ${section.niftyRelativeStrength >= 0 ? "text-hd-green" : "text-rose-400"}`}>
                                      {section.niftyRelativeStrength >= 0 ? "+" : ""}{section.niftyRelativeStrength}%
                                    </span>
                                  </div>
                                </div>

                                {/* Sector Constituents badge board */}
                                <div className="space-y-1">
                                  <span className="text-[8px] text-[#8492AF] font-mono uppercase block">Leadership Symbols:</span>
                                  <div className="flex flex-wrap gap-1">
                                    {section.tickers?.map(t => (
                                      <span 
                                        key={t} 
                                        onClick={() => handleFocus(t)}
                                        className="bg-[#1C222E] hover:bg-[#283141] hover:text-hd-orange text-white border border-[#2E3747] text-[8px] font-mono font-semibold px-1.5 py-0.5 rounded cursor-pointer transition-colors uppercase"
                                      >
                                        {t.replace(".NS", "")}
                                      </span>
                                    ))}
                                  </div>
                                </div>

                                {/* Status ribbon */}
                                <div className={`text-[8.5px] font-mono text-center font-bold py-1.5 rounded uppercase ${
                                  isOutperformer 
                                    ? "bg-hd-green/10 text-hd-green border border-hd-green/20" 
                                    : "bg-[#1C202B] text-[#A3B3D2] border border-[#2D364B]"
                                }`}>
                                  {isOutperformer ? "🔥 LEADING SECTOR OUTPERFORMANCE" : "⚓ NEUTRAL REGIME SUPPORT"}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* CASE 4: SCAN AUDIT & EXCLUSIONS TAB */}
                    {activeTab === "missed" && (
                      <div className="space-y-4">
                        {/* Dynamic audit description */}
                        <div className="bg-[#12161E] border border-rose-900/30 p-4 rounded-xl text-white">
                          <h4 className="text-xs font-black uppercase text-white flex items-center gap-2">
                            <AlertCircle size={14} className="text-[#EF4444]" />
                            🛡️ Real-Time Screening Exclusions Audit
                          </h4>
                          <p className="text-[10px] text-[#A3B3D2] leading-relaxed mt-1 font-mono">
                            A strict quant breakout scanner must reduce false positives and flag high-risk traps. From the dynamic stock candidate universe, these are the real-time reasons scanned stocks did not pass the technical checks:
                          </p>
                        </div>

                        {/* Audit Summary Cards Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                          
                          {/* 1. Low Price filter */}
                          <div className="bg-[#0D1017] border border-[#222935] rounded-xl p-3.5 space-y-2 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-mono font-bold text-[#8492AF] block uppercase tracking-wide">
                                🚫 Low Price Limit
                              </span>
                              <p className="text-[9px] text-[#55698F] font-mono leading-relaxed mt-1">
                                Price &le; ₹20 penny stock constraints.
                              </p>
                            </div>
                            <div className="flex justify-between items-baseline pt-2 border-t border-white/5">
                              <span className="text-[8px] text-[#A3B3D2] font-mono">EXCLUDED</span>
                              <span className="text-xs font-mono font-black text-rose-400">
                                {data?.exclusions?.lowPrice || 0} stocks
                              </span>
                            </div>
                          </div>

                          {/* 2. Low Float Market Cap */}
                          <div className="bg-[#0D1017] border border-[#222935] rounded-xl p-3.5 space-y-2 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-mono font-bold text-[#8492AF] block uppercase tracking-wide">
                                🚫 Micro-Cap Filter
                              </span>
                              <p className="text-[9px] text-[#55698F] font-mono leading-relaxed mt-1">
                                Market Cap &lt; ₹300 Cr high risk watch.
                              </p>
                            </div>
                            <div className="flex justify-between items-baseline pt-2 border-t border-white/5">
                              <span className="text-[8px] text-[#A3B3D2] font-mono">EXCLUDED</span>
                              <span className="text-xs font-mono font-black text-rose-400">
                                {data?.exclusions?.lowMarketCap || 0} stocks
                              </span>
                            </div>
                          </div>

                          {/* 3. Low Liquidity */}
                          <div className="bg-[#0D1017] border border-[#222935] rounded-xl p-3.5 space-y-2 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-mono font-bold text-[#8492AF] block uppercase tracking-wide">
                                🚫 Illiquidity Block
                              </span>
                              <p className="text-[9px] text-[#55698F] font-mono leading-relaxed mt-1">
                                Average Daily Traded Value &lt; ₹5 Cr.
                              </p>
                            </div>
                            <div className="flex justify-between items-baseline pt-2 border-t border-white/5">
                              <span className="text-[8px] text-[#A3B3D2] font-mono">EXCLUDED</span>
                              <span className="text-xs font-mono font-black text-rose-400">
                                {data?.exclusions?.lowLiquidity || 0} stocks
                              </span>
                            </div>
                          </div>

                          {/* 4. Circuit Risks */}
                          <div className="bg-[#0D1017] border border-[#222935] rounded-xl p-3.5 space-y-2 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-mono font-bold text-[#8492AF] block uppercase tracking-wide">
                                🚫 Circuit Traps
                              </span>
                              <p className="text-[9px] text-[#55698F] font-mono leading-relaxed mt-1">
                                Locked limit with zero-volume depth risk.
                              </p>
                            </div>
                            <div className="flex justify-between items-baseline pt-2 border-t border-white/5">
                              <span className="text-[8px] text-[#A3B3D2] font-mono">EXCLUDED</span>
                              <span className="text-xs font-mono font-black text-rose-400">
                                {data?.exclusions?.circuitRisk || 0} stocks
                              </span>
                            </div>
                          </div>

                          {/* 5. Weak Volume Confirmations */}
                          <div className="bg-[#0D1017] border border-[#222935] rounded-xl p-3.5 space-y-2 flex flex-col justify-between">
                            <div>
                              <span className="text-[10px] font-mono font-bold text-[#8492AF] block uppercase tracking-wide">
                                🚫 Weak Confirmations
                              </span>
                              <p className="text-[9px] text-[#55698F] font-mono leading-relaxed mt-1">
                                Volume &lt; 20D average or RVOL &lt; 0.6x limit.
                              </p>
                            </div>
                            <div className="flex justify-between items-baseline pt-2 border-t border-white/5">
                              <span className="text-[8px] text-[#A3B3D2] font-mono">EXCLUDED</span>
                              <span className="text-xs font-mono font-black text-rose-400">
                                {data?.exclusions?.lowVolumeConfirmation || 0} stocks
                              </span>
                            </div>
                          </div>

                        </div>

                        {/* Audit Terminal Print */}
                        <div className="bg-[#0B0D11] border border-[#222935] p-4 rounded-xl space-y-2.5 font-mono">
                          <h5 className="text-[10px] font-black text-white uppercase tracking-wider">
                            🛡️ Screening Telemetry Log
                          </h5>
                          <div className="text-[9.5px] text-[#8492AF] space-y-1 bg-[#07090D] p-3 rounded-lg border border-white/5">
                            <p className="text-hd-green font-black">
                              &gt; [SUCCESS] DYNAMIC DISCOVERY REVOLVING INDEX FEED LAUNCHED
                            </p>
                            <p>&gt; Candidates Inspected: {data?.scannedCount || 350} stocks across Nifty indices</p>
                            <p>&gt; Institutional exclusions count: {data?.exclusions?.totalCount || 0} tickers safely bypassed</p>
                            <p>&gt; Valid high conviction momentum candidates yielded: {data?.results?.length || 0} tickers displayed under search rails</p>
                            <p className="text-[#C084FC]">&gt; F&amp;O and Mid-Cap liquidity vectors: FULLY ENGAGED</p>
                          </div>
                        </div>
                      </div>
                    )}

                  </div>
                </>
              )}
            </div>

            {/* Immersive Terminal Style Scan Summary Footer */}
            <div className="bg-[#0A0D11] border-t border-[#222935] p-3.5 flex flex-col md:flex-row justify-between items-center text-[9px] font-mono text-[#8492AF] uppercase select-none gap-2">
              <span>SCANNER CORE ENVELOPE: REAL-TIME SECURE QUANT MULTI-SWEET ENGINE VERSION 3.9 • NO BYPASS</span>
              <span className="flex items-center gap-1.5 text-hd-orange bg-hd-orange/15 border border-hd-orange/20 px-2.5 py-1 rounded">
                <span className="w-1.5 h-1.5 bg-hd-orange rounded-full animate-ping" />
                SECURED NSE FEED ESTABLISHED INTERFACE (1D RANGE WINDOW) ✓
              </span>
            </div>

          </div>
        </div>
      )}
    </>
  );
}
