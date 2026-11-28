import type { Db } from './db'

// Returns the first account's id, creating a default one if none exists yet.
export function ensureDefaultAccount(db: Db): number {
  const row = db.prepare('SELECT id FROM accounts ORDER BY id LIMIT 1').get() as
    { id: number } | undefined
  if (row) return row.id
  const res = db.prepare('INSERT INTO accounts (name) VALUES (?)').run('Primary account')
  return Number(res.lastInsertRowid)
}
