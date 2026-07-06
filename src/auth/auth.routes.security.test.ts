import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import authRouter from "./auth.routes";

const registerRoute = authRouter.stack.find(layer => layer.route?.path === "/register")?.route;
const loginRoute = authRouter.stack.find(layer => layer.route?.path === "/login")?.route;
const forgotRoute = authRouter.stack.find(layer => layer.route?.path === "/forgot-password")?.route;

assert.ok(registerRoute, "registration route must exist");
assert.equal(registerRoute.stack.length, 2, "registration limiter must run before the controller");
assert.notEqual(registerRoute.stack[0].handle.name, "registerController", "registration limiter must be first");
assert.equal(registerRoute.stack[1].handle.name, "registerController", "register controller must remain last");
assert.equal(loginRoute?.stack.length, 2, "login limiter must remain mounted");
assert.equal(loginRoute?.stack[1].handle.name, "loginController", "login controller must remain after its limiter");
assert.equal(forgotRoute?.stack.length, 2, "forgot-password limiter must remain mounted");
assert.equal(forgotRoute?.stack[1].handle.name, "forgotPasswordController", "forgot-password controller must remain after its limiter");

const app = express();
app.use(express.json());
app.use("/api/auth", authRouter);

const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
  const listeningServer = app.listen(0, () => resolve(listeningServer));
  listeningServer.once("error", reject);
});

try {
  const { port } = server.address() as AddressInfo;
  const responses: Response[] = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    responses.push(await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    }));
  }

  assert.deepEqual(
    responses.slice(0, 5).map(response => response.status),
    [400, 400, 400, 400, 400],
    "allowed attempts must continue to controller validation without database work"
  );
  assert.equal(responses[5].status, 429, "sixth registration attempt must be rate-limited");
  assert.deepEqual(
    await responses[5].json(),
    { error: "Too many registration attempts. Please try again later." }
  );
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

console.log("registration rate-limit regression checks passed");
