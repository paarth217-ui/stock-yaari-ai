import crypto from "crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import {
  loginUser,
  logoutAllSessions,
  logoutSession,
  refreshSession,
  registerUser,
  requestPasswordReset,
  resetPassword,
  verifyEmail
} from "./auth.service";
import { requestMeta } from "./auth.middleware";

const ACCESS_COOKIE = "finpulse_access";
const REFRESH_COOKIE = "finpulse_refresh";
const CSRF_COOKIE = "finpulse_csrf";
const LEGACY_ACCESS_COOKIE = "stockyaari_access";
const LEGACY_REFRESH_COOKIE = "stockyaari_refresh";
const LEGACY_CSRF_COOKIE = "stockyaari_csrf";

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
  confirmPassword: z.string().min(10).max(128)
}).refine(data => data.password === data.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"]
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  rememberMe: z.boolean().optional()
});

const tokenSchema = z.object({ token: z.string().min(20) });
const forgotSchema = z.object({ email: z.string().trim().email() });
const resetSchema = z.object({
  token: z.string().min(20),
  password: z.string().min(10).max(128),
  confirmPassword: z.string().min(10).max(128)
}).refine(data => data.password === data.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"]
});

function authCookieOptions(maxAgeMs?: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {})
  };
}

function setAuthCookies(res: Response, accessToken: string, refreshToken: string, rememberMe = false) {
  const csrfToken = crypto.randomBytes(24).toString("base64url");
  res.cookie(ACCESS_COOKIE, accessToken, authCookieOptions(15 * 60 * 1000));
  res.cookie(REFRESH_COOKIE, refreshToken, authCookieOptions(rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000));
  res.cookie(CSRF_COOKIE, csrfToken, {
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000
  });
  return csrfToken;
}

function clearAuthCookies(res: Response) {
  [ACCESS_COOKIE, REFRESH_COOKIE, CSRF_COOKIE, LEGACY_ACCESS_COOKIE, LEGACY_REFRESH_COOKIE, LEGACY_CSRF_COOKIE].forEach(cookieName => {
    res.clearCookie(cookieName, { path: "/" });
  });
}

function sendError(res: Response, error: unknown, status = 400) {
  if (error instanceof z.ZodError) {
    const firstIssue = error.issues[0];
    const field = firstIssue?.path?.join(".");
    const message = field ? `${field}: ${firstIssue.message}` : firstIssue?.message || "Invalid request";
    return res.status(400).json({ error: message });
  }

  const message = error instanceof Error ? error.message : "Request failed";
  const lowerMessage = message.toLowerCase();
  const inferredStatus =
    lowerMessage.includes("already registered") ? 409 :
    lowerMessage.includes("database_url") || lowerMessage.includes("database connection") ? 503 :
    lowerMessage.includes("invalid") || lowerMessage.includes("expired") ? 400 :
    status;
  return res.status(inferredStatus).json({ error: message });
}

export async function registerController(req: Request, res: Response) {
  try {
    const parsed = registerSchema.parse(req.body);
    const result = await registerUser(parsed, requestMeta(req));
    const payload: { user: typeof result.user; message: string; verificationToken?: string } = {
      user: result.user,
      message: "Registration successful. Please verify your email before login."
    };
    if (process.env.NODE_ENV !== "production") {
      payload.verificationToken = result.verificationToken;
    }
    return res.status(201).json({
      ...payload
    });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function verifyEmailController(req: Request, res: Response) {
  try {
    const { token } = tokenSchema.parse(req.body);
    const user = await verifyEmail(token, requestMeta(req));
    return res.json({ user, message: "Email verified successfully" });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function loginController(req: Request, res: Response) {
  try {
    const parsed = loginSchema.parse(req.body);
    const session = await loginUser(parsed, requestMeta(req));
    const csrfToken = setAuthCookies(res, session.accessToken, session.refreshToken, parsed.rememberMe === true);
    return res.json({ user: session.user, csrfToken });
  } catch (error) {
    return sendError(res, error, 401);
  }
}

export async function refreshController(req: Request, res: Response) {
  try {
    const refreshToken = req.cookies?.[REFRESH_COOKIE] || req.cookies?.[LEGACY_REFRESH_COOKIE];
    if (!refreshToken) return res.status(401).json({ error: "Refresh token missing" });
    const session = await refreshSession(refreshToken, requestMeta(req));
    const csrfToken = setAuthCookies(res, session.accessToken, session.refreshToken, true);
    return res.json({ user: session.user, csrfToken });
  } catch (error) {
    clearAuthCookies(res);
    return sendError(res, error, 401);
  }
}

export async function logoutController(req: Request, res: Response) {
  try {
    await logoutSession(req.cookies?.[REFRESH_COOKIE] || req.cookies?.[LEGACY_REFRESH_COOKIE], req.user?.id, requestMeta(req));
    clearAuthCookies(res);
    return res.json({ ok: true });
  } catch (error) {
    clearAuthCookies(res);
    return sendError(res, error);
  }
}

export async function logoutAllController(req: Request, res: Response) {
  try {
    if (!req.user) return res.status(401).json({ error: "Authentication required" });
    await logoutAllSessions(req.user.id, requestMeta(req));
    clearAuthCookies(res);
    return res.json({ ok: true });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function meController(req: Request, res: Response) {
  return res.json({ user: req.user });
}

export async function forgotPasswordController(req: Request, res: Response) {
  try {
    const { email } = forgotSchema.parse(req.body);
    const result = await requestPasswordReset(email, requestMeta(req));
    return res.json({
      message: "If that email exists, a password reset link has been sent.",
      resetToken: result.resetToken
    });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function resetPasswordController(req: Request, res: Response) {
  try {
    const parsed = resetSchema.parse(req.body);
    await resetPassword(parsed.token, parsed.password, requestMeta(req));
    clearAuthCookies(res);
    return res.json({ message: "Password reset successful. Please log in again." });
  } catch (error) {
    return sendError(res, error);
  }
}
