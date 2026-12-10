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

-- A reservation and its budget increment are one SQLite transaction.
CREATE TRIGGER IF NOT EXISTS athena_reserve_before_insert
BEFORE INSERT ON athena_ai_reservations
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM athena_monthly_budget WHERE month_key = NEW.month_key
    ) THEN RAISE(ABORT, 'monthly budget row missing')
  END;
  SELECT CASE
    WHEN (
      SELECT spent_cents + reserved_cents + NEW.reserved_cents > limit_cents
      FROM athena_monthly_budget WHERE month_key = NEW.month_key
    ) THEN RAISE(ABORT, 'monthly budget limit reached')
  END;
END;

CREATE TRIGGER IF NOT EXISTS athena_reserve_after_insert
AFTER INSERT ON athena_ai_reservations
BEGIN
  UPDATE athena_monthly_budget
  SET reserved_cents = reserved_cents + NEW.reserved_cents,
      updated_at = CURRENT_TIMESTAMP
  WHERE month_key = NEW.month_key;
END;

-- Settlement and ledger adjustment are also one SQLite transaction.
CREATE TRIGGER IF NOT EXISTS athena_settle_before_update
BEFORE UPDATE OF status ON athena_ai_reservations
WHEN OLD.status = 'reserved' AND NEW.status = 'settled'
BEGIN
  SELECT CASE
    WHEN NEW.actual_cents IS NULL OR NEW.actual_cents > OLD.reserved_cents
      THEN RAISE(ABORT, 'actual cost exceeds reservation')
  END;
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM athena_monthly_budget
      WHERE month_key = OLD.month_key
        AND reserved_cents >= OLD.reserved_cents
        AND spent_cents + NEW.actual_cents <= limit_cents
    ) THEN RAISE(ABORT, 'budget settlement precondition failed')
  END;
END;

CREATE TRIGGER IF NOT EXISTS athena_settle_after_update
AFTER UPDATE OF status ON athena_ai_reservations
WHEN OLD.status = 'reserved' AND NEW.status = 'settled'
BEGIN
  UPDATE athena_monthly_budget
  SET reserved_cents = reserved_cents - OLD.reserved_cents,
      spent_cents = spent_cents + NEW.actual_cents,
      updated_at = CURRENT_TIMESTAMP
  WHERE month_key = OLD.month_key;
END;
