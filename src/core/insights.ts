import type { Db } from './db'
import { validateInsight, type ExplainFacts, type FactRule, type Insight } from './insightFacts'
import { activeSubscriptionKey, getLicenseStatus } from './license'

// AI explanations for flagged payments, for subscribers who have opted in. The rules decide what
// is unusual; this only asks for the explanation in plain words. What is sent is a handful of
// numbers (see buildFacts), never names, bank text or account details.

const RULES: string[] = [
  'unusual_amount',
  'new_payee_large',
  'duplicate_payment',
  'possible_duplicate',
  'changed_identifier',
  'large_payment'
]

export function aiConsent(db: Db): boolean {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ai.consent'").get() as
    { value: string } | undefined
  return row?.value === '1'
}

export function setAiConsent(db: Db, on: boolean): void {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('ai.consent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(on ? '1' : '0')
}

const rupees = (paise: unknown): number | null =>
  typeof paise === 'number' && Number.isFinite(paise) ? Math.round(paise / 100) : null

// The only things that ever leave the PC for an explanation. Built from the alert's own numbers.
export function buildFacts(db: Db, alertId: number): ExplainFacts | null {
  const row = db
    .prepare(
      `SELECT a.rule, a.severity, a.evidence_json, t.amount_paise, t.txn_date,
              t.counterparty_id, c.type AS kind
       FROM alerts a
       JOIN transactions t ON t.id = a.transaction_id
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
       WHERE a.id = ?`
    )
    .get(alertId) as
    | {
        rule: string
        severity: ExplainFacts['severity']
        evidence_json: string
        amount_paise: number
        txn_date: string
        counterparty_id: number | null
        kind: string | null
      }
    | undefined
  if (!row || !RULES.includes(row.rule)) return null

  let e: Record<string, unknown> = {}
  try {
    e = JSON.parse(row.evidence_json) as Record<string, unknown>
  } catch {
    // old or odd evidence: send what we can
  }
  const typicalPaise =
    typeof e.medianPaise === 'number'
      ? e.medianPaise
      : typeof e.overallMedianPaise === 'number'
        ? e.overallMedianPaise
        : null
  const ratio =
    typeof e.ratio === 'number' ? e.ratio : typicalPaise ? row.amount_paise / typicalPaise : null
  let days: number | null = null
  if (typeof e.previousDate === 'string') {
    days = Math.round(
      (Date.parse(`${row.txn_date}T00:00:00Z`) - Date.parse(`${e.previousDate}T00:00:00Z`)) /
        86400000
    )
    if (!(days >= 0)) days = null
  }
  const kinds = ['supplier', 'customer', 'employee', 'utility', 'other']
  return {
    rule: row.rule as FactRule,
    severity: row.severity,
    amountRupees: Math.round(row.amount_paise / 100),
    typicalRupees: rupees(typicalPaise),
    ratio: ratio === null ? null : Math.round(ratio * 10) / 10,
    earlierPayments: typeof e.earlierPayments === 'number' ? e.earlierPayments : null,
    daysSincePrevious: days,
    payeeKind: (kinds.includes(row.kind ?? '') ? row.kind : 'unknown') as ExplainFacts['payeeKind'],
    payeeNamed: row.counterparty_id !== null,
    isCash: e.cash === true
  }
}

export type InsightResult =
  | { status: 'ok'; insight: Insight; cached: boolean }
  | { status: 'consent' } // the owner has not agreed yet
  | { status: 'not_subscribed' }
  | { status: 'limit'; resetsOn: string | null } // this month's allowance is used up
  | { status: 'unavailable' } // service not set up, not reachable, or it gave a bad answer

interface Deps {
  url: string
  fetchImpl?: typeof fetch
  license?: { today?: string; publicKey?: string }
}

function cached(db: Db, alertId: number): Insight | null {
  const r = db
    .prepare('SELECT summary, checks_json FROM alert_insights WHERE alert_id = ?')
    .get(alertId) as { summary: string; checks_json: string } | undefined
  if (!r) return null
  try {
    const checks = JSON.parse(r.checks_json) as unknown
    return {
      summary: r.summary,
      checks: Array.isArray(checks) ? checks.filter((c): c is string => typeof c === 'string') : []
    }
  } catch {
    return { summary: r.summary, checks: [] }
  }
}

// Ask for an explanation, or return the one already kept (asking again costs nothing).
// A failed attempt leaves nothing behind, so the alert keeps its ordinary rule-based wording.
export async function requestInsight(db: Db, alertId: number, deps: Deps): Promise<InsightResult> {
  const have = cached(db, alertId)
  if (have) return { status: 'ok', insight: have, cached: true }

  const status = getLicenseStatus(db, deps.license)
  const key = status.ai ? activeSubscriptionKey(db, deps.license) : null
  if (key === null) return { status: 'not_subscribed' }
  if (!aiConsent(db)) return { status: 'consent' }
  if (!deps.url) return { status: 'unavailable' }
  const facts = buildFacts(db, alertId)
  if (facts === null) return { status: 'unavailable' }

  try {
    const res = await (deps.fetchImpl ?? fetch)(deps.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, facts }),
      signal: AbortSignal.timeout(30_000)
    })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (res.status === 401 || res.status === 403) return { status: 'not_subscribed' }
    if (res.status === 429) {
      return { status: 'limit', resetsOn: typeof body.resetsOn === 'string' ? body.resetsOn : null }
    }
    if (!res.ok) return { status: 'unavailable' }
    // Checked again here, so a faulty or tampered service cannot show invented figures
    const insight = validateInsight(body, facts)
    if (insight === null) return { status: 'unavailable' }
    db.prepare(
      'INSERT OR REPLACE INTO alert_insights (alert_id, summary, checks_json) VALUES (?, ?, ?)'
    ).run(alertId, insight.summary, JSON.stringify(insight.checks))
    return { status: 'ok', insight, cached: false }
  } catch {
    return { status: 'unavailable' }
  }
}
