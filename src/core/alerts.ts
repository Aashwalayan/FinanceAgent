import type { Db } from './db'

export type AlertStatus = 'open' | 'expected' | 'suspicious'

export interface AlertItem {
  id: number
  rule: string
  severity: 'low' | 'medium' | 'high'
  reason: string
  status: AlertStatus
  createdAt: string
  date: string // payment date, YYYY-MM-DD
  amountPaise: number
  direction: 'debit' | 'credit'
  description: string // the bank's own text for the payment
  counterparty: string | null
}

export interface AlertCounts {
  open: number
  expected: number
  suspicious: number
}

const STATUSES: string[] = ['open', 'expected', 'suspicious']

// The screens send plain values over the bridge, so check them before using them.
export function parseStatus(value: unknown): AlertStatus | null {
  return typeof value === 'string' && STATUSES.includes(value) ? (value as AlertStatus) : null
}

// Most serious first, then newest payment first.
export function listAlerts(db: Db, status?: AlertStatus): AlertItem[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.rule, a.severity, a.reason, a.status, a.created_at,
              t.txn_date, t.amount_paise, t.direction, t.description,
              c.display_name AS counterparty
       FROM alerts a
       JOIN transactions t ON t.id = a.transaction_id
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
       WHERE (? IS NULL OR a.status = ?)
       ORDER BY CASE a.severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, t.txn_date DESC, a.id DESC`
    )
    .all(status ?? null, status ?? null) as unknown as {
    id: number
    rule: string
    severity: AlertItem['severity']
    reason: string
    status: AlertStatus
    created_at: string
    txn_date: string
    amount_paise: number
    direction: 'debit' | 'credit'
    description: string
    counterparty: string | null
  }[]
  return rows.map((r) => ({
    id: r.id,
    rule: r.rule,
    severity: r.severity,
    reason: r.reason,
    status: r.status,
    createdAt: r.created_at,
    date: r.txn_date,
    amountPaise: r.amount_paise,
    direction: r.direction,
    description: r.description,
    counterparty: r.counterparty
  }))
}

export function alertCounts(db: Db): AlertCounts {
  const counts: AlertCounts = { open: 0, expected: 0, suspicious: 0 }
  const rows = db.prepare('SELECT status, COUNT(*) AS n FROM alerts GROUP BY status').all() as unknown as {
    status: AlertStatus
    n: number
  }[]
  for (const r of rows) counts[r.status] = r.n
  return counts
}

// Returns false if there is no alert with that id.
export function setAlertStatus(db: Db, id: number, status: AlertStatus): boolean {
  const res = db.prepare('UPDATE alerts SET status = ? WHERE id = ?').run(status, id)
  return Number(res.changes) > 0
}