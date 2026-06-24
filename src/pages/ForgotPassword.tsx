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
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-bold text-red-200">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm font-bold text-emerald-200">{message}</div>}
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Email Address
        <input value={email} onChange={event => setEmail(event.target.value)} type="email" required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <button className="w-full rounded-2xl bg-[#00B7FF] px-4 py-3 font-black text-black">Send Reset Link</button>
      <button type="button" onClick={onLogin} className="w-full rounded-2xl border border-white/10 px-4 py-3 font-bold text-slate-200">Back to Login</button>
    </form>
  );
}
