import { FormEvent, useState } from "react";
import { useAuth } from "../auth/AuthContext";

export default function LoginForm({ onForgot, onRegister }: { onForgot: () => void; onRegister: () => void }) {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      await auth.login(email, password, rememberMe);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-bold text-red-200">{error}</div>}
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Email Address
        <input value={email} onChange={event => setEmail(event.target.value)} type="email" required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Password
        <input value={password} onChange={event => setPassword(event.target.value)} type="password" required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <div className="flex items-center justify-between gap-3 text-sm">
        <label className="flex items-center gap-2 text-slate-300">
          <input type="checkbox" checked={rememberMe} onChange={event => setRememberMe(event.target.checked)} />
          Remember me
        </label>
        <button type="button" onClick={onForgot} className="font-bold text-[#00B7FF]">Forgot password?</button>
      </div>
      <button disabled={loading} className="w-full rounded-2xl bg-[#00B7FF] px-4 py-3 font-black text-black disabled:opacity-60">
        {loading ? "Signing in..." : "Login"}
      </button>
      <button type="button" onClick={onRegister} className="w-full rounded-2xl border border-white/10 px-4 py-3 font-bold text-slate-200">
        Create New Account
      </button>
    </form>
  );
}
