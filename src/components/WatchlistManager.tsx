import React, { useState } from "react";
import { Plus, X, Compass } from "lucide-react";

interface Props {
  watchlist: string[];
  onAddTicker: (ticker: string) => void;
  onRemoveTicker: (ticker: string) => void;
}

const INDIAN_TICKERS_SET = new Set([
  "HINDCOPPER", "STLTECH", "ADANIENT", "RELIANCE", "TCS", "INFY", "TATASTEEL", "ONGC", "COALINDIA", "SAIL",
  "SUZLON", "TATAPOWER", "NBCC", "NHPC", "SJVN", "IRFC", "RVNL", "HUDCO", "NATIONALUM", "IDFCFIRSTB", "PNB",
  "BANKBARODA", "FEDERALBNK", "GMRINFRA", "ZOMATO", "TATAMOTORS", "ASHOKLEY", "ITC", "BEL", "RECLTD", "PFC",
  "IOC", "BPCL", "SBIN", "WIPRO", "HINDALCO", "IPSL", "STRIDERS", "DECCAN", "AKSHARCHEM", "EMKAYSHARE", "JSLL",
  "DELPHIFX", "SOTL", "SERVOTECH", "RFBL", "IFCI", "RCDL", "LXCHEM", "GOCOLORS", "ONYX", "RBMINFRA", "DELTACORP",
  "HALDER", "APRAMEYA", "SHAH", "MEDIORG"
]);
const BO_TICKERS_SET = new Set([
  "GTECJAINX", "THACKER"
]);

function normalizeTickerClient(ticker: string): string {
  const t = ticker.trim().toUpperCase();
  if (t.endsWith(".NS") || t.endsWith(".BO")) {
    return t;
  }
  if (INDIAN_TICKERS_SET.has(t)) {
    return `${t}.NS`;
  }
  if (BO_TICKERS_SET.has(t)) {
    return `${t}.BO`;
  }
  return t; // Default US stock style
}

const PRESET_STOCK_SUGGESTIONS = [
  { label: "COALINDIA.NS", name: "Coal India", sector: "Energy" },
  { label: "HINDALCO.NS", name: "Hindalco Ind.", sector: "Metals" },
  { label: "TATAMOTORS.NS", name: "Tata Motors", sector: "Automotives" },
  { label: "WIPRO.NS", name: "Wipro Ltd.", sector: "IT/Tech" },
  { label: "SBIN.NS", name: "State Bank of India", sector: "Banking" },
  { label: "SAIL.NS", name: "Steel Authority", sector: "Metals" },
];

