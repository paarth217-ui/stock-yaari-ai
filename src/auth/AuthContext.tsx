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
  register: (input: { fullName: string; email: string; password: string; confirmPassword: string }) => Promise<void>;
  verifyEmail: (token: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<string | undefined>;
  resetPassword: (token: string, password: string, confirmPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  logoutAllDevices: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);
const AUTH_FLAG_KEY = "finpulse_isAuthenticated";
const AUTH_USER_KEY = "finpulse_auth_user";
const AUTH_CSRF_KEY = "finpulse_auth_csrf";
const AUTH_LOGGED_OUT_KEY = "finpulse_logged_out";
const LEGACY_AUTH_FLAG_KEY = "stock_yaari_isAuthenticated";
const LEGACY_AUTH_USER_KEY = "stock_yaari_auth_user";
const LEGACY_AUTH_CSRF_KEY = "stock_yaari_auth_csrf";
const LEGACY_AUTH_LOGGED_OUT_KEY = "stock_yaari_logged_out";
const CSRF_COOKIE = "finpulse_csrf";
const LEGACY_CSRF_COOKIE = "stockyaari_csrf";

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

function readStoredAuthUser(): ClientAuthUser | null {
  try {
    if (localStorage.getItem(AUTH_LOGGED_OUT_KEY) === "true" || localStorage.getItem(LEGACY_AUTH_LOGGED_OUT_KEY) === "true") return null;
    const stored = localStorage.getItem(AUTH_USER_KEY) || localStorage.getItem(LEGACY_AUTH_USER_KEY);
    const hasAuthFlag = localStorage.getItem(AUTH_FLAG_KEY) === "true" || localStorage.getItem(LEGACY_AUTH_FLAG_KEY) === "true";
    if (!hasAuthFlag || !stored) return null;
    const user = JSON.parse(stored) as ClientAuthUser;
    persistAuthSession(user, localStorage.getItem(AUTH_CSRF_KEY) || localStorage.getItem(LEGACY_AUTH_CSRF_KEY) || "");
    clearLegacyAuthSession();
    return user;
  } catch {
    localStorage.removeItem(AUTH_USER_KEY);
    localStorage.removeItem(LEGACY_AUTH_USER_KEY);
    return null;
  }
}

function persistAuthSession(user: ClientAuthUser, csrfToken = "") {
  localStorage.setItem(AUTH_FLAG_KEY, "true");
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
  if (csrfToken) localStorage.setItem(AUTH_CSRF_KEY, csrfToken);
  localStorage.removeItem(AUTH_LOGGED_OUT_KEY);
  clearLegacyAuthSession();
}

function clearAuthSession() {
  localStorage.removeItem(AUTH_FLAG_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
  localStorage.removeItem(AUTH_CSRF_KEY);
  localStorage.setItem(AUTH_LOGGED_OUT_KEY, "true");
  clearLegacyAuthSession();
}

function clearLegacyAuthSession() {
  localStorage.removeItem(LEGACY_AUTH_FLAG_KEY);
  localStorage.removeItem(LEGACY_AUTH_USER_KEY);
  localStorage.removeItem(LEGACY_AUTH_CSRF_KEY);
  localStorage.removeItem(LEGACY_AUTH_LOGGED_OUT_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const storedUser = readStoredAuthUser();
  const [user, setUser] = useState<ClientAuthUser | null>(storedUser);
  const [loading, setLoading] = useState(!storedUser);
  const [csrfToken, setCsrfToken] = useState(() => localStorage.getItem(AUTH_CSRF_KEY) || "");

  const refreshMe = async () => {
    const me = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (me.ok) {
      const data = await me.json() as { user: ClientAuthUser };
      const nextCsrfToken = readCookie(CSRF_COOKIE) || readCookie(LEGACY_CSRF_COOKIE);
      setUser(data.user);
      setCsrfToken(nextCsrfToken);
      persistAuthSession(data.user, nextCsrfToken);
      return true;
    }
    const refresh = await fetch("/api/auth/refresh", { method: "POST", credentials: "same-origin" });
    if (!refresh.ok) return false;
    const data = await refresh.json() as { user: ClientAuthUser; csrfToken: string };
    const nextCsrfToken = data.csrfToken || readCookie(CSRF_COOKIE) || readCookie(LEGACY_CSRF_COOKIE);
    setUser(data.user);
    setCsrfToken(nextCsrfToken);
    persistAuthSession(data.user, nextCsrfToken);
    return true;
  };

  useEffect(() => {
    refreshMe()
      .then(ok => {
        if (!ok) {
          clearAuthSession();
          setUser(null);
          setCsrfToken("");
        }
      })
      .catch(() => {
        clearAuthSession();
        setUser(null);
        setCsrfToken("");
      })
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
      const nextCsrfToken = data.csrfToken || readCookie(CSRF_COOKIE) || readCookie(LEGACY_CSRF_COOKIE);
      setUser(data.user);
      setCsrfToken(nextCsrfToken);
      persistAuthSession(data.user, nextCsrfToken);
    },
    async register(input) {
      const data = await parseJsonResponse<{ user: ClientAuthUser; csrfToken: string }>(await fetch("/api/auth/register", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input)
      }));
      const nextCsrfToken = data.csrfToken || readCookie(CSRF_COOKIE) || readCookie(LEGACY_CSRF_COOKIE);
      setUser(data.user);
      setCsrfToken(nextCsrfToken);
      persistAuthSession(data.user, nextCsrfToken);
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
      try {
        await fetch("/api/auth/logout", {
          method: "POST",
          credentials: "same-origin",
          headers: { "x-csrf-token": csrfToken || readCookie(CSRF_COOKIE) || readCookie(LEGACY_CSRF_COOKIE) }
        });
      } finally {
        clearAuthSession();
        setUser(null);
        setCsrfToken("");
        window.history.replaceState(null, "", "/login");
      }
    },
    async logoutAllDevices() {
      try {
        await fetch("/api/auth/logout-all", {
          method: "POST",
          credentials: "same-origin",
          headers: { "x-csrf-token": csrfToken || readCookie(CSRF_COOKIE) || readCookie(LEGACY_CSRF_COOKIE) }
        });
      } finally {
        clearAuthSession();
        setUser(null);
        setCsrfToken("");
        window.history.replaceState(null, "", "/login");
      }
    }
  }), [user, loading, csrfToken]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
