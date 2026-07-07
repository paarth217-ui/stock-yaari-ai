import type { Dispatch, SetStateAction } from "react";

export type SectorHeatmapPeriod = "day" | "week" | "month" | "quarter" | "year";

type SectorLeaderView = {
  sector: string;
  avgChange: number;
  avgScore: number;
  count: number;
  leaders: Array<{ ticker: string; changePercent: number }>;
};

type TreemapTile = SectorLeaderView & {
  x: number;
  y: number;
  width: number;
  height: number;
  value: number;
  rank: number;
};

type MarketsPanelProps = {
  visibleSectorCount: number;
  sectorPeriod: SectorHeatmapPeriod;
  setSectorPeriod: Dispatch<SetStateAction<SectorHeatmapPeriod>>;
  sectorHeatmapLoading: boolean;
  sectorSearch: string;
  setSectorSearch: Dispatch<SetStateAction<string>>;
  sectorMetric: string;
  setSectorMetric: Dispatch<SetStateAction<string>>;
  sectorTreemapTiles: TreemapTile[];
  openStockDetail: (ticker: string) => void;
};

function getSectorHeatColor(change: number) {
  if (change >= 4) return "bg-emerald-700/95 text-white";
  if (change >= 2) return "bg-emerald-600/90 text-white";
  if (change >= 0.5) return "bg-emerald-500/75 text-[#03130b]";
  if (change > -0.5) return "bg-slate-600/70 text-white";
  if (change > -2) return "bg-red-500/75 text-white";
  if (change > -4) return "bg-red-700/85 text-white";
  return "bg-red-950/95 text-white";
}

