import { StockData } from "../types";
import { ArrowUpRight, ArrowDownRight, Compass, Info, Plus, Check, Zap } from "lucide-react";
import { useState } from "react";

interface Props {
  stock: StockData | null;
  watchlist?: string[];
  onAddWatchlist?: (ticker: string) => void;
  onRemoveWatchlist?: (ticker: string) => void;
  onOpenPaperBuy?: (ticker: string, price: number) => void;
}

export default function StockDetailsCard({ stock, watchlist = [], onAddWatchlist, onRemoveWatchlist, onOpenPaperBuy }: Props) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  if (!stock) {
    return (
      <div className="premium-glass-card rounded-xl p-8 text-center flex flex-col items-center justify-center h-full min-h-[350px]">
        <Compass size={32} className="text-hd-orange mb-3 animate-ping" />
        <h3 className="text-white font-black text-sm uppercase tracking-wider">Select Equity Trigger</h3>
        <p className="text-hd-gray-muted text-xs max-w-xs mt-1.5 leading-relaxed">
          Pick a stock from the discovery scanner or click quick catalysts to populate interactive breakout reports.
        </p>
      </div>
    );
  }

  // Determine market-specific currency symbols and locale preferences
  const isUS = stock.currency === "USD" || (!stock.ticker.endsWith(".NS") && !stock.ticker.endsWith(".BO"));
  const cSymbol = isUS ? "$" : "₹";
  const locale = isUS ? "en-US" : "en-IN";

  const isMonitored = watchlist.includes(stock.ticker);

  const formatMarketCap = (num?: number) => {
    if (!num) return "N/A";
    if (isUS) {
      if (num >= 1000000) {
        return `$${(num / 1000000).toFixed(2)}T`;
      }
      if (num >= 1000) {
        return `$${(num / 1000).toFixed(1)}B`;
      }
      return `$${num}M`;
    } else {
      if (num >= 100000) {
        return `₹${(num / 100000).toFixed(2)} L Cr`;
      }
      return `₹${num.toLocaleString("en-IN")} Cr`;
    }
  };

  // Calculate coordinates for pure SVG charts
  const history = stock.history || [];
  const paddingX = 40;
  const paddingY = 25;
  const chartHeight = 185;
  const chartWidth = 500;

  // 1. Bollinger Bands calculation
  const bollingerPoints = history.map((point, index) => {
    const sliceIndex = Math.max(0, index - 19);
    const subset = history.slice(sliceIndex, index + 1);
    const subsetCloses = subset.map(item => item.close);
    const smaVal = subsetCloses.reduce((sum, item) => sum + item, 0) / subsetCloses.length;
    
    const variance = subsetCloses.reduce((sum, item) => sum + Math.pow(item - smaVal, 2), 0) / subsetCloses.length;
    const stdDev = Math.sqrt(variance);
    
    const upperBand = smaVal + 2 * stdDev;
    const lowerBand = smaVal - 2 * stdDev;
    
    return {
      sma: smaVal,
      upper: upperBand,
      lower: lowerBand
    };
  });

  // Find min/max closes/bands in history to scale price pane nicely
  const prices = history.map(h => h.close);
  const uppers = bollingerPoints.map(b => b.upper);
  const lowers = bollingerPoints.map(b => b.lower);
  
  const minPrice = Math.min(...prices, ...lowers) * 0.985;
  const maxPrice = Math.max(...prices, ...uppers) * 1.015;
  const diffY = maxPrice - minPrice;

  // Find max volume in history to scale volume bars
  const volumes = history.map(h => h.volume);
  const maxVolume = Math.max(...volumes, 1) * 1.1;

  // Build SVG Path points for stock Close Price
  const points = history.map((point, index) => {
    const x = paddingX + (index / (history.length - 1)) * (chartWidth - paddingX * 2);
    const y = paddingY + (1 - (point.close - minPrice) / diffY) * (chartHeight - paddingY * 2);
    return { x, y, point, index };
  });

  const priceLinePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
  const areaFillPath = points.length > 0 
    ? `${priceLinePath} L${points[points.length - 1].x},${chartHeight - paddingY} L${points[0].x},${chartHeight - paddingY} Z` 
    : "";

  // 2. Bollinger Bands SVG Path points
  const upperBBPoints = bollingerPoints.map((b, index) => {
    const x = paddingX + (index / (history.length - 1)) * (chartWidth - paddingX * 2);
    const y = paddingY + (1 - (b.upper - minPrice) / diffY) * (chartHeight - paddingY * 2);
    return `${index === 0 ? "M" : "L"}${x},${y}`;
  }).join(" ");

  const lowerBBPoints = bollingerPoints.map((b, index) => {
    const x = paddingX + (index / (history.length - 1)) * (chartWidth - paddingX * 2);
    const y = paddingY + (1 - (b.lower - minPrice) / diffY) * (chartHeight - paddingY * 2);
    return `${index === 0 ? "M" : "L"}${x},${y}`;
  }).join(" ");

  // 3. 20-day SMA logic: backcalculate historical 20-day SMA for path
  const smaPoints = history.map((point, index) => {
    const smaVal = bollingerPoints[index].sma;
    const x = paddingX + (index / (history.length - 1)) * (chartWidth - paddingX * 2);
    const y = paddingY + (1 - (smaVal - minPrice) / diffY) * (chartHeight - paddingY * 2);
    return `${index === 0 ? "M" : "L"}${x},${y}`;
  }).join(" ");

  // 4. RSI-14 Oscillator array across all historical indices
  const rsiHistorical = history.map((point, index) => {
    if (index === 0) return 50;
    const sliceStart = Math.max(0, index - 13);
    const subset = history.slice(sliceStart, index + 1);
    let gains = 0;
    let losses = 0;
    for (let k = 1; k < subset.length; k++) {
      const change = subset[k].close - subset[k - 1].close;
      if (change >= 0) {
        gains += change;
      } else {
        losses += Math.abs(change);
      }
    }
    const count = subset.length - 1;
    if (count === 0) return 55;
    const avgGain = gains / 14;
    const avgLoss = losses / 14;
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    const rsiValue = 100 - (100 / (1 + rs));
    return parseFloat(rsiValue.toFixed(1));
  });

  // 5. MACD, Signal line and Histogram mathematical iteration
  const kFast = 2 / (12 + 1);
  const kSlow = 2 / (26 + 1);
  const kSig = 2 / (9 + 1);
  
  const macdArray: number[] = [];
  const signalArray: number[] = [];
  const histArray: number[] = [];
  const ema12: number[] = [];
  const ema26: number[] = [];
  
  history.forEach((pt, index) => {
    if (index === 0) {
      ema12.push(pt.close);
      ema26.push(pt.close);
      macdArray.push(0);
      signalArray.push(0);
      histArray.push(0);
    } else {
      const prev12 = ema12[index - 1];
      const prev26 = ema26[index - 1];
      const next12 = pt.close * kFast + prev12 * (1 - kFast);
      const next26 = pt.close * kSlow + prev26 * (1 - kSlow);
      ema12.push(next12);
      ema26.push(next26);
      
      const macdVal = next12 - next26;
      macdArray.push(macdVal);
      
      const prevSig = signalArray[index - 1];
      const sigVal = macdVal * kSig + prevSig * (1 - kSig);
      signalArray.push(sigVal);
      histArray.push(macdVal - sigVal);
    }
  });

  // Translate RSI index into colors & gauges
  const getRSIColor = (rsi: number) => {
    if (rsi >= 40 && rsi <= 60) return "text-hd-green border-hd-green/20 bg-hd-green/5";
    if (rsi > 70) return "text-rose-500 border-rose-500/20 bg-rose-500/5";
    if (rsi < 30) return "text-amber-500 border-amber-500/20 bg-amber-500/5";
    return "text-[#E0E0E0] border-hd-border bg-hd-bg/45";
  };

  // Dynamic calculated characteristics for the visual centerpiece spotlight
  let aiScore = 55;
  if (stock.isBreakout) aiScore += 22;
  if (stock.volumeRatio >= 1.5) aiScore += 12;
  if (stock.changePercent > 0) aiScore += 8;
  if (stock.rsi >= 40 && stock.rsi <= 60) aiScore += 9;
  aiScore = Math.min(Math.max(aiScore, 34), 97);

  const breakoutPower = stock.isBreakout ? "HIGH" : stock.volumeRatio >= 1.2 ? "MEDIUM" : "LOW";
  const breakoutColor = breakoutPower === "HIGH" ? "text-[#00E676]" : breakoutPower === "MEDIUM" ? "text-[#00D4FF]" : "text-[#94A3B8]";

  const riskStatus = stock.rsi > 70 ? "HIGH" : stock.rsi < 35 ? "LOW" : "MODERATE";
  const riskColor = riskStatus === "HIGH" ? "text-[#FF4D6D]" : riskStatus === "LOW" ? "text-[#00E676]" : "text-[#FFB020]";

  const momentumStrength = stock.changePercent >= 1.5 ? "STRONG" : stock.changePercent <= -1.5 ? "WEAK" : "MODERATE";
  const momentumColor = momentumStrength === "STRONG" ? "text-[#00E676]" : momentumStrength === "WEAK" ? "text-[#FF4D6D]" : "text-[#94A3B8]";

  const buyMin = (stock.currentPrice * 0.985).toFixed(2);
  const buyMax = (stock.currentPrice * 1.008).toFixed(2);

  return (
    <div className="premium-glass-card-active rounded-2xl p-5 shadow-2xl flex flex-col justify-between" id={`details-card-${stock.ticker}`}>
      
      {/* visual centerpiece spotlight card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 mb-5 p-4 rounded-xl premium-glass-card">
        {/* Left column - Core Quote Information */}
        <div className="lg:col-span-7 flex flex-col justify-between space-y-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xl font-black text-white font-mono tracking-tight">{stock.ticker}</h2>
              <span className="text-[9px] font-mono text-[#94A3B8] bg-[#050816] px-2 py-0.5 rounded border border-white/5 uppercase">
                {isUS ? "US NASDAQ/NYSE" : "INR EQUITY"}
              </span>

              {/* Direct Watchlist Add/Remove triggers inside spotlight */}
              {onAddWatchlist && onRemoveWatchlist && (
                <button
                  type="button"
                  onClick={() => isMonitored ? onRemoveWatchlist(stock.ticker) : onAddWatchlist(stock.ticker)}
                  className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase py-0.5 px-2 rounded-full border transition-all cursor-pointer ${
                    isMonitored 
                      ? "bg-emerald-500/10 border-emerald-500/20 text-[#10B981] hover:bg-rose-500/15 hover:border-rose-500/25 hover:text-[#FF4D6D]" 
                      : "bg-[#00D4FF]/10 border-[#00D4FF]/20 text-[#00D4FF] hover:bg-[#00D4FF]/25"
                  }`}
                  title={isMonitored ? "Remove from watchlist" : "Add to watchlist"}
                >
                  {isMonitored ? (
                    <>
                      <Check size={10} className="stroke-[3]" /> Monitored
                    </>
                  ) : (
                    <>
                      <Plus size={10} className="stroke-[3]" /> Watchlist
                    </>
                  )}
                </button>
              )}

              {/* Direct Paper trading trigger inside spotlight */}
              {onOpenPaperBuy && (
                <button
                  type="button"
                  onClick={() => onOpenPaperBuy(stock.ticker, stock.currentPrice)}
                  className="inline-flex items-center gap-1 text-[9px] font-mono font-black uppercase py-0.5 px-3 rounded-full terminal-button cursor-pointer"
                  title="Buy under paper trading"
                >
                  <Zap size={10} /> Paper Buy
                </button>
              )}
            </div>
            <p className="text-xs text-[#94A3B8] font-medium mt-1">{stock.name}</p>
          </div>

          <div className="flex items-baseline gap-2">
            <span className="font-mono text-2xl font-black text-white">
              {cSymbol}{stock.currentPrice.toLocaleString(locale, { minimumFractionDigits: 2 })}
            </span>
            <span className={`text-xs font-mono font-black flex items-center gap-0.5 ${stock.changePercent >= 0 ? "text-[#00E676]" : "text-[#FF4D6D]"}`}>
              {stock.changePercent >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
              {stock.changePercent >= 0 ? "+" : ""}{stock.changePercent.toFixed(2)}% ({cSymbol}{Math.abs(stock.changeAmount).toFixed(2)})
            </span>
          </div>

          {/* Core Volume and Exchange stats */}
          <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-white/5 text-[9.5px] font-mono text-[#D8E2F2]">
            <div>
              <span className="text-[#64748B] block uppercase text-[7.5px] tracking-wider leading-none mb-1">Daily Range</span>
              <span className="font-bold block text-[#F8FAFC] truncate">
                {cSymbol}{stock.low} - {cSymbol}{stock.high}
              </span>
            </div>
            <div>
              <span className="text-[#64748B] block uppercase text-[7.5px] tracking-wider leading-none mb-1">Today's Open</span>
              <span className="font-bold block text-[#F8FAFC]">
                {cSymbol}{stock.open}
              </span>
            </div>
            <div>
              <span className="text-[#64748B] block uppercase text-[7.5px] tracking-wider leading-none mb-1">Total Vol</span>
              <span className="font-bold block text-[#F8FAFC] truncate">
                {stock.volume.toLocaleString(locale)}
              </span>
            </div>
          </div>
        </div>

        {/* Right column - High-End Spotlight scorecard parameters */}
        <div className="lg:col-span-5 bg-[#050816]/90 border border-white/5 rounded-xl p-3 flex items-center justify-between gap-4 relative overflow-hidden shadow-[inset_0_1px_4px_rgba(0,0,0,0.5)]">
          <div className="flex flex-col justify-between h-full space-y-1.5 w-full">
            <div className="flex justify-between items-center text-[7.5px] font-mono text-[#64748B] border-b border-white/5 pb-1">
              <span>🤖 QUANT COCKPIT MATRIX</span>
              <span className="text-[#00D4FF] font-bold">LIVE METRIC</span>
            </div>
            
            <div className="space-y-1.5 text-[10.5px] font-mono pr-2">
              <div className="flex justify-between items-center">
                <span className="text-[#94A3B8] font-bold">BREAKOUT:</span>
                <span className={`font-black tracking-wide ${breakoutColor}`}>{breakoutPower}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-[#94A3B8] font-bold">RISK STATUS:</span>
                <span className={`font-black tracking-wide ${riskColor}`}>{riskStatus}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-[#94A3B8] font-bold">MOMENTUM:</span>
                <span className={`font-black tracking-wide ${momentumColor}`}>{momentumStrength}</span>
              </div>
              <div className="flex justify-between items-center border-t border-white/5 pt-1 mt-1 text-[10px]">
                <span className="text-[#64748B] font-bold uppercase tracking-wide text-[8px]">BUY FILTER ZONE:</span>
                <span className="font-mono font-black text-[#E2E8F0]">
                  {cSymbol}{buyMin} - {cSymbol}{buyMax}
                </span>
              </div>
              <div className="flex justify-between items-center text-[10.5px]">
                <span className="text-hd-orange font-black uppercase tracking-wide text-[8px]">SUGGESTED BUY:</span>
                <span className="font-mono font-black text-[#00E676]" id={`suggested-buy-spotlight-${stock.ticker}`}>
                  {cSymbol}{stock.suggestedBuyPrice || (stock.currentPrice * 0.988).toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          {/* AI Score Ring Indicator Circle */}
          <div className="flex flex-col items-center justify-center shrink-0 w-20 relative">
            <svg className="w-16 h-16 transform -rotate-90">
              <circle
                cx="32"
                cy="32"
                r="24"
                className="stroke-[#111B2E]"
                strokeWidth="5"
                fill="transparent"
              />
              <circle
                cx="32"
                cy="32"
                r="24"
                className="stroke-[#00D4FF]"
                strokeWidth="5"
                fill="transparent"
                strokeDasharray={150.7}
                strokeDashoffset={150.7 - (150.7 * aiScore) / 100}
                strokeLinecap="round"
                style={{ filter: "drop-shadow(0 0 5px rgba(0, 212, 255, 0.4))" }}
              />
            </svg>
            <div className="absolute top-[16px] left-[13px] right-[13px] text-center flex flex-col items-center justify-center">
              <span className="text-white text-[13px] font-black leading-none font-mono">{aiScore}%</span>
              <span className="text-[6.5px] text-[#94A3B8] uppercase block mt-1 tracking-wider font-bold">AI SCORE</span>
            </div>
          </div>
        </div>
      </div>

      {/* Grid of secondary statistics */}
      <div className="grid grid-cols-2 md:grid-cols-2 gap-2 mb-4" id="indicators-grid-secondary">
        <div className="bg-[#0B1220] border border-white/5 p-2 rounded-lg flex flex-col justify-center">
          <span className="text-[#64748B] text-[8px] font-mono font-bold uppercase tracking-wider block">Market Cap</span>
          <span className="font-mono text-xs text-white mt-1 font-black truncate">
            {formatMarketCap(stock.marketCap)}
          </span>
        </div>
        <div className="bg-[#0B1220] border border-white/5 p-2 rounded-lg flex flex-col justify-center">
          <span className="text-[#64748B] text-[8px] font-mono font-bold uppercase tracking-wider block">20D Avg Vol</span>
          <span className="font-mono text-xs text-white mt-1 font-bold">
            {stock.avgVolume20.toLocaleString(locale)}
          </span>
        </div>
      </div>

      {/* 20-Day SMA Trends & RSI sweet-spot meters */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
        {/* RSI Meter Card */}
        <div className={`p-3 rounded-lg border flex flex-col justify-between ${getRSIColor(stock.rsi)}`}>
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider font-mono text-hd-gray-muted">Relative Strength Index (RSI-14)</span>
              <span className="font-mono text-sm font-black">{stock.rsi}</span>
            </div>
            
            {/* RSI Indicator bar */}
            <div className="relative h-1 bg-hd-bg border border-hd-border rounded-full my-2 overflow-hidden">
              {/* Sweet spot overlay highlight (40% to 60%) */}
              <div className="absolute left-[40%] right-[40%] top-0 bottom-0 bg-hd-green/30 animate-pulse" />
              {/* Actual price index pin */}
              <div 
                className="absolute w-2 h-2 rounded-full cursor-pointer bg-hd-orange border border-[#0A0B0D] -top-[2px] -translate-x-1/2 transition-all shadow-[0_0_8px_#00D4FF]" 
                style={{ left: `${Math.min(Math.max(stock.rsi, 0), 100)}%` }}
              />
            </div>
          </div>

          <p className="text-[10px] leading-relaxed opacity-90 text-hd-gray-muted">
            {stock.rsi >= 40 && stock.rsi <= 60 ? (
              <span className="text-hd-green font-bold">✅ Target Sweet Spot!</span>
            ) : stock.rsi > 70 ? (
              <span className="text-rose-400 font-bold">⚠️ Overbought Alert!</span>
            ) : stock.rsi < 30 ? (
              <span className="text-amber-400 font-bold">❄️ Oversold Range.</span>
            ) : (
              <span className="text-white font-bold">⚖️ Mid-Neutral Zone.</span>
            )}{" "}
            {stock.rsi >= 40 && stock.rsi <= 60 
              ? "Stock accumulates energy cleanly with very low overbought reversal risks." 
              : stock.rsi > 70 
              ? "Risk profile increases significantly. Establish trailing protection measures." 
              : "Technical volume shows consolidation support. Watch breakout triggers."
            }
          </p>
        </div>

        {/* Quant Breakout Status Card */}
        <div className="p-3 rounded-lg border flex flex-col justify-between bg-[#0A0B0D]/80 border-hd-border">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono font-bold text-hd-gray-muted uppercase tracking-wider">Breakout Scanner Status</span>
              <span className={`px-1.5 py-0.5 text-[8px] font-mono font-black uppercase rounded ${stock.isBreakout ? 'bg-hd-green/20 border border-hd-green/45 text-hd-green animate-pulse' : 'bg-hd-card text-hd-gray-muted/80 border border-hd-border'}`}>
                {stock.isBreakout ? "ACTIVE TRIGGER" : "INACTIVE"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 my-1.5 text-[10px] text-hd-gray-light font-mono">
              <div className="flex flex-col">
                <span className="text-[7.5px] text-hd-gray-muted block uppercase font-mono leading-none">20D Vol Ratio</span>
                <span className={`text-xs tracking-tight font-black mt-1 ${stock.volumeRatio >= 1.5 ? 'text-hd-orange' : 'text-white'}`}>
                  {stock.volumeRatio}x {stock.volumeRatio >= 1.5 ? '🔥' : '⚖️'}
                </span>
              </div>
              <div className="flex flex-col">
                <span className="text-[7.5px] text-hd-gray-muted block uppercase font-mono leading-none">SMA-20 Deviation</span>
                <span className="text-xs tracking-tight font-black mt-1 text-white">
                  {stock.currentPrice > stock.sma20 ? "+" : ""}{((stock.currentPrice - stock.sma20)/stock.sma20 * 100).toFixed(1)}% {stock.currentPrice > stock.sma20 ? '📈' : '📉'}
                </span>
              </div>
            </div>
          </div>

          <p className="text-[10px] leading-relaxed text-hd-gray-muted">
            {stock.isBreakout 
              ? "Breakout validated! Current Close is trading above SMA-20 with a spike in volume magnification."
              : `Consolidating range. Requires a trade above price target ${cSymbol}${stock.sma20} with 1.5x volume indicator support.`
            }
          </p>
        </div>
      </div>

      {/* Senior quantitative indicators panel segment */}
      <div className="bg-[#0A0B0D]/50 border border-hd-border rounded-lg p-3.5 space-y-3 mb-4" id="quant-indicators-cockpit">
        <div className="flex items-center justify-between pb-1.5 border-b border-hd-border">
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 bg-hd-orange rounded-full animate-ping" />
            <h4 className="text-[10px] font-black text-white font-mono uppercase tracking-wider">SECURE SENIOR QUANT ENGINE COCKPIT</h4>
          </div>
          <span className="text-[8px] bg-[#00D4FF]/10 text-[#00D4FF] px-2 py-0.5 rounded font-mono border border-[#00D4FF]/25">MACD & OSCILLATORS LABELED</span>
        </div>

        {/* Quantitative Technical Explainer explaining MACD Signal Line */}
        <div className="bg-[#081623]/80 border border-[#00DCFF]/20 rounded-xl p-3 text-xs text-[#94A3B8] leading-relaxed flex items-start gap-2.5">
          <Info size={16} className="text-[#00D4FF] shrink-0 mt-0.5" />
          <div className="space-y-1 w-full">
            <p className="font-sans text-white text-[11px] font-black uppercase tracking-wide flex justify-between items-center">
              <span>QUANTS BRIEF: WHAT EXACTLY IS THE MACD "SIGNAL LINE"?</span>
              <span className="text-[9px] text-[#FF7B00] font-mono lowercase">orange line below</span>
            </p>
            <p className="text-[10.5px]">
              The <strong className="text-[#00D4FF]">MACD Line</strong> (cyan line on graph) is the difference between the 12-day and 26-day Exponential Moving Averages of price. The <strong className="text-[#FF7B00]">Signal Line</strong> (orange line on graph) is a 9-day EMA of the MACD line itself. It acts as a trigger:
            </p>
            <p className="text-[10.5px]">
              🔥 <strong className="text-[#00E676]">Bullish Crossover:</strong> MACD line crossing <span className="text-white">above</span> the Signal Line signals strong momentum expansion. <br />
              ❄️ <strong className="text-[#FF4D6D]">Bearish Crossover:</strong> MACD line crossing <span className="text-white">below</span> the Signal Line indicates negative momentum acceleration and potential distribution.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* MACD Board */}
          <div className="bg-hd-bg/75 border border-hd-border p-2.5 rounded-lg flex flex-col justify-between" id="ind-macd">
            <div className="flex justify-between items-start">
              <span className="text-[8px] font-mono font-bold text-hd-gray-muted uppercase tracking-wider">MACD Oscillator</span>
              <span className={`px-1 py-0.5 text-[7px] font-mono uppercase rounded font-black ${
                (stock.macd?.status || "Neutral").includes("Bullish") ? "bg-hd-green/10 text-hd-green border border-hd-green/30" : 
                (stock.macd?.status || "Neutral").includes("Bearish") ? "bg-rose-500/10 text-rose-500 border border-rose-500/30" : 
                "bg-hd-panel text-hd-gray-muted border border-hd-border"
              }`}>
                {stock.macd?.status || "Neutral"}
              </span>
            </div>
            
            <div className="my-2 space-y-1 text-[10px] font-mono">
              <div className="flex justify-between">
                <span className="text-hd-gray-muted text-[8px]">MACD Line:</span>
                <span className={(stock.macd?.macdLine || 0) >= 0 ? "text-hd-green" : "text-rose-500 font-bold"}>
                  {stock.macd?.macdLine !== undefined ? stock.macd.macdLine : 0}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-hd-gray-muted text-[8px]">Signal Line:</span>
                <span className="text-white">{stock.macd?.signalLine !== undefined ? stock.macd.signalLine : 0}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-hd-gray-muted text-[8px]">Histogram:</span>
                <span className={(stock.macd?.histogram || 0) >= 0 ? "text-hd-green" : "text-rose-500 font-bold"}>
                  {stock.macd?.histogram !== undefined ? stock.macd.histogram : 0}
                </span>
              </div>
            </div>
          </div>

          {/* Bollinger Bands Board */}
          <div className="bg-hd-bg/75 border border-hd-border p-2.5 rounded-lg flex flex-col justify-between" id="ind-bb">
            <div className="flex justify-between items-start">
              <span className="text-[8px] font-mono font-bold text-hd-gray-muted uppercase tracking-wider">Bollinger Bands Range</span>
              <span className="text-[7.5px] font-mono text-hd-orange font-bold uppercase">
                %B: {stock.bollingerBands?.percentB !== undefined ? stock.bollingerBands.percentB : 0.5}
              </span>
            </div>

            <div className="my-2 space-y-1 text-[10px] font-mono">
              <div className="flex justify-between">
                <span className="text-hd-gray-muted text-[8px]">Upper Band:</span>
                <span className="text-rose-500 font-bold">{cSymbol}{stock.bollingerBands?.upperBand !== undefined ? stock.bollingerBands.upperBand : 0}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-hd-gray-muted text-[8px]">Middle Band:</span>
                <span className="text-white">{cSymbol}{stock.bollingerBands?.middleBand !== undefined ? stock.bollingerBands.middleBand : 0}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-hd-gray-muted text-[8px]">Lower Band:</span>
                <span className="text-hd-green font-bold">{cSymbol}{stock.bollingerBands?.lowerBand !== undefined ? stock.bollingerBands.lowerBand : 0}</span>
              </div>
            </div>
          </div>

          {/* Stochastic Board */}
          <div className="bg-hd-bg/75 border border-hd-border p-2.5 rounded-lg flex flex-col justify-between" id="ind-stoch">
            <div className="flex justify-between items-start">
              <span className="text-[8px] font-mono font-bold text-hd-gray-muted uppercase tracking-wider">Stochastic Oscillator</span>
              <span className={`px-1 py-0.5 text-[7px] font-mono uppercase rounded font-black ${
                (stock.stochastic?.status || "Neutral").includes("Oversold") ? "bg-hd-green/10 text-hd-green border border-hd-green/30 animate-pulse" : 
                (stock.stochastic?.status || "Neutral").includes("Overbought") ? "bg-rose-500/10 text-rose-500 border border-rose-500/30" : 
                "bg-hd-panel text-hd-gray-muted border border-hd-border"
              }`}>
                {stock.stochastic?.status || "Neutral"}
              </span>
            </div>

            <div className="my-2 space-y-1 text-[10px] font-mono">
              <div className="flex justify-between">
                <span className="text-hd-gray-muted text-[8px]">%K Index (14D):</span>
                <span className="text-white font-bold">{stock.stochastic?.percentK !== undefined ? stock.stochastic.percentK : 50}%</span>
              </div>
              <div className="flex justify-between">
                <span className="text-hd-gray-muted text-[8px]">%D Signal (3D):</span>
                <span className="text-[#A0A5B5]">{stock.stochastic?.percentD !== undefined ? stock.stochastic.percentD : 50}%</span>
              </div>
              <div className="relative h-1 bg-hd-panel border border-hd-border rounded-full mt-1.5 overflow-hidden">
                <div className="absolute left-[20%] right-[20%] top-0 bottom-0 bg-hd-gray-muted/10" />
                <div 
                  className="absolute w-1.5 h-1.5 rounded-full bg-hd-orange -top-[2px] transition-all" 
                  style={{ left: `${Math.min(Math.max(stock.stochastic?.percentK !== undefined ? stock.stochastic.percentK : 50, 0), 100)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Catalyst alert box */}
        {stock.catalystNewsReason && (
          <div className="bg-emerald-500/5 border border-emerald-500/25 p-3 rounded-xl space-y-1 mt-2 shadow-[0_4px_12px_rgba(16,185,129,0.02)]" id="catalyst-news-alert">
            <div className="flex items-center gap-1.5 text-xs text-[#00E676] font-black uppercase tracking-wider font-mono">
              <span className="text-hd-orange animate-pulse">📢</span>
              <span>Primary Trend Catalysts & News</span>
            </div>
            <p className="text-[11.5px] text-[#E2E8F0] font-medium leading-relaxed">
              {stock.catalystNewsReason}
            </p>
          </div>
        )}

        {/* Reputable News headlines section */}
        {stock.sentiment?.headlines && stock.sentiment.headlines.length > 0 && (
          <div className="bg-[#0A0B0D]/80 border border-hd-border p-2.5 rounded-lg space-y-2 mt-2" id="sentiment-spotlight">
            <div className="flex justify-between items-center text-[8.5px] border-b border-hd-border pb-1 text-hd-gray-muted font-mono uppercase tracking-wider">
              <span>📰 Indian Financial Media Headline Stream</span>
              <span className={`px-1.5 py-0.5 rounded font-black text-[7.5px] font-mono uppercase ${
                stock.sentiment.sentiment === "POSITIVE" ? "bg-hd-green/15 text-hd-green border border-hd-green/30" :
                stock.sentiment.sentiment === "NEGATIVE" ? "bg-rose-500/15 text-rose-500 border border-rose-500/30" :
                "bg-hd-orange/15 text-[#F27D26] border border-[#F27D26]/30"
              }`}>
                Sentiment: {stock.sentiment.sentiment} ({stock.sentiment.score > 0 ? `+${stock.sentiment.score}` : stock.sentiment.score})
              </span>
            </div>
            <ul className="space-y-1.5">
              {stock.sentiment.headlines.map((headline, idx) => (
                <li key={idx} className="text-[10px] text-[#A0A5B5] leading-relaxed flex items-start gap-1">
                  <span className="text-hd-orange shrink-0 mt-0.5">•</span>
                  <p className="hover:text-white transition-all cursor-pointer">{headline}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* SVG Historical Chart display */}
      <div className="bg-[#0A0B0D]/90 border border-hd-border p-3.5 rounded-lg flex flex-col gap-4" id="chart-viewport">
        
        {/* PANE 1: Main Price Action, SMA-20, and Bollinger Bands Overlay */}
        <div>
          <div className="flex items-center justify-between mb-1.5 text-[10px]">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <span className="inline-block w-2.5 h-0.5 bg-[#00D4FF]" />
                <span className="text-white font-bold font-mono">30D Price Action</span>
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-4 h-0.5 bg-[#10B981] border-t border-[#10B981] border-dashed" />
                <span className="text-[#8492AF] font-mono text-[9px]">SMA-20 Target</span>
              </span>
            </div>
            <div className="flex items-center gap-2 text-[8.5px] text-[#64748B] font-mono">
              <span className="text-[#FF4D6D]">Upper Band</span> / <span className="text-[#00E676]">Lower Band</span> (Bollinger 2.0x SD)
            </div>
          </div>

          <div className="relative w-full overflow-hidden">
            <svg 
              viewBox={`0 0 ${chartWidth} ${chartHeight}`} 
              className="w-full h-auto text-[#2D3139]"
              id="stock-svg-chart"
            >
              {/* X & Y Line guides */}
              <line x1={paddingX} y1={chartHeight - paddingY} x2={chartWidth - paddingX} y2={chartHeight - paddingY} stroke="#1A1D23" strokeWidth="1" strokeDasharray="3 3" />
              <line x1={paddingX} y1={paddingY} x2={paddingX} y2={chartHeight - paddingY} stroke="#1A1D23" strokeWidth="1" strokeDasharray="3 3" />

              {/* Horizontal Grid lines */}
              {[0.25, 0.5, 0.75].map((ratio, index) => {
                const y = paddingY + ratio * (chartHeight - paddingY * 2);
                const labelPrice = maxPrice - ratio * diffY;
                return (
                  <g key={index}>
                    <line x1={paddingX} y1={y} x2={chartWidth - paddingX} y2={y} stroke="#15171C" strokeWidth="1" />
                    <text x={paddingX - 8} y={y + 3} fill="#8E9299" fontSize="8" className="font-mono text-right" textAnchor="end">
                      {cSymbol}{labelPrice.toFixed(0)}
                    </text>
                  </g>
                );
              })}

              {/* Fill Area Gradient under Close prices */}
              <defs>
                <linearGradient id="area-gradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#00D4FF" stopOpacity="0.25" />
                  <stop offset="100%" stopColor="#00D4FF" stopOpacity="0.00" />
                </linearGradient>
              </defs>

              {/* Render Filled Area under curve */}
              <path d={areaFillPath} fill="url(#area-gradient)" />

              {/* Technical Volume Indicators on bottom layer */}
              {points.map((pt, idx) => {
                const barWidth = Math.max(2, (chartWidth - paddingX * 2) / history.length * 0.4);
                const barHeight = (pt.point.volume / maxVolume) * (chartHeight * 0.18);
                const barX = pt.x - barWidth / 2;
                const barY = chartHeight - paddingY - barHeight;
                
                const isGain = pt.index === 0 ? true : pt.point.close >= history[pt.index - 1].close;

                return (
                  <rect 
                    key={idx}
                    x={barX}
                    y={barY}
                    width={barWidth}
                    height={barHeight}
                    fill={isGain ? "rgba(16, 185, 129, 0.12)" : "rgba(244, 63, 94, 0.12)"}
                    stroke={isGain ? "rgba(16, 185, 129, 0.25)" : "rgba(244, 63, 94, 0.25)"}
                    strokeWidth="0.5"
                  />
                );
              })}

              {/* Draw Bollinger Bands boundary waves */}
              <path d={upperBBPoints} fill="none" stroke="#FF4D6D" strokeWidth="1" strokeDasharray="2 3" opacity="0.65" />
              <path d={lowerBBPoints} fill="none" stroke="#00E676" strokeWidth="1" strokeDasharray="2 3" opacity="0.65" />

              {/* Draw 20-Day SMA Dashed curve */}
              <path d={smaPoints} fill="none" stroke="#10B981" strokeWidth="1.2" strokeDasharray="3 2" opacity="0.8" />

              {/* Close Price Line path */}
              <path d={priceLinePath} fill="none" stroke="#00D4FF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />

              {/* Circle Nodes for interactive points */}
              {points.map((pt, idx) => {
                const isHovered = hoveredIndex === idx;
                const isFinal = idx === points.length - 1;
                
                if (!isHovered && !isFinal) return null;

                return (
                  <g key={idx}>
                    {isFinal && !isHovered && (
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={7}
                        fill="none"
                        stroke="#00D4FF"
                        strokeWidth="1.5"
                        className="animate-ping"
                        opacity="0.85"
                      />
                    )}
                    <circle 
                      cx={pt.x} 
                      cy={pt.y} 
                      r={isHovered ? 5.5 : 3.5} 
                      fill={isHovered ? "#fff" : "#00D4FF"}
                      stroke="#050816"
                      strokeWidth="2"
                      className="transition-all"
                    />
                    {isHovered && (
                      <line x1={pt.x} y1={paddingY} x2={pt.x} y2={chartHeight - paddingY} stroke="rgba(0, 212, 255, 0.4)" strokeWidth="1" strokeDasharray="2 2" />
                    )}
                  </g>
                );
              })}

              {/* Invisible mouse trackers */}
              {points.map((pt, idx) => {
                const colWidth = (chartWidth - paddingX * 2) / history.length;
                const hoverAreaX = pt.x - colWidth / 2;
                return (
                  <rect
                    key={idx}
                    x={hoverAreaX}
                    y={paddingY}
                    width={colWidth}
                    height={chartHeight - paddingY * 2}
                    fill="transparent"
                    className="cursor-crosshair"
                    onMouseEnter={() => setHoveredIndex(idx)}
                    onMouseLeave={() => setHoveredIndex(null)}
                  />
                );
              })}
            </svg>
          </div>
        </div>

        {/* PANE 2: RSI-14 Relative Strength Index Oscillator */}
        <div className="border-t border-[#1C2434] pt-3.5">
          <div className="flex justify-between items-center text-[10px] mb-2 font-mono">
            <span className="font-bold text-white flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-0.5 bg-[#FFC107]" />
              RSI (14-Period Oscillator)
            </span>
            <div className="flex items-center gap-2 text-[8.5px] text-[#64748B]">
              <span>Oversold: &lt;30</span> | <span className="text-[#00D4FF] font-bold">Sweet Spot: 40-60</span> | <span>Overbought: &gt;70</span>
            </div>
          </div>

          <div className="relative w-full h-[85px]">
            <svg viewBox={`0 0 ${chartWidth} 85`} className="w-full h-full text-[#2D3139]">
              {/* Guides */}
              <line x1={paddingX} y1={12} x2={chartWidth - paddingX} y2={12} stroke="rgba(255,255,255,0.06)" />
              <line x1={paddingX} y1={73} x2={chartWidth - paddingX} y2={73} stroke="rgba(255,255,255,0.06)" />
              
              {/* 30 Dotted Guide line */}
              <line x1={paddingX} y1={51} x2={chartWidth - paddingX} y2={51} stroke="rgba(16, 185, 129, 0.25)" strokeWidth="0.8" strokeDasharray="3 3" />
              <text x={paddingX - 8} y={54} fill="#10B981" fontSize="7" className="font-mono text-right" textAnchor="end">30.0</text>

              {/* 50 Midline */}
              <line x1={paddingX} y1={40} x2={chartWidth - paddingX} y2={40} stroke="rgba(255, 255, 255, 0.12)" strokeWidth="0.5" strokeDasharray="4 4" />
              
              {/* 70 Dotted Guide line */}
              <line x1={paddingX} y1={29} x2={chartWidth - paddingX} y2={29} stroke="rgba(244, 63, 94, 0.25)" strokeWidth="0.8" strokeDasharray="3 3" />
              <text x={paddingX - 8} y={32} fill="#FF4D6D" fontSize="7" className="font-mono text-right" textAnchor="end">70.0</text>

              {/* Sweet spot shaded region (30% to 70%) */}
              <rect x={paddingX} y={29} width={chartWidth - paddingX * 2} height={22} fill="rgba(0, 212, 255, 0.035)" />

              {/* RSI graph path */}
              <path 
                d={rsiHistorical.map((r, index) => {
                  const x = paddingX + (index / (history.length - 1)) * (chartWidth - paddingX * 2);
                  const y = 15 + (1 - r / 100) * 55;
                  return `${index === 0 ? "M" : "L"}${x},${y}`;
                }).join(" ")} 
                fill="none" 
                stroke="#FFC107" 
                strokeWidth="1.5" 
                strokeLinecap="round" 
                strokeLinejoin="round" 
              />

              {/* Hover highlight line & node */}
              {hoveredIndex !== null && (
                <g>
                  {/* Cursor Line */}
                  <line 
                    x1={paddingX + (hoveredIndex / (history.length - 1)) * (chartWidth - paddingX * 2)} 
                    y1={10} 
                    x2={paddingX + (hoveredIndex / (history.length - 1)) * (chartWidth - paddingX * 2)} 
                    y2={75} 
                    stroke="rgba(0, 212, 255, 0.4)" 
                    strokeWidth="1" 
                    strokeDasharray="2 2" 
                  />
                  {/* Circle Pin */}
                  <circle 
                    cx={paddingX + (hoveredIndex / (history.length - 1)) * (chartWidth - paddingX * 2)} 
                    cy={15 + (1 - rsiHistorical[hoveredIndex] / 100) * 55} 
                    r="3.5" 
                    fill="#FFC107" 
                    stroke="#050816" 
                    strokeWidth="1.5" 
                  />
                </g>
              )}
            </svg>
          </div>
        </div>

        {/* PANE 3: MACD, Signal Line and Histogram */}
        <div className="border-t border-[#1C2434] pt-3.5">
          <div className="flex justify-between items-center text-[10px] mb-2 font-mono">
            <span className="font-bold text-white flex items-center gap-1.5">
              <span className="w-2.5 h-1.5 bg-[#00D4FF]/20 border border-[#00D4FF] rounded-sm" />
              MACD Dashboard Oscillator
            </span>
            <div className="flex items-center gap-3.5 text-[8.5px] font-mono">
              <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 bg-[#00D4FF] rounded-full" /> MACD Line</span>
              <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 bg-[#FF7B00] rounded-full" /> Signal Line</span>
              <span>Histogram Columns</span>
            </div>
          </div>

          <div className="relative w-full h-[100px]">
            <svg viewBox={`0 0 ${chartWidth} 100`} className="w-full h-full text-[#2D3139]">
              {/* Calculations for MACD layout height */}
              {(() => {
                const macdHeightLimit = 100;
                const macdPadding = 12;
                const macdZeroY = macdHeightLimit / 2;
                const maxMacdVal = Math.max(...macdArray.map(Math.abs), ...signalArray.map(Math.abs), ...histArray.map(Math.abs), 0.001) * 1.15;

                return (
                  <g>
                    {/* Zero Line Guide */}
                    <line x1={paddingX} y1={macdZeroY} x2={chartWidth - paddingX} y2={macdZeroY} stroke="rgba(255, 255, 255, 0.15)" strokeWidth="1" />

                    {/* Volume-like Histogram Bars */}
                    {histArray.map((hist, idx) => {
                      const x = paddingX + (idx / (history.length - 1)) * (chartWidth - paddingX * 2);
                      const barWidth = Math.max(1.5, (chartWidth - paddingX * 2) / history.length * 0.4);
                      const isPositive = hist >= 0;
                      // Height scaling
                      const barHeight = Math.abs((hist / maxMacdVal) * (macdZeroY - macdPadding));
                      const barY = isPositive ? (macdZeroY - barHeight) : macdZeroY;

                      return (
                        <rect
                          key={idx}
                          x={x - barWidth / 2}
                          y={barY}
                          width={barWidth}
                          height={Math.max(1, barHeight)}
                          fill={isPositive ? "rgba(16, 185, 129, 0.35)" : "rgba(244, 63, 94, 0.35)"}
                          stroke={isPositive ? "rgba(16, 185, 129, 0.65)" : "rgba(244, 63, 94, 0.65)"}
                          strokeWidth="0.4"
                        />
                      );
                    })}

                    {/* MACD Line (cyan) */}
                    <path 
                      d={macdArray.map((m, idx) => {
                        const x = paddingX + (idx / (history.length - 1)) * (chartWidth - paddingX * 2);
                        const y = macdZeroY - (m / maxMacdVal) * (macdZeroY - macdPadding);
                        return `${idx === 0 ? "M" : "L"}${x},${y}`;
                      }).join(" ")}
                      fill="none"
                      stroke="#00D4FF"
                      strokeWidth="1.5"
                    />

                    {/* Signal Line (orange) */}
                    <path 
                      d={signalArray.map((s, idx) => {
                        const x = paddingX + (idx / (history.length - 1)) * (chartWidth - paddingX * 2);
                        const y = macdZeroY - (s / maxMacdVal) * (macdZeroY - macdPadding);
                        return `${idx === 0 ? "M" : "L"}${x},${y}`;
                      }).join(" ")}
                      fill="none"
                      stroke="#FF7B00"
                      strokeWidth="1.5"
                    />

                    {/* Hover coordinate guides */}
                    {hoveredIndex !== null && (
                      <g>
                        {/* Vertical line crosshair */}
                        <line 
                          x1={paddingX + (hoveredIndex / (history.length - 1)) * (chartWidth - paddingX * 2)} 
                          y1={8} 
                          x2={paddingX + (hoveredIndex / (history.length - 1)) * (chartWidth - paddingX * 2)} 
                          y2={92} 
                          stroke="rgba(0, 212, 255, 0.4)" 
                          strokeWidth="1" 
                          strokeDasharray="2 2" 
                        />
                        {/* MACD Pin */}
                        <circle
                          cx={paddingX + (hoveredIndex / (history.length - 1)) * (chartWidth - paddingX * 2)}
                          cy={macdZeroY - (macdArray[hoveredIndex] / maxMacdVal) * (macdZeroY - macdPadding)}
                          r="3"
                          fill="#00D4FF"
                          stroke="#050816"
                          strokeWidth="1"
                        />
                        {/* Signal Pin */}
                        <circle
                          cx={paddingX + (hoveredIndex / (history.length - 1)) * (chartWidth - paddingX * 2)}
                          cy={macdZeroY - (signalArray[hoveredIndex] / maxMacdVal) * (macdZeroY - macdPadding)}
                          r="3"
                          fill="#FF7B00"
                          stroke="#050816"
                          strokeWidth="1"
                        />
                      </g>
                    )}
                  </g>
                );
              })()}
            </svg>
          </div>
        </div>

        {/* Hover coordinate label */}
        <div className="flex justify-between items-center mt-2 pt-2 border-t border-hd-border font-mono text-[9px] text-hd-gray-muted">
          <span>Date Scale (30 Trade days synchronized)</span>
          <span>
            {hoveredIndex !== null && points[hoveredIndex] ? (
              <span className="text-white bg-[#050816] px-2.5 py-1 rounded border border-white/5 font-bold space-x-2">
                <span className="text-hd-orange">📅 {points[hoveredIndex].point.date}</span>
                <span>Price: <strong className="text-[#00D4FF]">{cSymbol}{points[hoveredIndex].point.close}</strong></span>
                <span>RSI: <strong className="text-[#FFC107]">{rsiHistorical[hoveredIndex]}</strong></span>
                <span>MACD: <strong className="text-[#00E676]">{macdArray[hoveredIndex].toFixed(2)}</strong></span>
                <span>Sig: <strong className="text-[#FF7B00]">{signalArray[hoveredIndex].toFixed(2)}</strong></span>
                <span>Hist: <strong className="text-rose-400">{histArray[hoveredIndex].toFixed(2)}</strong></span>
              </span>
            ) : points[points.length - 1] ? (
              <span className="text-[#94A3B8]">Last updated close: <strong className="text-white">{cSymbol}{points[points.length - 1].point.close}</strong> (Hover above to stream live values)</span>
            ) : null}
          </span>
        </div>
      </div>
    </div>
  );
}
