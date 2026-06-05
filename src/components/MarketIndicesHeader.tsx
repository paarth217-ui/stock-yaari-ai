import { MarketSummary } from "../types";
import { Activity, Info, RefreshCw, TrendingUp } from "lucide-react";
import { useState } from "react";

interface Props {
  summary: MarketSummary | null;
  loading: boolean;
  onRefresh: () => void;
}

export default function MarketIndicesHeader({ summary, loading, onRefresh }: Props) {
  const [showRotationTooltip, setShowRotationTooltip] = useState(false);
  const [activeTab, setActiveTab] = useState("BREAKOUT");

  return (
    <div className="w-full flex flex-col sticky top-0 z-40" id="header-indices-container">
      {/* Top Navigation Bar in High Density Dark Theme */}
      <header className="min-h-14 border-b border-[#ffffff]/5 flex flex-col md:flex-row gap-3 md:gap-0 items-start md:items-center justify-between px-4 sm:px-6 py-3 md:py-0 backdrop-blur-[20px] bg-[rgba(10,15,25,0.82)] text-[#E0E0E0]" id="header-indices">
        <div className="flex items-center gap-3">
          <div className="bg-[#22C55E] p-1.5 rounded-md flex items-center justify-center shadow-[0_0_12px_rgba(34,197,94,0.25)]">
            <TrendingUp size={16} className="text-black" />
          </div>
          <h1 className="text-md font-bold tracking-tight text-white flex items-center gap-2 font-sans">
            STOCK YAARI <span className="text-[#00D4FF] text-[10px] font-mono px-1.5 py-0.5 border border-[#00D4FF]/30 bg-[#00D4FF]/10 rounded shadow-[0_0_8px_rgba(0,212,255,0.08)]">PRO AI</span>
          </h1>
        </div>

        {/* Global Market Ticker Indices */}
        <div className="flex flex-wrap items-center gap-4 md:gap-6 w-full md:w-auto">
          {summary ? (
            <div className="flex flex-wrap gap-4 md:gap-6 md:border-r border-hd-border md:pr-6">
              {/* Nifty 50 */}
              <div className="text-right" id="ticker-nifty">
                <p className="text-[9px] uppercase text-hd-gray-muted font-bold tracking-wider">NIFTY 50</p>
                <div className="flex items-center justify-end gap-1 font-mono text-xs font-bold">
                  <span className="text-white">
                    {summary.nifty.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                  </span>
                  <span className={summary.nifty.change >= 0 ? "text-hd-green" : "text-rose-500"}>
                    {summary.nifty.change >= 0 ? "+" : ""}{summary.nifty.changePercent.toFixed(2)}%
                  </span>
                </div>
              </div>

              {/* SENSEX */}
              <div className="text-right" id="ticker-sensex">
                <p className="text-[9px] uppercase text-hd-gray-muted font-bold tracking-wider">SENSEX</p>
                <div className="flex items-center justify-end gap-1 font-mono text-xs font-bold">
                  <span className="text-white">
                    {summary.sensex.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                  </span>
                  <span className={summary.sensex.change >= 0 ? "text-hd-green" : "text-rose-500"}>
                    {summary.sensex.change >= 0 ? "+" : ""}{summary.sensex.changePercent.toFixed(2)}%
                  </span>
                </div>
              </div>

              {/* COPPER FUTURES with sector rotation trigger warning */}
              <div 
                className="text-right cursor-help relative group" 
                id="ticker-copper"
                onClick={() => setShowRotationTooltip(!showRotationTooltip)}
              >
                <p className="text-[9px] uppercase text-amber-400 font-bold tracking-wider flex items-center justify-end gap-1">
                  COMEX COPPER <Info size={10} className="text-hd-gray-muted" />
                </p>
                <div className="flex items-center justify-end gap-1 font-mono text-xs font-bold">
                  <span className="text-amber-200">
                    ${summary.copper.price.toFixed(3)}
                  </span>
                  <span className={summary.copper.change >= 0 ? "text-hd-green" : "text-rose-500"}>
                    {summary.copper.change >= 0 ? "+" : ""}{summary.copper.changePercent.toFixed(2)}%
                  </span>
                </div>

                {/* Sector Rotation Copper Indicator Tooltip */}
                {showRotationTooltip && (
                  <div className="absolute top-10 right-0 w-80 bg-hd-panel border border-hd-orange/40 rounded-lg p-3.5 shadow-2xl text-left text-xs z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                    <p className="font-bold text-hd-orange mb-1 text-[11px] uppercase tracking-wider">Commodities Rotation Indicator</p>
                    <p className="text-hd-gray-light text-[11px] leading-relaxed">
                      Global LME/COMEX copper futures directly dictate Indian metal stock triggers. Since global trades occur 24/7, 
                      <strong> Hindustan Copper (HINDCOPPER)</strong> actions generally lag COMEX price trends by 3 to 5 hours, creating a massive quantitative trading arbitrage window!
                    </p>
                    <span className="block mt-2 font-mono text-[10px] text-hd-gray-muted text-right">Click to dismiss</span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="text-xs font-mono text-hd-gray-muted hidden md:block">
              Connecting terminal indexes...
            </div>
          )}

          <div className="flex items-center gap-3">
            <span className="flex h-2 w-2 rounded-full bg-hd-green animate-pulse"></span>
            <p className="text-[11px] font-bold text-hd-gray-muted tracking-wider uppercase font-mono">MARKET CAP: NSE/BSE</p>
          </div>
        </div>
      </header>

      {/* High Density Sub-Header & Controls Section */}
      <div className="min-h-11 bg-hd-panel/95 backdrop-blur border-b border-hd-border flex flex-col sm:flex-row gap-2 sm:gap-0 items-start sm:items-center justify-between px-4 sm:px-6 py-2 sm:py-0" id="indices-subbar">
        <div className="flex gap-4 sm:gap-6 h-full overflow-x-auto max-w-full">
          <button 
            type="button"
            onClick={() => setActiveTab("BREAKOUT")}
            className={`text-[11px] font-bold uppercase tracking-wider h-full flex items-center transition-all ${
              activeTab === "BREAKOUT" 
                ? "text-[#00D4FF] border-b-2 border-[#00D4FF]" 
                : "text-hd-gray-muted hover:text-white"
            }`}
          >
            STRATEGY: BREAKOUT + RSI
          </button>
          <button 
            type="button"
            onClick={() => setActiveTab("MOMENTUM")}
            className={`text-[11px] font-bold uppercase tracking-wider h-full flex items-center transition-all ${
              activeTab === "MOMENTUM" 
                ? "text-[#00D4FF] border-b-2 border-[#00D4FF]" 
                : "text-hd-gray-muted hover:text-white"
            }`}
          >
            VOL STANDARDS
          </button>
          <button 
            type="button"
            onClick={() => setActiveTab("SECTOR")}
            className={`text-[11px] font-bold uppercase tracking-wider h-full flex items-center transition-all ${
              activeTab === "SECTOR" 
                ? "text-[#00D4FF] border-b-2 border-[#00D4FF]" 
                : "text-hd-gray-muted hover:text-white"
            }`}
          >
            SECTOR ROTATIONS
          </button>
        </div>
        <div className="flex gap-2">
          {/* Refresh Action Trigger */}
          <button
            onClick={onRefresh}
            disabled={loading}
            className="bg-hd-border hover:bg-hd-border/80 text-[10px] px-2.5 py-1 rounded font-mono font-bold text-white transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            title="Refresh Stock Data"
            id="btn-refresh-market"
          >
            <RefreshCw size={11} className={loading ? "animate-spin text-[#00D4FF]" : ""} />
            REFRESH ENGINE
          </button>
          <span className="bg-[#00D4FF]/15 text-[#00D4FF] font-bold text-[9px] px-2.5 py-1 rounded uppercase tracking-wider border border-[#00D4FF]/30 flex items-center gap-1 shadow-[0_0_10px_rgba(0,212,255,0.08)]">
            <Activity size={11} />
            Quant live
          </span>
        </div>
      </div>
    </div>
  );
}
