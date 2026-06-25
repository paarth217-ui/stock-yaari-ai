import bcrypt from "bcryptjs";
import crypto from "crypto";
import fs from "node:fs";
import path from "node:path";
import type { PoolClient } from "pg";
import { getDbPool, withTransaction } from "../db/pool";
import type { AuthRole, AuthUser, ClientRequestMeta } from "../types/auth";
import {
  randomToken,
  refreshExpiryDate,
  signAccessToken,
  signRefreshToken,
  tokenHash,
  verifyRefreshToken
} from "./jwt";

const BCRYPT_ROUNDS = 12;
const STARTING_BALANCE = 100000;
const useDevAuthStore = () => !process.env.DATABASE_URL && process.env.NODE_ENV !== "production";
const DEV_AUTH_STORE_PATH = path.join(process.cwd(), ".dev-auth-store.json");

type UserRow = {
  id: string;
  full_name: string;
  email: string;
  role: AuthRole;
  is_verified: boolean;
};

type DevUserRow = UserRow & { password_hash: string; created_at: Date; last_login?: Date };
type DevTokenRow = { userId: string; tokenHash: string; expiresAt: Date; consumedAt?: Date; revokedAt?: Date };

const devUsers = new Map<string, DevUserRow>();
const devUsersByEmail = new Map<string, string>();
const devVerificationTokens = new Map<string, DevTokenRow>();
const devPasswordResetTokens = new Map<string, DevTokenRow>();
const devRefreshTokens = new Map<string, DevTokenRow>();
let devAuthStoreLoaded = false;

type PersistedDevAuthStore = {
  users: Array<Omit<DevUserRow, "created_at" | "last_login"> & { created_at: string; last_login?: string }>;
  verificationTokens: Array<[string, Omit<DevTokenRow, "expiresAt" | "consumedAt" | "revokedAt"> & { expiresAt: string; consumedAt?: string; revokedAt?: string }]>;
  passwordResetTokens: Array<[string, Omit<DevTokenRow, "expiresAt" | "consumedAt" | "revokedAt"> & { expiresAt: string; consumedAt?: string; revokedAt?: string }]>;
  refreshTokens: Array<[string, Omit<DevTokenRow, "expiresAt" | "consumedAt" | "revokedAt"> & { expiresAt: string; consumedAt?: string; revokedAt?: string }]>;
};

function hydrateDevToken(row: PersistedDevAuthStore["verificationTokens"][number][1]): DevTokenRow {
  return {
    ...row,
    expiresAt: new Date(row.expiresAt),
    consumedAt: row.consumedAt ? new Date(row.consumedAt) : undefined,
    revokedAt: row.revokedAt ? new Date(row.revokedAt) : undefined
  };
}

function ensureDevAuthStoreLoaded() {
  if (devAuthStoreLoaded) return;
  devAuthStoreLoaded = true;
  if (!fs.existsSync(DEV_AUTH_STORE_PATH)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(DEV_AUTH_STORE_PATH, "utf8")) as Partial<PersistedDevAuthStore>;
    for (const user of parsed.users || []) {
      const row: DevUserRow = {
        ...user,
        created_at: new Date(user.created_at),
        last_login: user.last_login ? new Date(user.last_login) : undefined
      };
      devUsers.set(row.id, row);
      devUsersByEmail.set(row.email.toLowerCase(), row.id);
    }
    for (const [key, row] of parsed.verificationTokens || []) devVerificationTokens.set(key, hydrateDevToken(row));
    for (const [key, row] of parsed.passwordResetTokens || []) devPasswordResetTokens.set(key, hydrateDevToken(row));
    for (const [key, row] of parsed.refreshTokens || []) devRefreshTokens.set(key, hydrateDevToken(row));
  } catch (error) {
    console.warn("[AUTH] Could not read development auth store. Starting with an empty local auth store.", error);
  }
}

function persistDevAuthStore() {
  const payload: PersistedDevAuthStore = {
    users: Array.from(devUsers.values()).map(user => ({
      ...user,
      created_at: user.created_at.toISOString(),
      last_login: user.last_login?.toISOString()
    })),
    verificationTokens: Array.from(devVerificationTokens.entries()).map(([key, row]) => [key, {
      ...row,
      expiresAt: row.expiresAt.toISOString(),
      consumedAt: row.consumedAt?.toISOString(),
      revokedAt: row.revokedAt?.toISOString()
    }]),
    passwordResetTokens: Array.from(devPasswordResetTokens.entries()).map(([key, row]) => [key, {
      ...row,
      expiresAt: row.expiresAt.toISOString(),
      consumedAt: row.consumedAt?.toISOString(),
      revokedAt: row.revokedAt?.toISOString()
    }]),
    refreshTokens: Array.from(devRefreshTokens.entries()).map(([key, row]) => [key, {
      ...row,
      expiresAt: row.expiresAt.toISOString(),
      consumedAt: row.consumedAt?.toISOString(),
      revokedAt: row.revokedAt?.toISOString()
    }])
  };
  fs.writeFileSync(DEV_AUTH_STORE_PATH, JSON.stringify(payload, null, 2));
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    isVerified: row.is_verified
  };
}

