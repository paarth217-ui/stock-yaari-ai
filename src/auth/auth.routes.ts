import { Router } from "express";
import rateLimit from "express-rate-limit";
import {
  forgotPasswordController,
  loginController,
  logoutAllController,
  logoutController,
  meController,
  refreshController,
  registerController,
  resetPasswordController,
  verifyEmailController
} from "./auth.controller";
import { requireAuth, requireCsrf } from "./auth.middleware";

const authRouter = Router();

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many registration attempts. Please try again later." }
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many login attempts. Please try again later." }
});

const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many password reset attempts. Please try again later." }
});

authRouter.post("/register", registerLimiter, registerController);
authRouter.post("/verify-email", verifyEmailController);
authRouter.post("/login", loginLimiter, loginController);
authRouter.post("/refresh", refreshController);
authRouter.post("/forgot-password", resetLimiter, forgotPasswordController);
authRouter.post("/reset-password", resetPasswordController);
authRouter.get("/me", requireAuth, meController);
authRouter.post("/logout", requireAuth, requireCsrf, logoutController);
authRouter.post("/logout-all", requireAuth, requireCsrf, logoutAllController);

export default authRouter;
