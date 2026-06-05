import { StockData, HistoricalPoint } from "../types";
import { ArrowDownRight, ArrowUpRight, Search, Zap } from "lucide-react";
import { useState } from "react";

function MiniSparkline({ history, changePercent }: { history: HistoricalPoint[]; changePercent: number }) {
  if (!history || history.length === 0) return null;
  const closes = history.map(h => h.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const range = max - min || 1;
  
  const width = 48;
  const height = 14;
  const points = history.map((pt, idx) => {
    const x = (idx / (history.length - 1)) * width;
    const y = height - ((pt.close - min) / range) * height;
    return `${x},${y}`;
  }).join(" ");

  const color = changePercent >= 0 ? "#00E676" : "#FF4D6D";

  return (
    <svg width={width} height={height} className="overflow-visible opacity-70 group-hover:opacity-100 transition-opacity">
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        points={points}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface Props {
  stocks: StockData[];
  selectedTicker: string;
  onSelectStock: (ticker: string) => void;
  loading: boolean;
  onOpenPaperBuy?: (ticker: string, price: number) => void;
}

export default function TopGainersDiscovery({ stocks, selectedTicker, onSelectStock, loading, onOpenPaperBuy }: Props) {
  const [searchTerm, setSearchTerm] = useState("");
  const [activeSectorFilter, setActiveSectorFilter] = useState("ALL");

  // Get unique sectors
  const sectors = ["ALL", ...Array.from(new Set(stocks.map(s => s.sector || "Custom").filter(Boolean)))];

  // Calculate sorted & filtered stocks
  const sortedAndFilteredStocks = [...stocks]
    // Filter by sector
    .filter(s => {
      if (activeSectorFilter === "ALL") return true;
      return s.sector === activeSectorFilter;
    })
    // Filter by search ticker or name
    .filter(s => {
      const query = searchTerm.toLowerCase();
      return s.ticker.toLowerCase().includes(query) || s.name.toLowerCase().includes(query);
    })
    // Sort descending by return change
    .sort((a, b) => b.changePercent - a.changePercent);

  // Helper to render performance alerts/pills
  const getActionTheme = (pct: number) => {
    if (pct >= 5) {
      return {
        label: "VOLATILE EXPANSION",
        bg: "bg-amber-500/10 border-amber-500/30 text-amber-400",
        pill: "bg-amber-500",
        description: "Extended momentum (>5%)"
      };
    } else if (pct > 0) {
      return {
        label: "BREAKOUT SIGNAL",
        bg: "bg-hd-green/10 border-hd-green/30 text-hd-green",
        pill: "bg-hd-green",
        description: "Bullish scanner (0-5%)"
      };
    } else {
      return {
        label: "CONSOLIDATING RANGE",
        bg: "bg-rose-500/10 border-rose-500/30 text-rose-400",
        pill: "bg-rose-500",
        description: "Negative momentum (<0%)"
      };
    }
  };

  return (
    <div className="premium-glass-card rounded-xl p-4 flex flex-col h-full" id="discovery-engine">
      
      {/* Module Title */}
      <div className="flex items-center justify-between mb-3 pb-3 border-b border-hd-border">
        <div className="flex items-center gap-2">
          <div className="p-1.5 bg-hd-orange/10 text-hd-orange border border-hd-orange/30 rounded-md">
            <Zap size={14} className="fill-hd-orange" />
          </div>
          <div>
            <h2 className="text-sm font-black text-white tracking-tight uppercase">Discovery Engine</h2>
            <p className="text-[10px] text-hd-gray-muted">Real-time Top Gainers & Momentum Scanner</p>
          </div>
        </div>
        <span className="text-[9px] font-mono font-bold text-white uppercase tracking-widest bg-hd-bg px-2 py-0.5 rounded border border-hd-border">
          NSE LIVE FEED
        </span>
      </div>

      {/* Ticker Search & Sector Toggles */}
      <div className="space-y-3 mb-3">
        {/* Search Input bar */}
        <div className="relative">
          <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-hd-gray-muted" />
          <input
            type="text"
            placeholder="Search assets (e.g. RELIANCE, HINDCOPPER)..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-1.5 text-xs bg-hd-bg border border-hd-border focus:border-hd-orange/60 rounded-lg text-[#E0E0E0] placeholder-hd-gray-muted/80 focus:outline-none transition-colors font-mono"
            id="search-ticker"
          />
        </div>

        {/* Categories Chips */}
        <div className="flex flex-wrap gap-1 pb-1" id="sector-filters">
          {sectors.map((sector) => (
            <button
              key={sector}
              onClick={() => setActiveSectorFilter(sector)}
              className={`px-2 py-0.5 text-[9px] uppercase font-mono font-black tracking-wider rounded-md border transition-all cursor-pointer ${
                activeSectorFilter === sector
                  ? "bg-[#00D4FF]/20 border-[#00D4FF]/45 text-white shadow-[0_0_8px_rgba(0,212,255,0.12)]"
                  : "bg-transparent border-[#00DCFF]/12 text-[#8492AF] hover:text-white hover:border-[#00D4FF]/25"
              }`}
            >
              {sector}
            </button>
          ))}
        </div>
      </div>

      {/* Main Stream list */}
      <div className="flex-grow overflow-y-auto space-y-2 pr-1 max-h-[380px] custom-scrollbar">
        {loading ? (
          <div className="py-20 text-center text-hd-gray-muted font-mono text-xs flex flex-col items-center justify-center gap-3">
            <span className="w-5 h-5 border-2 border-hd-orange border-t-transparent rounded-full animate-spin"></span>
            Fetching stock index...
          </div>
        ) : sortedAndFilteredStocks.length === 0 ? (
          <div className="py-20 text-center text-hd-gray-muted font-mono text-xs border border-dashed border-hd-border rounded-lg bg-hd-bg p-6">
            No stock matching your criteria is discovered.
          </div>
        ) : (
          sortedAndFilteredStocks.map((stock) => {
            const theme = getActionTheme(stock.changePercent);
            const isSelected = selectedTicker === stock.ticker;

            return (
              <div
                key={stock.ticker}
                onClick={() => onSelectStock(stock.ticker)}
                className={`group border rounded-xl p-3 cursor-pointer transition-all ${
                  isSelected
                    ? "bg-[#00D4FF]/10 border-[#00D4FF]/50 shadow-[0_0_15px_rgba(0,212,255,0.12)]"
                    : "bg-[#081623]/35 border-[#00DCFF]/10 backdrop-blur-md hover:border-[#00D4FF]/30 hover:bg-[#081623]/60"
                }`}
                id={`discovery-item-${stock.ticker}`}
              >
                <div className="flex justify-between items-center gap-2">
                  
                  {/* Ticker Symbol & Sector */}
                  <div className="flex flex-col gap-0.5 max-w-[130px] sm:max-w-none font-sans">
                    <div className="flex items-center gap-1.5 flex-nowrap">
                      <span className="font-mono font-bold text-xs text-white group-hover:text-[#00D4FF] transition-colors truncate">
                        {stock.ticker}
                      </span>
                      {stock.isBreakout && (
                        <span className="p-0.5 px-1.5 text-[7px] font-mono font-black text-[#00E676] bg-[#00E676]/10 border border-[#00E676]/35 rounded-md flex items-center tracking-wider shrink-0 shadow-[0_0_8px_rgba(0,230,118,0.1)]">
                          BO-SIGNAL
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-[#94A3B8] font-medium truncate">
                      {stock.name}
                    </span>
                    <span className="text-[8px] font-mono text-[#64748B] uppercase tracking-widest mt-0.5">
                      {stock.sector || "General"}
                    </span>
                  </div>

                  {/* Micro sparkline */}
                  <div className="flex items-center justify-center shrink-0 py-1 px-1">
                    <MiniSparkline history={stock.history} changePercent={stock.changePercent} />
                  </div>
 
                   {/* Pricing Values */}
                  <div className="text-right flex flex-col gap-0.5" id={`prices-${stock.ticker}`}>
                    <span className="font-mono font-bold text-xs text-white">
                      {stock.currency === "USD" ? "$" : "₹"}{stock.currentPrice.toLocaleString(stock.currency === "USD" ? "en-US" : "en-IN", { minimumFractionDigits: 2 })}
                    </span>
                    <span className={`text-[11px] font-mono font-extrabold flex items-center gap-0.5 justify-end ${stock.changePercent >= 0 ? "text-[#00E676]" : "text-[#FF4D6D]"}`}>
                      {stock.changePercent >= 0 ? (
                        <ArrowUpRight size={10} className="inline text-[#00E676]" />
                      ) : (
                        <ArrowDownRight size={10} className="inline text-[#FF4D6D]" />
                      )}
                      {stock.changePercent >= 0 ? "+" : ""}{stock.changePercent.toFixed(2)}%
                    </span>
                    <span className="text-[8px] font-mono text-[#64748B]">
                      Vol: {stock.currency === "USD" 
                        ? (stock.volume >= 1000000 ? `${(stock.volume / 1000000).toFixed(1)}M` : `${(stock.volume / 1000).toFixed(0)}K`)
                        : `${(stock.volume / 100000).toFixed(1)}L`}
                    </span>
                  </div>
                </div>

                {/* Technical Micro Bars */}
                <div className="grid grid-cols-3 gap-2 mt-2 pt-2 border-t border-white/5 text-[9px] font-mono text-[#94A3B8]">
                  <div>
                    <span className="text-[#64748B] block text-[8px]">RSI-14</span>
                    <span className={`font-bold ${stock.rsi >= 40 && stock.rsi <= 60 ? 'text-[#00E676]' : 'text-white'}`}>{stock.rsi}</span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block text-[8px]">SMA-20</span>
                    <span className="text-white">₹{stock.sma20}</span>
                  </div>
                  <div>
                    <span className="text-[#64748B] block text-[8px]">Vol Ratio</span>
                    <span className={`font-bold ${stock.volumeRatio >= 1.5 ? 'text-[#C6FF00]' : 'text-white'}`}>{stock.volumeRatio}x</span>
                  </div>
                </div>

                {/* Strategy Ribbon & Direct Buy action */}
                <div className="mt-2 flex gap-1.5 items-center justify-between">
                  <div className={`flex-grow py-0.5 px-2 rounded-md border text-[8px] font-mono flex items-center justify-between ${theme.bg}`}>
                    <span className="font-bold flex items-center gap-1">
                      <span className={`w-1.5 h-1.5 rounded-full ${theme.pill}`} />
                      {theme.label}
                    </span>
                    <span>{theme.description}</span>
                  </div>
                  {onOpenPaperBuy && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenPaperBuy(stock.ticker, stock.currentPrice);
                      }}
                      className="px-3 py-0.5 rounded-md terminal-button font-mono font-black text-[9.5px] uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap shrink-0 active:scale-95"
                    >
                      <Zap size={11} className="inline mr-1" /> Buy
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
