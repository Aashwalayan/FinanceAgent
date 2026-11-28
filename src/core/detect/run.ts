import { parseNarration } from '../counterparty'
import type { Db } from '../db'
import { detectAnomalies } from './rules'
import type { TxnRecord } from './types'

interface Row {
  id: number
  txn_date: string
  description: string
  amount_paise: number
  direction: 'debit' | 'credit'
  counterparty_id: number | null
  counterparty_name: string | null
}

// Runs the rules over all transactions and saves new alerts.
// Safe to run repeatedly: an alert that already exists is never duplicated,
// and alerts the owner already marked expected/suspicious are left alone.
export function runDetection(db: Db): number {
  const rows = db
    .prepare(
      `SELECT t.id, t.txn_date, t.description, t.amount_paise, t.direction,
              t.counterparty_id, c.display_name AS counterparty_name
       FROM transactions t
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
       ORDER BY t.txn_date, t.id`
    )
    .all() as unknown as Row[]

  const txns: TxnRecord[] = rows.map((r) => ({
    id: r.id,
    date: r.txn_date,
    description: r.description,
    amountPaise: r.amount_paise,
    direction: r.direction,
    counterpartyId: r.counterparty_id,
    counterpartyName: r.counterparty_name,
    identifier: parseNarration(r.description).vpa
  }))

  const drafts = detectAnomalies(txns)
  const exists = db.prepare('SELECT 1 AS x FROM alerts WHERE transaction_id = ? AND rule = ?')
  const insert = db.prepare(
    'INSERT INTO alerts (transaction_id, rule, severity, reason, evidence_json) VALUES (?, ?, ?, ?, ?)'
  )

  let created = 0
  db.exec('BEGIN')
  try {
    for (const d of drafts) {
      if (exists.get(d.transactionId, d.rule)) continue
      insert.run(d.transactionId, d.rule, d.severity, d.reason, JSON.stringify(d.evidence))
      created++
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return created
}
