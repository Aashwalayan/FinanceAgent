import type { Db } from './db'
import { normalizeName } from './counterparty'

export const PAYEE_TYPES = [
  'unknown',
  'supplier',
  'customer',
  'employee',
  'utility',
  'other'
] as const
export type PayeeType = (typeof PAYEE_TYPES)[number]

export function parsePayeeType(value: unknown): PayeeType | null {
  return typeof value === 'string' && (PAYEE_TYPES as readonly string[]).includes(value)
    ? (value as PayeeType)
    : null
}

export interface PayeeItem {
  id: number
  name: string
  type: PayeeType
  trusted: boolean
  firstSeen: string | null
  lastSeen: string | null
  paidCount: number
  paidPaise: number
  receivedCount: number
  receivedPaise: number
  openAlerts: number
  upiIds: string[] // UPI IDs this payee has been paid through, if the bank shows them
}

// Biggest dealings first. `query` filters by name.
export function listPayees(db: Db, query = ''): PayeeItem[] {
  const like = '%' + query.trim().replace(/[\\%_]/g, '\\$&') + '%'
  const rows = db
    .prepare(
      `SELECT c.id, c.display_name AS name, c.type, c.trusted, c.first_seen, c.last_seen,
              COALESCE(SUM(CASE WHEN t.direction = 'debit' THEN 1 END), 0) AS paid_n,
              COALESCE(SUM(CASE WHEN t.direction = 'debit' THEN t.amount_paise END), 0) AS paid,
              COALESCE(SUM(CASE WHEN t.direction = 'credit' THEN 1 END), 0) AS received_n,
              COALESCE(SUM(CASE WHEN t.direction = 'credit' THEN t.amount_paise END), 0) AS received,
              (SELECT COUNT(*) FROM alerts a JOIN transactions t2 ON t2.id = a.transaction_id
               WHERE t2.counterparty_id = c.id AND a.status = 'open') AS open_alerts
       FROM counterparties c
       LEFT JOIN transactions t ON t.counterparty_id = c.id
       WHERE c.display_name LIKE ? ESCAPE '\\'
       GROUP BY c.id
       ORDER BY paid + received DESC, c.display_name`
    )
    .all(like) as unknown as {
    id: number
    name: string
    type: string
    trusted: number
    first_seen: string | null
    last_seen: string | null
    paid_n: number
    paid: number
    received_n: number
    received: number
    open_alerts: number
  }[]

  const ids = new Map<number, string[]>()
  const idRows = db
    .prepare(
      "SELECT counterparty_id AS id, value FROM counterparty_identifiers WHERE kind = 'upi_vpa' ORDER BY rowid"
    )
    .all() as unknown as { id: number; value: string }[]
  for (const r of idRows) ids.set(r.id, [...(ids.get(r.id) ?? []), r.value])

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: parsePayeeType(r.type) ?? 'unknown',
    trusted: r.trusted === 1,
    firstSeen: r.first_seen,
    lastSeen: r.last_seen,
    paidCount: r.paid_n,
    paidPaise: r.paid,
    receivedCount: r.received_n,
    receivedPaise: r.received,
    openAlerts: r.open_alerts,
    upiIds: ids.get(r.id) ?? []
  }))
}

// Change a payee's name, kind or trusted flag. The screens send plain values, so they are
// checked here. Returns false if the payee doesn't exist or any value is not acceptable
// (and then nothing is changed).
export function updatePayee(db: Db, id: number, patch: unknown): boolean {
  if (typeof patch !== 'object' || patch === null) return false
  const p = patch as { name?: unknown; type?: unknown; trusted?: unknown }

  let name: string | undefined
  if (p.name !== undefined) {
    if (typeof p.name !== 'string') return false
    name = p.name.replace(/\s+/g, ' ').trim()
    if (name.length < 1 || name.length > 80) return false
  }
  let type: PayeeType | undefined
  if (p.type !== undefined) {
    const t = parsePayeeType(p.type)
    if (t === null) return false
    type = t
  }
  if (p.trusted !== undefined && typeof p.trusted !== 'boolean') return false

  if (!db.prepare('SELECT 1 AS x FROM counterparties WHERE id = ?').get(id)) return false

  db.exec('BEGIN')
  try {
    if (name !== undefined) {
      // renamed = 1 stops later statements from replacing the name the owner chose
      db.prepare('UPDATE counterparties SET display_name = ?, renamed = 1 WHERE id = ?').run(
        name,
        id
      )
      const key = normalizeName(name)
      if (key) {
        db.prepare(
          `INSERT OR IGNORE INTO counterparty_identifiers (counterparty_id, kind, value, first_seen)
           VALUES (?, 'name_variant', ?, date('now'))`
        ).run(id, key)
      }
    }
    if (type !== undefined)
      db.prepare('UPDATE counterparties SET type = ? WHERE id = ?').run(type, id)
    if (p.trusted !== undefined) {
      db.prepare('UPDATE counterparties SET trusted = ? WHERE id = ?').run(p.trusted ? 1 : 0, id)
    }
    db.exec('COMMIT')
    return true
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

// Two entries that are really the same payee: move everything from `fromId` onto `intoId`.
// The kept payee keeps its own name, kind and trusted flag. Cannot be undone.
export function mergePayees(db: Db, fromId: number, intoId: number): boolean {
  if (!Number.isInteger(fromId) || !Number.isInteger(intoId) || fromId === intoId) return false
  const get = db.prepare('SELECT type, first_seen, last_seen FROM counterparties WHERE id = ?')
  const from = get.get(fromId) as
    { type: string; first_seen: string | null; last_seen: string | null } | undefined
  const into = get.get(intoId) as { type: string } | undefined
  if (!from || !into) return false

  db.exec('BEGIN')
  try {
    db.prepare('UPDATE transactions SET counterparty_id = ? WHERE counterparty_id = ?').run(
      intoId,
      fromId
    )
    // (kind, value) is unique across all payees, so these rows cannot clash with the kept payee's
    db.prepare(
      'UPDATE counterparty_identifiers SET counterparty_id = ? WHERE counterparty_id = ?'
    ).run(intoId, fromId)
    db.prepare('UPDATE quiet_rules SET counterparty_id = ? WHERE counterparty_id = ?').run(
      intoId,
      fromId
    )
    db.prepare(
      `UPDATE counterparties
       SET first_seen = CASE WHEN first_seen IS NULL OR (? IS NOT NULL AND ? < first_seen) THEN ? ELSE first_seen END,
           last_seen = CASE WHEN last_seen IS NULL OR (? IS NOT NULL AND ? > last_seen) THEN ? ELSE last_seen END,
           type = CASE WHEN type = 'unknown' THEN ? ELSE type END
       WHERE id = ?`
    ).run(
      from.first_seen,
      from.first_seen,
      from.first_seen,
      from.last_seen,
      from.last_seen,
      from.last_seen,
      from.type,
      intoId
    )
    db.prepare('DELETE FROM counterparties WHERE id = ?').run(fromId)
    db.exec('COMMIT')
    return true
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
