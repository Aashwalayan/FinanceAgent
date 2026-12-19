import type { Db } from './db'

// Returns the first account's id, creating a default one if none exists yet.
export function ensureDefaultAccount(db: Db): number {
  const row = db.prepare('SELECT id FROM accounts ORDER BY id LIMIT 1').get() as
    { id: number } | undefined
  if (row) return row.id
  const res = db.prepare('INSERT INTO accounts (name) VALUES (?)').run('Primary account')
  return Number(res.lastInsertRowid)
}

export interface AccountInfo {
  id: number
  name: string
  bank: string | null
  last4: string | null // last 4 digits of the account number, when the statement shows it
  payments: number
  from: string | null
  to: string | null
}

// Accounts that have at least one payment, oldest first.
export function listAccounts(db: Db): AccountInfo[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.name, a.bank, a.last4, COUNT(t.id) AS n, MIN(t.txn_date) AS first, MAX(t.txn_date) AS last
       FROM accounts a JOIN transactions t ON t.account_id = a.id
       GROUP BY a.id ORDER BY a.id`
    )
    .all() as unknown as {
    id: number
    name: string
    bank: string | null
    last4: string | null
    n: number
    first: string | null
    last: string | null
  }[]
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    bank: r.bank,
    last4: r.last4,
    payments: r.n,
    from: r.first,
    to: r.last
  }))
}

function cleanName(name: unknown): string | null {
  if (typeof name !== 'string') return null
  const n = name.replace(/\s+/g, ' ').trim()
  return n.length >= 1 && n.length <= 60 ? n : null
}

// Returns the new account's id, or null if the name is not acceptable.
export function createAccount(db: Db, name: unknown): number | null {
  const n = cleanName(name)
  if (n === null) return null
  return Number(db.prepare('INSERT INTO accounts (name) VALUES (?)').run(n).lastInsertRowid)
}

export function renameAccount(db: Db, id: number, name: unknown): boolean {
  const n = cleanName(name)
  if (n === null) return false
  return Number(db.prepare('UPDATE accounts SET name = ? WHERE id = ?').run(n, id).changes) > 0
}
