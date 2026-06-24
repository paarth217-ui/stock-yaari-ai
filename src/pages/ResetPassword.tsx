import { FormEvent, useState } from "react";
import { useAuth } from "../auth/AuthContext";

export default function ResetPassword({ onLogin }: { onLogin: () => void }) {
  const auth = useAuth();
  const [token, setToken] = useState(new URLSearchParams(window.location.search).get("token") || "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await auth.resetPassword(token, password, confirmPassword);
      setMessage("Password reset successful. Please log in.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset failed");
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-bold text-red-200">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm font-bold text-emerald-200">{message}</div>}
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Reset Token
        <input value={token} onChange={event => setToken(event.target.value)} required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">New Password
        <input value={password} onChange={event => setPassword(event.target.value)} type="password" minLength={10} required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Confirm Password
        <input value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} type="password" minLength={10} required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <button className="w-full rounded-2xl bg-[#00B7FF] px-4 py-3 font-black text-black">Reset Password</button>
      <button type="button" onClick={onLogin} className="w-full rounded-2xl border border-white/10 px-4 py-3 font-bold text-slate-200">Back to Login</button>
    </form>
  );
}
