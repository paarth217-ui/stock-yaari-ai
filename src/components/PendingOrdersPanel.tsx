import { useCallback, useEffect, useMemo, useState } from "react";
import { LoaderCircle, RefreshCw, XCircle } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { apiFetch } from "../lib/api";

type TradeOrder = {
  id: string;
  symbol: string;
  product_type: "DELIVERY" | "INTRADAY";
  side: "BUY" | "SELL" | "SHORT" | "COVER";
  order_type: "MARKET" | "LIMIT";
  quantity: number | string;
  requested_price: number | string | null;
  execution_price: number | string | null;
  last_observed_price: number | string | null;
  status: "AWAITING" | "TRIGGERED" | "FILLED" | "CANCELLED" | "REJECTED" | "EXPIRED";
  created_at: string;
};

type OrdersResponse = { orders: TradeOrder[] };

const money = (value: number | string | null | undefined) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0
    ? `Rs ${numeric.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
    : "--";
};

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || body?.message || `Request failed (${response.status})`);
  return body as T;
}

export default function PendingOrdersPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const auth = useAuth();
  const [orders, setOrders] = useState<TradeOrder[]>([]);
  const [filter, setFilter] = useState<"ALL" | "AWAITING" | "DELIVERY" | "INTRADAY" | "FILLED" | "CANCELLED">("AWAITING");
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await parseJsonResponse<OrdersResponse>(await apiFetch("/api/orders", { credentials: "same-origin" }));
      setOrders(data.orders || []);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Orders unavailable");
      setOrders([]);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => { void loadOrders(); }, [loadOrders, refreshKey]);

  const visibleOrders = useMemo(() => {
    if (filter === "ALL") return orders;
    if (filter === "DELIVERY" || filter === "INTRADAY") return orders.filter(order => order.product_type === filter);
    return orders.filter(order => order.status === filter);
  }, [orders, filter]);

  const cancelOrder = async (orderId: string) => {
    setBusyId(orderId);
    try {
      await parseJsonResponse(await apiFetch(`/api/orders/${encodeURIComponent(orderId)}`, {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "x-csrf-token": auth.csrfToken }
      }));
      await loadOrders(true);
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "Cancel failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.025]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div>
          <h3 className="font-black text-white">Pending & Recent Orders</h3>
          <p className="text-xs text-slate-500">Delivery and intraday limit orders wait here until target price is reached.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(["AWAITING", "ALL", "DELIVERY", "INTRADAY", "FILLED", "CANCELLED"] as const).map(item => (
            <button
              key={item}
              type="button"
              onClick={() => setFilter(item)}
              className={`rounded-lg border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${filter === item ? "border-cyan-400 bg-cyan-400/15 text-cyan-200" : "border-white/10 text-slate-400 hover:text-white"}`}
            >
              {item}
            </button>
          ))}
          <button onClick={() => void loadOrders()} className="rounded-lg border border-white/10 p-2 text-slate-400 hover:text-white" aria-label="Refresh orders">
            <RefreshCw size={14} />
          </button>
        </div>
      </div>
      {error && <p className="m-4 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs text-red-300">{error}</p>}
      {loading ? (
        <div className="flex justify-center py-10 text-slate-400"><LoaderCircle className="mr-2 animate-spin" /> Loading orders...</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-xs">
            <thead className="text-left uppercase tracking-wider text-slate-500">
              <tr>{["Symbol", "Product", "Side", "Order", "Qty", "Live", "Target", "Status", "Created", "Action"].map(header => <th key={header} className="px-4 py-3">{header}</th>)}</tr>
            </thead>
            <tbody>
              {visibleOrders.map(order => (
                <tr key={order.id} className="border-t border-white/[0.06] text-slate-300">
                  <td className="px-4 py-3 font-black text-white">{order.symbol}</td>
                  <td className="px-4 py-3">{order.product_type}</td>
                  <td className={`px-4 py-3 font-black ${order.side === "BUY" || order.side === "COVER" ? "text-emerald-300" : "text-red-300"}`}>{order.side}</td>
                  <td className="px-4 py-3">{order.order_type}</td>
                  <td className="px-4 py-3 font-mono">{order.quantity}</td>
                  <td className="px-4 py-3 font-mono">{money(order.execution_price ?? order.last_observed_price)}</td>
                  <td className="px-4 py-3 font-mono">{money(order.requested_price)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-1 text-[10px] font-black ${order.status === "AWAITING" ? "bg-amber-400/15 text-amber-200" : order.status === "FILLED" ? "bg-emerald-400/15 text-emerald-200" : "bg-slate-400/15 text-slate-300"}`}>
                      {order.status === "AWAITING" ? "AWAITING TARGET" : order.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-500">{new Date(order.created_at).toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3">
                    {order.status === "AWAITING" ? (
                      <button
                        onClick={() => void cancelOrder(order.id)}
                        disabled={busyId === order.id}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-400/15 px-3 py-1.5 font-black text-red-300 disabled:opacity-50"
                      >
                        <XCircle size={13} /> {busyId === order.id ? "CANCELLING" : "CANCEL"}
                      </button>
                    ) : <span className="text-slate-600">--</span>}
                  </td>
                </tr>
              ))}
              {visibleOrders.length === 0 && <tr><td colSpan={10} className="px-4 py-8 text-center text-slate-500">No orders in this view.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
