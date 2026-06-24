import { FormEvent, useState } from "react";
import { useAuth } from "../auth/AuthContext";

export default function ForgotPassword({ onLogin }: { onLogin: () => void }) {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      const devToken = await auth.requestPasswordReset(email);
      setMessage(devToken
        ? `Reset link generated. Dev token: ${devToken}`
        : "If the account exists, a password reset email has been sent.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset request failed");
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <div role="alert" className="rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-bold text-red-100">{error}</div>}
      {message && <div role="status" className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm font-bold text-emerald-100">{message}</div>}
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Email Address
        <input aria-label="Email address" value={email} onChange={event => setEmail(event.target.value)} type="email" autoComplete="email" required className="mt-2 w-full rounded-2xl border border-white/10 bg-[#08111f]/80 px-4 py-3 text-base text-white outline-none transition focus:border-[#00B7FF] focus:shadow-[0_0_0_4px_rgba(0,183,255,.12)]" />
      </label>
      <button className="w-full rounded-2xl bg-[#00B7FF] px-4 py-3 font-black text-black shadow-[0_18px_45px_rgba(0,183,255,.22)] transition hover:-translate-y-0.5 hover:bg-cyan-300">Send Reset Link</button>
      <button type="button" onClick={onLogin} className="w-full rounded-2xl border border-white/10 px-4 py-3 font-bold text-slate-200 transition hover:border-[#00B7FF]/40 hover:bg-[#00B7FF]/10">Back to Login</button>
    </form>
  );
}
