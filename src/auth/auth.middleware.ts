import type { NextFunction, Request, Response } from "express";
import type { AuthRole } from "../types/auth";
import { isDynamoUnavailable } from "../db/dynamo";
import { getUserById } from "./auth.service";
import { verifyAccessToken } from "./jwt";

const ACCESS_COOKIE = "finpulse_access";
const CSRF_COOKIE = "finpulse_csrf";
const LEGACY_ACCESS_COOKIE = "stockyaari_access";
const LEGACY_CSRF_COOKIE = "stockyaari_csrf";

export function requestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.header("user-agent") || undefined
  };
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const bearer = req.header("authorization")?.replace(/^Bearer\s+/i, "");
    const token = req.cookies?.[ACCESS_COOKIE] || req.cookies?.[LEGACY_ACCESS_COOKIE] || bearer;
    if (!token) return res.status(401).json({ error: "Authentication required" });

    const payload = verifyAccessToken(token);
    const user = await getUserById(payload.sub);
    if (!user || !user.isVerified) return res.status(401).json({ error: "Authentication required" });
    req.user = user;
    return next();
  } catch (error) {
    if (isDynamoUnavailable(error)) {
      return res.status(503).json({ error: "Authentication service is temporarily unavailable" });
    }
    return res.status(401).json({ error: "Authentication required" });
  }
}

export function requireRole(...roles: AuthRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "Authentication required" });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: "Insufficient permissions" });
    return next();
  };
}

export function requireCsrf(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const csrfCookie = req.cookies?.[CSRF_COOKIE] || req.cookies?.[LEGACY_CSRF_COOKIE];
  const csrfHeader = req.header("x-csrf-token");
  if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
    return res.status(403).json({ error: "CSRF validation failed" });
  }
  return next();
}
