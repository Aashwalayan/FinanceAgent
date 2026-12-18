import type { Db } from './db'

// Alerts about "this amount is large". Marking one Expected quiets later ones like it.
// Duplicate-payment and changed-account alerts are never quieted.
export const AMOUNT_RULES = ['unusual_amount', 'new_payee_large', 'large_payment']

// payee: a named payee. cash: ATM and cash. unnamed: payments the statement doesn't name.
export type QuietScope = 'payee' | 'cash' | 'unnamed'

// How far above the approved payment a later one can go and still stay quiet.
const ROOM: Record<QuietScope, number> = { payee: 1.25, cash: 1.1, unnamed: 1.1 }

// A trusted payee: payments up to this multiple of the biggest earlier payment stay quiet.
export const TRUSTED_ROOM = 2

export interface QuietRule {
  scope: QuietScope
  counterpartyId: number | null
  limitPaise: number
}

export function limitFor(scope: QuietScope, approvedPaise: number): number {
  return Math.floor(approvedPaise * ROOM[scope])
}

// Called when an alert is marked Expected.
export function learnFromAlert(db: Db, alertId: number): void {
  const row = db
    .prepare(
      `SELECT a.rule, a.evidence_json, t.amount_paise, t.counterparty_id
       FROM alerts a JOIN transactions t ON t.id = a.transaction_id
       WHERE a.id = ?`
    )
    .get(alertId) as
    | { rule: string; evidence_json: string; amount_paise: number; counterparty_id: number | null }
    | undefined
  if (!row || !AMOUNT_RULES.includes(row.rule)) return

  let cash = false
  try {
    cash = JSON.parse(row.evidence_json).cash === true
  } catch {
    // old or odd evidence: treat as not cash
  }
  const scope: QuietScope = row.counterparty_id !== null ? 'payee' : cash ? 'cash' : 'unnamed'
  db.prepare(
    `INSERT OR REPLACE INTO quiet_rules (source_alert_id, scope, counterparty_id, max_amount_paise)
     VALUES (?, ?, ?, ?)`
  ).run(alertId, scope, row.counterparty_id, row.amount_paise)
}

// Called when a decision is changed or undone.
export function forgetAlert(db: Db, alertId: number): void {
  db.prepare('DELETE FROM quiet_rules WHERE source_alert_id = ?').run(alertId)
}

export function loadQuietRules(db: Db): QuietRule[] {
  const rows = db
    .prepare('SELECT scope, counterparty_id, max_amount_paise FROM quiet_rules')
    .all() as unknown as {
    scope: QuietScope
    counterparty_id: number | null
    max_amount_paise: number
  }[]
  return rows.map((r) => ({
    scope: r.scope,
    counterpartyId: r.counterparty_id,
    limitPaise: limitFor(r.scope, r.max_amount_paise)
  }))
}

export function scopeOf(counterpartyId: number | null, cash: boolean): QuietScope {
  return counterpartyId !== null ? 'payee' : cash ? 'cash' : 'unnamed'
}

export function matchesQuietRule(
  rules: QuietRule[],
  scope: QuietScope,
  counterpartyId: number | null,
  amountPaise: number
): boolean {
  return rules.some(
    (r) =>
      r.scope === scope &&
      (scope !== 'payee' || r.counterpartyId === counterpartyId) &&
      amountPaise <= r.limitPaise
  )
}
