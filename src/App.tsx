import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { StockData, MarketSummary, AIAnalysis, Holding, PaperTransaction, AISignalLog, EquityCurvePoint } from "./types";
import MarketIndicesHeader from "./components/MarketIndicesHeader";
import TopGainersDiscovery from "./components/TopGainersDiscovery";
import StockDetailsCard from "./components/StockDetailsCard";
import AIAnalystAdvisor from "./components/AIAnalystAdvisor";
import WatchlistManager from "./components/WatchlistManager";
import MomentumDashboard from "./components/MomentumDashboard";
import StockSearchBar from "./components/StockSearchBar";
import PaperTradingCockpit from "./components/PaperTradingCockpit";
import { AlertTriangle, BarChart3, BriefcaseBusiness, X, Zap } from "lucide-react";
import { calculatePartialSell } from "./services/positionMath";
import { useAuth } from "./auth/AuthContext";

const PremiumStockIntelligence = lazy(() => import("./components/PremiumStockIntelligence"));

const INITIAL_WATCHLIST = ["HINDCOPPER.NS", "STLTECH.NS", "ADANIENT.NS", "RELIANCE.NS", "TCS.NS"];
const INITIAL_PAPER_BALANCE = 100000;
const INITIAL_PAPER_HOLDINGS: Holding[] = [
  {
    ticker: "EQUITASBNK.NS",
    name: "EQUITASBNK",
    quantity: 65,
    averageBuyPrice: 75.15,
    buyDate: new Date().toISOString().split("T")[0]
  },
  {
    ticker: "ABCAPITAL.NS",
    name: "ABCAPITAL",
    quantity: 50,
    averageBuyPrice: 387.5,
    buyDate: new Date().toISOString().split("T")[0]
  }
];

export type PendingLimitOrder = {
  id: string;
  ticker: string;
  name: string;
  targetPrice: number;
  quantity: number;
  createdAt: string;
};

type NewsResult = {
  headlines: string[];
  sentimentScore: number;
  sentimentLabel: "POSITIVE" | "NEUTRAL" | "NEGATIVE";
  source: "live" | "fallback";
  fetchedAt: number;
};

const NEWS_CACHE_TTL_MS = 15 * 60 * 1000;

function applySentimentAdjustment(baseConfidence: number, sentimentScore: number): number {
  const adjustment = Math.round(sentimentScore * 1.5);
  return Math.min(10, Math.max(1, baseConfidence + adjustment));
}

function readStoredValue<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) as T : fallback;
  } catch {
    localStorage.removeItem(key);
    return fallback;
  }
}

function LiveNewsPanel({ news, loading, analysis }: { news: NewsResult | null; loading: boolean; analysis: AIAnalysis | null }) {
  const sourceLabel = news?.source === "live" ? "LIVE" : "LOCAL CATALYST";
  const sourceClass = news?.source === "live" ? "border-emerald-400 text-emerald-300" : "border-amber-400 text-amber-300";
  const sentimentClass = !news ? "text-slate-400" : news.sentimentScore > 0.3 ? "text-emerald-300" : news.sentimentScore < -0.3 ? "text-red-300" : "text-amber-300";
  const adjustedConfidence = news && analysis
    ? applySentimentAdjustment(analysis.confidence, news.sentimentScore)
    : null;

  return (
    <section className="rounded-xl border border-[#0d2040] bg-[#030712] p-4 font-mono text-xs text-[#c8d8e8]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0d2040] pb-3">
        <span className="font-black uppercase tracking-[0.22em] text-[#00d4ff]">Live News Feed</span>
        <div className="flex flex-wrap gap-2">
          {news && <span className={`border px-2 py-1 text-[10px] font-black uppercase tracking-widest ${sentimentClass}`}>{news.sentimentLabel}</span>}
          {news && <span className={`border px-2 py-1 text-[10px] font-black uppercase tracking-widest ${sourceClass}`}>{sourceLabel}</span>}
        </div>
      </div>
      <div className="space-y-2 py-3">
        {loading && !news ? (
          <p className="font-black uppercase tracking-[0.2em] text-[#8899aa]">FETCHING NEWS FEED...</p>
        ) : (
          (news?.headlines?.length ? news.headlines : ["No recent catalyst data available."]).map(headline => (
            <p key={headline} className="leading-5 text-[#c8d8e8]">- {headline}</p>
          ))
        )}
      </div>
      <div className="flex flex-wrap justify-between gap-3 border-t border-[#0d2040] pt-3 text-[10px] uppercase tracking-[0.2em]">
        <span className={sentimentClass}>Sentiment score {news ? news.sentimentScore.toFixed(2) : "--"}</span>
        <span className="text-[#00d4ff]">Adjusted confidence {adjustedConfidence ?? "--"}</span>
      </div>
    </section>
  );
}

type SignalAlert = {
  key: string;
  ticker: string;
  type: "BUY SIGNAL" | "VOLUME ALERT" | "NEWS CATALYST";
  color: string;
  stock: StockData;
  news?: NewsResult;
  time: string;
};