export default function WatchlistManager({ watchlist, onAddTicker, onRemoveTicker }: Props) {
  const [customTicker, setCustomTicker] = useState("");
  const [errorText, setErrorText] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText("");

    const raw = customTicker.trim().toUpperCase();
    if (!raw) return;

    const formatted = normalizeTickerClient(raw);

    // Check formatting: permit Indian suffix (.NS/.BO) or standard US 1-6 letter alphabetic tickers
    const isUSStyle = /^[A-Z]{1,6}$/.test(formatted);
    const isIndianStyle = formatted.endsWith(".NS") || formatted.endsWith(".BO");
    if (!isUSStyle && !isIndianStyle) {
      setErrorText("Must be a 1-6 letter US ticker or end in .NS/.BO (e.g. AAPL or SBIN.NS)");
      return;
    }

    if (watchlist.includes(formatted)) {
      setErrorText(`${formatted} already in monitoring registry.`);
      return;
    }

    onAddTicker(formatted);
    setCustomTicker("");
  };

  const addQuickPreset = (preset: string) => {
    setErrorText("");
    if (watchlist.includes(preset)) {
      setErrorText(`${preset} already monitored.`);
      return;
    }
    onAddTicker(preset);
  };

  return (
    <div className="premium-glass-card rounded-xl p-5 shadow-2xl flex flex-col justify-between hover:shadow-[0_0_30px_rgba(0,212,255,0.03)]" id="watchlist-manager">
      <div>
        {/* Module Title */}
        <div className="flex items-center justify-between mb-3 pb-3 border-b border-hd-border">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-[#00D4FF]/10 text-[#00D4FF] border border-[#00D4FF]/20 rounded-md animate-pulse">
              <Compass size={14} />
            </div>
            <div>
              <h3 className="text-sm font-black text-white uppercase tracking-tight">Watchlist Registry</h3>
              <p className="text-[10px] text-hd-gray-muted count-label">Add tickers with .NS/.BO suffix</p>
            </div>
          </div>
        </div>

        {/* Form add ticker */}
        <form onSubmit={handleSubmit} className="space-y-2 mb-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-grow">
              <input
                type="text"
                placeholder="E.g. TATAMOTORS.NS"
                value={customTicker}
                onChange={(e) => {
                  setCustomTicker(e.target.value);
                  setErrorText("");
                }}
                className="w-full pl-3 pr-3 py-1.5 text-xs bg-[#070B14] border border-hd-border focus:border-[#00D4FF]/60 rounded-lg text-[#F8FAFC] placeholder-hd-gray-muted/80 focus:outline-none transition-all font-mono"
                id="input-add-ticker"
              />
            </div>
            <button
              type="submit"
              className="p-1.5 px-3 terminal-button text-xs font-extrabold rounded-lg flex items-center gap-1 cursor-pointer transition-all shrink-0"
              id="btn-add-custom-ticker"
            >
              <Plus size={13} className="stroke-[3]" /> ADD
            </button>
          </div>

          {errorText && (
            <p className="text-[10px] text-rose-400 font-mono" id="error-message">
              ⚠️ {errorText}
            </p>
          )}
        </form>

        {/* Currently Monitored Badges Row */}
        <div>
          <span className="text-[9px] font-mono font-black text-hd-gray-muted uppercase tracking-wider block mb-2">
            MONITORED COCKPIT ({watchlist.length})
          </span>
          <div className="flex flex-wrap gap-1 max-h-36 overflow-y-auto pr-1" id="active-watchlist-list">
            {watchlist.map((ticker) => (
              <span
                key={ticker}
                className="inline-flex items-center gap-1 bg-[#081623]/40 px-2 py-0.5 text-[10px] font-mono font-bold rounded border border-[#00DCFF]/15 text-[rgba(255,255,255,0.85)] hover:border-[#00D4FF]/40 transition-colors"
              >
                {ticker}
                <button
                  type="button"
                  onClick={() => onRemoveTicker(ticker)}
                  className="text-hd-gray-muted hover:text-rose-500 p-0.5 cursor-pointer transition-all"
                  title={`Remove ${ticker}`}
                  id={`remove-ticker-${ticker}`}
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 pt-3 border-t border-hd-border">
        <span className="text-[9px] font-mono font-black text-hd-gray-muted uppercase tracking-wider block mb-2">
          💡 Preset Market Catalysts (Quick Add)
        </span>
        <div className="grid grid-cols-2 gap-1.5" id="preset-suggestions">
          {PRESET_STOCK_SUGGESTIONS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => addQuickPreset(preset.label)}
              className="px-2 py-1 bg-[#081623]/35 hover:bg-[#00D4FF]/5 border border-[#00DCFF]/10 hover:border-[#00D4FF]/40 rounded text-left text-xs text-hd-gray-muted hover:text-white transition-all font-mono leading-tight flex justify-between items-center group cursor-pointer"
            >
              <div className="truncate pr-1 font-sans">
                <span className="block text-[10px] font-black font-mono text-white group-hover:text-[#00D4FF] transition-colors">
                  {preset.label}
                </span>
                <span className="text-[8px] text-hd-gray-muted font-sans block truncate">{preset.name}</span>
              </div>
              <span className="text-[8px] uppercase tracking-wider text-hd-gray-muted font-bold group-hover:text-[#00D4FF] bg-[#15171C] px-1 py-0.5 rounded border border-hd-border shrink-0">
                {preset.sector}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

