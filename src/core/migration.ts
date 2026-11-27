// Each entry is one migration. Never edit an old one; append a new one.
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    bank TEXT,
    last4 TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE counterparties (
    id INTEGER PRIMARY KEY,
    display_name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'unknown',
    owner_label TEXT,
    trusted INTEGER NOT NULL DEFAULT 0,
    first_seen TEXT,
    last_seen TEXT
  );

  CREATE TABLE counterparty_identifiers (
    id INTEGER PRIMARY KEY,
    counterparty_id INTEGER NOT NULL REFERENCES counterparties(id),
    kind TEXT NOT NULL,
    value TEXT NOT NULL,
    first_seen TEXT,
    UNIQUE (kind, value)
  );

  CREATE TABLE imports (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    file_name TEXT NOT NULL,
    rows_total INTEGER NOT NULL DEFAULT 0,
    rows_imported INTEGER NOT NULL DEFAULT 0,
    rows_duplicate INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE transactions (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    import_id INTEGER REFERENCES imports(id),
    txn_date TEXT NOT NULL,
    description TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0),
    direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
    balance_paise INTEGER,
    counterparty_id INTEGER REFERENCES counterparties(id),
    category_id INTEGER REFERENCES categories(id),
    dedupe_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (account_id, dedupe_hash)
  );

  CREATE INDEX idx_txn_date ON transactions (txn_date);
  CREATE INDEX idx_txn_counterparty ON transactions (counterparty_id);

  CREATE TABLE alerts (
    id INTEGER PRIMARY KEY,
    transaction_id INTEGER NOT NULL REFERENCES transactions(id),
    rule TEXT NOT NULL,
    severity TEXT NOT NULL,
    reason TEXT NOT NULL,
    evidence_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open'
      CHECK (status IN ('open', 'expected', 'suspicious')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `
]