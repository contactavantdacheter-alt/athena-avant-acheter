-- ATHENA monthly AI budget ledger (EUR cents).
-- Apply once to a new Cloudflare D1 database before binding it to the Worker.
CREATE TABLE IF NOT EXISTS athena_monthly_budget (
  month_key TEXT PRIMARY KEY,
  limit_cents INTEGER NOT NULL CHECK (limit_cents = 500),
  spent_cents INTEGER NOT NULL DEFAULT 0 CHECK (spent_cents >= 0),
  reserved_cents INTEGER NOT NULL DEFAULT 0 CHECK (reserved_cents >= 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS athena_ai_reservations (
  id TEXT PRIMARY KEY,
  month_key TEXT NOT NULL,
  reserved_cents INTEGER NOT NULL CHECK (reserved_cents > 0),
  actual_cents INTEGER CHECK (actual_cents IS NULL OR actual_cents >= 0),
  status TEXT NOT NULL CHECK (status IN ('reserved', 'settled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (month_key) REFERENCES athena_monthly_budget(month_key)
);

CREATE INDEX IF NOT EXISTS idx_athena_reservations_month
  ON athena_ai_reservations(month_key, status);