async function logActivity(client: PoolClient, userId: string | null, eventType: string, meta: ClientRequestMeta, metadata: Record<string, unknown> = {}) {
  await client.query(
    `INSERT INTO account_activity_logs (user_id, event_type, ip_address, user_agent, metadata)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, eventType, meta.ipAddress || null, meta.userAgent || null, metadata]
  );
}

async function createVerificationToken(client: PoolClient, userId: string): Promise<string> {
  const token = randomToken();
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await client.query(
    `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [userId, tokenHash(token), expires]
  );
  return token;
}

async function createRefreshToken(client: PoolClient, user: AuthUser, meta: ClientRequestMeta): Promise<string> {
  const refreshToken = signRefreshToken({ id: user.id, email: user.email, role: user.role });
  await client.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [user.id, tokenHash(refreshToken), meta.userAgent || null, meta.ipAddress || null, refreshExpiryDate()]
  );
  return refreshToken;
}

async function sendAuthEmail(kind: "verification" | "reset", email: string, token: string) {
  const baseUrl = process.env.APP_URL || "http://localhost:3000";
  const path = kind === "verification" ? "/verify-email" : "/reset-password";
  const url = `${baseUrl}${path}?token=${encodeURIComponent(token)}`;

  if (!process.env.EMAIL_HOST || !process.env.EMAIL_USER) {
    console.warn(`[AUTH] Email provider not configured. ${kind} link for ${email}: ${url}`);
    return;
  }

  console.log(`[AUTH] ${kind} email queued for ${email}. Configure SMTP sender integration to deliver: ${url}`);
}

function shouldAutoVerifyDevUser() {
  return !process.env.EMAIL_HOST || !process.env.EMAIL_USER;
}

async function devRegisterUser(input: { fullName: string; email: string; password: string }) {
  ensureDevAuthStoreLoaded();
  const email = input.email.trim().toLowerCase();
  if (devUsersByEmail.has(email)) throw new Error("Email is already registered");
  const autoVerify = shouldAutoVerifyDevUser();
  const user: DevUserRow = {
    id: crypto.randomUUID(),
    full_name: input.fullName.trim(),
    email,
    password_hash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
    role: "USER",
    is_verified: autoVerify,
    created_at: new Date()
  };
  devUsers.set(user.id, user);
  devUsersByEmail.set(email, user.id);
  const verificationToken = randomToken();
  devVerificationTokens.set(tokenHash(verificationToken), {
    userId: user.id,
    tokenHash: tokenHash(verificationToken),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
  });
  persistDevAuthStore();
  if (!autoVerify) await sendAuthEmail("verification", user.email, verificationToken);
  return { user: toAuthUser(user), verificationToken };
}

function devConsumeToken(store: Map<string, DevTokenRow>, token: string) {
  const hashed = tokenHash(token);
  const row = store.get(hashed);
  if (!row || row.consumedAt || row.revokedAt || row.expiresAt <= new Date()) return null;
  row.consumedAt = new Date();
  return row;
}

export async function registerUser(input: { fullName: string; email: string; password: string }, meta: ClientRequestMeta) {
  if (useDevAuthStore()) {
    console.warn("[AUTH] DATABASE_URL not configured. Using in-memory development auth store.");
    return devRegisterUser(input);
  }
  const email = input.email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  return withTransaction(async client => {
    const existing = await client.query("SELECT id FROM users WHERE email = $1", [email]);
    if (existing.rows.length > 0) throw new Error("Email is already registered");

    const userResult = await client.query<UserRow>(
      `INSERT INTO users (full_name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, full_name, email, role, is_verified`,
      [input.fullName.trim(), email, passwordHash]
    );
    const user = toAuthUser(userResult.rows[0]);

    await client.query(
      `INSERT INTO portfolios (user_id, cash_balance, invested_amount, portfolio_value, daily_pnl, total_pnl)
       VALUES ($1, $2, 0, $2, 0, 0)`,
      [user.id, STARTING_BALANCE]
    );
    const verificationToken = await createVerificationToken(client, user.id);
    await logActivity(client, user.id, "REGISTER", meta);
    await sendAuthEmail("verification", user.email, verificationToken);

    return {
      user,
      verificationToken: process.env.NODE_ENV === "production" ? undefined : verificationToken
    };
  });
}

