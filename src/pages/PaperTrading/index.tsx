import { useCallback, useEffect, useMemo, useState } from "react";
import { Clock3, LoaderCircle, RefreshCw, RotateCcw, WalletCards } from "lucide-react";
import { useAuth } from "../../auth/AuthContext";
import PendingOrdersPanel from "../../components/PendingOrdersPanel";
import { apiFetch } from "../../lib/api";

type Portfolio = { id: string; shared_cash_balance?: string | number; virtual_balance: string | number; leverage: string | number };
export type PaperUiPosition = {
  id: string;
  symbol: string;
  position_type: "LONG" | "SHORT";
  quantity: number;
  avg_entry_price: string | number;
  current_price: string | number;
  unrealised_pnl: string | number;
  margin_blocked: string | number;
};
export type PaperUiTrade = {
  id: string;
  symbol: string;
  trade_type: "BUY" | "SELL" | "SHORT" | "COVER";
  quantity: number;
  price: string | number;
  realised_pnl: string | number;
  auto_squared_off: boolean;
  created_at: string;
};

interface PaperTradingPageProps {
  sharedCash: number;
  onSharedCashChange: (balance: number) => void;
  refreshKey?: number;
  localPositions?: PaperUiPosition[];
  localTrades?: PaperUiTrade[];
  onLocalExit?: (position: PaperUiPosition) => void;
}

