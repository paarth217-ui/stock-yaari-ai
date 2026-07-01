import type { Express, RequestHandler } from "express";

type MarketDataHandlers = {
  marketStatus: RequestHandler;
  stocks: RequestHandler;
  momentumStocks: RequestHandler;
};

export function registerMarketDataRoutes(app: Express, handlers: MarketDataHandlers) {
  app.get("/api/market-status", handlers.marketStatus);
  app.get("/api/stocks", handlers.stocks);
  app.get("/api/momentum-stocks", handlers.momentumStocks);
}
