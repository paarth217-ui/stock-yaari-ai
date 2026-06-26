import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, LoaderCircle, X } from "lucide-react";

export type PaperOrderDirection = "BUY" | "SHORT";

type PortfolioSnapshot = {
  virtual_balance: string | number;
  leverage?: string | number;
};

type OpenPosition = {
  margin_blocked: string | number;
};

interface PaperOrderModalProps {
  open: boolean;
  userId: string;
  symbol: string;
  direction: PaperOrderDirection;
  initialPrice?: number;
  sharedCash: number;
  onClose: () => void;
  onPlaced: (result: {
    marginRequired?: number;
    localPosition?: {
      symbol: string;
      direction: PaperOrderDirection;
      quantity: number;
      price: number;
      marginRequired: number;
    };
  }) => void;
}

const money = (value: number) => `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default function PaperOrderModal({
  open,
  userId,
  symbol,
  direction,
  initialPrice = 0,
  sharedCash,
  onClose,
  onPlaced
}: PaperOrderModalProps) {
  const [livePrice, setLivePrice] = useState(initialPrice);
  const [quantity, setQuantity] = useState(1);
  const [portfolio, setPortfolio] = useState<PortfolioSnapshot | null>(null);
  const [blockedMargin, setBlockedMargin] = useState(0);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dbFallbackMode, setDbFallbackMode] = useState(false);

  useEffect(() => {
    if (!open || !symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDbFallbackMode(false);
    setLivePrice(initialPrice);

    Promise.all([
      fetch(`/api/stock/${encodeURIComponent(symbol)}?timeframe=1D`).then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body?.error || "Live price unavailable");
        return Number(body.currentPrice ?? body.close);
      }),
      fetch(`/api/paper/portfolio?userId=${encodeURIComponent(userId)}`).then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body?.error || "Paper portfolio unavailable");
        return body as { portfolio: PortfolioSnapshot; openPositions: OpenPosition[] };
      }).catch(() => {
        if (!cancelled) setDbFallbackMode(true);
        return null;
      })
    ])
      .then(([price, snapshot]) => {
        if (cancelled) return;
        if (!Number.isFinite(price) || price <= 0) throw new Error("Live price unavailable");
        const blocked = (snapshot?.openPositions || []).reduce((sum, position) => sum + Number(position.margin_blocked || 0), 0);
        const balance = Number(snapshot?.portfolio?.virtual_balance || sharedCash);
        const leverage = Number(snapshot?.portfolio?.leverage || 3);
        const available = Math.max(0, balance * leverage - blocked);
        setLivePrice(price);
        setPortfolio(snapshot?.portfolio || { virtual_balance: sharedCash, leverage: 3 });
        setBlockedMargin(blocked);
        setQuantity(Math.max(1, Math.floor(available / price)));
      })
      .catch(fetchError => {
        if (!cancelled) setError(fetchError instanceof Error ? fetchError.message : "Paper order data unavailable");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, symbol, userId, initialPrice]);

  const tradeValue = quantity * livePrice;
  const marginRequired = tradeValue / 3;
  const availableMargin = portfolio
    ? Math.max(0, sharedCash * Number(portfolio.leverage || 3) - blockedMargin)
    : Math.max(0, sharedCash * 3 - blockedMargin);
  const insufficient = marginRequired > availableMargin;
  const DirectionIcon = direction === "BUY" ? ArrowUp : ArrowDown;

  const confirmOrder = async () => {
    if (quantity < 1 || insufficient || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/paper/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, symbol, type: direction, quantity, sharedCash })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = body?.error || "Paper order failed";
        if (String(message).includes("DATABASE_URL")) {
          onPlaced({
            marginRequired,
            localPosition: {
              symbol,
              direction,
              quantity,
              price: livePrice,
              marginRequired
            }
          });
          onClose();
          return;
        }
        throw new Error(message);
      }
      onPlaced(body);
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Paper order failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Paper order">
      <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#081524] p-5 shadow-[0_30px_100px_rgba(0,0,0,.7)]">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.24em] text-cyan-400">3× Intraday Paper Order</p>
            <h2 className="mt-1 flex items-center gap-2 text-xl font-black text-white">
              <DirectionIcon size={20} className={direction === "BUY" ? "text-emerald-400" : "text-rose-400"} />
              {symbol} · {direction}
            </h2>
          </div>
          <button onClick={onClose} className="rounded-lg border border-white/10 p-2 text-slate-400 hover:text-white" aria-label="Close"><X size={16} /></button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-sm text-slate-400"><LoaderCircle className="animate-spin" size={18} /> Fetching live price and margin...</div>
        ) : (
          <div className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-xs text-slate-500">Live price</span><strong className="font-mono text-white">{money(livePrice)}</strong></div>
              <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-xs text-slate-500">Available margin</span><strong className="font-mono text-cyan-300">{money(availableMargin)}</strong></div>
            </div>
            {dbFallbackMode && (
              <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">
                Paper trading database is not configured. This order will use the local session cash fallback only.
              </p>
            )}
            <label className="block text-xs font-bold text-slate-300">
              Quantity
              <input
                type="number"
                min={1}
                step={1}
                value={quantity}
                onChange={event => setQuantity(Math.max(1, Math.floor(Number(event.target.value) || 1)))}
                className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-3 font-mono text-white outline-none focus:border-cyan-400/50"
              />
            </label>
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
              <div className="flex justify-between gap-3 text-slate-400"><span>Trade value</span><strong className="font-mono text-white">{money(tradeValue)}</strong></div>
              <div className="mt-2 flex justify-between gap-3 text-slate-400"><span>Margin required</span><strong className="font-mono text-amber-300">{money(marginRequired)}</strong></div>
            </div>
            {insufficient && <p className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-bold text-red-300">Insufficient paper margin. Reduce the quantity.</p>}
            {error && <p className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-300">{error}</p>}
            <div className="grid grid-cols-2 gap-3">
              <button onClick={onClose} className="rounded-xl border border-white/10 py-3 text-sm font-bold text-slate-300">Cancel</button>
              <button
                onClick={confirmOrder}
                disabled={insufficient || submitting || livePrice <= 0}
                className={`rounded-xl py-3 text-sm font-black text-black disabled:cursor-not-allowed disabled:opacity-40 ${direction === "BUY" ? "bg-emerald-400" : "bg-rose-400"}`}
              >
                {submitting ? "Placing..." : "Confirm Paper Trade"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
