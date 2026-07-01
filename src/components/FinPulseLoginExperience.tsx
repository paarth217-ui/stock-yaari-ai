import { motion } from "motion/react";
import { Activity, BarChart3, BellRing, BrainCircuit, Newspaper, Radar, ShieldCheck, Sparkles, WalletCards } from "lucide-react";
import AuthHeroScene from "./AuthHeroScene";
import Login from "../pages/Login";
import Register from "../pages/Register";

const intelligenceStats = [
  { value: "2200+", label: "Stocks monitored", icon: BarChart3 },
  { value: "LIVE", label: "Momentum engine", icon: Activity },
  { value: "24/7", label: "Risk monitoring", icon: ShieldCheck }
];

const productFeatures = [
  { label: "Momentum scanner", icon: Radar },
  { label: "AI stock scores", icon: BrainCircuit },
  { label: "Portfolio intelligence", icon: WalletCards },
  { label: "Smart alerts", icon: BellRing },
  { label: "News sentiment", icon: Newspaper }
];

type FinPulseAuthMode = "login" | "register";

export default function FinPulseLoginExperience({
  mode = "login",
  onForgot,
  onRegister,
  onLogin
}: {
  mode?: FinPulseAuthMode;
  onForgot: () => void;
  onRegister: () => void;
  onLogin?: () => void;
}) {
  const isRegister = mode === "register";
  return (
    <main className="min-h-screen overflow-x-hidden bg-[#050b18] text-white lg:h-screen lg:overflow-hidden">
      <div className="grid min-h-screen lg:h-full lg:grid-cols-[minmax(0,58%)_minmax(400px,42%)]">
        <section className="relative hidden min-h-0 overflow-hidden border-r border-white/10 lg:block">
          <AuthHeroScene fullBleed />
          <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(5,11,24,.96)_0%,rgba(5,11,24,.72)_48%,rgba(5,11,24,.2)_100%)]" />
          <div className="absolute inset-0 bg-[linear-gradient(rgba(0,200,255,.035)_1px,transparent_1px),linear-gradient(90deg,rgba(0,200,255,.035)_1px,transparent_1px)] bg-[size:48px_48px]" />

          <div className="relative z-10 flex h-full max-w-3xl flex-col justify-between px-10 py-8 xl:px-14 xl:py-10">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 overflow-hidden rounded-lg border border-[#00c8ff]/35 bg-[#071526] shadow-[0_0_28px_rgba(0,200,255,.18)]">
                <img src="/finpulse-mark.png" alt="FinPulse" className="h-full w-full object-cover" />
              </div>
              <div>
                <div className="text-xl font-bold tracking-[0.01em]">FinPulse</div>
                <div className="font-mono text-[10px] uppercase tracking-[0.28em] text-[#00e5a8]">Track. Trade. Thrive.</div>
              </div>
            </div>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: "easeOut" }}
              className="max-w-2xl"
            >
              <div className="mb-4 inline-flex items-center gap-2 rounded-lg border border-[#00c8ff]/25 bg-[#00c8ff]/8 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.22em] text-[#00c8ff]">
                <Sparkles size={13} aria-hidden="true" /> AI stock intelligence
              </div>
              <h1 className="max-w-xl text-4xl font-bold leading-[1.08] tracking-[0.01em] xl:text-5xl">Find Tomorrow&apos;s Winners Today</h1>
              <p className="mt-5 max-w-xl text-base leading-7 text-slate-300">
                AI-powered intelligence for momentum discovery, risk analysis and portfolio decisions.
              </p>

              <div className="mt-7 grid max-w-2xl grid-cols-3 gap-2">
                {intelligenceStats.map(({ value, label, icon: Icon }, index) => (
                  <motion.div
                    key={label}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.12 + index * 0.08, duration: 0.35 }}
                    className="rounded-lg border border-white/10 bg-[#081426]/75 p-3 backdrop-blur-md"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="font-mono text-lg text-white">{value}</strong>
                      <Icon size={15} className="text-[#00e5a8]" aria-hidden="true" />
                    </div>
                    <div className="mt-1 text-[10px] uppercase tracking-[0.12em] text-slate-400">{label}</div>
                  </motion.div>
                ))}
              </div>

              <div className="mt-4 flex max-w-2xl flex-wrap gap-2" aria-label="FinPulse product features">
                {productFeatures.map(({ label, icon: Icon }, index) => (
                  <motion.div
                    key={label}
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: 0.28 + index * 0.05, duration: 0.3 }}
                    whileHover={{ y: -2, borderColor: "rgba(0,229,168,.45)" }}
                    className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#050b18]/55 px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-300 backdrop-blur"
                  >
                    <Icon size={13} className="text-[#00c8ff]" aria-hidden="true" />
                    {label}
                  </motion.div>
                ))}
              </div>
            </motion.div>

            <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-4 font-mono text-[10px] uppercase tracking-[0.16em] text-slate-500">
              <span>NIFTY 50 · Market intelligence feed</span>
              <span className="text-[#00e5a8]">Institutional risk signals</span>
            </div>
          </div>
        </section>

        <section className="relative flex min-h-screen items-center justify-center overflow-hidden px-5 py-8 sm:px-8 lg:min-h-0 lg:px-10 xl:px-14">
          <div className="absolute inset-0 bg-[linear-gradient(rgba(0,200,255,.025)_1px,transparent_1px),linear-gradient(90deg,rgba(0,200,255,.025)_1px,transparent_1px)] bg-[size:44px_44px] lg:hidden" />
          <motion.div
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            className="relative z-10 w-full max-w-md"
          >
            <div className="mb-8 flex items-center gap-3 lg:hidden">
              <div className="h-11 w-11 overflow-hidden rounded-lg border border-[#00c8ff]/35 bg-[#071526]">
                <img src="/finpulse-mark.png" alt="FinPulse" className="h-full w-full object-cover" />
              </div>
              <div>
                <div className="text-xl font-bold">FinPulse</div>
                <div className="font-mono text-[9px] uppercase tracking-[0.24em] text-[#00e5a8]">Track. Trade. Thrive.</div>
              </div>
            </div>

            <div className="rounded-lg border border-[#00c8ff]/20 bg-[#081426]/92 p-6 shadow-[0_24px_80px_rgba(0,0,0,.44),0_0_36px_rgba(0,200,255,.06)] backdrop-blur-xl sm:p-7">
              <div className="mb-6 flex items-start justify-between gap-4">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#00e5a8]">Secure workspace</p>
                  <h2 className="mt-2 text-2xl font-bold tracking-[0.01em]">{isRegister ? "Create your account" : "Welcome back"}</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-400">
                    {isRegister ? "Start with secure access to your AI trading workspace." : "Access your AI trading workspace."}
                  </p>
                </div>
                <ShieldCheck size={22} className="mt-1 shrink-0 text-[#00c8ff]" aria-label="Secure access" />
              </div>

              {isRegister ? <Register onLogin={onLogin || onRegister} /> : <Login onForgot={onForgot} onRegister={onRegister} />}
            </div>

            <p className="mt-5 text-center font-mono text-[9px] uppercase tracking-[0.16em] text-slate-600">
              Encrypted session · FinPulse intelligence terminal
            </p>
          </motion.div>
        </section>
      </div>
    </main>
  );
}