export function MarketsPanel({
  visibleSectorCount,
  sectorPeriod,
  setSectorPeriod,
  sectorHeatmapLoading,
  sectorSearch,
  setSectorSearch,
  sectorMetric,
  setSectorMetric,
  sectorTreemapTiles,
  openStockDetail
}: MarketsPanelProps) {
  return (
    <section className="mb-5 rounded-[28px] border border-[#00B7FF]/20 bg-[#081322] p-4 shadow-[0_24px_90px_rgba(0,0,0,.26)]">
      <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-widest text-[#00B7FF]">Markets</p>
          <h2 className="text-2xl font-black">Sector Heatmap</h2>
          <p className="text-sm text-slate-400">Treemap view of sector leadership and weakness from the live scanner universe.</p>
        </div>
        <span className="rounded-2xl border border-white/10 px-3 py-2 text-xs font-bold text-slate-400">{visibleSectorCount} sectors tracked</span>
      </div>
      <div className="mb-3 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap gap-2">
          {(["day", "week", "month", "quarter", "year"] as SectorHeatmapPeriod[]).map(period => (
            <button
              key={period}
              type="button"
              onClick={() => setSectorPeriod(period)}
              className={`rounded-xl border px-3 py-2 text-xs font-black capitalize transition ${sectorPeriod === period ? "border-[#00B7FF]/60 bg-[#00B7FF]/20 text-[#BFEFFF]" : "border-white/10 bg-white/[0.04] text-slate-400 hover:text-white"}`}
            >
              {period}
            </button>
          ))}
        </div>
        {sectorHeatmapLoading && <span className="text-xs font-bold text-[#00B7FF]">Updating period data...</span>}
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
          <input
            value={sectorSearch}
            onChange={event => setSectorSearch(event.target.value)}
            className="min-w-0 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs outline-none placeholder:text-slate-500"
            placeholder="Search sector..."
          />
          <select
            value={sectorMetric}
            onChange={event => setSectorMetric(event.target.value)}
            className="rounded-xl border border-white/10 bg-[#0A1728] px-3 py-2 text-xs font-bold text-slate-200 outline-none"
          >
            <option value="performance">Performance %</option>
            <option value="relativeStrength">Relative Strength</option>
            <option value="momentumScore">Momentum Score</option>
            <option value="volumeExpansion">Volume Expansion</option>
          </select>
        </div>
      </div>
      <div className="relative h-[68vh] min-h-[520px] overflow-auto rounded-2xl border border-white/10 bg-[#08111f] p-0.5 md:overflow-hidden">
        {sectorTreemapTiles.map(tile => {
          const cellArea = tile.width * tile.height;
          const large = cellArea > 850;
          const medium = cellArea > 420;
          const sectorFontSize = Math.max(9, Math.min(14, cellArea / 800));
          const bullish = tile.leaders.filter(stock => stock.changePercent >= 0).length;
          const bearish = tile.leaders.length - bullish;
          const topGainers = tile.leaders
            .filter(stock => stock.changePercent >= 0)
            .slice(0, 3)
            .map(stock => `${stock.ticker.replace(".NS", "").replace(".BO", "")} +${stock.changePercent.toFixed(2)}%`);
          const topLosers = tile.leaders
            .filter(stock => stock.changePercent < 0)
            .slice(0, 3)
            .map(stock => `${stock.ticker.replace(".NS", "").replace(".BO", "")} ${stock.changePercent.toFixed(2)}%`);
          const tooltip = [
            `${tile.sector}`,
            `Sector Strength: ${tile.avgChange >= 0 ? "+" : ""}${tile.avgChange.toFixed(2)}%`,
            `Sector Rank: #${tile.rank}`,
            `Bullish Stocks: ${bullish}`,
            `Bearish Stocks: ${bearish}`,
            `Average RS Score: ${Math.round(tile.avgScore)}/100`,
            `Top Gainers: ${topGainers.join(", ") || "None"}`,
            `Top Losers: ${topLosers.join(", ") || "None"}`
          ].join("\n");

          return (
            <div
              key={tile.sector}
              title={tooltip}
              aria-label={`${tile.sector}: ${tile.avgChange >= 0 ? "+" : ""}${tile.avgChange.toFixed(2)}%, ${tile.count} stocks`}
              className={`absolute overflow-hidden rounded-lg border border-white/[0.08] shadow-inner transition-all duration-500 hover:z-10 hover:scale-[1.01] hover:border-white/30 ${medium ? "p-3" : "p-1"} ${getSectorHeatColor(tile.avgChange)}`}
              style={{
                left: `${tile.x}%`,
                top: `${tile.y}%`,
                width: `${tile.width}%`,
                height: `${tile.height}%`
              }}
            >
              <div className="flex h-full min-h-0 flex-col justify-center">
                <div className="min-w-0 text-center">
                  <h3
                    title={tile.sector}
                    className="block w-full break-words font-black uppercase tracking-normal"
                    style={{ fontSize: `${sectorFontSize}px`, lineHeight: 1.1, overflowWrap: "anywhere" }}
                  >
                    {tile.sector}
                  </h3>
                  {medium && (
                    <strong className={`mt-1 block font-mono ${large ? "text-3xl" : "text-lg"}`}>
                      {tile.avgChange >= 0 ? "+" : ""}{tile.avgChange.toFixed(2)}%
                    </strong>
                  )}
                  {large && <p className="mt-1 text-xs font-bold opacity-80">{tile.count} stocks</p>}
                </div>
                {large && (
                  <div className="mt-3 space-y-1">
                    {tile.leaders.slice(0, 3).map(stock => (
                      <button
                        key={`${tile.sector}-${stock.ticker}`}
                        type="button"
                        onClick={() => openStockDetail(stock.ticker)}
                        className="flex w-full items-center justify-between rounded-md bg-black/15 px-2 py-1 text-left text-xs font-black backdrop-blur transition hover:bg-black/25"
                      >
                        <span>{stock.ticker.replace(".NS", "").replace(".BO", "")}</span>
                        <span>{stock.changePercent >= 0 ? "+" : ""}{stock.changePercent.toFixed(2)}%</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {sectorTreemapTiles.length === 0 && (
          <div className="grid h-full place-items-center rounded-2xl border border-dashed border-white/10 text-sm text-slate-500">
            No sector data matched this search.
          </div>
        )}
      </div>
    </section>
  );
}
