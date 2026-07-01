import type { ReactNode } from "react";
import { ChevronRight, Sparkles } from "lucide-react";
import type { StockData } from "../../types";
import { stripExchangeSuffix, tickersMatch } from "./marketHelpers";

type TopPick = {
  ticker: string;
  changePercent: number;
  momentumScore: number;
};

type TopPicksPanelProps = {
  scannerLoading: boolean;
  topScannerPicks: TopPick[];
  selectedTicker?: string;
  stocks: StockData[];
  dashboardFocusStock: StockData | null;
  onSelectPick: (ticker: string) => void;
  onViewAll: () => void;
  renderSparkline: (stock: TopPick, matchedStock: StockData | null) => ReactNode;
};

export function TopPicksPanel({
  scannerLoading,
  topScannerPicks,
  selectedTicker,
  stocks,
  dashboardFocusStock,
  onSelectPick,
  onViewAll,
  renderSparkline
}: TopPicksPanelProps) {
  return (
    <section className="mt-5 rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-4 shadow-[0_26px_90px_rgba(0,0,0,.28)]">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-black tracking-tight"><Sparkles className="text-[#00B7FF]" /> Today's Top 5 AI Picks</h2>
          <p className="text-sm text-slate-400">Institutional scanner ranked by liquidity, trend, RS, volume, ADX, RSI, ATR and live OHLCV validation.</p>
        </div>
        <button onClick={onViewAll} className="hidden items-center gap-2 rounded-2xl border border-white/10 px-4 py-2 text-sm font-bold text-[#00B7FF] md:flex">
          View All Picks <ChevronRight size={16} />
        </button>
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
          const isSelected = selectedTicker === stock.ticker;
          const matchedStock = stocks.find(item => tickersMatch(item.ticker, stock.ticker)) || dashboardFocusStock;
          return (
            <button
              key={stock.ticker}
              type="button"
              onClick={() => onSelectPick(stock.ticker)}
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
                {renderSparkline(stock, matchedStock || null)}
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
  );
}
