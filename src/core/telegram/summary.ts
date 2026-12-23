import type { Db } from '../db'
import { formatPaise } from '../money'

const DAY = 86400000
const ms = (iso: string): number => Date.parse(`${iso}T00:00:00Z`)
const addDays = (iso: string, n: number): string =>
  new Date(ms(iso) + n * DAY).toISOString().slice(0, 10)

export function mondayOnOrBefore(iso: string): string {
  const dow = new Date(ms(iso)).getUTCDay() // 0 = Sunday
  return addDays(iso, -((dow + 6) % 7))
}

function nice(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}
function niceYear(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

// The summary sent on a Monday covers the seven days before it. Figures come straight from the
// saved payments; nothing here is estimated.
export function buildWeeklySummary(db: Db, monday: string): string {
  const from = addDays(monday, -7)
  const to = addDays(monday, -1)
  const head = `Your week, ${nice(from)} to ${nice(to)}`

  const last = (
    db.prepare('SELECT MAX(txn_date) AS d FROM transactions').get() as { d: string | null }
  ).d
  if (last === null) {
    return `${head}\n\nNo statements have been added yet. Add one in the app to get started.`
  }

  const t = db
    .prepare(
      `SELECT COUNT(*) AS n,
              COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_paise END), 0) AS money_in,
              COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_paise END), 0) AS money_out
       FROM transactions WHERE txn_date BETWEEN ? AND ?`
    )
    .get(from, to) as { n: number; money_in: number; money_out: number }
  const alerts = (
    db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE status = 'open'").get() as { n: number }
  ).n
  const stale =
    last < to
      ? `\n\nYour latest statement ends on ${niceYear(last)}, so recent payments may be missing. Add a newer statement in the app.`
      : ''
  const open = alerts > 0 ? `\nAlerts to check: ${alerts}` : ''

  if (t.n === 0) {
    return `${head}\n\nNo payments were recorded this week.${open}${stale}`
  }

  const balances = db
    .prepare(
      `SELECT t.balance_paise AS b FROM transactions t
       WHERE t.balance_paise IS NOT NULL AND t.id = (
         SELECT t2.id FROM transactions t2
         WHERE t2.account_id = t.account_id AND t2.balance_paise IS NOT NULL
         ORDER BY t2.txn_date DESC, t2.id DESC LIMIT 1)`
    )
    .all() as unknown as { b: number }[]
  const balance = balances.length ? balances.reduce((s, r) => s + r.b, 0) : null

  const big = db
    .prepare(
      `SELECT t.amount_paise AS amt, t.txn_date AS d, c.display_name AS payee
       FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id
       WHERE t.direction = 'debit' AND t.txn_date BETWEEN ? AND ?
       ORDER BY t.amount_paise DESC, t.id DESC LIMIT 1`
    )
    .get(from, to) as { amt: number; d: string; payee: string | null } | undefined

  const left = t.money_in - t.money_out
  const lines = [
    head,
    '',
    `Money in: ${formatPaise(t.money_in)}`,
    `Money out: ${formatPaise(t.money_out)}`,
    `${left >= 0 ? 'Left over' : 'Short by'}: ${formatPaise(Math.abs(left))}`
  ]
  if (balance !== null) lines.push(`Balance after the last payment: ${formatPaise(balance)}`)
  if (big) {
    lines.push(
      `Biggest payment out: ${formatPaise(big.amt)} on ${nice(big.d)}${big.payee ? ` to ${big.payee}` : ' (payee not shown)'}`
    )
  }
  return lines.join('\n') + open + stale
}
