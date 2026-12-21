import type { Db } from './db'
import { forgetAlert, learnFromAlert, limitFor, type QuietScope } from './quiet'
import type { Insight } from './insightFacts'

export type AlertStatus = 'open' | 'expected' | 'suspicious'

export interface AlertItem {
  id: number
  rule: string
  severity: 'low' | 'medium' | 'high'
  reason: string
  status: AlertStatus
  createdAt: string
  date: string
  amountPaise: number
  direction: 'debit' | 'credit'
  description: string
  counterparty: string | null
  // Set on an alert marked Expected that now quiets later payments like it
  quiet: { scope: QuietScope; limitPaise: number } | null
  // An AI-written explanation, if the owner asked for one earlier
  insight: Insight | null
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

function parseInsight(summary: string, checksJson: string | null): Insight {
  let checks: string[] = []
  try {
    const v = JSON.parse(checksJson ?? '[]')
    if (Array.isArray(v)) checks = v.filter((c): c is string => typeof c === 'string')
  } catch {
    // keep the summary even if the list is unreadable
  }
  return { summary, checks }
}

// Most serious first, then newest payment first.
export function listAlerts(db: Db, status?: AlertStatus): AlertItem[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.rule, a.severity, a.reason, a.status, a.created_at,
              t.txn_date, t.amount_paise, t.direction, t.description,
              c.display_name AS counterparty, q.scope AS quiet_scope,
              q.max_amount_paise AS quiet_max,
              i.summary AS insight_summary, i.checks_json AS insight_checks
       FROM alerts a
       JOIN transactions t ON t.id = a.transaction_id
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
       LEFT JOIN quiet_rules q ON q.source_alert_id = a.id
       LEFT JOIN alert_insights i ON i.alert_id = a.id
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
    quiet_scope: QuietScope | null
    quiet_max: number | null
    insight_summary: string | null
    insight_checks: string | null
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
    counterparty: r.counterparty,
    quiet:
      r.quiet_scope !== null && r.quiet_max !== null
        ? { scope: r.quiet_scope, limitPaise: limitFor(r.quiet_scope, r.quiet_max) }
        : null,
    insight: r.insight_summary === null ? null : parseInsight(r.insight_summary, r.insight_checks)
  }))
}

export function alertCounts(db: Db): AlertCounts {
  const counts: AlertCounts = { open: 0, expected: 0, suspicious: 0 }
  const rows = db
    .prepare('SELECT status, COUNT(*) AS n FROM alerts GROUP BY status')
    .all() as unknown as {
    status: AlertStatus
    n: number
  }[]
  for (const r of rows) counts[r.status] = r.n
  return counts
}

// Returns false if there is no alert with that id. Marking an amount alert Expected also teaches
// the app to keep later, similar payments quiet; changing or undoing the decision forgets that.
export function setAlertStatus(db: Db, id: number, status: AlertStatus): boolean {
  db.exec('BEGIN')
  try {
    const res = db.prepare('UPDATE alerts SET status = ? WHERE id = ?').run(status, id)
    const found = Number(res.changes) > 0
    if (found) {
      forgetAlert(db, id)
      if (status === 'expected') learnFromAlert(db, id)
    }
    db.exec('COMMIT')
    return found
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
