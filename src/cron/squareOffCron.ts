import cron, { ScheduledTask } from "node-cron";
import { autoSquareOff, getPaperTradingPool } from "../services/paperTradingEngine";

let squareOffTask: ScheduledTask | null = null;

export function startSquareOffCron(): ScheduledTask {
  if (squareOffTask) return squareOffTask;

  squareOffTask = cron.schedule(
    "50 9 * * 1-5",
    async () => {
      try {
        const pool = getPaperTradingPool();
        const result = await pool.query(
          `SELECT DISTINCT pp.id
           FROM paper_portfolio pp
           INNER JOIN paper_positions pos ON pos.portfolio_id = pp.id
           WHERE pos.status = 'OPEN'`
        );
        let closedCount = 0;
        for (const portfolio of result.rows) {
          try {
            closedCount += await autoSquareOff(portfolio.id);
          } catch (error) {
            console.error(`Paper square-off failed for portfolio ${portfolio.id}:`, error);
          }
        }
        console.log(`Paper trading auto square-off: ${closedCount} positions closed`);
      } catch (error) {
        console.error("Paper trading auto square-off failed:", error);
      }
    },
    { timezone: "UTC" }
  );

  return squareOffTask;
}
