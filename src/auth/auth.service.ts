import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import type { AuthUser, ClientRequestMeta } from "../types/auth";
import {
  completeUserAccountRecreate,
  consumeAuthToken,
  createUserWithPortfolio,
  getAuthToken,
  getUserByEmail,
  getUserItem,
  nowIso,
  putAuthToken,
  revokeAuthToken,
  revokeUserTokens,
  toEpochSeconds,
  updateUserLastLogin,
  updateUserPassword,
  updateUserVerification,
  type UserItem
} from "../db/repositories";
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

function toAuthUser(row: UserItem): AuthUser {
  return {
    id: row.userId,
    fullName: row.fullName,
    email: row.email,
    role: row.role,
    isVerified: row.isVerified
  };
}

async function createStoredToken(userId: string, tokenType: "REFRESH" | "EMAIL_VERIFY" | "PASSWORD_RESET", token: string, expiresAt: Date, meta?: ClientRequestMeta) {
  await putAuthToken({
    tokenHash: tokenHash(token),
    userId,
    tokenType,
    userAgent: meta?.userAgent,
    ipAddress: meta?.ipAddress,
    expiresAt: expiresAt.toISOString(),
    expiresAtEpoch: toEpochSeconds(expiresAt),
    createdAt: nowIso()
  });
}

async function createVerificationToken(userId: string): Promise<string> {
  const token = randomToken();
  await createStoredToken(userId, "EMAIL_VERIFY", token, new Date(Date.now() + 24 * 60 * 60 * 1000));
  return token;
}

async function createRefreshToken(user: AuthUser, meta: ClientRequestMeta): Promise<string> {
  const refreshToken = signRefreshToken({ id: user.id, email: user.email, role: user.role });
  await createStoredToken(user.id, "REFRESH", refreshToken, refreshExpiryDate(), meta);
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
  return process.env.NODE_ENV !== "production" && (!process.env.EMAIL_HOST || !process.env.EMAIL_USER);
}

export async function registerUser(input: { fullName: string; email: string; password: string }, meta: ClientRequestMeta) {
  const email = input.email.trim().toLowerCase();
  const existing = await getUserByEmail(email);
  if (existing?.allowAccountRecreate) {
    const user = await completeUserAccountRecreate(
      existing.userId,
      input.fullName.trim(),
      await bcrypt.hash(input.password, BCRYPT_ROUNDS)
    );
    await revokeUserTokens(existing.userId);
    return {
      user: toAuthUser(user),
      verificationToken: undefined
    };
  }
  if (existing) throw new Error("Email is already registered");

  const userId = crypto.randomUUID();
  const user: UserItem = {
    userId,
    fullName: input.fullName.trim(),
    email,
    emailNormalized: email,
    passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
    role: "USER",
    isVerified: shouldAutoVerifyDevUser(),
    createdAt: nowIso()
  };

  await createUserWithPortfolio(user, STARTING_BALANCE);
  const verificationToken = await createVerificationToken(userId);
  if (!user.isVerified) await sendAuthEmail("verification", user.email, verificationToken);
  return {
    user: toAuthUser(user),
    verificationToken: process.env.NODE_ENV === "production" ? undefined : verificationToken
  };
}

export async function verifyEmail(token: string, _meta: ClientRequestMeta) {
  const row = await consumeAuthToken(tokenHash(token));
  if (!row || row.tokenType !== "EMAIL_VERIFY") throw new Error("Verification link is invalid or expired");
  const user = await updateUserVerification(row.userId, true);
  return toAuthUser(user);
}

export async function loginUser(input: { email: string; password: string }, meta: ClientRequestMeta) {
  const email = input.email.trim().toLowerCase();
  const row = await getUserByEmail(email);
  if (!row || !(await bcrypt.compare(input.password, row.passwordHash))) throw new Error("Invalid email or password");
  if (!row.isVerified) throw new Error("Please verify your email before logging in");
  await updateUserLastLogin(row.userId);
  const user = toAuthUser({ ...row, lastLoginAt: nowIso() });
  return {
    user,
    accessToken: signAccessToken(user),
    refreshToken: await createRefreshToken(user, meta)
  };
}

export async function refreshSession(refreshToken: string, meta: ClientRequestMeta) {
  const payload = verifyRefreshToken(refreshToken);
  const hashed = tokenHash(refreshToken);
  const existing = await getAuthToken(hashed);
  if (!existing || existing.tokenType !== "REFRESH" || existing.revokedAt || existing.expiresAtEpoch <= Math.floor(Date.now() / 1000)) {
    throw new Error("Refresh token is invalid or expired");
  }
  const row = await getUserItem(payload.sub);
  if (!row || !row.isVerified) throw new Error("User session is no longer valid");
  await revokeAuthToken(hashed);
  const user = toAuthUser(row);
  return {
    user,
    accessToken: signAccessToken(user),
    refreshToken: await createRefreshToken(user, meta)
  };
}

export async function logoutSession(refreshToken: string | undefined, _userId: string | undefined, _meta: ClientRequestMeta) {
  if (refreshToken) await revokeAuthToken(tokenHash(refreshToken));
}

export async function logoutAllSessions(userId: string, _meta: ClientRequestMeta) {
  await revokeUserTokens(userId);
}

export async function requestPasswordReset(emailInput: string, _meta: ClientRequestMeta) {
  const email = emailInput.trim().toLowerCase();
  const user = await getUserByEmail(email);
  if (!user) return { accepted: true };
  const token = randomToken();
  await createStoredToken(user.userId, "PASSWORD_RESET", token, new Date(Date.now() + 60 * 60 * 1000));
  await sendAuthEmail("reset", user.email, token);
  return {
    accepted: true,
    resetToken: process.env.NODE_ENV === "production" ? undefined : token
  };
}

export async function resetPassword(token: string, nextPassword: string, _meta: ClientRequestMeta) {
  const row = await consumeAuthToken(tokenHash(token));
  if (!row || row.tokenType !== "PASSWORD_RESET") throw new Error("Password reset link is invalid or expired");
  await updateUserPassword(row.userId, await bcrypt.hash(nextPassword, BCRYPT_ROUNDS));
  await revokeUserTokens(row.userId);
  return { success: true };
}

export async function getUserById(userId: string): Promise<AuthUser | null> {
  const user = await getUserItem(userId);
  return user ? toAuthUser(user) : null;
}
