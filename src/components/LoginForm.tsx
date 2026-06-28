import { FormEvent, useState } from "react";
import { Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { useAuth } from "../auth/AuthContext";

export default function LoginForm({ onForgot, onRegister }: { onForgot: () => void; onRegister: () => void }) {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!email.trim() || !password) return;
    setError("");
    setLoading(true);
    try {
      await auth.login(email.trim(), password, rememberMe);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to sign in. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const cannotSubmit = loading || !email.trim() || !password;

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && (
        <div role="alert" className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2.5 text-sm font-semibold text-red-100">
          {error}
        </div>
      )}
      <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">Email address
        <div className="relative mt-2">
          <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input aria-label="Email address" value={email} onChange={event => setEmail(event.target.value)} type="email" autoComplete="email" className="w-full rounded-lg border border-white/10 bg-[#050b18]/75 py-3 pl-10 pr-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-[#00c8ff] focus:shadow-[0_0_0_3px_rgba(0,200,255,.1)]" placeholder="you@example.com" />
        </div>
      </label>
      <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">Password
        <div className="relative mt-2">
          <LockKeyhole size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input aria-label="Password" value={password} onChange={event => setPassword(event.target.value)} type={showPassword ? "text" : "password"} autoComplete="current-password" className="w-full rounded-lg border border-white/10 bg-[#050b18]/75 py-3 pl-10 pr-11 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-[#00c8ff] focus:shadow-[0_0_0_3px_rgba(0,200,255,.1)]" placeholder="Enter your password" />
          <button type="button" onClick={() => setShowPassword(value => !value)} className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition hover:text-[#00c8ff] focus:outline-none focus:ring-2 focus:ring-[#00c8ff]/40" aria-label={showPassword ? "Hide password" : "Show password"}>
            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
      </label>
      <div className="flex items-center justify-between gap-3 text-sm">
        <label className="flex items-center gap-2 text-slate-300">
          <input aria-label="Remember me" type="checkbox" checked={rememberMe} onChange={event => setRememberMe(event.target.checked)} className="h-4 w-4 accent-[#00c8ff]" />
          Remember me
        </label>
        <button type="button" onClick={onForgot} className="rounded font-semibold text-[#00c8ff] transition hover:text-cyan-200 focus:outline-none focus:ring-2 focus:ring-[#00c8ff]/40">Forgot password?</button>
      </div>
      <button type="submit" disabled={cannotSubmit} aria-disabled={cannotSubmit} className="w-full rounded-lg border border-[#00c8ff]/50 bg-[#00c8ff] px-4 py-3 font-bold text-[#03101c] shadow-[0_14px_35px_rgba(0,200,255,.16)] transition hover:-translate-y-0.5 hover:bg-cyan-300 focus:outline-none focus:ring-2 focus:ring-[#00c8ff]/50 disabled:cursor-not-allowed disabled:translate-y-0 disabled:border-[#00c8ff]/20 disabled:bg-[#00c8ff]/20 disabled:text-cyan-100/45 disabled:shadow-none">
        {loading ? "Signing in..." : "Sign In"}
      </button>
      <div className="flex items-center gap-3 py-1" aria-hidden="true">
        <span className="h-px flex-1 bg-white/10" />
        <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-slate-600">FinPulse</span>
        <span className="h-px flex-1 bg-white/10" />
      </div>
      <p className="text-center text-sm text-slate-400">New to FinPulse? <button type="button" onClick={onRegister} className="rounded font-semibold text-[#00c8ff] transition hover:text-cyan-200 focus:outline-none focus:ring-2 focus:ring-[#00c8ff]/40">Create account</button></p>
      <p className="rounded-lg border border-white/8 bg-white/[0.025] px-3 py-2.5 text-center text-[11px] leading-5 text-slate-500">
        Secure session with automatic token refresh and protected account access.
      </p>
    </form>
  );
}
