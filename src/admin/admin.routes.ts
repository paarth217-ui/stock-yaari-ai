import { Router } from "express";
import { requireAuth, requireRole } from "../auth/auth.middleware";
import { listAllUsersForAdmin } from "../db/repositories";

const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("ADMIN"));

adminRouter.get("/metrics", async (_req, res) => {
  const totalUsers = await listAllUsersForAdmin();
  return res.json({
    totalUsers,
    totalPortfolios: null,
    totalTransactions: null,
    activeUsers: null
  });
});

export default adminRouter;
