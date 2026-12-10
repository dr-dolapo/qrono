-- Commission for the sales team, January to December 2027 (PRD §12.3, Commission).

-- What kind of payment it was (an upgrade is paid at the split of the month it falls in),
-- Flutterwave's fee (commission is on the amount after fees and VAT) and refunds.
ALTER TABLE payments ADD COLUMN kind TEXT CHECK (kind IN ('new', 'renewal', 'upgrade'));
ALTER TABLE payments ADD COLUMN fee_kobo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN refunded_at TEXT;
ALTER TABLE payments ADD COLUMN refunded_by TEXT REFERENCES sales_users(id);

-- Enterprise commission is set deal by deal, in basis points (10% = 1000). NULL: no commission.
ALTER TABLE enterprise_accounts ADD COLUMN commission_agent_bp INTEGER;
ALTER TABLE enterprise_accounts ADD COLUMN commission_city_lead_bp INTEGER;
ALTER TABLE enterprise_accounts ADD COLUMN commission_head_bp INTEGER;

-- One person's commission on one payment. Someone holding two shares of a payment (a City Lead
-- who made the sale) has two lines. A refund adds negative 'clawback' lines in the month it's recorded.
CREATE TABLE commission_lines (
  id              TEXT PRIMARY KEY,
  payment_id      TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  sales_user_id   TEXT NOT NULL REFERENCES sales_users(id),
  share           TEXT NOT NULL CHECK (share IN ('agent', 'city_lead', 'head_of_sales')),
  kind            TEXT NOT NULL DEFAULT 'earned' CHECK (kind IN ('earned', 'clawback')),
  basis           TEXT NOT NULL CHECK (basis IN ('month_1', 'month_2', 'month_3_plus', 'annual', 'enterprise')),
  net_kobo        INTEGER NOT NULL,
  rate_bp         INTEGER NOT NULL,
  amount_kobo     INTEGER NOT NULL,
  month           TEXT NOT NULL,          -- statement month, YYYY-MM, Lagos time
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- Each share of a payment is earned once and clawed back at most once.
CREATE UNIQUE INDEX idx_commission_once ON commission_lines(payment_id, share, kind);
CREATE INDEX idx_commission_person ON commission_lines(sales_user_id, month);
CREATE INDEX idx_commission_month ON commission_lines(month);

-- A person's month marked as paid by the Head of Sales (the money itself is paid outside Qrono).
CREATE TABLE commission_payouts (
  month           TEXT NOT NULL,
  sales_user_id   TEXT NOT NULL REFERENCES sales_users(id),
  amount_kobo     INTEGER NOT NULL,
  marked_by       TEXT NOT NULL REFERENCES sales_users(id),
  marked_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (month, sales_user_id)
);
