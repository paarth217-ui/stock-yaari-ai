import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from "react";

export type ClientAuthUser = {
  id: string;
  fullName: string;
  email: string;
  role: "USER" | "ADMIN";
  isVerified: boolean;
};

type AuthContextValue = {
  user: ClientAuthUser | null;
  loading: boolean;
  csrfToken: string;
  login: (email: string, password: string, rememberMe: boolean) => Promise<void>;
  register: (input: { fullName: string; email: string; password: string; confirmPassword: string }) => Promise<string | undefined>;
  verifyEmail: (token: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<string | undefined>;
  resetPassword: (token: string, password: string, confirmPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  logoutAllDevices: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function readCookie(name: string): string {
  return document.cookie
    .split("; ")
    .find(row => row.startsWith(`${name}=`))
    ?.split("=")[1] || "";
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") || "";
  const payload = (contentType.includes("application/json")
    ? await response.json().catch(() => ({}))
    : { error: await response.text().catch(() => "") }) as { error?: string; message?: string };
  if (!response.ok) {
    const errorMessage = payload.error || payload.message || `Authentication request failed (${response.status})`;
    throw new Error(errorMessage);
  }
  return payload as T;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<ClientAuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [csrfToken, setCsrfToken] = useState("");

  const refreshMe = async () => {
    const me = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (me.ok) {
      const data = await me.json() as { user: ClientAuthUser };
      setUser(data.user);
      setCsrfToken(readCookie("stockyaari_csrf"));
      return true;
    }
    const refresh = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" });
    if (!refresh.ok) return false;
    const data = await refresh.json() as { user: ClientAuthUser; csrfToken: string };
    setUser(data.user);
    setCsrfToken(data.csrfToken || readCookie("stockyaari_csrf"));
    return true;
  };

  useEffect(() => {
    refreshMe()
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user,
    loading,
    csrfToken,
    async login(email, password, rememberMe) {
      const data = await parseJsonResponse<{ user: ClientAuthUser; csrfToken: string }>(await fetch("/api/auth/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, rememberMe })
      }));
      setUser(data.user);
      setCsrfToken(data.csrfToken || readCookie("stockyaari_csrf"));
    },
    async register(input) {
      const data = await parseJsonResponse<{ verificationToken?: string }>(await fetch("/api/auth/register", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input)
      }));
      return data.verificationToken;
    },
    async verifyEmail(token) {
      await parseJsonResponse(await fetch("/api/auth/verify-email", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token })
      }));
    },
    async requestPasswordReset(email) {
      const data = await parseJsonResponse<{ resetToken?: string }>(await fetch("/api/auth/forgot-password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      }));
      return data.resetToken;
    },
    async resetPassword(token, password, confirmPassword) {
      await parseJsonResponse(await fetch("/api/auth/reset-password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password, confirmPassword })
      }));
    },
    async logout() {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "x-csrf-token": csrfToken || readCookie("stockyaari_csrf") }
      });
      setUser(null);
      setCsrfToken("");
    },
    async logoutAllDevices() {
      await fetch("/api/auth/logout-all", {
        method: "POST",
        credentials: "same-origin",
        headers: { "x-csrf-token": csrfToken || readCookie("stockyaari_csrf") }
      });
      setUser(null);
      setCsrfToken("");
    }
  }), [user, loading, csrfToken]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
