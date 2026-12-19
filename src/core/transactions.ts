import type { Db } from './db'
import { parseRupeesToPaise } from './money'

export type Direction = 'all' | 'debit' | 'credit'

export interface TxnFilter {
  query: string // matches the bank's text, the payee name, or an exact amount
  direction: Direction
  from: string | null // YYYY-MM-DD, inclusive
  to: string | null // YYYY-MM-DD, inclusive
  unnamedOnly: boolean // only payments with no payee
  accountId: number | null // only this account
  limit: number
  offset: number
}

export interface TxnItem {
  id: number
  date: string
  description: string
  amountPaise: number
  direction: 'debit' | 'credit'
  balancePaise: number | null
  payeeId: number | null
  payee: string | null
  openAlerts: number
}

export interface TxnPage {
  items: TxnItem[]
  total: number // payments matching the filter
  inPaise: number // money in across all matches, not just this page
  outPaise: number
}

// The screens send plain values over the bridge, so make a safe filter out of whatever arrives.
export function parseTxnFilter(value: unknown): TxnFilter {
  const o = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const date = (x: unknown): string | null =>
    typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null
  const int = (x: unknown, fallback: number, min: number, max: number): number =>
    Number.isInteger(x) ? Math.min(max, Math.max(min, x as number)) : fallback
  return {
    query: typeof o.query === 'string' ? o.query.trim().slice(0, 80) : '',
    direction: o.direction === 'debit' || o.direction === 'credit' ? o.direction : 'all',
    from: date(o.from),
    to: date(o.to),
    unnamedOnly: o.unnamedOnly === true,
    accountId: Number.isInteger(o.accountId) ? (o.accountId as number) : null,
    limit: int(o.limit, 50, 1, 200),
    offset: int(o.offset, 0, 0, 1_000_000_000)
  }
}

function whereFor(f: TxnFilter): { sql: string; params: (string | number)[] } {
  const parts: string[] = []
  const params: (string | number)[] = []
  if (f.query) {
    const like = '%' + f.query.replace(/[\\%_]/g, '\\$&') + '%'
    let sql = "(t.description LIKE ? ESCAPE '\\' OR c.display_name LIKE ? ESCAPE '\\'"
    params.push(like, like)
    if (/^[\d,]+(\.\d{1,2})?$/.test(f.query)) {
      try {
        const paise = parseRupeesToPaise(f.query)
        sql += ' OR t.amount_paise = ?'
        params.push(paise)
      } catch {
        // not a usable amount: text search only
      }
    }
    parts.push(sql + ')')
  }
  if (f.direction !== 'all') {
    parts.push('t.direction = ?')
    params.push(f.direction)
  }
  if (f.from) {
    parts.push('t.txn_date >= ?')
    params.push(f.from)
  }
  if (f.to) {
    parts.push('t.txn_date <= ?')
    params.push(f.to)
  }
  if (f.unnamedOnly) parts.push('t.counterparty_id IS NULL')

  if (f.accountId !== null) {
    parts.push('t.account_id = ?')
    params.push(f.accountId)
  }

  return { sql: parts.length ? 'WHERE ' + parts.join(' AND ') : '', params }
}

const FROM = `FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id`

function select(db: Db, f: TxnFilter, paged: boolean): TxnItem[] {
  const w = whereFor(f)
  const rows = db
    .prepare(
      `SELECT t.id, t.txn_date, t.description, t.amount_paise, t.direction, t.balance_paise,
              t.counterparty_id, c.display_name AS payee,
              (SELECT COUNT(*) FROM alerts a WHERE a.transaction_id = t.id AND a.status = 'open') AS open_alerts
       ${FROM} ${w.sql}
       ORDER BY t.txn_date DESC, t.id DESC${paged ? ' LIMIT ? OFFSET ?' : ''}`
    )
    .all(...w.params, ...(paged ? [f.limit, f.offset] : [])) as unknown as {
    id: number
    txn_date: string
    description: string
    amount_paise: number
    direction: 'debit' | 'credit'
    balance_paise: number | null
    counterparty_id: number | null
    payee: string | null
    open_alerts: number
  }[]
  return rows.map((r) => ({
    id: r.id,
    date: r.txn_date,
    description: r.description,
    amountPaise: r.amount_paise,
    direction: r.direction,
    balancePaise: r.balance_paise,
    payeeId: r.counterparty_id,
    payee: r.payee,
    openAlerts: r.open_alerts
  }))
}

