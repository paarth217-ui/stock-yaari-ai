CREATE TABLE IF NOT EXISTS trade_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol VARCHAR(20) NOT NULL,
  product_type VARCHAR(10) NOT NULL CHECK (product_type IN ('DELIVERY', 'INTRADAY')),
  side VARCHAR(5) NOT NULL CHECK (side IN ('BUY', 'SELL', 'SHORT', 'COVER')),
  order_type VARCHAR(6) NOT NULL CHECK (order_type IN ('MARKET', 'LIMIT')),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  requested_price NUMERIC(14,2),
  execution_price NUMERIC(14,2),
  last_observed_price NUMERIC(14,2),
  status VARCHAR(10) NOT NULL CHECK (status IN ('AWAITING', 'TRIGGERED', 'FILLED', 'CANCELLED', 'REJECTED', 'EXPIRED')),
  margin_blocked NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (margin_blocked >= 0),
  cash_blocked NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (cash_blocked >= 0),
  triggered_at TIMESTAMP WITH TIME ZONE,
  executed_at TIMESTAMP WITH TIME ZONE,
  cancelled_at TIMESTAMP WITH TIME ZONE,
  rejection_reason TEXT,
  trading_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trade_orders_user_id ON trade_orders(user_id);
CREATE INDEX IF NOT EXISTS idx_trade_orders_symbol ON trade_orders(symbol);
CREATE INDEX IF NOT EXISTS idx_trade_orders_status ON trade_orders(status);
CREATE INDEX IF NOT EXISTS idx_trade_orders_product_type ON trade_orders(product_type);
CREATE INDEX IF NOT EXISTS idx_trade_orders_trading_date ON trade_orders(trading_date);
CREATE INDEX IF NOT EXISTS idx_trade_orders_pending ON trade_orders(status, trading_date) WHERE status = 'AWAITING';

CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_portfolio_user_unique ON paper_portfolio(user_id);

COMMENT ON COLUMN paper_portfolio.virtual_balance IS
  'Legacy compatibility field. portfolios.cash_balance is the authoritative shared wallet.';
