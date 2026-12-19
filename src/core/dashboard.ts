import { alertCounts } from './alerts'
import { profileForBank } from './banks'
import type { Db } from './db'

export interface MonthRow {
  month: string // YYYY-MM
  incomePaise: number
  expensePaise: number
}

export interface BigPayment {
  id: number
  date: string // YYYY-MM-DD
  amountPaise: number
  who: string // payee or sender, or a plain description when the statement does not say
  named: boolean // true when who is a real payee or sender name from the statement
  description: string // the bank's own text for the payment
}

export interface DashboardData {
  hasData: boolean
  from: string | null // first payment date
  to: string | null // last payment date
  payments: number // how many payments are saved
  balancePaise: number | null // from the statement's running balance, null if it has none
  incomePaise: number
  expensePaise: number
  months: MonthRow[] // oldest first, with empty months filled in
  biggestOut: BigPayment[]
  biggestIn: BigPayment[]
  openAlerts: number
}

function monthsBetween(first: string, last: string): string[] {
  const out: string[] = []
  let [y, m] = first.split('-').map(Number)
  const [ly, lm] = last.split('-').map(Number)

  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)

    if (++m > 12) {
      m = 1
      y++
    }
  }

  return out
}

function who(
  name: string | null,
  bank: string | null,
  description: string,
  direction: 'debit' | 'credit'
): string {
  if (name) return name

  const mode = profileForBank(bank).parseNarration(description, direction).mode

  if (mode === 'atm') return 'ATM withdrawal'
  if (mode === 'cash') return 'Cash deposit'

  return direction === 'debit'
    ? 'Payee not shown on the statement'
    : 'Sender not shown on the statement'
}

function biggest(
  db: Db,
  direction: 'debit' | 'credit',
  limit: number,
  accountId: number | null
): BigPayment[] {
  const rows = db
    .prepare(
      `SELECT t.id, t.txn_date, t.amount_paise, t.description, c.display_name AS name, a.bank AS bank
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       LEFT JOIN counterparties c ON c.id = t.counterparty_id
       WHERE t.direction = ? AND (? IS NULL OR t.account_id = ?)
       ORDER BY t.amount_paise DESC, t.txn_date DESC, t.id DESC
       LIMIT ?`
    )
    .all(direction, accountId, accountId, limit) as unknown as {
    id: number
    txn_date: string
    amount_paise: number
    description: string
    name: string | null
    bank: string | null
  }[]

  return rows.map((r) => ({
    id: r.id,
    date: r.txn_date,
    amountPaise: r.amount_paise,
    who: who(r.name, r.bank, r.description, direction),
    named: Boolean(r.name),
    description: r.description
  }))
}

// accountId null means every account together.
export function getDashboard(db: Db, accountId: number | null = null): DashboardData {
  const only = accountId === null ? '' : 'WHERE account_id = ?'
  const args = accountId === null ? [] : [accountId]

  const openAlerts =
    accountId === null
      ? alertCounts(db).open
      : (
          db
            .prepare(
              `SELECT COUNT(*) AS n FROM alerts a JOIN transactions t ON t.id = a.transaction_id
               WHERE a.status = 'open' AND t.account_id = ?`
            )
            .get(accountId) as { n: number }
        ).n

  const totals = db
    .prepare(
      `SELECT COUNT(*) AS n, MIN(txn_date) AS first, MAX(txn_date) AS last,
              COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_paise END), 0) AS income,
              COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_paise END), 0) AS expense
       FROM transactions ${only}`
    )
    .get(...args) as unknown as {
    n: number
    first: string | null
    last: string | null
    income: number
    expense: number
  }

  if (totals.n === 0 || !totals.first || !totals.last) {
    return {
      hasData: false,
      from: null,
      to: null,
      payments: 0,
      balancePaise: null,
      incomePaise: 0,
      expensePaise: 0,
      months: [],
      biggestOut: [],
      biggestIn: [],
      openAlerts
    }
  }

  const byMonth = new Map<string, MonthRow>()

  const rows = db
    .prepare(
      `SELECT strftime('%Y-%m', txn_date) AS month,
              COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_paise END), 0) AS income,
              COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_paise END), 0) AS expense
       FROM transactions ${only} GROUP BY month`
    )
    .all(...args) as unknown as { month: string; income: number; expense: number }[]

  for (const r of rows) {
    byMonth.set(r.month, {
      month: r.month,
      incomePaise: r.income,
      expensePaise: r.expense
    })
  }

  const months = monthsBetween(totals.first.slice(0, 7), totals.last.slice(0, 7)).map(
    (m) => byMonth.get(m) ?? { month: m, incomePaise: 0, expensePaise: 0 }
  )

  // Balance: the latest running balance on each account, added together.
  const balances = db
    .prepare(
      `SELECT t.balance_paise AS b FROM transactions t
       WHERE t.balance_paise IS NOT NULL AND (? IS NULL OR t.account_id = ?) AND t.id = (
         SELECT t2.id FROM transactions t2
         WHERE t2.account_id = t.account_id AND t2.balance_paise IS NOT NULL
         ORDER BY t2.txn_date DESC, t2.id DESC LIMIT 1)`
    )
    .all(accountId, accountId) as unknown as { b: number }[]

  return {
    hasData: true,
    from: totals.first,
    to: totals.last,
    payments: totals.n,
    balancePaise: balances.length ? balances.reduce((s, r) => s + r.b, 0) : null,
    incomePaise: totals.income,
    expensePaise: totals.expense,
    months,
    biggestOut: biggest(db, 'debit', 5, accountId),
    biggestIn: biggest(db, 'credit', 5, accountId),
    openAlerts
  }
}
