CREATE TABLE paper_portfolio (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  virtual_balance DECIMAL DEFAULT 150000,
  leverage DECIMAL DEFAULT 3.0,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE paper_positions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID REFERENCES paper_portfolio(id),
  symbol VARCHAR(20) NOT NULL,
  position_type VARCHAR(5) CHECK (position_type IN ('LONG','SHORT')),
  quantity INTEGER NOT NULL,
  avg_entry_price DECIMAL NOT NULL,
  current_price DECIMAL,
  margin_blocked DECIMAL NOT NULL,
  unrealised_pnl DECIMAL DEFAULT 0,
  trade_date DATE DEFAULT CURRENT_DATE,
  status VARCHAR(10) DEFAULT 'OPEN',
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE paper_trades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID REFERENCES paper_portfolio(id),
  symbol VARCHAR(20) NOT NULL,
  trade_type VARCHAR(5) CHECK (trade_type IN ('BUY','SELL','SHORT','COVER')),
  quantity INTEGER NOT NULL,
  price DECIMAL NOT NULL,
  brokerage DECIMAL DEFAULT 20,
  realised_pnl DECIMAL DEFAULT 0,
  trade_date DATE DEFAULT CURRENT_DATE,
  auto_squared_off BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);
