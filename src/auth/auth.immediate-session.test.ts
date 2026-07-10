import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import bcrypt from "bcryptjs";
import cookieParser from "cookie-parser";
import express from "express";
import { dynamo } from "../db/dynamo";
import type { AuthTokenItem, PortfolioItem, UserItem } from "../db/repositories";
import authRouter from "./auth.routes";

type DynamoCommand = {
  constructor: { name: string };
  input: Record<string, any>;
};

const users = new Map<string, UserItem>();
const tokens = new Map<string, AuthTokenItem>();
const portfolios = new Map<string, PortfolioItem>();
const originalSend = dynamo.send.bind(dynamo);

(dynamo as any).send = async (command: DynamoCommand) => {
  const input = command.input;
  if (command.constructor.name === "QueryCommand" && input.IndexName === "email-index") {
    const email = input.ExpressionAttributeValues[":email"];
    return { Items: [...users.values()].filter(user => user.emailNormalized === email).slice(0, input.Limit || 1) };
  }
  if (command.constructor.name === "QueryCommand" && input.IndexName === "user-token-index") {
    const userId = input.ExpressionAttributeValues[":userId"];
    return { Items: [...tokens.values()].filter(token => token.userId === userId) };
  }
  if (command.constructor.name === "TransactWriteCommand") {
    for (const item of input.TransactItems) {
      if (item.Put.Item.passwordHash) users.set(item.Put.Item.userId, item.Put.Item);
      if (item.Put.Item.cashBalance !== undefined) portfolios.set(item.Put.Item.userId, item.Put.Item);
    }
    return {};
  }
  if (command.constructor.name === "PutCommand") {
    tokens.set(input.Item.tokenHash, input.Item);
    return {};
  }
  if (command.constructor.name === "GetCommand" && input.Key.userId) {
    return { Item: users.get(input.Key.userId) };
  }
  if (command.constructor.name === "GetCommand" && input.Key.tokenHash) {
    return { Item: tokens.get(input.Key.tokenHash) };
  }
  if (command.constructor.name === "UpdateCommand" && input.Key.userId && input.ExpressionAttributeValues?.[":now"]) {
    const user = users.get(input.Key.userId);
    if (user) {
      user.lastLoginAt = input.ExpressionAttributeValues[":now"];
      users.set(user.userId, user);
    }
    return {};
  }
  if (command.constructor.name === "UpdateCommand" && input.Key.tokenHash) {
    const token = tokens.get(input.Key.tokenHash);
    if (token) {
      const updated = { ...token, revokedAt: input.ExpressionAttributeValues[":now"] };
      tokens.set(updated.tokenHash, updated);
    }
    return { Attributes: token };
  }
  throw new Error(`Unhandled DynamoDB test command: ${command.constructor.name}`);
};

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/auth", authRouter);

const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
  const listeningServer = app.listen(0, () => resolve(listeningServer));
  listeningServer.once("error", reject);
});

function cookieHeader(response: Response) {
  const header = response.headers.get("set-cookie") || "";
  return ["finpulse_access", "finpulse_refresh", "finpulse_csrf"]
    .map(name => `${name}=${header.match(new RegExp(`${name}=([^;]+)`))?.[1] || ""}`)
    .join("; ");
}

try {
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const password = "SuperSecure123!";

  const registration = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fullName: "Immediate User",
      email: "immediate@example.com",
      password,
      confirmPassword: password
    })
  });
  assert.equal(registration.status, 201, "registration creates a user successfully");
  const registered = await registration.json() as { user: { id: string; isVerified: boolean }; csrfToken: string; verificationToken?: string };
  assert.equal(registered.user.isVerified, true, "newly registered user is treated as verified");
  assert.ok(registered.csrfToken, "registration returns a CSRF token for the authenticated session");
  assert.equal(registered.verificationToken, undefined, "normal registration does not return a verification token");

  const stored = users.get(registered.user.id);
  assert.ok(stored, "registered user is stored");
  assert.notEqual(stored.passwordHash, password, "stored password is not plaintext");
  assert.equal(await bcrypt.compare(password, stored.passwordHash), true, "stored password remains bcrypt-hashed");
  assert.ok(registration.headers.get("set-cookie")?.includes("finpulse_access="), "registration sets access-token cookie");
  assert.ok(registration.headers.get("set-cookie")?.includes("finpulse_refresh="), "registration sets refresh-token cookie");
  assert.ok(registration.headers.get("set-cookie")?.includes("HttpOnly"), "auth cookies remain HttpOnly");

  const me = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { cookie: cookieHeader(registration) }
  });
  assert.equal(me.status, 200, "newly registered user can access /api/auth/me");

  const unverifiedPassword = "StillSecure123!";
  const unverifiedUser: UserItem = {
    userId: "user_existing_unverified",
    fullName: "Existing Unverified",
    email: "existing-unverified@example.com",
    emailNormalized: "existing-unverified@example.com",
    passwordHash: await bcrypt.hash(unverifiedPassword, 12),
    role: "USER",
    isVerified: false,
    createdAt: new Date().toISOString()
  };
  users.set(unverifiedUser.userId, unverifiedUser);

  const unverifiedLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: unverifiedUser.email, password: unverifiedPassword, rememberMe: true })
  });
  assert.equal(unverifiedLogin.status, 200, "login no longer rejects solely for emailVerified=false");
  assert.ok(unverifiedLogin.headers.get("set-cookie")?.includes("finpulse_access="), "login still creates an access-token cookie");
  assert.ok(unverifiedLogin.headers.get("set-cookie")?.includes("finpulse_refresh="), "login still creates a refresh-token cookie");

  const invalidPassword = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: unverifiedUser.email, password: "wrong-password" })
  });
  assert.notEqual(invalidPassword.status, 200, "invalid password still fails");
  assert.deepEqual(await invalidPassword.json(), { error: "Invalid email or password" }, "invalid password keeps the generic auth error");

  const csrfProtected = await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: { cookie: cookieHeader(unverifiedLogin) }
  });
  assert.equal(csrfProtected.status, 403, "CSRF protection still blocks missing CSRF header");
} finally {
  (dynamo as any).send = originalSend;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

console.log("immediate registration auth-session checks passed");
