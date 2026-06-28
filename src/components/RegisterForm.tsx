import { FormEvent, useState } from "react";
import { useAuth } from "../auth/AuthContext";

export default function RegisterForm({ onLogin }: { onLogin: () => void }) {
  const auth = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);
    try {
      const devToken = await auth.register({ fullName, email, password, confirmPassword });
      if (devToken) {
        await auth.verifyEmail(devToken);
        await auth.login(email, password, true);
        setMessage("Account created and verified. Signing you in...");
      } else {
        setMessage("Account created. Check your email to verify your account.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <div role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-bold text-red-100">{error}</div>}
      {message && <div role="status" className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm font-bold text-emerald-100">{message}</div>}
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Full Name
        <input aria-label="Full name" value={fullName} onChange={event => setFullName(event.target.value)} autoComplete="name" required className="mt-2 w-full rounded-2xl border border-white/10 bg-[#08111f]/80 px-4 py-3 text-base text-white outline-none transition focus:border-[#00B7FF] focus:shadow-[0_0_0_4px_rgba(0,183,255,.12)]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Email Address
        <input aria-label="Email address" value={email} onChange={event => setEmail(event.target.value)} type="email" autoComplete="email" required className="mt-2 w-full rounded-2xl border border-white/10 bg-[#08111f]/80 px-4 py-3 text-base text-white outline-none transition focus:border-[#00B7FF] focus:shadow-[0_0_0_4px_rgba(0,183,255,.12)]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Password
        <input aria-label="Password" value={password} onChange={event => setPassword(event.target.value)} type="password" minLength={10} autoComplete="new-password" required className="mt-2 w-full rounded-2xl border border-white/10 bg-[#08111f]/80 px-4 py-3 text-base text-white outline-none transition focus:border-[#00B7FF] focus:shadow-[0_0_0_4px_rgba(0,183,255,.12)]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Confirm Password
        <input aria-label="Confirm password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} type="password" minLength={10} autoComplete="new-password" required className="mt-2 w-full rounded-2xl border border-white/10 bg-[#08111f]/80 px-4 py-3 text-base text-white outline-none transition focus:border-[#00B7FF] focus:shadow-[0_0_0_4px_rgba(0,183,255,.12)]" />
      </label>
      <button disabled={loading} className="w-full rounded-2xl bg-[#00B7FF] px-4 py-3 font-black text-black shadow-[0_18px_45px_rgba(0,183,255,.22)] transition hover:-translate-y-0.5 hover:bg-cyan-300 disabled:translate-y-0 disabled:opacity-60">
        {loading ? "Creating..." : "Create Account"}
      </button>
      <button type="button" onClick={onLogin} className="w-full rounded-2xl border border-white/10 px-4 py-3 font-bold text-slate-200 transition hover:border-[#00B7FF]/40 hover:bg-[#00B7FF]/10">
        Back to Login
      </button>
    </form>
  );
}
