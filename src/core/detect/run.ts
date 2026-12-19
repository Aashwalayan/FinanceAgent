import { profileForBank } from '../banks'
import { parseNarration } from '../counterparty'
import type { Db } from '../db'
import { AMOUNT_RULES, TRUSTED_ROOM, loadQuietRules, matchesQuietRule, scopeOf } from '../quiet'
import { detectAnomalies } from './rules'
import type { TxnRecord } from './types'
import { detectOptionsFor, getAlertSettings } from '../settings'

interface Row {
  id: number
  account_id: number
  txn_date: string
  description: string
  amount_paise: number
  direction: 'debit' | 'credit'
  counterparty_id: number | null
  counterparty_name: string | null
  counterparty_trusted: number | null
  bank: string | null
}

export interface DetectionOutcome {
  created: number // new alerts saved
  quieted: number // alerts held back because of an earlier Expected decision or a trusted payee
}

// Runs the rules over all transactions and saves new alerts.
// Safe to run repeatedly: an alert that already exists is never duplicated, and alerts the
// owner already marked expected or suspicious are left exactly as they are. Alerts still
// open get their wording refreshed if the rules have improved.
//
// An amount alert is held back (never saved) when the owner has already approved a similar
// payment (a quiet rule), or when the payee is trusted and the payment is no more than
// TRUSTED_ROOM times the biggest earlier payment to them. `quieted` only counts payments with
// an id above sinceTxnId, so an import can report what it held back, not the whole history.
export function runDetectionDetailed(db: Db, sinceTxnId = 0): DetectionOutcome {
  const rows = db
    .prepare(
      `SELECT t.id, t.account_id, t.txn_date, t.description, t.amount_paise, t.direction,
              t.counterparty_id, c.display_name AS counterparty_name,
              c.trusted AS counterparty_trusted, a.bank AS bank
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
       ORDER BY t.txn_date, t.id`
    )
    .all() as unknown as Row[]

  const txns: TxnRecord[] = rows.map((r) => {
    const mode = profileForBank(r.bank).parseNarration(r.description, r.direction).mode
    return {
      id: r.id,
      date: r.txn_date,
      description: r.description,
      amountPaise: r.amount_paise,
      direction: r.direction,
      counterpartyId: r.counterparty_id,
      counterpartyName: r.counterparty_name,
      identifier: parseNarration(r.description).vpa,
      channel: mode === 'atm' || mode === 'cash' ? 'cash' : null
    }
  })

  // For trusted payees: the biggest payment made to them before each payment (rows are in order)
  const trusted = new Set(
    rows.filter((r) => r.counterparty_trusted === 1).map((r) => r.counterparty_id)
  )

  const biggestBefore = new Map<number, number>() // transaction id -> biggest earlier debit
  const running = new Map<string, number>() // account + payee -> biggest debit so far
  const accountOf = new Map(rows.map((r) => [r.id, r.account_id]))
  for (const t of txns) {
    if (t.counterpartyId === null) continue
    const key = `${accountOf.get(t.id)}:${t.counterpartyId}`
    const soFar = running.get(key)
    if (soFar !== undefined) biggestBefore.set(t.id, soFar)
    if (t.direction === 'debit') running.set(key, Math.max(soFar ?? 0, t.amountPaise))
  }

  const rules = loadQuietRules(db)
  const byId = new Map(txns.map((t) => [t.id, t]))
  const isQuiet = (transactionId: number, rule: string): boolean => {
    if (!AMOUNT_RULES.includes(rule)) return false
    const t = byId.get(transactionId)
    if (!t) return false
    if (
      matchesQuietRule(
        rules,
        scopeOf(t.counterpartyId, t.channel === 'cash'),
        t.counterpartyId,
        t.amountPaise
      )
    ) {
      return true
    }
    if (t.counterpartyId !== null && trusted.has(t.counterpartyId)) {
      const before = biggestBefore.get(t.id)
      return before !== undefined && t.amountPaise <= before * TRUSTED_ROOM
    }
    return false
  }

  // Each account is judged on its own history, so a quiet savings account and a busy current
  // account don't skew each other's "usual payment".
  const perAccount = new Map<number, TxnRecord[]>()
  for (const t of txns) {
    const id = accountOf.get(t.id)!
    perAccount.set(id, [...(perAccount.get(id) ?? []), t])
  }
  const options = detectOptionsFor(getAlertSettings(db))
  const drafts = [...perAccount.values()].flatMap((group) => detectAnomalies(group, options))

  const find = db.prepare(
    'SELECT id, status, reason FROM alerts WHERE transaction_id = ? AND rule = ?'
  )
  const refresh = db.prepare(
    'UPDATE alerts SET reason = ?, severity = ?, evidence_json = ? WHERE id = ?'
  )
  const insert = db.prepare(
    'INSERT INTO alerts (transaction_id, rule, severity, reason, evidence_json) VALUES (?, ?, ?, ?, ?)'
  )

  let created = 0
  let quieted = 0
  db.exec('BEGIN')
  try {
    for (const d of drafts) {
      const existing = find.get(d.transactionId, d.rule) as
        { id: number; status: string; reason: string } | undefined
      if (existing) {
        if (existing.status === 'open' && existing.reason !== d.reason) {
          refresh.run(d.reason, d.severity, JSON.stringify(d.evidence), existing.id)
        }
        continue
      }
      if (isQuiet(d.transactionId, d.rule)) {
        if (d.transactionId > sinceTxnId) quieted++
        continue
      }
      insert.run(d.transactionId, d.rule, d.severity, d.reason, JSON.stringify(d.evidence))
      created++
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { created, quieted }
}

export function runDetection(db: Db): number {
  return runDetectionDetailed(db).created
}
