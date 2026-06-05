import React, { useState } from "react";
import { Holding, PaperTransaction, AISignalLog, EquityCurvePoint } from "../types";
import { 
  BarChart2, Briefcase, History, X, ShieldCheck, PieChart, Info, RotateCcw, LogOut
} from "lucide-react";

interface Props {
  balance: number;
  holdings: Holding[];
  transactions: PaperTransaction[];
  signals: AISignalLog[];
  equityHistory: EquityCurvePoint[];
  stocksLatestPrices: Record<string, { currentPrice: number; name: string }>;
  onSellPosition: (ticker: string, quantity: number, price: number) => void;
  onResetPortfolio: () => void;
  onOpenTradeModal: (ticker: string, price: number) => void;
  totalCashReceived: number;
}

export default function PaperTradingCockpit({
  balance,
  holdings,
  transactions,
  signals,
  equityHistory,
  stocksLatestPrices,
  onSellPosition,
  onResetPortfolio,
  onOpenTradeModal,
  totalCashReceived
}: Props) {
  const [sellQtyInput, setSellQtyInput] = useState<string>("");
  const [selectedSellHolding, setSelectedSellHolding] = useState<Holding | null>(null);
  const [showConfirmReset, setShowConfirmReset] = useState(false);

  // Helper pricing
  const getLatestPrice = (ticker: string) => {
    return stocksLatestPrices[ticker] ? stocksLatestPrices[ticker].currentPrice : 0;
  };

  // 1. Calculate Portfolio metrics dynamically
  let investedAmount = 0;
  let currentPortfolioValue = 0;

  const enrichedHoldings = holdings.map(h => {
    const freshPrice = getLatestPrice(h.ticker) || h.averageBuyPrice;
    const invested = h.quantity * h.averageBuyPrice;
    const currentVal = h.quantity * freshPrice;
    const pl = currentVal - invested;
    const returnPct = h.averageBuyPrice > 0 ? (pl / invested) * 100 : 0;

    investedAmount += invested;
    currentPortfolioValue += currentVal;

    return {
      ...h,
      currentPrice: freshPrice,
      investedAmount: invested,
      currentValue: currentVal,
      profitLoss: pl,
      returnPercent: returnPct
    };
  });

  const totalAccountValue = balance + currentPortfolioValue;
  const totalPL = totalAccountValue - totalCashReceived; // Total Account Value - Total Virtual Cash Received
  const totalReturnPct = totalCashReceived > 0 ? (totalPL / totalCashReceived) * 100 : 0;

  // 2. Performance Analytics Engine
  const totalSignalsCount = signals.length;
  const totalTradesCount = transactions.length;

  // Track realized stats + unrealized stats
  const realizedSells = transactions.filter(t => t.type === "SELL");
  
  // Trades calculation: We can treat each completed or current position as a trade
  let winningTrades = 0;
  let losingTrades = 0;
  let returnsList: number[] = [];
  let bestTradePct = -999;
  let worstTradePct = 999;

  // Group transactions by ticker to calculate trade outcomes
  const completedProfitLosses: { ticker: string; pnlPercent: number; pnlValue: number }[] = [];
  
  // Realized profit calculation
  // For a simple overview, count any transaction/holding that is green as winning, and red as losing
  enrichedHoldings.forEach(h => {
    if (h.profitLoss > 0) {
      winningTrades++;
    } else if (h.profitLoss < 0) {
      losingTrades++;
    }
    const ret = h.returnPercent;
    returnsList.push(ret);
    if (ret > bestTradePct) bestTradePct = ret;
    if (ret < worstTradePct) worstTradePct = ret;
  });

  // Include completed sells for best/worst and win/loss
  realizedSells.forEach(s => {
    // For each sell, estimate average return
    // Simple sell representation: find corresponding buy first
    const buysForTicker = transactions.filter(t => t.ticker === s.ticker && t.type === "BUY");
    if (buysForTicker.length > 0) {
      const avgBuyCost = buysForTicker.reduce((sum, b) => sum + b.price, 0) / buysForTicker.length;
      const profit = s.price - avgBuyCost;
      const profitPct = avgBuyCost > 0 ? (profit / avgBuyCost) * 100 : 0;
      returnsList.push(profitPct);
      if (profit > 0) winningTrades++;
      else if (profit < 0) losingTrades++;

      if (profitPct > bestTradePct) bestTradePct = profitPct;
      if (profitPct < worstTradePct) worstTradePct = profitPct;
    }
  });

  const winRate = (winningTrades + losingTrades) > 0 
    ? (winningTrades / (winningTrades + losingTrades)) * 100 
    : 0;

  const averageReturnPct = returnsList.length > 0 
    ? returnsList.reduce((sum, r) => sum + r, 0) / returnsList.length 
    : 0;

  // Fallback defaults for empty states
  const displayBestTrade = bestTradePct === -999 ? 0 : bestTradePct;
  const displayWorstTrade = worstTradePct === 999 ? 0 : worstTradePct;

  // 3. Render SVG Equity Curve Chart
  const renderEquityCurve = () => {
    if (equityHistory.length < 2) {
      // Show flat starter path
      return (
        <div className="h-44 flex items-center justify-center border border-dashed border-white/5 rounded-xl bg-[#0B1220]/50 text-xs font-mono text-[#64748B]">
          Perform trades to chart Account Growth over time
        </div>
      );
    }

    const padX = 30;
    const padY = 20;
    const hHeight = 140;
    const hWidth = 460;

    const values = equityHistory.map(p => p.value);
    const minVal = Math.min(...values, 5000) * 0.98;
    const maxVal = Math.max(...values, 5000) * 1.02;
    const valueRange = maxVal - minVal || 1;

    // Map coordinates
    const points = equityHistory.map((p, idx) => {
      const x = padX + (idx / (equityHistory.length - 1)) * (hWidth - padX * 2);
      const y = padY + (1 - (p.value - minVal) / valueRange) * (hHeight - padY * 2);
      return { x, y, ...p };
    });

    const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
    const fillPath = `${linePath} L${points[points.length - 1].x},${hHeight - padY} L${points[0].x},${hHeight - padY} Z`;

    return (
      <div className="space-y-2">
        <div className="flex justify-between items-center text-[8.5px] font-mono text-[#64748B] uppercase px-1">
          <span>Starter Base: Rs 5,000</span>
          <span>Latest: Rs {totalAccountValue.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
        </div>
        <div className="relative bg-[#050816] rounded-xl p-3 border border-white/5 overflow-hidden">
          <svg viewBox={`0 0 ${hWidth} ${hHeight}`} className="w-full h-auto overflow-visible">
            {/* Grids */}
            <line x1={padX} y1={padY} x2={hWidth - padX} y2={padY} stroke="rgba(255,255,255,0.02)" strokeWidth="1" />
            <line x1={padX} y1={hHeight / 2} x2={hWidth - padX} y2={hHeight / 2} stroke="rgba(255,255,255,0.02)" strokeWidth="1" />
            <line x1={padX} y1={hHeight - padY} x2={hWidth - padX} y2={hHeight - padY} stroke="rgba(255,255,255,0.02)" strokeWidth="1" />

            {/* Gradient Area Fill */}
            <defs>
              <linearGradient id="equityGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#00D4FF" stopOpacity="0.15" />
                <stop offset="100%" stopColor="#00D4FF" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            <path d={fillPath} fill="url(#equityGrad)" />

            {/* Price line path */}
            <path d={linePath} fill="none" stroke="#00D4FF" strokeWidth="2" strokeLinecap="round" />

            {/* Bullet point connectors with pulses */}
            {points.map((p, idx) => {
              const isLast = idx === points.length - 1;
              return (
                <g key={idx} className="group/dot relative">
                  {isLast && (
                    <circle cx={p.x} cy={p.y} r={7} fill="none" stroke="#00D4FF" strokeWidth="1" className="animate-ping" />
                  )}
                  <circle 
                    cx={p.x} 
                    cy={p.y} 
                    r={3.5} 
                    fill={isLast ? "#00D4FF" : "#111B2E"} 
                    stroke="#00D4FF" 
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}
          </svg>
          {/* Subtle overlay logs */}
          <div className="absolute bottom-2 left-3 text-[7.5px] font-mono text-[#64748B] flex gap-2">
            <span>Points: {equityHistory.length} Transactions</span>
            <span>Max Value: Rs {maxVal.toFixed(0)}</span>
          </div>
        </div>
      </div>
    );
  };

  // Clear or enter sell handler
  const handleOpenSellModal = (h: Holding) => {
    setSelectedSellHolding(h);
    setSellQtyInput(h.quantity.toString());
  };

  const executeSell = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSellHolding) return;

    const sellQty = parseInt(sellQtyInput);
    if (isNaN(sellQty) || sellQty <= 0) {
      alert("Please enter a valid positive quantity to sell.");
      return;
    }

    if (sellQty > selectedSellHolding.quantity) {
      alert(`Invalid sell quantity. You only hold ${selectedSellHolding.quantity} shares.`);
      return;
    }

    onSellPosition(selectedSellHolding.ticker, sellQty, selectedSellHolding.currentPrice);
    setSelectedSellHolding(null);
    setSellQtyInput("");
  };

  return (
    <div className="space-y-4" id="paper-trading-main-dashboard">
      
      {/* SECTION 1: Dynamic Portfolio Dashboard Overview */}
      <section className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
        {/* Total Account Value */}
        <div className="premium-glass-card p-4 rounded-xl col-span-2">
          <span className="text-[#64748B] uppercase font-mono text-[8px] font-bold tracking-wider block">Total Account Value</span>
          <h3 className="font-mono text-xl md:text-2xl font-black text-white mt-1">
            Rs {totalAccountValue.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </h3>
          <div className="flex items-center gap-1.5 mt-2">
            <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
              totalPL >= 0 ? "bg-[#00E676]/10 text-[#00E676]" : "bg-[#FF4D6D]/10 text-[#FF4D6D]"
            }`}>
              {totalPL >= 0 ? "Up" : "Down"} {totalPL >= 0 ? "+" : ""}{totalPL.toLocaleString("en-IN", { maximumFractionDigits: 2 })} ({totalReturnPct.toFixed(2)}%)
            </span>
          </div>
        </div>

        {/* Available Cash */}
        <div className="premium-glass-card p-4 rounded-xl">
          <span className="text-[#64748B] uppercase font-mono text-[8px] font-bold tracking-wider block">Available Cash</span>
          <h4 className="font-mono text-base md:text-lg font-black text-[#00D4FF] mt-1.5">
            Rs {balance.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </h4>
          <span className="text-[7.5px] font-mono text-[#94A3B8]/60 uppercase block mt-1.5">Uninvested Capital</span>
        </div>

        {/* Total Virtual Cash Received */}
        <div className="premium-glass-card p-4 rounded-xl">
          <span className="text-[#64748B] uppercase font-mono text-[8px] font-bold tracking-wider block">Total Cash Received</span>
          <h4 className="font-mono text-base md:text-lg font-bold text-[#E2E8F0] mt-1.5">
            Rs {totalCashReceived.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </h4>
          <span className="text-[7.5px] font-mono text-[#94A3B8]/60 uppercase block mt-1.5">Allowance Inflow</span>
        </div>

        {/* Total Invested */}
        <div className="premium-glass-card p-4 rounded-xl">
          <span className="text-[#64748B] uppercase font-mono text-[8px] font-bold tracking-wider block">Total Invested</span>
          <h4 className="font-mono text-base md:text-lg font-bold text-[#F8FAFC] mt-1.5">
            Rs {investedAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </h4>
          <span className="text-[7.5px] font-mono text-[#94A3B8]/60 uppercase block mt-1.5">{holdings.length} Active Holdings</span>
        </div>

        {/* Portfolio Value */}
        <div className="premium-glass-card p-4 rounded-xl">
          <span className="text-[#64748B] uppercase font-mono text-[8px] font-bold tracking-wider block">Portfolio Value</span>
          <h4 className="font-mono text-base md:text-lg font-bold text-white mt-1.5">
            Rs {currentPortfolioValue.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </h4>
          <span className="text-[7.5px] font-mono text-[#94A3B8]/60 uppercase block mt-1.5">Current Stock Value</span>
        </div>

        {/* Total Profit/Loss */}
        <div className="premium-glass-card p-4 rounded-xl">
          <span className="text-[#64748B] uppercase font-mono text-[8px] font-bold tracking-wider block">Total Profit/Loss</span>
          <h4 className={`font-mono text-base md:text-lg font-black mt-1.5 ${totalPL >= 0 ? "text-[#00E676]" : "text-[#FF4D6D]"}`}>
            {totalPL >= 0 ? "+" : ""}Rs {totalPL.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </h4>
          <span className="text-[7.5px] font-mono text-[#94A3B8]/60 uppercase block mt-1.5">Net performance</span>
        </div>

        {/* Quick actions box / reset */}
        <div className="premium-glass-card p-3 rounded-xl flex flex-col justify-between">
          <span className="text-[#64748B] uppercase font-mono text-[8.5px] font-bold tracking-wider block text-center">System Safety</span>
          {showConfirmReset ? (
            <div className="flex flex-col gap-1 mt-1 justify-center z-10">
              <span className="text-[7px] text-[#FF4D6D] uppercase block text-center font-bold">RESET PORTFOLIO?</span>
              <div className="flex gap-1 justify-center">
                <button
                  type="button"
                  onClick={() => {
                    onResetPortfolio();
                    setShowConfirmReset(false);
                  }}
                  className="bg-[#FF4D6D] text-black font-mono font-bold text-[8.5px] py-1 px-2 rounded hover:bg-rose-600 transition-colors cursor-pointer"
                >
                  YES
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmReset(false)}
                  className="bg-white/10 text-white font-mono font-bold text-[8.5px] py-1 px-2 rounded hover:bg-white/20 transition-colors cursor-pointer"
                >
                  NO
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setShowConfirmReset(true)}
              className="w-full text-center py-2 bg-[#FF4D6D]/10 hover:bg-[#FF4D6D]/20 active:translate-y-[-1px] border border-[#FF4D6D]/30 text-[#FF4D6D] font-mono font-bold text-[9px] rounded-lg tracking-wider transition-all mt-1.5 cursor-pointer flex items-center justify-center gap-1"
            >
              <RotateCcw size={12} /> RESET PORTFOLIO
            </button>
          )}
        </div>
      </section>

      {/* SECTION 2: Grid of Charts and Performance Analytics */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Equity Curve Panel */}
        <div className="lg:col-span-6 premium-glass-card rounded-2xl p-5 relative">
          <div className="flex items-center gap-2 mb-3 pb-3 border-b border-white/5">
            <div className="p-1.5 bg-[#00D4FF]/10 border border-[#00D4FF]/20 text-[#00D4FF] rounded-md shadow-[0_0_8px_rgba(0,212,255,0.08)]">
              <PieChart size={14} />
            </div>
            <div>
              <h3 className="text-sm font-black text-white uppercase tracking-tight">Portfolio Equity Curve</h3>
              <p className="text-[10px] text-[#94A3B8]">Simulation mapping total account balance value over time</p>
            </div>
          </div>
          {renderEquityCurve()}
        </div>

        {/* Core Analyst KPIs dashboard */}
        <div className="lg:col-span-6 premium-glass-card rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-3 pb-3 border-b border-white/5">
            <div className="p-1.5 bg-[#00D4FF]/10 border border-[#00D4FF]/20 text-[#00D4FF] rounded-md shadow-[0_0_8px_rgba(0,212,255,0.05)] animate-pulse">
              <BarChart2 size={14} />
            </div>
            <div>
              <h3 className="text-sm font-black text-white uppercase tracking-tight">AI Signal Verification Analytics</h3>
              <p className="text-[10px] text-[#94A3B8]">Audit accuracy and alpha statistics of recommended positions</p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center" id="analytics-statistics-matrix">
            <div className="bg-[#050816]/90 border border-white/5 p-2 rounded-xl">
              <span className="text-[#64748B] font-mono text-[8px] uppercase tracking-wider block">Total Signals</span>
              <span className="text-lg font-black font-mono text-[#00D4FF] block mt-1">{totalSignalsCount}</span>
              <span className="text-[7px] text-[#94A3B8] font-mono">Buy suggestions</span>
            </div>
            <div className="bg-[#050816]/90 border border-white/5 p-2 rounded-xl">
              <span className="text-[#64748B] font-mono text-[8px] uppercase tracking-wider block">Total Trades</span>
              <span className="text-lg font-black font-mono text-white block mt-1">{totalTradesCount}</span>
              <span className="text-[7px] text-[#94A3B8] font-mono">Executions code</span>
            </div>
            <div className="bg-[#050816]/90 border border-white/5 p-2 rounded-xl">
              <span className="text-[#64748B] font-mono text-[8px] uppercase tracking-wider block">Win / Loss</span>
              <span className="text-xs font-black font-mono block mt-2 text-white">
                <span className="text-[#00E676]">{winningTrades} W</span> / <span className="text-[#FF4D6D]">{losingTrades} L</span>
              </span>
              <span className="text-[7px] text-[#94A3B8] font-mono mt-0.5 block">Profit vs Loss</span>
            </div>
            <div className="bg-[#050816]/90 border border-white/5 p-2 rounded-xl">
              <span className="text-[#64748B] font-mono text-[8px] uppercase tracking-wider block">Win Rate</span>
              <span className="text-lg font-black font-mono text-[#00E676] block mt-1">{winRate.toFixed(1)}%</span>
              <span className="text-[7px] text-[#94A3B8] font-mono">Accuracy target</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 mt-3 text-center">
            <div className="bg-[#050816]/60 border border-white/5 p-2 rounded-xl">
              <span className="text-[#64748B] font-mono text-[7px] uppercase tracking-wider block">Avg Position Return</span>
              <span className={`text-sm font-bold font-mono block mt-1 ${averageReturnPct >= 0 ? "text-[#00E676]" : "text-[#FF4D6D]"}`}>
                {averageReturnPct >= 0 ? "+" : ""}{averageReturnPct.toFixed(2)}%
              </span>
            </div>
            <div className="bg-[#050816]/60 border border-white/5 p-2 rounded-xl">
              <span className="text-[#64748B] font-mono text-[7px] uppercase tracking-wider block">Best Trade Gain</span>
              <span className="text-sm font-bold font-mono text-[#00E676] block mt-1">
                +{displayBestTrade.toFixed(2)}%
              </span>
            </div>
            <div className="bg-[#050816]/60 border border-white/5 p-2 rounded-xl">
              <span className="text-[#64748B] font-mono text-[7px] uppercase tracking-wider block">Worst Trade Loss</span>
              <span className={`text-sm font-bold font-mono block mt-1 ${displayWorstTrade < 0 ? "text-[#FF4D6D]" : "text-white"}`}>
                {displayWorstTrade.toFixed(2)}%
              </span>
            </div>
          </div>

          <div className="mt-4 p-3 rounded-lg bg-[#050816]/30 border border-white/5 text-[10px] leading-relaxed text-[#94A3B8] font-mono flex items-start gap-2">
            <Info size={14} className="text-[#00D4FF] shrink-0 mt-0.5" />
            <p>
              This analytics core dynamically pairs your generated AI recommendations with active virtual portfolio trades. 
              The profit rates are calculated using actual, fractional market prices sourced via real-time Yahoo Finance.
            </p>
          </div>
        </div>
      </section>

      {/* SECTION 3: Holdings Positions Grid */}
      <section className="premium-glass-card rounded-2xl p-5">
        <div className="flex items-center gap-2 mb-4 pb-3 border-b border-white/5">
          <div className="p-1.5 bg-[#00E676]/10 border border-[#00E676]/20 text-[#00E676] rounded-md">
            <Briefcase size={14} />
          </div>
          <div>
            <h3 className="text-sm font-black text-white uppercase tracking-tight">Active Portfolio Holdings</h3>
            <p className="text-[10px] text-[#94A3B8]">Currently active securities positions held in paper custody</p>
          </div>
        </div>

        {enrichedHoldings.length === 0 ? (
          <div className="text-center py-10 border border-dashed border-white/5 bg-[#050816]/30 rounded-xl">
            <p className="text-xs text-[#94A3B8] font-mono uppercase">Your Portfolio has no active positions</p>
            <p className="text-[10px] text-[#64748B] mt-1 max-w-sm mx-auto leading-relaxed">
              Find an attractive breakout stock in the scanner, trigger the AI analysis report, and select "Paper Buy" to load virtual stock positions.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px] border-collapse">
              <thead>
                <tr className="border-b border-white/5 text-[#64748B] uppercase text-[9px] font-black pb-2">
                  <th className="py-2.5">Security</th>
                  <th className="py-2.5">Buy Date</th>
                  <th className="py-2.5 text-right font-mono">Qty</th>
                  <th className="py-2.5 text-right font-mono">Buy Price</th>
                  <th className="py-2.5 text-right font-mono">Current Price</th>
                  <th className="py-2.5 text-right font-mono">Invested</th>
                  <th className="py-2.5 text-right font-mono">Current Value</th>
                  <th className="py-2.5 text-right font-mono">PnL (%)</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {enrichedHoldings.map((h) => {
                  const isGain = h.profitLoss >= 0;
                  return (
                    <tr key={h.ticker} className="border-b border-white/5 hover:bg-[#18263F]/40 transition-colors">
                      <td className="py-3">
                        <div className="flex flex-col">
                          <span className="font-extrabold text-white text-xs leading-none">{h.ticker}</span>
                          <span className="text-[9px] text-[#94A3B8] mt-0.5 font-sans truncate max-w-[150px]">{h.name}</span>
                        </div>
                      </td>
                      <td className="py-3 text-[#94A3B8] text-[10px]">{h.buyDate}</td>
                      <td className="py-3 text-right text-white font-bold">{h.quantity}</td>
                      <td className="py-3 text-right text-[#D8E2F2]">Rs {h.averageBuyPrice.toFixed(2)}</td>
                      <td className="py-3 text-right text-white">Rs {h.currentPrice.toFixed(2)}</td>
                      <td className="py-3 text-right text-white/80">Rs {h.investedAmount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                      <td className="py-3 text-right font-bold text-white">Rs {h.currentValue.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>
                      <td className={`py-3 text-right font-bold ${isGain ? "text-[#00E676]" : "text-[#FF4D6D]"}`}>
                        <div className="flex flex-col">
                          <span>{isGain ? "+" : ""}{h.profitLoss.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
                          <span className="text-[9px] font-bold">({isGain ? "+" : ""}{h.returnPercent.toFixed(2)}%)</span>
                        </div>
                      </td>
                      <td className="py-3 text-right">
                        <button
                          onClick={() => handleOpenSellModal(h)}
                          className="bg-rose-950/20 hover:bg-rose-900/30 active:scale-95 border border-rose-800/40 text-rose-300 hover:text-white text-[9px] font-mono font-bold px-2.5 py-1 rounded transition-all cursor-pointer"
                        >
                          <LogOut size={11} className="inline mr-1" /> PAPER SELL
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* SECTION 4: AI Signal logs + Transaction logs dual panel */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        
        {/* Left Card: AI Signals Log */}
        <div className="premium-glass-card rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-3 pb-3 border-b border-white/5">
            <div className="p-1.5 bg-[#00D4FF]/10 border border-[#00D4FF]/20 text-[#00D4FF] rounded-md shadow-[0_0_8px_rgba(0,212,255,0.08)]">
              <ShieldCheck size={14} />
            </div>
            <div>
              <h3 className="text-sm font-black text-white uppercase tracking-tight">AI Generated Signal History</h3>
              <p className="text-[10px] text-[#94A3B8]">Audit ledger capturing BUY recommendations of the strategic core</p>
            </div>
          </div>

          {signals.length === 0 ? (
            <div className="text-center py-8 text-[#64748B] text-[10px] font-mono uppercase bg-[#050816]/25 border border-dashed border-white/5 rounded-xl">
              No historical AI Signals logged yet
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left font-mono text-[10px] border-collapse">
                <thead>
                  <tr className="border-b border-white/5 text-[#64748B] uppercase tracking-wider py-1 font-black">
                    <th className="pb-1.5">Ticker</th>
                    <th className="pb-1.5 text-center">Score</th>
                    <th className="pb-1.5 text-center">Signal Price</th>
                    <th className="pb-1.5 text-right">Timestamp</th>
                    <th className="pb-1.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {[...signals].reverse().map((sig) => (
                    <tr key={sig.id} className="border-b border-white/5 last:border-0 py-2 hover:bg-[#18263F]/20 transition-colors">
                      <td className="py-2">
                        <div className="flex items-center gap-1">
                          <span className="font-extrabold text-white text-xs">{sig.ticker}</span>
                          <span className="bg-[#00E676]/10 text-[#00E676] font-bold text-[7px] px-1 py-0.2 rounded-sm border border-[#00E676]/20">
                            {sig.recommendation}
                          </span>
                        </div>
                      </td>
                      <td className="py-2 text-center">
                        <span className="text-[#00D4FF] font-black">{sig.score ? `${sig.score}/10` : "N/A"}</span>
                      </td>
                      <td className="py-2 text-center text-white">Rs {sig.priceAtSignal.toFixed(2)}</td>
                      <td className="py-2 text-right text-[#94A3B8]">{sig.date}</td>
                      <td className="py-2 text-right">
                        <button
                          onClick={() => onOpenTradeModal(sig.ticker, sig.priceAtSignal)}
                          className="bg-[#00D4FF]/10 hover:bg-[#00D4FF] hover:text-black border border-[#00D4FF]/20 text-[#00D4FF] text-[8px] font-bold px-2 py-0.5 rounded transition-all cursor-pointer"
                        >
                          BUY SIGNAL
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Card: Transaction logs */}
        <div className="premium-glass-card rounded-2xl p-5">
          <div className="flex items-center gap-2 mb-3 pb-3 border-b border-white/5">
            <div className="p-1.5 bg-[#94A3B8]/10 border border-[#94A3B8]/20 text-[#94A3B8] rounded-md">
              <History size={14} />
            </div>
            <div>
              <h3 className="text-sm font-black text-white uppercase tracking-tight">Paper Transaction Ledger</h3>
              <p className="text-[10px] text-[#94A3B8]">Audit logs representing buy and sell executions</p>
            </div>
          </div>

          {transactions.length === 0 ? (
            <div className="text-center py-8 text-[#64748B] text-[10px] font-mono uppercase bg-[#050816]/25 border border-dashed border-white/5 rounded-xl">
              Ledger is currently empty
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left font-mono text-[10px] border-collapse">
                <thead>
                  <tr className="border-b border-white/5 text-[#64748B] uppercase tracking-wider py-1 font-black">
                    <th className="pb-1.5">Action</th>
                    <th className="pb-1.5">Ticker</th>
                    <th className="pb-1.5 text-right font-mono">Qty</th>
                    <th className="pb-1.5 text-right font-mono">Price</th>
                    <th className="pb-1.5 text-right font-mono">Total Capital</th>
                    <th className="pb-1.5 text-right">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {[...transactions].reverse().map((tx) => {
                    const isBuy = tx.type === "BUY";
                    const isCredit = tx.type === "DAILY_CREDIT";
                    return (
                      <tr key={tx.id} className="border-b border-white/5 last:border-0 py-2 hover:bg-[#18263F]/20 transition-colors">
                        <td className="py-2">
                          <span className={`font-black font-mono text-[8px] px-1.5 py-0.5 rounded ${
                            isBuy ? "bg-[#00D4FF]/10 text-[#00D4FF] border border-[#00D4FF]/25" : 
                            isCredit ? "bg-[#00E676]/10 text-[#00E676] border border-[#00E676]/25" :
                            "bg-[#FFB020]/10 text-[#FFB020] border border-[#FFB020]/25"
                          }`}>
                            {isCredit ? "DAILY CREDIT" : tx.type}
                          </span>
                        </td>
                        <td className="py-2">
                          <div className="flex flex-col">
                            <span className="font-extrabold text-white text-xs">{tx.ticker}</span>
                            <span className="text-[7.5px] text-[#64748B] font-sans truncate max-w-[125px] mt-0.5">{tx.name}</span>
                          </div>
                        </td>
                        <td className="py-2 text-right text-white font-bold">{isCredit ? "-" : tx.quantity}</td>
                        <td className="py-2 text-right text-[#94A3B8]">{isCredit ? "-" : `Rs ${tx.price.toFixed(2)}`}</td>
                        <td className="py-2 text-right text-white font-bold">
                          <span className={isCredit ? "text-[#00E676]" : ""}>
                            {isCredit ? "+" : ""}Rs {tx.value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                          </span>
                        </td>
                        <td className="py-2 text-right text-[#64748B]">{tx.date}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

      </section>

      {/* RENDER Sell Dialog Modal when selected */}
      {selectedSellHolding && (
        <div className="fixed inset-0 bg-[#050816]/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-[#0B1220] border border-white/10 rounded-2xl p-6 w-full max-w-md shadow-2xl relative">
            <button
              onClick={() => setSelectedSellHolding(null)}
              className="absolute top-4 right-4 text-[#94A3B8] hover:text-white cursor-pointer transition-colors"
            >
              <X size={18} />
            </button>

            <div className="mb-4">
              <span className="text-[8px] bg-[#FF4D6D]/15 text-[#FF4D6D] border border-[#FF4D6D]/30 px-2 py-0.5 rounded font-mono font-bold tracking-widest uppercase">
                PORTFOLIO PAPER LIQUIDATION
              </span>
              <h3 className="text-md font-black text-white uppercase tracking-tight mt-1 font-mono">
                SellPosition: {selectedSellHolding.ticker}
              </h3>
              <p className="text-[10px] text-[#94A3B8] font-sans leading-relaxed mt-1">
                You currently hold <strong className="text-white">{selectedSellHolding.quantity}</strong> shares bought at an average of <strong className="text-white">Rs {selectedSellHolding.averageBuyPrice.toFixed(2)}</strong>. Current market value is <strong className="text-[#00E676]">Rs {selectedSellHolding.currentPrice.toFixed(2)}</strong> per share.
              </p>
            </div>

            <form onSubmit={executeSell} className="space-y-4">
              <div>
                <label className="text-[9.5px] text-[#64748B] uppercase tracking-wider font-mono font-bold block mb-1">
                  Shares Quantity to liquidize (Max: {selectedSellHolding.quantity})
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="1"
                    max={selectedSellHolding.quantity}
                    value={sellQtyInput}
                    onChange={(e) => setSellQtyInput(e.target.value)}
                    required
                    className="w-full bg-[#050816] text-[#F8FAFC] border border-white/5 focus:border-[#FF4D6D]/40 rounded-lg p-2.5 text-xs font-mono focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setSellQtyInput(selectedSellHolding.quantity.toString())}
                    className="bg-white/5 hover:bg-white/10 text-white font-mono text-[9px] font-black px-3 rounded uppercase border border-white/5 transition-colors cursor-pointer"
                  >
                    MAX
                  </button>
                </div>
              </div>

              {/* Dynamic calculations live preview */}
              {(() => {
                const qty = parseInt(sellQtyInput) || 0;
                const valueOfSale = qty * selectedSellHolding.currentPrice;
                const costOfSale = qty * selectedSellHolding.averageBuyPrice;
                const netProfit = valueOfSale - costOfSale;
                const isProfitable = netProfit >= 0;

                return (
                  <div className="bg-[#050816]/95 border border-white/5 p-3 rounded-lg space-y-1.5 font-mono text-[10px]">
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Price per Share:</span>
                      <span className="text-white font-bold">Rs {selectedSellHolding.currentPrice.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#64748B]">Liquidity Value:</span>
                      <span className="text-white font-bold">Rs {valueOfSale.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between border-t border-white/5 pt-1.5 mt-1">
                      <span className="text-[#64748B] font-bold">Realized Profits:</span>
                      <span className={`font-black ${isProfitable ? "text-[#00E676]" : "text-[#FF4D6D]"}`}>
                        {isProfitable ? "+" : ""}{netProfit.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>
                );
              })()}

              <div className="flex gap-3 justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedSellHolding(null)}
                  className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/5 text-white font-mono font-black text-xs rounded-lg transition-all cursor-pointer"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#FF4D6D] hover:bg-rose-600 text-black font-mono font-black text-xs rounded-lg transition-all shadow-[0_0_15px_rgba(255,77,109,0.35)] cursor-pointer"
                >
                  <LogOut size={13} className="inline mr-1" /> CONFIRM LIQUIDATION
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