export async function verifyEmail(token: string, meta: ClientRequestMeta) {
  if (useDevAuthStore()) {
    ensureDevAuthStoreLoaded();
    const row = devConsumeToken(devVerificationTokens, token);
    if (!row) throw new Error("Verification link is invalid or expired");
    const user = devUsers.get(row.userId);
    if (!user) throw new Error("User not found");
    user.is_verified = true;
    persistDevAuthStore();
    return toAuthUser(user);
  }
  return withTransaction(async client => {
    const hashed = tokenHash(token);
    const tokenResult = await client.query(
      `SELECT evt.id, evt.user_id
       FROM email_verification_tokens evt
       WHERE evt.token_hash = $1 AND evt.consumed_at IS NULL AND evt.expires_at > NOW()
       FOR UPDATE`,
      [hashed]
    );
    const row = tokenResult.rows[0];
    if (!row) throw new Error("Verification link is invalid or expired");

    const userResult = await client.query<UserRow>(
      `UPDATE users SET is_verified = TRUE
       WHERE id = $1
       RETURNING id, full_name, email, role, is_verified`,
      [row.user_id]
    );
    await client.query("UPDATE email_verification_tokens SET consumed_at = NOW() WHERE id = $1", [row.id]);
    await logActivity(client, row.user_id, "EMAIL_VERIFIED", meta);
    return toAuthUser(userResult.rows[0]);
  });
}

export async function loginUser(input: { email: string; password: string }, meta: ClientRequestMeta) {
  const email = input.email.trim().toLowerCase();
  if (useDevAuthStore()) {
    ensureDevAuthStoreLoaded();
    const userId = devUsersByEmail.get(email);
    const row = userId ? devUsers.get(userId) : null;
    if (!row || !(await bcrypt.compare(input.password, row.password_hash))) throw new Error("Invalid email or password");
    if (!row.is_verified) throw new Error("Please verify your email before logging in");
    row.last_login = new Date();
    const user = toAuthUser(row);
    const refreshToken = signRefreshToken({ id: user.id, email: user.email, role: user.role });
    devRefreshTokens.set(tokenHash(refreshToken), {
      userId: user.id,
      tokenHash: tokenHash(refreshToken),
      expiresAt: refreshExpiryDate()
    });
    persistDevAuthStore();
    return { user, accessToken: signAccessToken(user), refreshToken };
  }
  return withTransaction(async client => {
    const result = await client.query<UserRow & { password_hash: string }>(
      "SELECT id, full_name, email, password_hash, role, is_verified FROM users WHERE email = $1",
      [email]
    );
    const row = result.rows[0];
    if (!row) throw new Error("Invalid email or password");

    const valid = await bcrypt.compare(input.password, row.password_hash);
    if (!valid) {
      await logActivity(client, row.id, "LOGIN_FAILED", meta);
      throw new Error("Invalid email or password");
    }
    if (!row.is_verified) throw new Error("Please verify your email before logging in");

    const user = toAuthUser(row);
    await client.query("UPDATE users SET last_login = NOW() WHERE id = $1", [user.id]);
    await logActivity(client, user.id, "LOGIN_SUCCESS", meta);
    return {
      user,
      accessToken: signAccessToken(user),
      refreshToken: await createRefreshToken(client, user, meta)
    };
  });
}

export async function refreshSession(refreshToken: string, meta: ClientRequestMeta) {
  const payload = verifyRefreshToken(refreshToken);
  if (useDevAuthStore()) {
    ensureDevAuthStoreLoaded();
    const hashed = tokenHash(refreshToken);
    const existing = devRefreshTokens.get(hashed);
    if (!existing || existing.revokedAt || existing.expiresAt <= new Date()) throw new Error("Refresh token is invalid or expired");
    const row = devUsers.get(payload.sub);
    if (!row || !row.is_verified) throw new Error("User session is no longer valid");
    existing.revokedAt = new Date();
    const user = toAuthUser(row);
    const nextRefreshToken = signRefreshToken({ id: user.id, email: user.email, role: user.role });
    devRefreshTokens.set(tokenHash(nextRefreshToken), {
      userId: user.id,
      tokenHash: tokenHash(nextRefreshToken),
      expiresAt: refreshExpiryDate()
    });
    persistDevAuthStore();
    return { user, accessToken: signAccessToken(user), refreshToken: nextRefreshToken };
  }
  return withTransaction(async client => {
    const existing = await client.query(
      `SELECT id FROM refresh_tokens
       WHERE user_id = $1 AND token_hash = $2 AND revoked_at IS NULL AND expires_at > NOW()
       FOR UPDATE`,
      [payload.sub, tokenHash(refreshToken)]
    );
    if (!existing.rows[0]) throw new Error("Refresh token is invalid or expired");

    const userResult = await client.query<UserRow>(
      "SELECT id, full_name, email, role, is_verified FROM users WHERE id = $1",
      [payload.sub]
    );
    const user = userResult.rows[0] ? toAuthUser(userResult.rows[0]) : null;
    if (!user || !user.isVerified) throw new Error("User session is no longer valid");

    await client.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1", [existing.rows[0].id]);
    const nextRefreshToken = await createRefreshToken(client, user, meta);
    await logActivity(client, user.id, "TOKEN_REFRESH", meta);
    return {
      user,
      accessToken: signAccessToken(user),
      refreshToken: nextRefreshToken
    };
  });
}

