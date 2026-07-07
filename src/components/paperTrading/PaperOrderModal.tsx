import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, LoaderCircle, X } from "lucide-react";
import { useAuth } from "../../auth/AuthContext";
import { apiFetch } from "../../lib/api";

export type PaperOrderDirection = "BUY" | "SHORT";
export type PaperProductType = "DELIVERY" | "INTRADAY";
export type PaperOrderType = "MARKET" | "LIMIT";

type WalletSnapshot = {
  availableCash: number;
  intradayBuyingPower: number;
  blockedDeliveryCash: number;
  blockedIntradayMargin: number;
  leverage: number;
};

interface PaperOrderModalProps {
  open: boolean;
  symbol: string;
  direction: PaperOrderDirection;
  productType?: PaperProductType;
  initialPrice?: number;
  onClose: () => void;
  onPlaced: (result: { status?: string; message?: string }) => void;
}

const money = (value: number) => `Rs ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const CSRF_COOKIE = "finpulse_csrf";
const LEGACY_CSRF_COOKIE = "stockyaari_csrf";

function readCookie(name: string): string {
  return document.cookie
    .split("; ")
    .find(row => row.startsWith(`${name}=`))
    ?.split("=")[1] || "";
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || body?.message || `Request failed (${response.status})`);
  return body as T;
}

export default function PaperOrderModal({
  open,
  symbol,
  direction,
  productType = "INTRADAY",
  initialPrice = 0,
  onClose,
  onPlaced
}: PaperOrderModalProps) {
  const auth = useAuth();
  const [livePrice, setLivePrice] = useState(initialPrice);
  const [quantity, setQuantity] = useState(1);
  const [selectedProduct, setSelectedProduct] = useState<PaperProductType>(productType);
  const [orderType, setOrderType] = useState<PaperOrderType>("MARKET");
  const [targetPrice, setTargetPrice] = useState(initialPrice ? String(initialPrice) : "");
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !symbol) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelectedProduct(productType);
    setOrderType("MARKET");
    setTargetPrice(initialPrice ? String(initialPrice) : "");
    setLivePrice(initialPrice);

    Promise.allSettled([
      apiFetch(`/api/stock/${encodeURIComponent(symbol)}?timeframe=1D`, { credentials: "same-origin" }).then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body?.error || "Live price unavailable");
        return Number(body.currentPrice ?? body.close);
      }),
      apiFetch("/api/orders/wallet", { credentials: "same-origin" }).then(response => parseJsonResponse<{ wallet: WalletSnapshot }>(response))
    ])
      .then(results => {
        if (cancelled) return;
        const priceResult = results[0];
        const walletResult = results[1];
        const price = priceResult.status === "fulfilled" && Number.isFinite(priceResult.value) && priceResult.value > 0
          ? priceResult.value
          : initialPrice;
        if (!Number.isFinite(price) || price <= 0) {
          throw new Error(priceResult.status === "rejected" && priceResult.reason instanceof Error ? priceResult.reason.message : "Live price unavailable");
        }
        if (walletResult.status === "rejected") {
          throw new Error(walletResult.reason instanceof Error ? walletResult.reason.message : "Trading wallet unavailable");
        }
        if (priceResult.status === "rejected") {
          setError("Live detail feed unavailable; using scanner price for order preview.");
        }
        if (!Number.isFinite(price) || price <= 0) throw new Error("Live price unavailable");
        setLivePrice(price);
        setTargetPrice(String(price));
        const walletResponse = walletResult.value;
        setWallet(walletResponse.wallet);
        const defaultCash = productType === "DELIVERY"
          ? walletResponse.wallet.availableCash
          : walletResponse.wallet.intradayBuyingPower;
        setQuantity(Math.max(1, Math.floor(defaultCash / price)));
      })
      .catch(fetchError => {
        if (!cancelled) setError(fetchError instanceof Error ? fetchError.message : "Order data unavailable");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, symbol, productType, initialPrice]);

  const requestedPrice = orderType === "LIMIT" ? Number(targetPrice) : livePrice;
  const tradeValue = quantity * (Number.isFinite(requestedPrice) && requestedPrice > 0 ? requestedPrice : livePrice);
  const reserveRequired = selectedProduct === "DELIVERY" ? tradeValue : tradeValue / 3;
  const available = selectedProduct === "DELIVERY"
    ? Number(wallet?.availableCash || 0)
    : Number(wallet?.intradayBuyingPower || 0);
  const insufficient = reserveRequired > available;
  const invalidLimit = orderType === "LIMIT" && (!Number.isFinite(requestedPrice) || requestedPrice <= 0);
  const DirectionIcon = direction === "BUY" ? ArrowUp : ArrowDown;
  const statusText = useMemo(() => {
    if (orderType === "LIMIT") return "Will wait until live price reaches target";
    return "Will execute immediately at live market price";
  }, [orderType]);

  const confirmOrder = async () => {
    if (quantity < 1 || insufficient || invalidLimit || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await apiFetch("/api/orders", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "x-csrf-token": auth.csrfToken || readCookie(CSRF_COOKIE) || readCookie(LEGACY_CSRF_COOKIE)
        },
        body: JSON.stringify({
          symbol,
          productType: selectedProduct,
          side: direction,
          orderType,
          quantity,
          requestedPrice: orderType === "LIMIT" ? requestedPrice : undefined
        })
      });
      const body = await parseJsonResponse<{ order?: { status?: string }; message?: string }>(response);
      onPlaced({ status: body.order?.status, message: body.message });
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Order failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Trading order">
      <div className="w-full max-w-xl rounded-2xl border border-white/10 bg-[#081524] p-5 shadow-[0_30px_100px_rgba(0,0,0,.7)]">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.24em] text-cyan-400">Unified Trading Order</p>
            <h2 className="mt-1 flex items-center gap-2 text-xl font-black text-white">
              <DirectionIcon size={20} className={direction === "BUY" ? "text-emerald-400" : "text-rose-400"} />
              {symbol} · {direction}
            </h2>
            <p className="mt-1 text-xs text-slate-400">{statusText}</p>
          </div>
          <button onClick={onClose} className="rounded-lg border border-white/10 p-2 text-slate-400 hover:text-white" aria-label="Close"><X size={16} /></button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-sm text-slate-400"><LoaderCircle className="animate-spin" size={18} /> Fetching live price and wallet...</div>
        ) : (
          <div className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-1">
              {(["DELIVERY", "INTRADAY"] as const).map(product => (
                <button
                  key={product}
                  type="button"
                  onClick={() => setSelectedProduct(product)}
                  disabled={direction === "SHORT" && product === "DELIVERY"}
                  className={`rounded-xl px-3 py-2 text-xs font-black transition disabled:cursor-not-allowed disabled:opacity-40 ${selectedProduct === product ? "bg-cyan-400 text-black" : "text-slate-300 hover:bg-white/[0.06]"}`}
                >
                  {product === "DELIVERY" ? "Delivery / Long-term" : "Intraday 3x"}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-1">
              {(["MARKET", "LIMIT"] as const).map(type => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setOrderType(type)}
                  className={`rounded-xl px-3 py-2 text-xs font-black transition ${orderType === type ? "bg-emerald-400 text-black" : "text-slate-300 hover:bg-white/[0.06]"}`}
                >
                  {type === "MARKET" ? "Market Order" : "Limit Order"}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-xs text-slate-500">Live price</span><strong className="font-mono text-white">{money(livePrice)}</strong></div>
              <div className="rounded-xl bg-white/[0.04] p-3"><span className="block text-xs text-slate-500">{selectedProduct === "DELIVERY" ? "Available cash" : "Intraday buying power"}</span><strong className="font-mono text-cyan-300">{money(available)}</strong></div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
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
              <label className="block text-xs font-bold text-slate-300">
                Target Price
                <input
                  type="number"
                  min={0}
                  step={0.05}
                  value={targetPrice}
                  onChange={event => setTargetPrice(event.target.value)}
                  disabled={orderType === "MARKET"}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-3 font-mono text-white outline-none focus:border-cyan-400/50 disabled:cursor-not-allowed disabled:opacity-50"
                />
              </label>
            </div>

            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm">
              <div className="flex justify-between gap-3 text-slate-400"><span>Trade value</span><strong className="font-mono text-white">{money(tradeValue)}</strong></div>
              <div className="mt-2 flex justify-between gap-3 text-slate-400"><span>{selectedProduct === "DELIVERY" ? "Cash blocked" : "Margin required"}</span><strong className="font-mono text-amber-300">{money(reserveRequired)}</strong></div>
              {orderType === "LIMIT" && <div className="mt-2 flex justify-between gap-3 text-slate-400"><span>Status after confirm</span><strong className="font-mono text-cyan-300">AWAITING TARGET</strong></div>}
            </div>

            {insufficient && <p className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-bold text-red-300">Insufficient {selectedProduct === "DELIVERY" ? "cash" : "intraday margin"}. Reduce quantity or target price.</p>}
            {invalidLimit && <p className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-bold text-red-300">Enter a valid limit target price.</p>}
            {error && <p className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-300">{error}</p>}

            <div className="grid grid-cols-2 gap-3">
              <button onClick={onClose} className="rounded-xl border border-white/10 py-3 text-sm font-bold text-slate-300">Cancel</button>
              <button
                onClick={confirmOrder}
                disabled={insufficient || invalidLimit || submitting || livePrice <= 0}
                className={`rounded-xl py-3 text-sm font-black text-black disabled:cursor-not-allowed disabled:opacity-40 ${direction === "BUY" ? "bg-emerald-400" : "bg-rose-400"}`}
              >
                {submitting ? "Placing..." : orderType === "LIMIT" ? "Place Awaiting Order" : "Confirm Market Order"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