const money = (value: number) => `Rs ${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

function istClock() {
  return new Date(Date.now() + 330 * 60_000);
}

function marketIsOpenForPaperPolling() {
  const now = istClock();
  const day = now.getUTCDay();
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  return day >= 1 && day <= 5 && minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 20;
}

function squareOffCountdown() {
  const now = istClock();
  const target = new Date(now);
  target.setUTCHours(15, 20, 0, 0);
  while (target.getTime() <= now.getTime() || target.getUTCDay() === 0 || target.getUTCDay() === 6) {
    target.setUTCDate(target.getUTCDate() + 1);
    target.setUTCHours(15, 20, 0, 0);
  }
  const seconds = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return [hours, minutes, remainingSeconds].map(value => String(value).padStart(2, "0")).join(":");
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error || body?.message || `Request failed (${response.status})`);
  return body as T;
}

export default function PaperTradingPage({ sharedCash, onSharedCashChange, refreshKey = 0, localPositions = [], localTrades = [], onLocalExit }: PaperTradingPageProps) {
  const auth = useAuth();
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [positions, setPositions] = useState<PaperUiPosition[]>([]);
  const [trades, setTrades] = useState<PaperUiTrade[]>([]);
  const [countdown, setCountdown] = useState(squareOffCountdown());
  const [loading, setLoading] = useState(true);
  const [busySymbol, setBusySymbol] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const loadPortfolio = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const body = await parseJsonResponse<{ portfolio: Portfolio; openPositions: PaperUiPosition[]; todayTrades: PaperUiTrade[] }>(
        await apiFetch("/api/paper/portfolio", { credentials: "same-origin" })
      );
      setPortfolio(body.portfolio);
      setPositions(body.openPositions || []);
      setTrades(body.todayTrades || []);
      const sharedBalance = Number(body.portfolio?.shared_cash_balance);
      if (Number.isFinite(sharedBalance)) onSharedCashChange(sharedBalance);
      setError(null);
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : "Paper portfolio unavailable";
      setError(message.includes("userId is required") ? "Paper trading server is running an old route. Restart the dev server to use authenticated shared-wallet trading." : message);
      setPositions([]);
      setTrades([]);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [onSharedCashChange]);

  const updatePnl = useCallback(async () => {
    try {
      const body = await parseJsonResponse<{ positions: PaperUiPosition[] }>(
        await apiFetch("/api/paper/pnl/update", { credentials: "same-origin" })
      );
      setPositions(body.positions || []);
    } catch (pollError) {
      setError(pollError instanceof Error ? pollError.message : "P&L update failed");
    }
  }, []);

  useEffect(() => { void loadPortfolio(); }, [loadPortfolio, refreshKey]);

  useEffect(() => {
    const clock = window.setInterval(() => setCountdown(squareOffCountdown()), 1000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!marketIsOpenForPaperPolling()) return;
    const poll = window.setInterval(() => void updatePnl(), 10_000);
    return () => window.clearInterval(poll);
  }, [updatePnl]);

  const displayPositions = positions.length > 0 ? positions : localPositions;
  const displayTrades = trades.length > 0 ? trades : localTrades;
  const dayPnl = displayPositions.reduce((sum, position) => sum + Number(position.unrealised_pnl || 0), 0)
    + displayTrades.reduce((sum, trade) => sum + Number(trade.realised_pnl || 0) - Number(trade.trade_type === "SELL" || trade.trade_type === "COVER" ? 20 : 0), 0);
  const marginUsed = displayPositions.reduce((sum, position) => sum + Number(position.margin_blocked || 0), 0);
  const balance = Number(portfolio?.shared_cash_balance ?? sharedCash);
  const leverage = Number(portfolio?.leverage || 3);
  const availableMargin = Math.max(0, balance * leverage - marginUsed);

  const exitPosition = async (position: PaperUiPosition) => {
    if (position.id.startsWith("local-")) {
      onLocalExit?.(position);
      return;
    }
    setBusySymbol(position.symbol);
    try {
      await parseJsonResponse(await apiFetch("/api/paper/order", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "x-csrf-token": auth.csrfToken },
        body: JSON.stringify({
          symbol: position.symbol,
          type: position.position_type === "LONG" ? "SELL" : "COVER",
          quantity: Number(position.quantity)
        })
      }));
      await loadPortfolio(true);
    } catch (exitError) {
      setError(exitError instanceof Error ? exitError.message : "Exit failed");
    } finally {
      setBusySymbol(null);
    }
  };

  const resetPortfolio = async () => {
    try {
      const body = await parseJsonResponse<{ portfolio: Portfolio }>(await apiFetch("/api/paper/reset", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "x-csrf-token": auth.csrfToken }
      }));
      onSharedCashChange(Number(body.portfolio?.shared_cash_balance ?? 150000));
      setConfirmReset(false);
      await loadPortfolio(true);
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Reset failed");
    }
  };

  const stats = useMemo(() => [
    ["Shared Cash", money(balance), WalletCards],
    ["Day P&L", `${dayPnl >= 0 ? "+" : ""}${money(dayPnl)}`, RefreshCw],
    ["Margin Used / Available", `${money(marginUsed)} / ${money(availableMargin)}`, WalletCards],
    ["Auto Square-off", countdown, Clock3]
  ] as const, [balance, dayPnl, marginUsed, availableMargin, countdown]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.22em] text-cyan-400">Unified Trading Desk</p>
          <h2 className="text-2xl font-black text-white">Paper Trading</h2>
          <p className="text-xs text-slate-400">Delivery and intraday orders use the same shared cash wallet. Intraday uses 3x margin and weekday square-off at 3:20 PM IST.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => void loadPortfolio()} className="rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-slate-300"><RefreshCw size={14} className="mr-1 inline" />Refresh</button>
          <button onClick={() => setConfirmReset(true)} className="rounded-xl border border-red-400/30 px-3 py-2 text-xs font-bold text-red-300"><RotateCcw size={14} className="mr-1 inline" />Reset Portfolio</button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map(([label, value, Icon]) => (
          <div key={label} className="rounded-xl border border-white/10 bg-white/[0.035] p-4">
            <div className="flex items-center justify-between text-slate-500"><span className="text-[10px] font-black uppercase tracking-widest">{label}</span><Icon size={15} /></div>
            <strong className={`mt-2 block font-mono text-lg ${label === "Day P&L" ? dayPnl >= 0 ? "text-emerald-300" : "text-red-300" : "text-white"}`}>{value}</strong>
          </div>
        ))}
      </div>

      {error && <div className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-300">{error}</div>}
      {loading ? <div className="flex justify-center py-16 text-slate-400"><LoaderCircle className="mr-2 animate-spin" /> Loading paper portfolio...</div> : (
        <>
          <PendingOrdersPanel refreshKey={refreshKey} />

          <div className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.025]">
            <div className="border-b border-white/10 px-4 py-3"><h3 className="font-black text-white">Open Intraday Positions</h3></div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-xs">
                <thead className="text-left uppercase tracking-wider text-slate-500"><tr>{["Symbol", "Type", "Qty", "Entry", "CMP", "Unrealised P&L", "Margin", "Action"].map(header => <th key={header} className="px-4 py-3">{header}</th>)}</tr></thead>
                <tbody>
                  {displayPositions.map(position => <tr key={position.id} className="border-t border-white/[0.06] text-slate-300">
                    <td className="px-4 py-3 font-black text-white">{position.symbol}</td><td className={`px-4 py-3 font-black ${position.position_type === "LONG" ? "text-emerald-300" : "text-red-300"}`}>{position.position_type}</td>
                    <td className="px-4 py-3 font-mono">{position.quantity}</td><td className="px-4 py-3 font-mono">{money(Number(position.avg_entry_price))}</td><td className="px-4 py-3 font-mono">{money(Number(position.current_price))}</td>
                    <td className={`px-4 py-3 font-mono font-black ${Number(position.unrealised_pnl) >= 0 ? "text-emerald-300" : "text-red-300"}`}>{money(Number(position.unrealised_pnl))}</td><td className="px-4 py-3 font-mono">{money(Number(position.margin_blocked))}</td>
                    <td className="px-4 py-3"><button disabled={busySymbol === position.symbol} onClick={() => void exitPosition(position)} className="rounded-lg bg-red-400/15 px-3 py-1.5 font-black text-red-300 disabled:opacity-50">{busySymbol === position.symbol ? "EXITING..." : "EXIT NOW"}</button></td>
                  </tr>)}
                  {displayPositions.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-500">No open intraday paper positions.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.025]">
            <div className="border-b border-white/10 px-4 py-3"><h3 className="font-black text-white">Today's Intraday Trade Log</h3></div>
            <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-xs"><thead className="text-left uppercase tracking-wider text-slate-500"><tr>{["Symbol", "Type", "Qty", "Price", "P&L", "Time", "Auto?"].map(header => <th key={header} className="px-4 py-3">{header}</th>)}</tr></thead><tbody>
              {displayTrades.map(trade => <tr key={trade.id} className="border-t border-white/[0.06] text-slate-300"><td className="px-4 py-3 font-black text-white">{trade.symbol}</td><td className="px-4 py-3">{trade.trade_type}</td><td className="px-4 py-3 font-mono">{trade.quantity}</td><td className="px-4 py-3 font-mono">{money(Number(trade.price))}</td><td className={`px-4 py-3 font-mono ${Number(trade.realised_pnl) >= 0 ? "text-emerald-300" : "text-red-300"}`}>{money(Number(trade.realised_pnl))}</td><td className="px-4 py-3">{new Date(trade.created_at).toLocaleTimeString("en-IN")}</td><td className="px-4 py-3">{trade.auto_squared_off ? "YES" : "NO"}</td></tr>)}
              {displayTrades.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No intraday trades today.</td></tr>}
            </tbody></table></div>
          </div>
        </>
      )}

      {confirmReset && <div className="fixed inset-0 z-[130] grid place-items-center bg-black/70 p-4"><div className="max-w-md rounded-2xl border border-red-400/20 bg-[#081524] p-5"><h3 className="text-lg font-black text-white">Reset paper portfolio?</h3><p className="mt-2 text-sm text-slate-400">Closes intraday paper positions and resets shared paper cash to Rs 1,50,000.</p><div className="mt-5 grid grid-cols-2 gap-3"><button onClick={() => setConfirmReset(false)} className="rounded-xl border border-white/10 py-3 text-sm text-slate-300">Cancel</button><button onClick={() => void resetPortfolio()} className="rounded-xl bg-red-400 py-3 text-sm font-black text-black">Confirm Reset</button></div></div></div>}
    </section>
  );
}
