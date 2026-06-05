import React, { useState, useEffect, useRef } from "react";
import { Search, Loader2, X, AlertCircle, Globe, Zap } from "lucide-react";

interface SearchSuggestion {
  ticker: string;
  name: string;
  sector: string;
  currency: string;
  market: string;
  marketCap?: number;
}

interface Props {
  onSelectTicker: (ticker: string) => void;
  watchlist: string[];
  onAddWatchlist: (ticker: string) => void;
  onSearchError: (errorMsg: string | null) => void;
}

const POPULAR_QUICK_LINKS = [
  { symbol: "RELIANCE.NS", label: "RELIANCE", market: "IN", desc: "Reliance Industries" },
  { symbol: "TCS.NS", label: "TCS", market: "IN", desc: "Tata Consultancy Services" },
  { symbol: "NVDA", label: "NVDA", market: "US", desc: "NVIDIA Corp" },
  { symbol: "TSLA", label: "TSLA", market: "US", desc: "Tesla Motors" },
  { symbol: "AAPL", label: "AAPL", market: "US", desc: "Apple Inc" },
];

export default function StockSearchBar({ onSelectTicker, watchlist, onAddWatchlist, onSearchError }: Props) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [searchErrorLocal, setSearchErrorLocal] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Sync autocomplete matches as query updates
  useEffect(() => {
    if (!query.trim()) {
      setSuggestions([]);
      setShowDropdown(false);
      return;
    }

    const delayDebounce = setTimeout(async () => {
      try {
        setLoading(true);
        setSearchErrorLocal(null);
        onSearchError(null);

        const response = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
        if (!response.ok) throw new Error("Search suggestions failed");
        const matches: SearchSuggestion[] = await response.json();
        setSuggestions(matches);
        setShowDropdown(true);
        setActiveIndex(-1);
      } catch (err) {
        console.warn("Autocomplete load error:", err);
      } finally {
        setLoading(false);
      }
    }, 200);

    return () => clearTimeout(delayDebounce);
  }, [query]);

  const handleSelect = (ticker: string) => {
    onSelectTicker(ticker.toUpperCase());
    setQuery("");
    setShowDropdown(false);
    setSearchErrorLocal(null);
    onSearchError(null);
  };

  const handleSearchSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanTicker = query.trim().toUpperCase();
    if (!cleanTicker) return;

    setLoading(true);
    setSearchErrorLocal(null);
    onSearchError(null);

    try {
      const response = await fetch(`/api/stocks?tickers=${encodeURIComponent(cleanTicker)}`);
      if (!response.ok) throw new Error("Ticker not supported");
      
      const data = await response.json();
      if (!data || data.length === 0 || !data[0].currentPrice) {
        throw new Error("Unavailable metrics");
      }

      onSelectTicker(data[0].ticker);
      setQuery("");
      setShowDropdown(false);
    } catch (err) {
      const msg = `Symbol "${cleanTicker}" could not be located. Ensure spelling is correct, or try ending Indian equities with ".NS" or ".BO" suffix.`;
      setSearchErrorLocal(msg);
      onSearchError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!showDropdown || suggestions.length === 0) {
      if (e.key === "Enter") {
        handleSearchSubmit();
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex(prev => (prev + 1 >= suggestions.length ? 0 : prev + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex(prev => (prev - 1 < 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeIndex >= 0 && activeIndex < suggestions.length) {
        handleSelect(suggestions[activeIndex].ticker);
      } else {
        handleSearchSubmit();
      }
    } else if (e.key === "Escape") {
      setShowDropdown(false);
    }
  };

  return (
    <div 
      className="premium-glass-card rounded-lg p-4 sm:p-6 flex flex-col items-center justify-center text-center relative overflow-hidden" 
      id="stock-search-bar" 
      ref={containerRef}
    >
      {/* Hero Title Area representing Mission Control */}
      <div className="mb-6 max-w-xl z-20">
        <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#111B2E] border border-white/5 text-[9px] font-mono font-bold text-[#00D4FF] uppercase tracking-widest mb-3 shadow-[0_0_12px_rgba(0,212,255,0.06)] animate-pulse">
          <Globe size={10} className="text-[#00D4FF]" /> GLOBAL STRATEGIC SWEEP ACTIVE
        </div>
        <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight uppercase leading-tight font-sans">
          SEARCH ANY GLOBAL SECURITY
        </h2>
        <p className="text-[11px] text-[#94A3B8] font-mono mt-1 w-full max-w-md mx-auto leading-relaxed">
          NSE <span className="text-[#00D4FF]">|</span> BSE <span className="text-[#00D4FF]">|</span> NASDAQ <span className="text-[#00D4FF]">|</span> NYSE
        </p>
      </div>

      {/* Large Central Search Input Control */}
      <form onSubmit={handleSearchSubmit} className="relative max-w-2xl w-full z-20" id="hero-search-form">
        <div className="relative flex items-center md:p-1 bg-[#081623]/75 backdrop-blur-md border border-[#00DCFF]/20 focus-within:border-[#00D4FF]/50 focus-within:shadow-[0_0_15px_rgba(0,212,255,0.15),inset_0_0_12px_rgba(0,212,255,0.06)] rounded-xl transition-all shadow-[inset_0_1px_4px_rgba(0,0,0,0.4)]">
          <div className="pl-4 text-[#94A3B8] shrink-0">
            <Search size={18} className="text-[#00D4FF]/70" />
          </div>
          
          <input
            type="text"
            placeholder="Enter symbol, name, or ticker format (e.g. INFY.NS, TSLA, TCS.NS)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => {
              if (suggestions.length > 0) setShowDropdown(true);
            }}
            onKeyDown={handleKeyDown}
            className="w-full pl-3 pr-12 md:pr-32 py-3.5 text-sm bg-transparent border-0 text-[rgba(255,255,255,0.92)] placeholder-[rgba(255,255,255,0.35)] focus:outline-none focus:ring-0 font-mono"
            style={{ ring: "0", outline: "none" }}
            id="input-search-ticker"
          />

          <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-2">
            {loading ? (
              <Loader2 size={16} className="text-[#00D4FF] animate-spin" />
            ) : query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setSuggestions([]);
                  setShowDropdown(false);
                  setSearchErrorLocal(null);
                  onSearchError(null);
                }}
                className="text-white/50 hover:text-white cursor-pointer transition-colors"
              >
                <X size={15} />
              </button>
            ) : null}

            <button
              type="submit"
              className="hidden md:flex px-4 py-2 terminal-button font-mono text-xs rounded-lg items-center gap-1.5 cursor-pointer"
            >
              LOCATE
            </button>
          </div>
        </div>

        {/* Improved Autocomplete Suggestions Panel */}
        {showDropdown && suggestions.length > 0 && (
          <div className="absolute left-0 right-0 top-full mt-2 bg-[#081524]/95 backdrop-blur-xl border border-[#00DCFF]/20 rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.8)] z-50 overflow-hidden text-left" id="autocomplete-dropdown-list">
            <div className="px-3 py-1.5 text-[8.5px] uppercase tracking-wider font-mono font-black text-[#64748B] border-b border-light-blue bg-[#070B14]/80 flex justify-between">
              <span>Securities matched inside query index</span>
              <span>{suggestions.length} Entries</span>
            </div>
            <div className="max-h-72 overflow-y-auto">
              {suggestions.map((item, idx) => {
                const isInWatchlist = watchlist.includes(item.ticker);
                return (
                  <div
                    key={item.ticker}
                    onClick={() => handleSelect(item.ticker)}
                    onMouseEnter={() => setActiveIndex(idx)}
                    className={`px-4 py-2.5 flex items-center justify-between border-b border-white/5 last:border-0 cursor-pointer transition-colors font-mono select-none ${
                      idx === activeIndex ? "bg-[#18263F] text-white" : "text-[#F8FAFC]"
                    }`}
                  >
                    <div className="flex flex-col truncate pr-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black text-white">{item.ticker}</span>
                        <span className={`text-[8px] font-sans font-bold px-1.5 py-0.2 rounded-sm border ${
                          item.market === "US" 
                            ? "bg-[#00D4FF]/10 border-[#00D4FF]/20 text-[#00D4FF]" 
                            : "bg-[#00E676]/10 border-[#00E676]/20 text-[#00E676]"
                        }`}>
                          {item.market}
                        </span>
                      </div>
                      <span className="text-[10px] text-[#94A3B8] truncate font-sans mt-0.5">{item.name}</span>
                    </div>

                    <div className="flex items-center gap-2 max-w-xs shrink-0">
                      <span className="text-[8px] text-[#94A3B8] uppercase bg-[#111B2E] px-2 py-0.5 rounded border border-white/5 font-sans whitespace-nowrap">
                        {item.sector}
                      </span>
                      {isInWatchlist ? (
                        <span className="text-[8px] bg-emerald-500/15 border border-emerald-500/20 text-[#10B981] font-bold px-2 py-0.5 rounded-full font-sans whitespace-nowrap">
                          Monitored
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddWatchlist(item.ticker);
                          }}
                          className="text-[8px] bg-[#00D4FF]/10 hover:bg-[#00D4FF] hover:text-black border border-[#00D4FF]/30 text-[#00D4FF] font-black px-2 py-0.5 rounded-full transition-all cursor-pointer font-sans whitespace-nowrap"
                        >
                          + WATCH
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </form>

      {/* Trending / Popular Quick Launch row below search input */}
      <div className="mt-5 w-full flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-4 text-[10px] z-20">
        <span className="text-[#64748B] uppercase font-bold tracking-wider font-mono text-[9px] shrink-0 flex items-center gap-1.5">
          <span className="w-1 h-1 rounded-full bg-[#00D4FF] animate-ping" />
          <Zap size={12} /> Trending Indicators:
        </span>
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {POPULAR_QUICK_LINKS.map(item => (
            <button
              key={item.symbol}
              type="button"
              onClick={() => handleSelect(item.symbol)}
              className="px-3 py-1 bg-[#111B2E] hover:bg-[#18263F] border border-white/5 hover:border-[#00D4FF]/30 rounded-lg text-[9px] font-mono text-[#F8FAFC] cursor-pointer transition-all flex items-center gap-1 hover:shadow-[0_0_8px_rgba(0,212,255,0.08)] group"
            >
              <span className="font-bold group-hover:text-[#00D4FF] font-mono">{item.label}</span>
              <span className="text-[8px] font-sans px-1 rounded-sm text-[7px] font-bold text-[#00D4FF]/80 bg-[#00D4FF]/5">
                {item.market}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Inline Search Error Alert */}
      {searchErrorLocal && (
        <div className="bg-rose-500/10 border border-rose-500/30 p-3 rounded-lg text-[10px] text-rose-400 font-mono flex items-center gap-2 mt-4 max-w-2xl w-full text-left" id="search-alert-error">
          <AlertCircle size={14} className="shrink-0 text-[#FF4D6D]" />
          <span>{searchErrorLocal}</span>
        </div>
      )}
    </div>
  );
}
