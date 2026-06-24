import crypto from "crypto";
import jwt from "jsonwebtoken";
import type { AuthRole, JwtPayload } from "../types/auth";

const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_TTL = "30d";

function requireSecret(name: "JWT_SECRET" | "JWT_REFRESH_SECRET"): string {
  const secret = process.env[name];
  if ((!secret || secret.length < 32) && process.env.NODE_ENV !== "production") {
    console.warn(`[AUTH] ${name} not configured. Using development-only fallback secret.`);
    return `${name}_development_only_secret_do_not_use_in_production_${name}`;
  }
  if (!secret || secret.length < 32) {
    throw new Error(`${name} must be configured and at least 32 characters long`);
  }
  return secret;
}

export function signAccessToken(user: { id: string; email: string; role: AuthRole }): string {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, type: "access" } satisfies JwtPayload,
    requireSecret("JWT_SECRET"),
    { expiresIn: ACCESS_TOKEN_TTL }
  );
}

export function signRefreshToken(user: { id: string; email: string; role: AuthRole }): string {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, type: "refresh" } satisfies JwtPayload,
    requireSecret("JWT_REFRESH_SECRET"),
    { expiresIn: REFRESH_TOKEN_TTL }
  );
}

export function verifyAccessToken(token: string): JwtPayload {
  const payload = jwt.verify(token, requireSecret("JWT_SECRET")) as JwtPayload;
  if (payload.type !== "access") throw new Error("Invalid access token");
  return payload;
}

export function verifyRefreshToken(token: string): JwtPayload {
  const payload = jwt.verify(token, requireSecret("JWT_REFRESH_SECRET")) as JwtPayload;
  if (payload.type !== "refresh") throw new Error("Invalid refresh token");
  return payload;
}

export function tokenHash(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function refreshExpiryDate(): Date {
  const expires = new Date();
  expires.setDate(expires.getDate() + 30);
  return expires;
}
