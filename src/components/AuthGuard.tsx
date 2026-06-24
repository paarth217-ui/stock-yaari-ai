import { ReactNode, useMemo, useState } from "react";
import { useAuth } from "../auth/AuthContext";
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
    register: "Create Your StockYaari Account",
    forgot: "Password Recovery",
    reset: "Reset Password",
    verify: "Verify Email"
  }[screen]), [screen]);

  if (auth.loading) {
    return <div className="grid min-h-screen place-items-center bg-[#08111f] text-sm font-black uppercase tracking-[0.3em] text-[#00B7FF]">Checking secure session...</div>;
  }

  if (auth.user) return <>{children}</>;

  return (
    <main className="min-h-screen bg-[#08111f] px-4 py-8 text-white">
      <section className="mx-auto grid min-h-[calc(100vh-4rem)] max-w-6xl items-center gap-8 lg:grid-cols-[1fr_440px]">
        <div>
          <div className="mb-6 inline-flex rounded-2xl border border-[#00B7FF]/30 bg-[#00B7FF]/10 px-4 py-2 text-xs font-black uppercase tracking-[0.28em] text-[#00B7FF]">
            StockYaari Secure Access
          </div>
          <h1 className="max-w-3xl text-4xl font-black leading-tight md:text-6xl">AI market intelligence with isolated user portfolios.</h1>
          <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-300">
            Login protects your watchlist, virtual wallet, holdings, transactions, and activity history. Every portfolio query is scoped to your user account.
          </p>
          <div className="mt-8 grid max-w-2xl gap-3 text-sm text-slate-300 sm:grid-cols-2">
            {["JWT + refresh token rotation", "bcrypt password hashing", "HttpOnly secure cookies", "User-specific wallet isolation"].map(item => (
              <div key={item} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 font-bold">{item}</div>
            ))}
          </div>
        </div>
        <div className="rounded-[28px] border border-white/10 bg-[#0d1728]/95 p-6 shadow-[0_30px_100px_rgba(0,0,0,.35)]">
          <h2 className="mb-2 text-2xl font-black">{title}</h2>
          <p className="mb-6 text-sm text-slate-400">Production security layer for StockYaari accounts.</p>
          {screen === "login" && <Login onForgot={() => navigateAuth("forgot")} onRegister={() => navigateAuth("register")} />}
          {screen === "register" && <Register onLogin={() => navigateAuth("login")} />}
          {screen === "forgot" && <ForgotPassword onLogin={() => navigateAuth("login")} />}
          {screen === "reset" && <ResetPassword onLogin={() => navigateAuth("login")} />}
          {screen === "verify" && <VerifyEmail onLogin={() => navigateAuth("login")} />}
        </div>
      </section>
    </main>
  );
}
