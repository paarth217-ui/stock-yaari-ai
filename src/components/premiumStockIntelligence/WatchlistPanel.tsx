import type { StockData } from "../../types";
import { stripExchangeSuffix, tickersMatch } from "./marketHelpers";

type WatchlistPanelProps = {
  watchlist: string[];
  stocks: StockData[];
  onViewAll: () => void;
  onOpenStock: (ticker: string) => void;
  idPrefix: string;
};

export function WatchlistPanel({
  watchlist,
  stocks,
  onViewAll,
  onOpenStock,
  idPrefix
}: WatchlistPanelProps) {
  return (
    <div className="rounded-[28px] border border-white/10 bg-[#0A1728]/80 p-5">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-black">Watchlist ({watchlist.length})</h3>
        <button onClick={onViewAll} className="text-xs font-black text-[#00B7FF]">View All</button>
      </div>
      <div className="space-y-2 text-xs">
        {watchlist.slice(0, 5).map(ticker => {
          const watched = stocks.find(item => tickersMatch(item.ticker, ticker));
          return (
            <button
              key={`${idPrefix}-watch-${ticker}`}
              onClick={() => onOpenStock(watched?.ticker || ticker)}
              className="compact-fit-row w-full min-w-0 rounded-2xl bg-white/[0.04] p-3 text-left hover:bg-white/[0.07]"
            >
              <span>
                <strong className="block text-white">{stripExchangeSuffix(watched?.ticker || ticker)}</strong>
                <span className="block truncate text-slate-500">{watched?.name || "Saved ticker"}</span>
              </span>
              <strong className={watched && watched.changePercent >= 0 ? "text-emerald-400" : watched && watched.changePercent < 0 ? "text-red-400" : "text-slate-400"}>
                {watched ? `${watched.changePercent >= 0 ? "+" : ""}${watched.changePercent.toFixed(2)}%` : "--"}
              </strong>
            </button>
          );
        })}
        {watchlist.length === 0 && (
          <p className="rounded-2xl border border-dashed border-white/10 p-3 text-slate-500">No watchlist stocks yet.</p>
        )}
      </div>
    </div>
  );
}
