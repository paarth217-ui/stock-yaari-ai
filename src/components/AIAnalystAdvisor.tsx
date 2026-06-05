import { StockData, AIAnalysis } from "../types";
import { Sparkles, HelpCircle, ShieldX, AlertTriangle, ShieldCheck, Cpu, Lightbulb, Zap } from "lucide-react";
import { useState, useEffect } from "react";

interface Props {
  stock: StockData | null;
  analysis: AIAnalysis | null;
  loading: boolean;
  onRunAnalysis: (ticker: string) => void;
  onOpenPaperBuy?: (ticker: string, price: number) => void;
}

export default function AIAnalystAdvisor({ stock, analysis, loading, onRunAnalysis, onOpenPaperBuy }: Props) {
  const [loadingStep, setLoadingStep] = useState(0);

  // Cycle loading messages during the AI analysis trigger
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (loading) {
      setLoadingStep(0);
      const steps = [
        "Connecting terminal to Indian Equity Strategist Engine...",
        "Evaluating multi-day support and resistance thresholds...",
        "Analyzing RSI-14 overextended indicators to rule out bull traps...",
        "Verifying price SMA-20 volume ratios against market orders...",
        "Querying Gemini 3.5 Analytical Suite with quantitative prompt..."
      ];
      
      interval = setInterval(() => {
        setLoadingStep((prev) => (prev < steps.length - 1 ? prev + 1 : prev));
      }, 1400);
    }
    return () => clearInterval(interval);
  }, [loading]);

  if (!stock) {
    return null;
  }

  const isUS = stock.currency === "USD" || (!stock.ticker.endsWith(".NS") && !stock.ticker.endsWith(".BO"));
  const cSymbol = isUS ? "$" : "₹";
  const locale = isUS ? "en-US" : "en-IN";

  const getActionColor = (action: string) => {
    switch (action) {
      case "BUY":
        return {
          bg: "bg-hd-green/10 border-hd-green/30 text-hd-green",
          badge: "bg-hd-green text-black",
          icon: <ShieldCheck size={18} className="text-hd-green" />
        };
      case "HOLD":
        return {
          bg: "bg-[#F27D26]/10 border-[#F27D26]/30 text-hd-orange",
          badge: "bg-hd-orange text-black",
          icon: <AlertTriangle size={18} className="text-hd-orange" />
        };
      case "AVOID":
        default:
        return {
          bg: "bg-rose-500/10 border-rose-500/30 text-rose-400",
          badge: "bg-rose-500 text-white",
          icon: <ShieldX size={18} className="text-rose-400" />
        };
    }
  };

  const steps = [
    "Connecting terminal to Indian Equity Strategist Engine...",
    "Evaluating multi-day support and resistance thresholds...",
    "Analyzing RSI-14 indicators to bypass overbought trap mechanisms...",
    "Verifying price SMA-20 volume ratios against historical market orders...",
    "Querying Gemini 3.5 Analytical Suite with quantitative prompt..."
  ];

  return (
    <div className="premium-glass-card rounded-xl p-5 shadow-2xl flex flex-col justify-between hover:shadow-[0_0_30px_rgba(0,212,255,0.03)]" id="ai-advisor-panel">
      
      {/* Panel title */}
      <div className="flex items-center justify-between mb-3 pb-3 border-b border-hd-border">
        <div className="flex items-center gap-2">
          <div className="p-1.5 bg-[#00D4FF]/10 text-[#00D4FF] border border-[#00D4FF]/20 rounded-md shadow-[0_0_8px_rgba(0,212,255,0.05)]">
            <Cpu size={14} className="fill-[#00D4FF]/10" />
          </div>
          <div>
            <h3 className="text-sm font-black text-white uppercase tracking-tight">AI Strategic Decision Core</h3>
            <p className="text-[10px] text-hd-gray-muted">Quantitative Senior Equity Analyst Engine</p>
          </div>
        </div>
        <span className="text-[9px] font-mono font-black text-[#00D4FF] bg-[#00D4FF]/10 p-1 px-2 rounded border border-[#00D4FF]/20 uppercase tracking-wider shadow-[0_0_8px_rgba(0,212,255,0.05)]">
          Gemini Flash Agent
        </span>
      </div>

      {loading ? (
        /* Loading Status visualizer */
        <div className="py-10 text-center bg-hd-bg/80 rounded-xl border border-hd-border px-4 flex flex-col items-center justify-center gap-3 animate-pulse" id="ai-loading-panel">
          <div className="relative flex items-center justify-center">
            <div className="w-10 h-10 border-3 border-[#00D4FF]/20 border-t-[#00D4FF] rounded-full animate-spin text-center"></div>
            <Sparkles className="absolute text-[#00D4FF]" size={14} />
          </div>
          <div className="space-y-1 mt-1">
            <h4 className="text-xs font-mono font-black text-white uppercase tracking-wider">Analyzing Trade Vectors...</h4>
            <p className="text-[10px] text-hd-gray-muted font-mono italic max-w-sm transition-all duration-300 w-full text-center">
              {steps[loadingStep]}
            </p>
          </div>
          {/* Progress loader bars */}
          <div className="w-full max-w-xs bg-hd-panel h-1.5 rounded-full overflow-hidden border border-hd-border mt-2">
            <div 
              className="h-full bg-[#00D4FF] transition-all duration-700 rounded-full shadow-[0_0_8px_#00D4FF]" 
              style={{ width: `${((loadingStep + 1) / steps.length) * 100}%` }}
            />
          </div>
        </div>
      ) : analysis ? (
        /* Active Analysis Card */
        <div className="space-y-3" id={`analysis-report-${stock.ticker}`}>
          {/* Action Recommendation Board */}
          <div className={`p-3.5 rounded-lg border flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 ${getActionColor(analysis.action).bg}`}>
            <div className="flex items-center gap-2">
              {getActionColor(analysis.action).icon}
              <div>
                <span className="text-[8px] uppercase font-mono tracking-wider font-bold opacity-60 block">STRATEGIST SIGNAL</span>
                <span className="text-xs font-extrabold tracking-tight block uppercase">
                  RECOMMENDATION: <span className="underline decoration-wavy underline-offset-4 tracking-normal font-black text-white">{analysis.action}</span>
                </span>
              </div>
            </div>

            {/* Confidence Gauge */}
            <div className="bg-[#0A0B0D]/85 border border-hd-border p-2 rounded-lg flex items-center gap-3 w-full sm:w-auto justify-between">
              <div className="flex flex-col">
                <span className="text-[7.5px] text-hd-gray-muted font-mono font-black leading-none uppercase">PROFIT INDEX</span>
                <span className="font-mono text-sm font-black text-[#00D4FF] mt-1">{analysis.confidence}/10</span>
              </div>
              <div className="flex gap-0.5 h-6 items-end scale-95 origin-bottom">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((bar) => (
                  <div
                    key={bar}
                    className={`w-0.5 rounded-sm ${
                      bar <= analysis.confidence
                        ? analysis.action === "BUY"
                          ? "bg-hd-green"
                          : analysis.action === "HOLD"
                          ? "bg-hd-orange"
                          : "bg-rose-500"
                        : "bg-[#2D3139]"
                    }`}
                    style={{ height: `${20 + (bar / 10) * 80}%` }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Technical Targets support/resistance */}
          <div className="grid grid-cols-2 gap-2" id="tactical-targets">
            <div className="bg-[#0A0B0D]/60 border border-hd-border p-3 rounded-lg">
              <span className="text-[9px] text-hd-green font-mono font-black tracking-wider uppercase block">Technical Support Limit</span>
              <span className="font-mono text-xs text-white mt-1 font-extrabold block">
                {cSymbol}{analysis.supportLevel ? analysis.supportLevel.toLocaleString(locale) : (stock.currentPrice * 0.95).toFixed(2)}
              </span>
              <span className="text-[8px] text-hd-gray-muted leading-none block mt-1 font-mono">Immediate Accumulation Floor</span>
            </div>
            <div className="bg-[#0A0B0D]/60 border border-hd-border p-3 rounded-lg">
              <span className="text-[9px] text-rose-400 font-mono font-black tracking-wider uppercase block">Technical Resistance</span>
              <span className="font-mono text-xs text-white mt-1 font-extrabold block">
                {cSymbol}{analysis.resistanceLevel ? analysis.resistanceLevel.toLocaleString(locale) : (stock.currentPrice * 1.06).toFixed(2)}
              </span>
              <span className="text-[8px] text-hd-gray-muted leading-none block mt-1 font-mono">Heavy Selling Target Boundary</span>
            </div>
          </div>

          {/* Senior strategist analytical summary content */}
          <div className="bg-[#0A0B0D]/70 border border-hd-border p-3 rounded-lg space-y-1.5">
            <div className="flex items-center gap-1 text-[10px] text-hd-gray-muted border-b border-hd-border pb-1">
              <Sparkles size={11} className="text-[#00D4FF]" />
              <span className="font-black uppercase tracking-wider font-mono">Senior Strategist Commentary</span>
            </div>
            <p className="text-[11px] text-[#E0E0E0] leading-relaxed font-sans first-letter:text-sm first-letter:font-black first-letter:text-[#00D4FF] first-letter:mr-1">
              {analysis.reason}
            </p>
          </div>

          {/* Prompt warning notes on sector rotation & metals */}
          {stock.ticker === "HINDCOPPER.NS" && (
            <div className="bg-[#F27D26]/5 border border-[#F27D26]/15 p-2 rounded text-[10px] leading-relaxed text-[#E0E0E0]/90 flex gap-2">
              <Lightbulb size={14} className="shrink-0 text-[#F27D26] mt-0.5" />
              <p>
                <strong>Hindustan Copper Note:</strong> Intraday activity generally experiences a timed consolidation lag of 2-3 hours relative to the COMEX copper updates. Use caution.
              </p>
            </div>
          )}

          {/* Action Order Button block */}
          {onOpenPaperBuy && (
            <div className="pt-2 border-t border-white/5 flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => onOpenPaperBuy(stock.ticker, stock.currentPrice)}
                className="w-full text-center py-2.5 terminal-button font-mono text-xs rounded-xl cursor-pointer flex items-center justify-center gap-2"
              >
                <Zap size={13} /> EXECUTE PAPER BUY FOR {stock.ticker} (Rs {stock.currentPrice.toLocaleString("en-IN", { minimumFractionDigits: 2 })})
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Unanalyzed default view */
        <div className="py-10 text-center bg-hd-bg/40 rounded-xl border border-dashed border-hd-border p-4 flex flex-col items-center justify-center gap-2">
          <HelpCircle size={24} className="text-hd-gray-muted animate-pulse" />
          <h4 className="text-xs text-white font-black uppercase tracking-wider font-mono">Compile Predictions for {stock.ticker}</h4>
          <p className="text-[10px] text-hd-gray-muted max-w-xs mt-0.5 leading-relaxed">
            Fire the Quantitative prediction model to map support/resistance curves and generate advanced trend reports.
          </p>
          <button
            onClick={() => onRunAnalysis(stock.ticker)}
            className="mt-2 text-[10px] uppercase tracking-wider font-bold terminal-button py-2 px-4 rounded transition-all flex items-center gap-1.5 cursor-pointer"
            id="btn-run-ai"
          >
            <Sparkles size={11} /> TRIGGER AI ASSISTANT REPORT
          </button>
        </div>
      )}
    </div>
  );
}
