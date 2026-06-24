import { Router } from "express";
import { requireAuth, requireRole } from "../auth/auth.middleware";
import { getDbPool } from "../db/pool";

const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("ADMIN"));

adminRouter.get("/metrics", async (_req, res) => {
  const pool = getDbPool();
  const [users, portfolios, transactions, activeUsers] = await Promise.all([
    pool.query("SELECT COUNT(*)::int AS count FROM users"),
    pool.query("SELECT COUNT(*)::int AS count FROM portfolios"),
    pool.query("SELECT COUNT(*)::int AS count FROM transactions"),
    pool.query("SELECT COUNT(*)::int AS count FROM users WHERE last_login > NOW() - INTERVAL '30 days'")
  ]);
  return res.json({
    totalUsers: users.rows[0].count,
    totalPortfolios: portfolios.rows[0].count,
    totalTransactions: transactions.rows[0].count,
    activeUsers: activeUsers.rows[0].count
  });
});

export default adminRouter;