export async function logoutSession(refreshToken: string | undefined, userId: string | undefined, meta: ClientRequestMeta) {
  if (useDevAuthStore()) {
    if (refreshToken) {
      const row = devRefreshTokens.get(tokenHash(refreshToken));
      if (row) row.revokedAt = new Date();
    }
    return;
  }
  if (!refreshToken && !userId) return;
  await withTransaction(async client => {
    if (refreshToken) {
      await client.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL", [tokenHash(refreshToken)]);
    }
    if (userId) await logActivity(client, userId, "LOGOUT", meta);
  });
}

export async function logoutAllSessions(userId: string, meta: ClientRequestMeta) {
  if (useDevAuthStore()) {
    for (const row of devRefreshTokens.values()) {
      if (row.userId === userId) row.revokedAt = new Date();
    }
    return;
  }
  await withTransaction(async client => {
    await client.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
    await logActivity(client, userId, "LOGOUT_ALL", meta);
  });
}

export async function requestPasswordReset(emailInput: string, meta: ClientRequestMeta) {
  const email = emailInput.trim().toLowerCase();
  if (useDevAuthStore()) {
    const userId = devUsersByEmail.get(email);
    if (!userId) return { accepted: true };
    const token = randomToken();
    devPasswordResetTokens.set(tokenHash(token), {
      userId,
      tokenHash: tokenHash(token),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000)
    });
    await sendAuthEmail("reset", email, token);
    return { accepted: true, resetToken: token };
  }
  const pool = getDbPool();
  const userResult = await pool.query<UserRow>("SELECT id, full_name, email, role, is_verified FROM users WHERE email = $1", [email]);
  const user = userResult.rows[0];
  if (!user) return { accepted: true };

  const token = randomToken();
  await withTransaction(async client => {
    await client.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [user.id, tokenHash(token), new Date(Date.now() + 60 * 60 * 1000)]
    );
    await logActivity(client, user.id, "PASSWORD_RESET_REQUESTED", meta);
  });
  await sendAuthEmail("reset", user.email, token);
  return {
    accepted: true,
    resetToken: process.env.NODE_ENV === "production" ? undefined : token
  };
}

export async function resetPassword(token: string, nextPassword: string, meta: ClientRequestMeta) {
  if (useDevAuthStore()) {
    const row = devConsumeToken(devPasswordResetTokens, token);
    if (!row) throw new Error("Password reset link is invalid or expired");
    const user = devUsers.get(row.userId);
    if (!user) throw new Error("User not found");
    user.password_hash = await bcrypt.hash(nextPassword, BCRYPT_ROUNDS);
    for (const refreshRow of devRefreshTokens.values()) {
      if (refreshRow.userId === user.id) refreshRow.revokedAt = new Date();
    }
    return { success: true };
  }
  const hashedToken = tokenHash(token);
  const passwordHash = await bcrypt.hash(nextPassword, BCRYPT_ROUNDS);
  return withTransaction(async client => {
    const tokenResult = await client.query(
      `SELECT id, user_id FROM password_reset_tokens
       WHERE token_hash = $1 AND consumed_at IS NULL AND expires_at > NOW()
       FOR UPDATE`,
      [hashedToken]
    );
    const row = tokenResult.rows[0];
    if (!row) throw new Error("Password reset link is invalid or expired");

    await client.query("UPDATE users SET password_hash = $1 WHERE id = $2", [passwordHash, row.user_id]);
    await client.query("UPDATE password_reset_tokens SET consumed_at = NOW() WHERE id = $1", [row.id]);
    await client.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", [row.user_id]);
    await logActivity(client, row.user_id, "PASSWORD_RESET_COMPLETED", meta);
    return { success: true };
  });
}

export async function getUserById(userId: string): Promise<AuthUser | null> {
  if (useDevAuthStore()) {
    const user = devUsers.get(userId);
    return user ? toAuthUser(user) : null;
  }
  const result = await getDbPool().query<UserRow>(
    "SELECT id, full_name, email, role, is_verified FROM users WHERE id = $1",
    [userId]
  );
  return result.rows[0] ? toAuthUser(result.rows[0]) : null;
}
