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
      setMessage(devToken
        ? `Account created. Verify using dev token: ${devToken}`
        : "Account created. Check your email to verify your account.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-bold text-red-200">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm font-bold text-emerald-200">{message}</div>}
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Full Name
        <input value={fullName} onChange={event => setFullName(event.target.value)} required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Email Address
        <input value={email} onChange={event => setEmail(event.target.value)} type="email" required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Password
        <input value={password} onChange={event => setPassword(event.target.value)} type="password" minLength={10} required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <label className="block text-xs font-black uppercase tracking-widest text-slate-400">Confirm Password
        <input value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} type="password" minLength={10} required className="mt-2 w-full rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-base text-white outline-none focus:border-[#00B7FF]" />
      </label>
      <button disabled={loading} className="w-full rounded-2xl bg-[#00B7FF] px-4 py-3 font-black text-black disabled:opacity-60">
        {loading ? "Creating..." : "Create Account"}
      </button>
      <button type="button" onClick={onLogin} className="w-full rounded-2xl border border-white/10 px-4 py-3 font-bold text-slate-200">
        Back to Login
      </button>
    </form>
  );
}
