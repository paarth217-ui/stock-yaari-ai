import { ReactNode, useMemo, useState } from "react";
import { motion } from "motion/react";
import { useAuth } from "../auth/AuthContext";
import AuthHeroScene from "./AuthHeroScene";
import FinPulseLoginExperience from "./FinPulseLoginExperience";
import ForgotPassword from "../pages/ForgotPassword";
import Login from "../pages/Login";
import Register from "../pages/Register";
import ResetPassword from "../pages/ResetPassword";
import VerifyEmail from "../pages/VerifyEmail";

type AuthScreen = "login" | "register" | "forgot" | "reset" | "verify";

function screenFromPath(): AuthScreen {
  const path = window.location.pathname.toLowerCase();
  if (path.includes("register")) return "register";
  if (path.includes("forgot-password")) return "forgot";
  if (path.includes("reset-password")) return "reset";
  if (path.includes("verify-email")) return "verify";
  return "login";
}

export default function AuthGuard({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const [screen, setScreen] = useState<AuthScreen>(() => screenFromPath());

  const navigateAuth = (next: AuthScreen) => {
    const path = next === "login" ? "/login" : next === "forgot" ? "/forgot-password" : next === "reset" ? "/reset-password" : next === "verify" ? "/verify-email" : "/register";
    window.history.pushState(null, "", path);
    setScreen(next);
  };

  const title = useMemo(() => ({
    login: "Secure Login",
    register: "Create Your FinPulse Account",
    forgot: "Password Recovery",
    reset: "Reset Password",
    verify: "Verify Email"
  }[screen]), [screen]);

  if (auth.loading) {
    return <div className="grid min-h-screen place-items-center bg-[#08111f] text-sm font-black uppercase tracking-[0.3em] text-[#00B7FF]">Checking secure session...</div>;
  }

  if (auth.user) {
    const path = window.location.pathname.toLowerCase();
    const isAuthPath = ["/login", "/register", "/forgot-password", "/reset-password", "/verify-email"].some(authPath => path.startsWith(authPath));
    if (isAuthPath) window.history.replaceState(null, "", "/");
    return <>{children}</>;
  }

  if (screen === "login") {
    return (
      <FinPulseLoginExperience
        onForgot={() => navigateAuth("forgot")}
        onRegister={() => navigateAuth("register")}
      />
    );
  }

  if (screen === "register") {
    return (
      <FinPulseLoginExperience
        mode="register"
        onForgot={() => navigateAuth("forgot")}
        onRegister={() => navigateAuth("register")}
        onLogin={() => navigateAuth("login")}
      />
    );
  }

  const stats = [
    { value: "2200+", label: "Stocks Scanned Daily" },
    { value: "LIVE", label: "Signal Tracking" },
    { value: "50+", label: "Indicators Analysed" },
    { value: "24/7", label: "AI Monitoring" }
  ];
  const features = [
    "AI-Powered Stock Intelligence",
    "Real-Time Buy Signals",
    "Real-Time Sell Signals",
    "Portfolio Tracking",
    "Watchlists",
    "Smart Alerts",
    "Technical Analysis",
    "Fundamental Analysis",
    "AI Stock Scores",
    "Risk Management",
    "Insider Data",
    "Earnings Tracking",
    "News Sentiment",
    "Virtual Portfolio",
    "Personalized Recommendations"
  ];
  const tickers = ["NIFTY +0.23%", "BANKNIFTY +0.41%", "VIX -1.8%", "INFY +1.2%", "RELIANCE +0.7%"];

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#08111f] text-white">
      <section className="relative min-h-screen overflow-hidden px-4 py-6 sm:px-6 lg:px-8">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_10%,rgba(0,183,255,.18),transparent_30%),radial-gradient(circle_at_78%_18%,rgba(20,241,149,.12),transparent_28%),linear-gradient(180deg,#08111f,#050b14)]" />
        <div className="pointer-events-none absolute left-0 right-0 top-5 overflow-hidden border-y border-white/5 bg-white/[0.025] py-2">
          <motion.div
            className="flex w-max gap-6 text-[11px] font-black uppercase tracking-[0.2em] text-slate-300"
            animate={{ x: ["0%", "-50%"] }}
            transition={{ duration: 24, repeat: Infinity, ease: "linear" }}
          >
            {[...tickers, ...tickers, ...tickers].map((ticker, index) => (
              <span key={`${ticker}-${index}`} className={ticker.includes("-") ? "text-red-300" : "text-emerald-300"}>{ticker}</span>
            ))}
          </motion.div>
        </div>

        <div className="relative mx-auto grid min-h-[calc(100vh-3rem)] max-w-7xl items-center gap-8 pt-10 lg:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]">
          <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55 }} className="min-w-0">
            <div className="mb-5 inline-flex rounded-2xl border border-[#00B7FF]/30 bg-[#00B7FF]/10 px-4 py-2 text-xs font-black uppercase tracking-[0.28em] text-[#00B7FF] shadow-[0_0_40px_rgba(0,183,255,.16)]">
              FinPulse AI Secure Terminal
            </div>
            <h1 className="max-w-4xl text-4xl font-black leading-tight text-white md:text-6xl">Find Tomorrow's Winners Today</h1>
            <p className="mt-5 max-w-3xl text-base leading-8 text-slate-300 md:text-lg">
              FinPulse AI scans 2200+ stocks every day and delivers high-confidence Buy, Hold and Sell opportunities using technical, fundamental and sentiment intelligence.
            </p>

            <div className="mt-7 grid max-w-4xl grid-cols-2 gap-3 lg:grid-cols-4">
              {stats.map((stat, index) => (
                <motion.div
                  key={stat.label}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.08 * index, duration: 0.4 }}
                  className="rounded-2xl border border-white/10 bg-white/[0.045] p-4 shadow-[0_18px_45px_rgba(0,0,0,.22)] backdrop-blur"
                >
                  <div className="text-2xl font-black text-[#00B7FF]">{stat.value}</div>
                  <div className="mt-1 text-xs font-bold uppercase tracking-[0.16em] text-slate-400">{stat.label}</div>
                </motion.div>
              ))}
            </div>

            <div className="mt-6">
              <AuthHeroScene />
            </div>

            <div className="mt-5 flex max-w-4xl flex-wrap gap-2">
              {features.map(feature => (
                <span key={feature} className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-bold text-slate-300">
                  {feature}
                </span>
              ))}
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.98, x: 18 }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            transition={{ duration: 0.5 }}
            className="relative w-full rounded-[32px] border border-[#00B7FF]/20 bg-[#0d1728]/80 p-5 shadow-[0_30px_100px_rgba(0,0,0,.45),0_0_70px_rgba(0,183,255,.12)] backdrop-blur-xl sm:p-6"
          >
            <div className="absolute -inset-px rounded-[32px] bg-gradient-to-br from-[#00B7FF]/25 via-transparent to-emerald-400/15 opacity-60" />
            <div className="relative">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-black">{title}</h2>
                  <p className="mt-1 text-sm text-slate-400">Secure access for your AI trading workspace.</p>
                </div>
                <div className="rounded-2xl border border-emerald-400/20 bg-emerald-400/10 px-3 py-2 text-[10px] font-black uppercase tracking-[0.18em] text-emerald-300">
                  Protected
                </div>
              </div>
              {screen === "login" && <Login onForgot={() => navigateAuth("forgot")} onRegister={() => navigateAuth("register")} />}
              {screen === "register" && <Register onLogin={() => navigateAuth("login")} />}
              {screen === "forgot" && <ForgotPassword onLogin={() => navigateAuth("login")} />}
              {screen === "reset" && <ResetPassword onLogin={() => navigateAuth("login")} />}
              {screen === "verify" && <VerifyEmail onLogin={() => navigateAuth("login")} />}
              <div className="mt-5 grid grid-cols-3 gap-2 text-center text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">
                <span className="rounded-xl border border-white/10 py-2">JWT</span>
                <span className="rounded-xl border border-white/10 py-2">HttpOnly</span>
                <span className="rounded-xl border border-white/10 py-2">bcrypt</span>
              </div>
            </div>
          </motion.div>
        </div>
      </section>
    </main>
  );
}