// Newest first.
export function listTransactions(db: Db, f: TxnFilter): TxnPage {
  const w = whereFor(f)
  const t = db
    .prepare(
      `SELECT COUNT(*) AS n,
              COALESCE(SUM(CASE WHEN t.direction = 'credit' THEN t.amount_paise END), 0) AS money_in,
              COALESCE(SUM(CASE WHEN t.direction = 'debit' THEN t.amount_paise END), 0) AS money_out
       ${FROM} ${w.sql}`
    )
    .get(...w.params) as unknown as { n: number; money_in: number; money_out: number }
  return { items: select(db, f, true), total: t.n, inPaise: t.money_in, outPaise: t.money_out }
}

// Put an unnamed (or wrongly named) payment under a payee: an existing one, or a new one by name.
// Returns false for a missing payment or payee, or a name that isn't acceptable.
export function assignPayee(db: Db, transactionId: number, target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false
  const t = target as { payeeId?: unknown; newName?: unknown }
  const txn = db.prepare('SELECT txn_date FROM transactions WHERE id = ?').get(transactionId) as
    { txn_date: string } | undefined
  if (!txn) return false

  db.exec('BEGIN')
  try {
    let payeeId: number
    if (typeof t.newName === 'string') {
      const name = t.newName.replace(/\s+/g, ' ').trim()
      if (name.length < 1 || name.length > 80) {
        db.exec('ROLLBACK')
        return false
      }
      const res = db
        .prepare(
          'INSERT INTO counterparties (display_name, renamed, first_seen, last_seen) VALUES (?, 1, ?, ?)'
        )
        .run(name, txn.txn_date, txn.txn_date)
      payeeId = Number(res.lastInsertRowid)
    } else if (Number.isInteger(t.payeeId)) {
      payeeId = t.payeeId as number
      if (!db.prepare('SELECT 1 AS x FROM counterparties WHERE id = ?').get(payeeId)) {
        db.exec('ROLLBACK')
        return false
      }
      db.prepare(
        `UPDATE counterparties
         SET first_seen = MIN(COALESCE(first_seen, ?), ?), last_seen = MAX(COALESCE(last_seen, ?), ?)
         WHERE id = ?`
      ).run(txn.txn_date, txn.txn_date, txn.txn_date, txn.txn_date, payeeId)
    } else {
      db.exec('ROLLBACK')
      return false
    }
    db.prepare('UPDATE transactions SET counterparty_id = ? WHERE id = ?').run(
      payeeId,
      transactionId
    )
    db.exec('COMMIT')
    return true
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

function rupeesText(paise: number): string {
  return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`
}

// Text starting with = + - or @ can run as a formula when the file is opened in Excel, so it is
// prefixed with an apostrophe.
function cell(text: string): string {
  const v = /^[=+\-@\t\r]/.test(text) ? "'" + text : text
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

// Every payment matching the filter (the page limits are ignored), as CSV Excel opens correctly.
export function exportCsv(db: Db, f: TxnFilter): string {
  const lines = [['Date', 'Description', 'Payee', 'Money out', 'Money in', 'Balance'].join(',')]
  for (const t of select(db, f, false)) {
    lines.push(
      [
        t.date,
        cell(t.description),
        cell(t.payee ?? ''),
        t.direction === 'debit' ? rupeesText(t.amountPaise) : '',
        t.direction === 'credit' ? rupeesText(t.amountPaise) : '',
        t.balancePaise === null ? '' : rupeesText(t.balancePaise)
      ].join(',')
    )
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