function StockSignalBar({
  stocks,
  newsData,
  dismissed,
  onDismiss,
  onSelectTicker
}: {
  stocks: StockData[];
  newsData: Record<string, NewsResult>;
  dismissed: boolean;
  onDismiss: () => void;
  onSelectTicker: (ticker: string) => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const activeKeysRef = useRef<Set<string>>(new Set());

  const alerts = useMemo(() => {
    const now = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    const nextAlerts: SignalAlert[] = [];
    const nextKeys = new Set<string>();

    stocks.forEach(stock => {
      const ticker = stock.ticker;
      const news = newsData[ticker];
      const priceAboveSma20 = Number.isFinite(stock.currentPrice) && Number.isFinite(stock.sma20) && stock.currentPrice > stock.sma20;
      const rsiInBuyZone = Number.isFinite(stock.rsi) && stock.rsi >= 55 && stock.rsi <= 75;
      const highRvol = Number.isFinite(stock.volumeRatio) && stock.volumeRatio > 2.5;
      const sentiment = news?.sentimentScore;

      let type: SignalAlert["type"] | null = null;
      let color = "";

      if (highRvol && rsiInBuyZone && priceAboveSma20 && typeof sentiment === "number" && sentiment > 0.5) {
        type = "BUY SIGNAL";
        color = "#2ecc71";
      } else if (typeof sentiment === "number" && sentiment > 0.6) {
        type = "NEWS CATALYST";
        color = "#00d4ff";
      } else if (highRvol && priceAboveSma20 && (typeof sentiment !== "number" || Math.abs(sentiment) <= 0.3)) {
        type = "VOLUME ALERT";
        color = "#f39c12";
      }

      if (!type) return;
      const key = `${ticker}:${type}`;
      nextKeys.add(key);
      nextAlerts.push({ key, ticker, type, color, stock, news, time: now });
    });

    activeKeysRef.current.forEach(key => {
      if (!nextKeys.has(key)) activeKeysRef.current.delete(key);
    });
    nextKeys.forEach(key => activeKeysRef.current.add(key));

    return nextAlerts;
  }, [stocks, newsData]);

  useEffect(() => {
    if (alerts.length <= 1) {
      setActiveIndex(0);
      return;
    }
    const id = window.setInterval(() => {
      setActiveIndex(index => (index + 1) % alerts.length);
    }, 2000);
    return () => window.clearInterval(id);
  }, [alerts.length]);

  if (dismissed) return null;

  const activeAlert = alerts[activeIndex] || alerts[0];
  const barTop = "top-[74px]";

  if (!activeAlert) {
    return (
      <div className={`fixed left-0 right-0 ${barTop} z-[80] border-y border-[#0d2040] bg-[#030712]/95 px-4 py-2 font-mono text-[11px] uppercase tracking-[0.2em] text-[#1e3a5f] backdrop-blur-md`}>
        <div className="mx-auto flex max-w-[1920px] items-center justify-between gap-3">
          <span>SCANNING {stocks.length} TRACKED STOCKS&nbsp;&nbsp;-&nbsp;&nbsp;NO ACTIVE SIGNALS&nbsp;&nbsp;-&nbsp;&nbsp;{new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
          <button type="button" onClick={onDismiss} className="rounded border border-[#1e3a5f]/40 px-2 py-1 text-[10px] text-[#1e3a5f]">DISMISS</button>
        </div>
      </div>
    );
  }

  const headline = activeAlert.news?.headlines?.[0] || "News feed pending";
  const changeClass = activeAlert.stock.changePercent >= 0 ? "text-emerald-300" : "text-red-300";

  return (
    <div className={`fixed left-0 right-0 ${barTop} z-[80] border-y border-[#0d2040] bg-[#030712]/95 font-mono text-[11px] uppercase tracking-[0.12em] text-[#c8d8e8] shadow-[0_18px_70px_rgba(0,0,0,.35)] backdrop-blur-md`}>
      <div className="flex min-h-[38px] items-center">
        <div className="h-[38px] w-[3px] shrink-0" style={{ backgroundColor: activeAlert.color }} />
        <button
          type="button"
          onClick={() => onSelectTicker(activeAlert.ticker)}
          className="min-w-0 flex-1 overflow-hidden px-4 py-2 text-left"
        >
          <div className="flex min-w-max items-center gap-3 transition-transform duration-500">
            <span style={{ color: activeAlert.color }}>▲ {activeAlert.ticker.replace(/\.(NS|BO)$/i, "")}</span>
            <span className="text-slate-500">|</span>
            <span>RVOL {activeAlert.stock.volumeRatio.toFixed(1)}x</span>
            <span className="text-slate-500">|</span>
            <span>Rs {activeAlert.stock.currentPrice.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
            <span className={changeClass}>{activeAlert.stock.changePercent >= 0 ? "+" : ""}{activeAlert.stock.changePercent.toFixed(2)}%</span>
            <span className="text-slate-500">|</span>
            <span style={{ color: activeAlert.color }}>{activeAlert.type}</span>
            <span className="text-slate-500">|</span>
            <span className="max-w-[42vw] truncate normal-case text-slate-300">{headline}</span>
            <span className="text-slate-500">|</span>
            <span>{activeAlert.time}</span>
          </div>
        </button>
        <button type="button" onClick={onDismiss} className="mr-3 shrink-0 rounded border border-white/10 px-2 py-1 text-[10px] font-black text-slate-400 hover:text-white">
          DISMISS
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const auth = useAuth();
  const [watchlist, setWatchlist] = useState<string[]>(() => {
    return readStoredValue("finpulse_watchlist", INITIAL_WATCHLIST);
  });

  // Paper Trading Core State Setup
  const [paperBalance, setPaperBalance] = useState<number>(() => {
    const saved = localStorage.getItem("finpulse_paper_balance");
    const parsed = saved ? parseFloat(saved) : NaN;
    return Number.isFinite(parsed) && parsed > 5000 ? parsed : INITIAL_PAPER_BALANCE;
  });

  const [paperHoldings, setPaperHoldings] = useState<Holding[]>(() => {
    const saved = readStoredValue("finpulse_paper_holdings", INITIAL_PAPER_HOLDINGS);
    return Array.isArray(saved) && saved.length > 0 ? saved : INITIAL_PAPER_HOLDINGS;
  });

  const [paperTransactions, setPaperTransactions] = useState<PaperTransaction[]>(() => {
    return readStoredValue("finpulse_paper_txs", []);
  });

  const [paperSignals, setPaperSignals] = useState<AISignalLog[]>(() => {
    return readStoredValue("finpulse_paper_signals", []);
  });

  const [paperEquityHistory, setPaperEquityHistory] = useState<EquityCurvePoint[]>(() => {
    return readStoredValue("finpulse_paper_equity", [{
      date: new Date().toISOString().split('T')[0], 
      value: INITIAL_PAPER_BALANCE, 
      description: "Initial Account Balance" 
    }]);
  });

  const [paperLastCreditDate, setPaperLastCreditDate] = useState<string>(() => {
    return localStorage.getItem("finpulse_last_credit_date") || "";
  });

  const [paperTotalCashReceived, setPaperTotalCashReceived] = useState<number>(() => {
    const saved = localStorage.getItem("finpulse_total_cash_received");
    const parsed = saved ? parseFloat(saved) : NaN;
    return Number.isFinite(parsed) && parsed > 5000 ? parsed : INITIAL_PAPER_BALANCE;
  });

  const [activeView, setActiveView] = useState<"MARKETS" | "PORTFOLIO">("MARKETS");
  
  // Trade Modal UI state
  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [tradeModalTicker, setTradeModalTicker] = useState("");
  const [tradeModalPrice, setTradeModalPrice] = useState(0);
  const [tradeMode, setTradeMode] = useState<"QTY" | "AMOUNT">("QTY");
  const [tradeQtyInput, setTradeQtyInput] = useState("1");
  const [tradeAmountInput, setTradeAmountInput] = useState("");
  const [orderType, setOrderType] = useState<"MARKET" | "LIMIT">("MARKET");
  const [limitTargetPrice, setLimitTargetPrice] = useState("");
  const [pendingLimitOrders, setPendingLimitOrders] = useState<PendingLimitOrder[]>(() => {
    return readStoredValue("finpulse_pending_limit_orders", []);
  });

  const [selectedTicker, setSelectedTicker] = useState<string>("HINDCOPPER.NS");
  const selectedTickerRef = useRef(selectedTicker);
  const aiRequestSeqRef = useRef(0);
  const [stocksData, setStocksData] = useState<StockData[]>([]);
  const [marketSummary, setMarketSummary] = useState<MarketSummary | null>(null);
  
  // Storage for completed AI reports to prevent duplicate API hits
  const [analysisReports, setAnalysisReports] = useState<Record<string, AIAnalysis>>({});
  const [newsData, setNewsData] = useState<Record<string, NewsResult>>({});

  const [loadingStocks, setLoadingStocks] = useState(true);
  const [loadingIndices, setLoadingIndices] = useState(true);
  const [loadingAI, setLoadingAI] = useState(false);
  const [loadingNewsTicker, setLoadingNewsTicker] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<string | null>(null);

  useEffect(() => {
    selectedTickerRef.current = selectedTicker;
  }, [selectedTicker]);

  // Sync Paper Trading Core to localStorage
  useEffect(() => {
    localStorage.setItem("finpulse_paper_balance", paperBalance.toString());
  }, [paperBalance]);

  useEffect(() => {
    localStorage.setItem("finpulse_paper_holdings", JSON.stringify(paperHoldings));
  }, [paperHoldings]);

  useEffect(() => {
    localStorage.setItem("finpulse_paper_txs", JSON.stringify(paperTransactions));
  }, [paperTransactions]);

  useEffect(() => {
    localStorage.setItem("finpulse_paper_signals", JSON.stringify(paperSignals));
  }, [paperSignals]);

  useEffect(() => {
    localStorage.setItem("finpulse_paper_equity", JSON.stringify(paperEquityHistory));
  }, [paperEquityHistory]);

  useEffect(() => {
    localStorage.setItem("finpulse_pending_limit_orders", JSON.stringify(pendingLimitOrders));
  }, [pendingLimitOrders]);

  useEffect(() => {
    localStorage.setItem("finpulse_last_credit_date", paperLastCreditDate);
  }, [paperLastCreditDate]);

  useEffect(() => {
    localStorage.setItem("finpulse_total_cash_received", paperTotalCashReceived.toString());
  }, [paperTotalCashReceived]);

  // Sync Watchlist to localStorage
  useEffect(() => {
    localStorage.setItem("finpulse_watchlist", JSON.stringify(watchlist));
  }, [watchlist]);

  // Fetch index indices (Nifty, Sensex, Copper)
  const fetchMarketIndices = async () => {
    try {
      setLoadingIndices(true);
      const res = await fetch("/api/market-status");
      if (!res.ok) throw new Error("Index response not healthy");
      const data = await res.json();
      setMarketSummary(data);
    } catch (err) {
      console.warn("Market index retrieval warning:", err);
    } finally {
      setLoadingIndices(false);
    }
  };

  // Fetch main monitored stock statistics from Express backend
  const fetchStocksStats = async (activeList: string[], isSilent = false): Promise<boolean> => {
    if (activeList.length === 0) {
      setStocksData([]);
      setLoadingStocks(false);
      return true;
    }

    try {
      if (!isSilent) setLoadingStocks(true);
      setErrorStatus(null);
      
      const query = activeList.join(",");
      const res = await fetch(`/api/stocks?tickers=${encodeURIComponent(query)}`);
      if (!res.ok) throw new Error("Stats endpoint failed");
      const data: StockData[] = await res.json();
      setStocksData(prev => {
        const incoming = new Map(data.map(stock => [stock.ticker, stock]));
        const requested = new Set(activeList);
        const retained = prev.filter(stock => requested.has(stock.ticker) && !incoming.has(stock.ticker));
        return [...data, ...retained];
      });
      return true;
    } catch (err) {
      console.error("Error retrieving stock details:", err);
      setErrorStatus("Failed to synchronize live stock feeds. No simulated fallback data will be used.");
      return false;
    } finally {
      setLoadingStocks(false);
    }
  };

  const fetchAnalysis = async (stock: StockData) => {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ticker: stock.ticker,
        currentPrice: stock.currentPrice,
        sma20: stock.sma20,
        volume: stock.volume,
        avgVolume20: stock.avgVolume20,
        rsi: stock.rsi,
        isBreakout: stock.isBreakout,
        changePercent: stock.changePercent,
        sector: stock.sector
      })
    });

    if (!res.ok) throw new Error("Analysis failed");
    return await res.json() as AIAnalysis & { apiUsed: string };
  };

  const getCachedNews = async (ticker: string) => {
    const cached = newsData[ticker];
    if (cached && Date.now() - cached.fetchedAt < NEWS_CACHE_TTL_MS) return cached;

    const res = await fetch(`/api/live-news/${encodeURIComponent(ticker)}`);
    if (!res.ok) throw new Error("News failed");
    return await res.json() as NewsResult;
  };

  const persistAnalysisReport = (ticker: string, stock: StockData, report: AIAnalysis, news?: NewsResult) => {
    const adjustedReport = news
      ? { ...report, confidence: applySentimentAdjustment(report.confidence, news.sentimentScore) }
      : report;

    setAnalysisReports(prev => ({
      ...prev,
      [ticker]: adjustedReport
    }));

    if (adjustedReport.action === "BUY") {
      setPaperSignals(prev => {
        const today = new Date().toISOString().split('T')[0];
        const exists = prev.some(s => s.ticker === ticker && s.date === today);
        if (exists) return prev;
        return [...prev, {
          id: `sig-${Date.now()}`,
          ticker: ticker,
          date: today,
          score: adjustedReport.confidence,
          recommendation: "BUY",
          priceAtSignal: stock.currentPrice
        }];
      });
    }
  };

  const fetchSingleStockStats = async (ticker: string): Promise<boolean> => {
    try {
      setLoadingStocks(true);
      setErrorStatus(null);
      const res = await fetch(`/api/stocks?tickers=${encodeURIComponent(ticker)}`);
      if (!res.ok) throw new Error("Single-stock stats endpoint failed");
      const data: StockData[] = await res.json();
      const stock = data[0];
      if (!stock) throw new Error(`No live stock data returned for ${ticker}`);
      setStocksData(prev => [stock, ...prev.filter(item => item.ticker !== stock.ticker)]);
      return true;
    } catch (err) {
      console.error(`Error retrieving ${ticker} detail:`, err);
      setErrorStatus(`Failed to synchronize live detail for ${ticker}. No simulated fallback data will be used.`);
      return false;
    } finally {
      setLoadingStocks(false);
    }
  };

  // Trigger Senior Quantitative Analyst report and lazy news feed in parallel
  const triggerAIAnalysis = async (ticker: string, stockOverride?: StockData) => {
    const stock = stockOverride || stocksData.find(s => s.ticker === ticker);
    if (!stock) return;
    const requestId = ++aiRequestSeqRef.current;

    setLoadingAI(true);
    setLoadingNewsTicker(ticker);

    const [analysisResult, newsResult] = await Promise.allSettled([
      fetchAnalysis(stock),
      getCachedNews(ticker)
    ]);

    if (requestId !== aiRequestSeqRef.current || selectedTickerRef.current !== ticker) {
      if (requestId === aiRequestSeqRef.current) setLoadingAI(false);
      setLoadingNewsTicker(prev => prev === ticker ? null : prev);
      return;
    }

    const resolvedNews = newsResult.status === "fulfilled" ? newsResult.value : undefined;
    if (resolvedNews) {
      setNewsData(prev => ({
        ...prev,
        [ticker]: resolvedNews
      }));
    }

    if (analysisResult.status === "fulfilled") {
      persistAnalysisReport(ticker, stock, analysisResult.value, resolvedNews);
    } else {
      console.error("Analysis generation failure:", analysisResult.reason);
    }

    if (newsResult.status === "rejected") {
      console.warn("News feed retrieval warning:", newsResult.reason);
    }

    setLoadingAI(false);
    setLoadingNewsTicker(prev => prev === ticker ? null : prev);
  };

  const [searchedTickers, setSearchedTickers] = useState<string[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Helper to compile the flat, unique active list of tickers to sync
  const getQueryTickersList = (currentWatchlist: string[], currentSearched: string[], currentSelected: string, currentHoldings: Holding[]) => {
    const holdingsTickers = (currentHoldings || []).map(h => h.ticker);
    const combined = [...currentWatchlist, ...currentSearched, ...holdingsTickers];
    if (currentSelected && !combined.includes(currentSelected)) {
      combined.push(currentSelected);
    }
    return Array.from(new Set(combined));
  };

  // Initial Boot loader
  useEffect(() => {
    const getLocalTodayString = () => {
      const d = new Date();
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const date = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${date}`;
    };

    const getDatesBetween = (startStr: string, endStr: string): string[] => {
      const dates: string[] = [];
      const start = new Date(startStr + "T00:00:00");
      const end = new Date(endStr + "T00:00:00");
      
      const current = new Date(start);
      current.setDate(current.getDate() + 1);
      
      while (current <= end) {
        dates.push(current.toISOString().split("T")[0]);
        current.setDate(current.getDate() + 1);
      }
      return dates;
    };

    const formatCreditDate = (dateStr: string) => {
      const [year, month, day] = dateStr.split('-');
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const mName = months[parseInt(month, 10) - 1];
      return `${day.padStart(2, '0')}-${mName}-${year}`;
    };

    const todayStr = getLocalTodayString();
    const lastCredit = localStorage.getItem("finpulse_last_credit_date");

    if (!lastCredit) {
      setPaperLastCreditDate(todayStr);
      localStorage.setItem("finpulse_last_credit_date", todayStr);
      if (!localStorage.getItem("finpulse_total_cash_received")) {
        setPaperTotalCashReceived(INITIAL_PAPER_BALANCE);
        localStorage.setItem("finpulse_total_cash_received", String(INITIAL_PAPER_BALANCE));
      }
    } else if (lastCredit !== todayStr) {
      const missedDates = getDatesBetween(lastCredit, todayStr);
      if (missedDates.length > 0) {
        const addedCash = missedDates.length * 5000;
        
        // Generate daily credit transaction records
        const newCreditTxs: PaperTransaction[] = missedDates.map((dayStr, idx) => ({
          id: `tx-credit-${dayStr}-${Date.now()}-${idx}`,
          type: "DAILY_CREDIT",
          ticker: "CASH",
          name: "Daily Paper Allowance",
          quantity: 1,
          price: 5000,
          value: 5000,
          date: `12:00 AM | ${formatCreditDate(dayStr)}`
        }));

        setPaperTransactions(prev => [...prev, ...newCreditTxs]);
        setPaperBalance(prev => prev + addedCash);
        setPaperTotalCashReceived(prev => prev + addedCash);

        // Add each missed day's credit step-by-step to the equity history graph
        setPaperEquityHistory(prev => {
          let updatedHistory = [...prev];
          let currentRunningVal = prev.length > 0 ? prev[prev.length - 1].value : 5000;

          missedDates.forEach((dayStr) => {
            currentRunningVal += 5000;
            updatedHistory.push({
              date: dayStr,
              value: parseFloat(currentRunningVal.toFixed(2)),
              description: `Daily credit allowance of ₹5,000`
            });
          });
          return updatedHistory;
        });

        setPaperLastCreditDate(todayStr);
        localStorage.setItem("finpulse_last_credit_date", todayStr);
      }
    }

    fetchMarketIndices();
    const initList = getQueryTickersList(watchlist, searchedTickers, selectedTicker, paperHoldings);
    fetchStocksStats(initList);
  }, []);

  // Sync quotes if watchlist or searched collection modifications occur
  useEffect(() => {
    const listToFetch = getQueryTickersList(watchlist, searchedTickers, selectedTicker, paperHoldings);
    fetchStocksStats(listToFetch, true);
    
    // Auto fallback current focused ticker if it has been fully removed from both lists
    if (watchlist.length > 0 && !selectedTicker && !watchlist.includes(selectedTicker) && !searchedTickers.includes(selectedTicker)) {
      setSelectedTicker(watchlist[0]);
    }
  }, [watchlist, searchedTickers, paperHoldings]);

  // Master manual refresh controller
  const handleMasterRefresh = async () => {
    fetchMarketIndices();
    const l = getQueryTickersList(watchlist, searchedTickers, selectedTicker, paperHoldings);
    await fetchStocksStats(l, false);
  };

  // Select searched/autocomplete stock helper
  const handleSelectSearchedTicker = async (ticker: string): Promise<boolean> => {
    ticker = /\.(NS|BO)$/i.test(ticker.trim()) ? ticker.trim().toUpperCase() : `${ticker.trim().toUpperCase()}.NS`;
    setSearchError(null);
    if (!searchedTickers.includes(ticker) && !watchlist.includes(ticker)) {
      setSearchedTickers(prev => [...prev, ticker]);
    }
    setSelectedTicker(ticker);

    // Warm-fetch details immediately if not loaded in stocksData yet
    const loaded = stocksData.some(s => s.ticker === ticker);
    if (!loaded) {
      return await fetchSingleStockStats(ticker);
    } else {
      const selectedStock = stocksData.find(s => s.ticker === ticker);
      if (selectedStock) {
        triggerAIAnalysis(ticker, selectedStock);
      }
    }
    return true;
  };

  // Addition of custom ticker format
  const handleAddTicker = (ticker: string) => {
    setSearchedTickers(prev => prev.filter(t => t !== ticker));
    setWatchlist(prev => prev.includes(ticker) ? prev : [...prev, ticker]);
    setSelectedTicker(ticker);
  };

  // Focus stock scanner helper
  const handleFocusStockFromScanner = (ticker: string) => {
    setSearchedTickers(prev => prev.filter(t => t !== ticker));
    setWatchlist(prev => prev.includes(ticker) ? prev : [...prev, ticker]);
    setSelectedTicker(ticker);
  };

  // Click removal of ticker format
  const handleRemoveTicker = (ticker: string) => {
    setWatchlist(prev => prev.filter(t => t !== ticker));
    if (!searchedTickers.includes(ticker)) {
      setSearchedTickers(prev => [...prev, ticker]);
    }
  };

  // Open buy modal
  const handleOpenPaperBuy = (ticker: string, price: number) => {
    setTradeModalTicker(ticker);
    setTradeModalPrice(price);
    setTradeQtyInput("1");
    setTradeAmountInput(price.toFixed(2));
    setTradeMode("QTY");
    setOrderType("MARKET");
    setLimitTargetPrice(price.toFixed(2));
    setTradeModalOpen(true);
  };

  // Buy stock execution
  const executeBuyStock = (ticker: string, quantity: number, price: number) => {
    const cost = quantity * price;
    if (cost > paperBalance) {
      alert("Insufficient virtual cash balance to complete purchase!");
      return;
    }

    const stockObj = stocksData.find(s => s.ticker === ticker);
    const name = stockObj ? stockObj.name : ticker.split(".")[0];

    // Deduct cash balance
    setPaperBalance(prev => prev - cost);

    // Create a new transaction log
    const newTx: PaperTransaction = {
      id: `tx-${Date.now()}`,
      type: "BUY",
      ticker,
      name,
      quantity,
      price,
      value: cost,
      date: new Date().toISOString().split('T')[0]
    };
    setPaperTransactions(prev => [...prev, newTx]);

    // Update Holdings
    setPaperHoldings(prev => {
      const existingIdx = prev.findIndex(h => h.ticker === ticker);
      if (existingIdx !== -1) {
        const existing = prev[existingIdx];
        const newQty = existing.quantity + quantity;
        const newAvg = ((existing.quantity * existing.averageBuyPrice) + (quantity * price)) / newQty;
        const updated = [...prev];
        updated[existingIdx] = {
          ...existing,
          quantity: newQty,
          averageBuyPrice: parseFloat(newAvg.toFixed(4))
        };
        return updated;
      } else {
        return [...prev, {
          ticker,
          name,
          quantity,
          averageBuyPrice: price,
          buyDate: new Date().toISOString().split('T')[0]
        }];
      }
    });

    // Save equity curve checkpoint value
    const currentPortfolioValueBeforeBuy = paperHoldings.reduce((sum, h) => {
      const freshPrice = h.ticker === ticker ? price : (stocksData.find(s => s.ticker === h.ticker)?.currentPrice ?? h.averageBuyPrice);
      const qty = h.quantity;
      return sum + (qty * freshPrice);
    }, 0);
    const newTotalAccount = (paperBalance - cost) + currentPortfolioValueBeforeBuy + cost; // Net remains stable on buy, but record point
    
    setPaperEquityHistory(prev => [
      ...prev,
      {
        date: new Date().toISOString().split('T')[0],
        value: parseFloat(newTotalAccount.toFixed(2)),
        description: `Bought ${quantity} shares of ${ticker}`
      }
    ]);

    setTradeModalOpen(false);
  };

  const createPendingLimitOrder = (ticker: string, quantity: number, targetPrice: number) => {
    const stockObj = stocksData.find(s => s.ticker === ticker);
    const name = stockObj ? stockObj.name : ticker.split(".")[0];
    setPendingLimitOrders(prev => [
      ...prev,
      {
        id: `limit-${Date.now()}`,
        ticker,
        name,
        quantity,
        targetPrice,
        createdAt: new Date().toISOString()
      }
    ]);
    setTradeModalOpen(false);
  };

  const cancelPendingLimitOrder = (id: string) => {
    setPendingLimitOrders(prev => prev.filter(order => order.id !== id));
  };

  // Sell Position execution
  const executeSellStock = (ticker: string, quantity: number, price: number) => {
    const targetIdx = paperHoldings.findIndex(h => h.ticker === ticker);
    if (targetIdx === -1) return;

    const holding = paperHoldings[targetIdx];
    let sellResult;
    try {
      sellResult = calculatePartialSell(holding.quantity, quantity);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Invalid sell quantity");
      return;
    }

    console.log({
      ownedQuantity: holding.quantity,
      requestedSellQuantity: quantity,
      executedSellQuantity: sellResult.executedSellQuantity,
      remainingQuantity: sellResult.remainingQuantity
    });

    const revenue = quantity * price;

    // Refund Cash
    setPaperBalance(prev => prev + revenue);

    // Create a new transaction log
    const newTx: PaperTransaction = {
      id: `tx-${Date.now()}`,
      type: "SELL",
      ticker,
      name: holding.name,
      quantity,
      price,
      value: revenue,
      date: new Date().toISOString().split('T')[0]
    };
    setPaperTransactions(prev => [...prev, newTx]);

    // Update Holdings
    setPaperHoldings(prev => {
      const updated = [...prev];
      const target = updated[targetIdx];
      if (sellResult.remainingQuantity === 0) {
        updated.splice(targetIdx, 1);
      } else {
        updated[targetIdx] = {
          ...target,
          quantity: sellResult.remainingQuantity
        };
      }
      return updated;
    });

    // Save equity curve checkpoint value to keep history accurate
    const outstandingVal = (paperHoldings.reduce((sum, h) => {
      const freshPrice = h.ticker === ticker ? price : (stocksData.find(s => s.ticker === h.ticker)?.currentPrice ?? h.averageBuyPrice);
      const qty = h.ticker === ticker ? (h.quantity - quantity) : h.quantity;
      return sum + (qty * freshPrice);
    }, 0));
    const newTotalAccount = (paperBalance + revenue) + outstandingVal;

    setPaperEquityHistory(prev => [
      ...prev,
      {
        date: new Date().toISOString().split('T')[0],
        value: parseFloat(newTotalAccount.toFixed(2)),
        description: `Sold ${quantity} shares of ${ticker}`
      }
    ]);
  };

  // Reset entire Portfolio handler
  const handleResetPortfolio = () => {
    const getLocalTodayString = () => {
      const d = new Date();
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const date = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${date}`;
    };
    const todayStr = getLocalTodayString();

    setPaperBalance(INITIAL_PAPER_BALANCE);
    setPaperHoldings(INITIAL_PAPER_HOLDINGS);
    setPaperTransactions([]);
    setPaperSignals([]);
    setPendingLimitOrders([]);
    setPaperTotalCashReceived(INITIAL_PAPER_BALANCE);
    setPaperLastCreditDate(todayStr);
    
    localStorage.setItem("finpulse_last_credit_date", todayStr);
    localStorage.setItem("finpulse_total_cash_received", String(INITIAL_PAPER_BALANCE));

    setPaperEquityHistory([
      { 
        date: todayStr, 
        value: INITIAL_PAPER_BALANCE, 
        description: "Initial Account Balance Reset" 
      }
    ]);
  };

  // Finding currently selected Stock object
  const activeStock = stocksData.find(s => s.ticker === selectedTicker) || null;
  const activeAnalysis = analysisReports[selectedTicker] || null;
  const activeNewsData = newsData[selectedTicker] || null;
  const activeNewsLoading = loadingNewsTicker === selectedTicker;

  useEffect(() => {
    if (!activeStock || activeAnalysis || loadingAI || activeNewsLoading) return;
    triggerAIAnalysis(selectedTicker, activeStock);
  }, [activeStock, activeAnalysis, selectedTicker, loadingAI, activeNewsLoading]);

  useEffect(() => {
    if (pendingLimitOrders.length === 0 || stocksData.length === 0) return;

    const executableOrders = pendingLimitOrders.filter(order => {
      const liveStock = stocksData.find(stock => stock.ticker === order.ticker);
      return liveStock && liveStock.currentPrice <= order.targetPrice;
    });

    if (executableOrders.length === 0) return;

    executableOrders.forEach(order => {
      const liveStock = stocksData.find(stock => stock.ticker === order.ticker);
      if (!liveStock) return;
      executeBuyStock(order.ticker, order.quantity, liveStock.currentPrice);
    });

    setPendingLimitOrders(prev => prev.filter(order => !executableOrders.some(filled => filled.id === order.id)));
  }, [pendingLimitOrders, stocksData]);

  // Compile real-time prices dictionary mapping
  const stocksLatestPrices = stocksData.reduce((acc, current) => {
    acc[current.ticker] = { currentPrice: current.currentPrice, name: current.name };
    return acc;
  }, {} as Record<string, { currentPrice: number; name: string }>);

  const compactTradeModal = tradeModalOpen ? (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#050b16]/85 p-4 backdrop-blur-lg">
      <div className="w-full max-w-sm rounded-[28px] border border-white/10 bg-[#08111f] p-6 shadow-[0_30px_120px_rgba(0,0,0,.55)]">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <span className="rounded-full border border-[#00B7FF]/30 bg-[#00B7FF]/10 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-[#00B7FF]">
              Paper Order
            </span>
            <h3 className="mt-3 text-xl font-black text-white">Buy {tradeModalTicker}</h3>
            <p className="mt-1 text-sm text-slate-400">Virtual trade using live quote pricing.</p>
          </div>
          <button onClick={() => setTradeModalOpen(false)} className="rounded-xl border border-white/10 p-2 text-slate-400 hover:text-white">
            <X size={18} />
          </button>
        </div>

        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const quantity = tradeMode === "QTY"
              ? parseInt(tradeQtyInput, 10) || 0
              : Math.floor((parseFloat(tradeAmountInput) || 0) / tradeModalPrice);
            if (quantity <= 0) {
              alert("Please enter a valid amount or quantity.");
              return;
            }
            const executionPrice = orderType === "LIMIT" ? parseFloat(limitTargetPrice) || 0 : tradeModalPrice;
            if (orderType === "LIMIT" && executionPrice <= 0) {
              alert("Please enter a valid target price.");
              return;
            }
            const totalCost = quantity * executionPrice;
            if (totalCost > paperBalance) {
              alert(`Insufficient virtual cash. Available: Rs ${paperBalance.toFixed(2)}, Cost: Rs ${totalCost.toFixed(2)}`);
              return;
            }
            if (orderType === "LIMIT") {
              createPendingLimitOrder(tradeModalTicker, quantity, executionPrice);
              return;
            }
            executeBuyStock(tradeModalTicker, quantity, tradeModalPrice);
          }}
        >
          <div className="grid grid-cols-2 rounded-2xl border border-white/10 bg-white/[0.04] p-1 text-xs font-bold">
            <button type="button" onClick={() => setOrderType("MARKET")} className={`rounded-xl py-2 ${orderType === "MARKET" ? "bg-emerald-400 text-black" : "text-slate-400"}`}>Market Order</button>
            <button type="button" onClick={() => setOrderType("LIMIT")} className={`rounded-xl py-2 ${orderType === "LIMIT" ? "bg-[#00B7FF] text-black" : "text-slate-400"}`}>Limit Order</button>
          </div>
          <div className="grid grid-cols-2 rounded-2xl border border-white/10 bg-white/[0.04] p-1 text-xs font-bold">
            <button type="button" onClick={() => setTradeMode("QTY")} className={`rounded-xl py-2 ${tradeMode === "QTY" ? "bg-[#00B7FF] text-black" : "text-slate-400"}`}>Quantity</button>
            <button type="button" onClick={() => setTradeMode("AMOUNT")} className={`rounded-xl py-2 ${tradeMode === "AMOUNT" ? "bg-[#00B7FF] text-black" : "text-slate-400"}`}>Amount</button>
          </div>
          {tradeMode === "QTY" ? (
            <input
              type="number"
              min="1"
              value={tradeQtyInput}
              onChange={(event) => setTradeQtyInput(event.target.value)}
              className="w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none"
              placeholder="Shares quantity"
            />
          ) : (
            <input
              type="number"
              min="1"
              value={tradeAmountInput}
              onChange={(event) => setTradeAmountInput(event.target.value)}
              className="w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm text-white outline-none"
              placeholder="Investment amount"
            />
          )}
          {orderType === "LIMIT" && (
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={limitTargetPrice}
              onChange={(event) => setLimitTargetPrice(event.target.value)}
              className="w-full rounded-2xl border border-[#00B7FF]/20 bg-[#00B7FF]/[0.06] px-4 py-3 text-sm text-white outline-none"
              placeholder="Target price"
            />
          )}
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-sm">
            <div className="flex justify-between text-slate-400"><span>Live price</span><strong className="text-white">Rs {tradeModalPrice.toFixed(2)}</strong></div>
            {orderType === "LIMIT" && (
              <div className="mt-2 flex justify-between text-slate-400"><span>Limit trigger</span><strong className="text-[#00B7FF]">Rs {(parseFloat(limitTargetPrice) || 0).toFixed(2)}</strong></div>
            )}
            <div className="mt-2 flex justify-between text-slate-400">
              <span>Available cash</span>
              <strong className="text-emerald-400">Rs {paperBalance.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</strong>
            </div>
          </div>
          <button type="submit" className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3 text-sm font-black text-black">
            <Zap size={16} /> {orderType === "LIMIT" ? "Place Limit Order" : "Execute Paper Order"}
          </button>
        </form>
      </div>
    </div>
  ) : null;

  const accountControls = (
    <div className="fixed right-4 top-4 z-[90] flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-2xl border border-white/10 bg-[#08111f]/90 px-3 py-2 text-xs text-slate-300 shadow-[0_20px_60px_rgba(0,0,0,.35)] backdrop-blur">
      <span className="hidden max-w-[180px] truncate font-bold text-white sm:inline">{auth.user?.fullName}</span>
      {auth.user?.role === "ADMIN" && <span className="rounded-lg bg-[#00B7FF]/15 px-2 py-1 font-black text-[#00B7FF]">ADMIN</span>}
      <button onClick={auth.logout} className="rounded-lg border border-white/10 px-2 py-1 font-bold hover:border-[#00B7FF]/50 hover:text-white">Logout</button>
      <button onClick={auth.logoutAllDevices} className="hidden rounded-lg border border-red-400/30 px-2 py-1 font-bold text-red-300 hover:bg-red-500/10 sm:block">Logout All</button>
    </div>
  );

  if (activeView === "MARKETS") {
    return (
      <>
        <Suspense fallback={<div className="min-h-screen bg-[#06101D] p-6 text-sm font-bold text-slate-400">Loading FinPulse intelligence...</div>}>
          <PremiumStockIntelligence
            stocks={stocksData}
            selectedTicker={selectedTicker}
            marketSummary={marketSummary}
            watchlist={watchlist}
            userTickers={getQueryTickersList(watchlist, searchedTickers, selectedTicker, paperHoldings)}
            loading={loadingStocks || loadingIndices}
            paperBalance={paperBalance}
            holdings={paperHoldings}
            pendingLimitOrders={pendingLimitOrders}
            stocksLatestPrices={stocksLatestPrices}
            onSelectTicker={handleSelectSearchedTicker}
            onAddWatchlist={handleAddTicker}
            onRemoveWatchlist={handleRemoveTicker}
            onOpenPaperBuy={handleOpenPaperBuy}
            onSellPosition={executeSellStock}
            onCancelLimitOrder={cancelPendingLimitOrder}
            onPaperBalanceChange={setPaperBalance}
            onRefresh={handleMasterRefresh}
            newsData={activeNewsData}
            newsLoading={activeNewsLoading}
          />
        </Suspense>
        {compactTradeModal}
      </>
    );
  }

  // TODO: This legacy workspace is currently bypassed by the PremiumStockIntelligence return above.
  // Keep it dormant until the alternate dashboard path is intentionally consolidated or removed.
  return (
    <div className="min-h-screen max-w-full bg-[#080B12] text-[#E0E0E0] flex flex-col font-sans antialiased" id="main-application-frame">
      {accountControls}
      
      {/* 1. Global Index Header Ribbon */}
      <MarketIndicesHeader
        summary={marketSummary}
        loading={loadingIndices || loadingStocks}
        onRefresh={handleMasterRefresh}
      />

      {/* 2. Primary Workspace Body */}
      <main className="min-w-0 flex-grow max-w-7xl w-full mx-auto p-3 sm:p-4 space-y-4" id="workspace-container">
        
        {/* Unified Search Bar Panel */}
        <StockSearchBar 
          onSelectTicker={handleSelectSearchedTicker}
          watchlist={watchlist}
          onAddWatchlist={handleAddTicker}
          onSearchError={setSearchError}
        />

        {/* View Toggle Bar */}
        <div className="flex border-b border-white/5 pb-2" id="navigation-root">
          <div className="flex flex-col sm:flex-row bg-[#101624]/80 backdrop-blur-md p-1 rounded-lg border border-white/10 gap-1 shadow-inner w-full sm:w-auto">
            <button
              onClick={() => setActiveView("MARKETS")}
              className={`px-4 sm:px-5 py-2 rounded-md text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer ${
                activeView === "MARKETS"
                  ? "bg-[#1D4ED8] text-white border border-[#60A5FA]/40 shadow-[0_0_12px_rgba(37,99,235,0.18)] font-black"
                  : "text-[rgba(255,255,255,0.55)] hover:text-white"
              }`}
            >
              <BarChart3 size={14} /> Quant Scanner
            </button>
            <button
              onClick={() => setActiveView("PORTFOLIO")}
              className={`px-4 sm:px-5 py-2 rounded-md text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-2.5 cursor-pointer ${
                activeView === "PORTFOLIO"
                  ? "bg-[#1D4ED8] text-white border border-[#60A5FA]/40 shadow-[0_0_12px_rgba(37,99,235,0.18)] font-black"
                  : "text-[rgba(255,255,255,0.55)] hover:text-white"
              }`}
            >
              <BriefcaseBusiness size={14} /> Paper Trading
              <span className={`text-[9.5px] px-1.5 py-0.5 rounded font-mono font-black border ${
                activeView === "PORTFOLIO" 
                  ? "bg-black/20 border-white/20 text-white" 
                  : "bg-[#00D4FF]/10 border-[#00D4FF]/20 text-[#00D4FF]"
              }`}>
                Rs {paperBalance.toLocaleString("en-IN", { maximumFractionDigits: 1 })}
              </span>
            </button>
          </div>
        </div>

        {/* Connection Network status banners */}
        {errorStatus && (
          <div className="bg-rose-500/10 border border-rose-500/30 p-2.5 px-3 rounded-lg text-[10px] text-rose-400 font-mono flex items-center justify-between gap-3 animate-pulse" id="alert-network">
            <span className="flex items-center gap-1.5">
              <AlertTriangle size={12} /> {errorStatus}
            </span>
            <button 
              onClick={() => fetchStocksStats(getQueryTickersList(watchlist, searchedTickers, selectedTicker, paperHoldings), false)} 
              className="underline hover:text-white uppercase font-black text-[9px] cursor-pointer"
            >
              Retry Sync
            </button>
          </div>
        )}

        {/* Active main layouts */}
        {activeView === "MARKETS" ? (
          /* Outer Grid Columns layout */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            
            {/* LEFT WORKING COLUMN (5 span): Discovery engine + Watchlist cockpit */}
            <section className="lg:col-span-5 space-y-4 flex flex-col">
              {/* Today's Momentum Stocks Live Scanner */}
              <MomentumDashboard
                onFocusStock={handleFocusStockFromScanner}
                onAddStockToWatchlist={handleAddTicker}
                watchlist={watchlist}
              />

              {/* Top Gainers Discovery panel */}
              <TopGainersDiscovery
                stocks={stocksData}
                selectedTicker={selectedTicker}
                onSelectStock={handleSelectSearchedTicker}
                loading={loadingStocks}
                onOpenPaperBuy={handleOpenPaperBuy}
              />

              {/* Watchlist Manager Panel */}
              <WatchlistManager
                watchlist={watchlist}
                onAddTicker={handleAddTicker}
                onRemoveTicker={handleRemoveTicker}
              />
            </section>

            {/* RIGHT WORKING COLUMN (7 span): Stock details + SVG charts + Generative prediction engine */}
            <section className="lg:col-span-7 space-y-4 flex flex-col" id="focus-preview-area">
              
              {/* Core Equity Metric Details Card + Responsive SVG charts */}
              <StockDetailsCard
                stock={activeStock}
                watchlist={watchlist}
                onAddWatchlist={handleAddTicker}
                onRemoveWatchlist={handleRemoveTicker}
                onOpenPaperBuy={handleOpenPaperBuy}
              />

              {/* AI Strategic analysis panel generator */}
              <AIAnalystAdvisor
                stock={activeStock}
                analysis={activeAnalysis}
                loading={loadingAI}
                onRunAnalysis={triggerAIAnalysis}
                onOpenPaperBuy={handleOpenPaperBuy}
              />
              <LiveNewsPanel news={activeNewsData} loading={activeNewsLoading} analysis={activeAnalysis} />

              {/* Strategic Trading Tip Badge footer */}
              {activeStock && (
                <div className="bg-hd-card border border-hd-border p-3.5 rounded-xl flex items-start gap-3" id="tactical-education">
                  <span className="p-1.5 bg-hd-orange/15 text-hd-orange border border-hd-orange/30 rounded-lg font-black shrink-0 text-[10px] leading-tight uppercase font-mono tracking-wider">
                    STAT SIGNAL INFO
                  </span>
                  <div className="space-y-1">
                    <h4 className="text-xs font-black text-white uppercase tracking-tight">Volume is Sovereign in Breakout Mappings</h4>
                    <p className="text-[10px] text-[#A0A5B5] leading-relaxed">
                      A stock gaining 5% on thin volume is classified as a retail exhaustion trap. High-conviction breakouts require a minimum <strong>1.5x volume magnification ratio</strong> relative to the 20-day average. Cross-reference the Volume Ratio gauge prior to execution.
                    </p>
                  </div>
                </div>
              )}

            </section>
          </div>
        ) : (
          <PaperTradingCockpit
            balance={paperBalance}
            holdings={paperHoldings}
            transactions={paperTransactions}
            signals={paperSignals}
            equityHistory={paperEquityHistory}
            stocksLatestPrices={stocksLatestPrices}
            onSellPosition={executeSellStock}
            onResetPortfolio={handleResetPortfolio}
            onOpenTradeModal={handleOpenPaperBuy}
            totalCashReceived={paperTotalCashReceived}
          />
        )}
      </main>

      {/* 3. Humble Terminal status footer */}
      <footer className="bg-hd-panel border-t border-hd-border py-3 text-center text-hd-gray-muted text-[10px] font-mono select-none" id="main-terminal-footer">
        FINPULSE | SENIOR QUANTITATIVE BREAKOUT ENGINE | REALTIME INTEGRATION CORE
      </footer>

      {/* 4. COCKPIT PAPER ORDER PLACEMENT MODAL */}
      {tradeModalOpen && (
        <div className="fixed inset-0 bg-[#050b16]/85 backdrop-blur-lg z-50 flex items-center justify-center p-4">
          <div className="terminal-bg terminal-glass rounded-2xl p-6 w-full max-w-sm relative">
            
            {/* Close Button */}
            <button
              onClick={() => setTradeModalOpen(false)}
              className="absolute top-4 right-4 text-[#94A3B8] hover:text-white cursor-pointer transition-colors"
            >
              <X size={18} />
            </button>

            {/* Modal Heading */}
            <div className="mb-4">
              <span className="text-[8px] bg-[#00D4FF]/15 text-[#00D4FF] border border-[#00D4FF]/20 px-2 py-0.5 rounded font-mono font-bold tracking-widest uppercase">
                COCKPIT ORDER SYSTEM
              </span>
              <h3 className="text-md font-black text-white uppercase tracking-tight mt-1 font-mono">
                Order Buy: {tradeModalTicker}
              </h3>
              <p className="text-[10px] text-[#94A3B8] font-sans mt-0.5 text-left">
                Acquire paper contract shares under virtual cash account. Sourced from live execution pools.
              </p>
            </div>

            {/* Form */}
            <form onSubmit={(e) => {
              e.preventDefault();
              let qtyToBuy = 0;
              if (tradeMode === "QTY") {
                qtyToBuy = parseInt(tradeQtyInput) || 0;
              } else {
                const amount = parseFloat(tradeAmountInput) || 0;
                qtyToBuy = Math.floor(amount / tradeModalPrice);
              }

              if (qtyToBuy <= 0) {
                alert("Please enter a valid amount or quantity to purchase.");
                return;
              }

              const totalCost = qtyToBuy * tradeModalPrice;
              if (totalCost > paperBalance) {
                alert(`Insufficient virtual cash! Available: ₹${paperBalance.toFixed(2)}, Cost: ₹${totalCost.toFixed(2)}`);
                return;
              }

              executeBuyStock(tradeModalTicker, qtyToBuy, tradeModalPrice);
              setTradeModalOpen(false);
            }} className="space-y-4">
              
              {/* Selector to choose amount or quantity */}
              <div className="grid grid-cols-2 bg-[#081623]/40 p-1 rounded-lg border border-[#00dcff]/10 text-[10px] font-mono">
                <button
                  type="button"
                  onClick={() => setTradeMode("QTY")}
                  className={`py-1.5 rounded font-bold text-center cursor-pointer transition-all ${
                    tradeMode === "QTY" ? "bg-[#00D4FF]/20 text-white border border-[#00d4ff]/30" : "text-[#94A3B8]/80 hover:text-white"
                  }`}
                >
                  BY QUANTITY
                </button>
                <button
                  type="button"
                  onClick={() => setTradeMode("AMOUNT")}
                  className={`py-1.5 rounded font-bold text-center cursor-pointer transition-all ${
                    tradeMode === "AMOUNT" ? "bg-[#00D4FF]/20 text-white border border-[#00d4ff]/30" : "text-[#94A3B8]/80 hover:text-white"
                  }`}
                >
                  BY AMOUNT (₹)
                </button>
              </div>

              {/* Mode Input Field */}
              {tradeMode === "QTY" ? (
                <div className="text-left">
                  <label className="text-[9px] text-[#64748B] uppercase tracking-wider font-mono font-bold block mb-1">
                    Entered Shares Quantity
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={tradeQtyInput}
                    onChange={(e) => setTradeQtyInput(e.target.value)}
                    required
                    className="w-full bg-[#050816] text-[#F8FAFC] border border-white/5 focus:border-[#00D4FF]/40 rounded-lg p-2.5 text-xs font-mono focus:outline-none"
                    placeholder="Enter quantity"
                  />
                </div>
              ) : (
                <div className="text-left">
                  <label className="text-[9px] text-[#64748B] uppercase tracking-wider font-mono font-bold block mb-1">
                    Entered Investment Amount (₹)
                  </label>
                  <div className="relative">
                    <span className="absolute left-3 top-2.5 text-[#64748B] font-mono text-xs">₹</span>
                    <input
                      type="number"
                      min="1"
                      value={tradeAmountInput}
                      onChange={(e) => setTradeAmountInput(e.target.value)}
                      required
                      className="w-full bg-[#050816] text-[#F8FAFC] border border-white/5 focus:border-[#00D4FF]/40 rounded-lg p-2.5 pl-7 text-xs font-mono focus:outline-none"
                      placeholder="Investment value"
                    />
                  </div>
                </div>
              )}

              {/* Live Calculator Recap preview box */}
              {(() => {
                let qty = 0;
                let cost = 0;
                if (tradeMode === "QTY") {
                  qty = parseInt(tradeQtyInput) || 0;
                  cost = qty * tradeModalPrice;
                } else {
                  const amount = parseFloat(tradeAmountInput) || 0;
                  qty = Math.floor(amount / tradeModalPrice);
                  cost = qty * tradeModalPrice;
                }

                const remains = paperBalance - cost;
                const isOverdraftState = remains < 0;

                return (
                  <div className="bg-[#050816]/95 border border-white/5 p-3 rounded-lg space-y-1.5 font-mono text-[9.5px] text-left">
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Price per Share:</span>
                      <span className="text-white font-bold">₹{tradeModalPrice.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Estimated Shares Qty:</span>
                      <span className="text-[#00D4FF] font-black">{qty} Units</span>
                    </div>
                    <div className="flex justify-between border-t border-white/5 pt-1.5 mt-1">
                      <span className="text-[#64748B] font-bold">Total Capital Req:</span>
                      <span className={`font-black ${isOverdraftState ? "text-[#FF4D6D]" : "text-[#00E676]"}`}>
                        ₹{cost.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="flex justify-between text-[8px] text-[#64748B]/80 pt-0.5">
                      <span>Available Capital:</span>
                      <span className="text-[#94A3B8]">₹{paperBalance.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
                    </div>
                  </div>
                );
              })()}

              <div className="flex gap-3 justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setTradeModalOpen(false)}
                  className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/10 text-white font-mono font-bold text-xs rounded-lg transition-all cursor-pointer"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 terminal-button font-mono font-bold text-xs rounded-lg transition-all cursor-pointer"
                >
                  <Zap size={13} /> EXECUTE PAPER ORDER
                </button>
              </div>

            </form>
          </div>
        </div>
      )}

    </div>
  );
}
