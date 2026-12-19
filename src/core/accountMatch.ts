import { ensureDefaultAccount } from './accounts'
import { detectBank } from './banks'
import type { Db } from './db'
import { assignDedupeHashes, orderAndCheck } from './import/integrity'
import { parseStatementRows, type MappingOverride } from './import/parseStatement'
import type { NormalizedTxn, Row } from './import/types'
import { formatPaise } from './money'

// Last 4 digits of the account number printed above the table, e.g. "Account Number: 1234567890"
// or "Account Number XXXXXX7890". Only the last 4 are ever kept.
export function accountLast4(headerText: string): string | null {
  const m =
    /(?:account|a\/c|acct)\s*(?:number|no\.?)\s*[:-]?\s*([0-9xX*]{4,24}(?:[ -][0-9xX*]{4}\b){0,5})/i.exec(
      headerText
    )
  const tail = m ? m[1].replace(/[ -]/g, '').slice(-4) : ''
  return /^\d{4}$/.test(tail) ? tail : null
}

// What a statement file says about itself, worked out without saving anything.
export interface StatementCheck {
  bank: string // bank profile id
  bankLabel: string
  last4: string | null
  from: string
  to: string
  openingPaise: number | null // balance before the first payment
  closingPaise: number | null // balance after the last payment
  hashes: string[]
  dates: string[]
}

const signed = (t: NormalizedTxn): number =>
  t.direction === 'credit' ? t.amountPaise : -t.amountPaise

export function inspectStatement(rows: Row[], override?: MappingOverride): StatementCheck {
  const parsed = parseStatementRows(rows, override)
  const profile = detectBank(parsed.preamble)
  const { ordered } = orderAndCheck(parsed.transactions)
  const dates = ordered.map((t) => t.date)
  const first = ordered[0]
  const last = ordered[ordered.length - 1]
  return {
    bank: profile.id,
    bankLabel: profile.label,
    last4: accountLast4(parsed.preamble),
    from: dates.reduce((a, b) => (b < a ? b : a)),
    to: dates.reduce((a, b) => (b > a ? b : a)),
    openingPaise: first.balancePaise === null ? null : first.balancePaise - signed(first),
    closingPaise: last.balancePaise,
    hashes: assignDedupeHashes(ordered),
    dates
  }
}

export type Verdict = 'same' | 'different' | 'unsure'

export interface AccountVerdict {
  id: number
  name: string
  bank: string | null
  last4: string | null
  payments: number
  from: string | null
  to: string | null
  verdict: Verdict
  reasons: string[] // plain-language evidence, shown to the owner
}

export type MatchOutcome =
  | { kind: 'use'; accountId: number }
  | { kind: 'choose'; options: AccountVerdict[]; suggest: 'new' | number | null }

interface Stats {
  id: number
  name: string
  bank: string | null
  last4: string | null
  n: number
  first: string | null
  last: string | null
}

function judge(db: Db, a: Stats, c: StatementCheck): AccountVerdict {
  const same: string[] = []
  const differ: string[] = []
  const note: string[] = []

  if (a.last4 && c.last4) {
    if (a.last4 === c.last4)
      same.push(`The account number ends in ${c.last4}, the same as this account.`)
    else
      differ.push(
        `This account ends in ${a.last4}, but the statement is for an account ending in ${c.last4}.`
      )
  }
  if (a.bank && c.bank !== 'generic' && a.bank !== c.bankLabel) {
    differ.push(`This account is with ${a.bank}, the statement is from ${c.bankLabel}.`)
  }

  // Payments already saved for this account: the same statement, or an overlapping one
  const have = new Set(
    (
      db
        .prepare(
          'SELECT dedupe_hash FROM transactions WHERE account_id = ? AND txn_date BETWEEN ? AND ?'
        )
        .all(a.id, c.from, c.to) as unknown as { dedupe_hash: string }[]
    ).map((r) => r.dedupe_hash)
  )
  const matches = new Set(c.hashes.filter((h) => have.has(h))).size
  const inRange = c.dates.filter(
    (d) => a.first !== null && a.last !== null && d >= a.first && d <= a.last
  ).length
  if (matches > 0) {
    same.push(
      `${matches} ${matches === 1 ? 'payment' : 'payments'} in this statement ${matches === 1 ? 'is' : 'are'} already in this account.`
    )
  } else if (inRange >= 3) {
    differ.push(
      'The statement covers dates this account already has, but none of its payments match.'
    )
  }

  // Does it carry on exactly where this account's payments end (or end where they begin)?
  const lastBal = db
    .prepare(
      'SELECT balance_paise AS b FROM transactions WHERE account_id = ? AND balance_paise IS NOT NULL ORDER BY txn_date DESC, id DESC LIMIT 1'
    )
    .get(a.id) as { b: number } | undefined
  const firstRow = db
    .prepare(
      `SELECT balance_paise AS b, amount_paise AS amt, direction FROM transactions
       WHERE account_id = ? AND balance_paise IS NOT NULL ORDER BY txn_date, id LIMIT 1`
    )
    .get(a.id) as { b: number; amt: number; direction: 'debit' | 'credit' } | undefined
  if (a.last && c.from > a.last && c.openingPaise !== null && lastBal) {
    if (c.openingPaise === lastBal.b)
      same.push(
        `It starts exactly where this account's payments end (balance ${formatPaise(lastBal.b)}).`
      )
    else
      note.push(
        `It does not carry on from this account's last balance (${formatPaise(lastBal.b)}), though a statement in between may be missing.`
      )
  }
  if (a.first && c.to < a.first && c.closingPaise !== null && firstRow) {
    const opening = firstRow.b - (firstRow.direction === 'credit' ? firstRow.amt : -firstRow.amt)
    if (c.closingPaise === opening)
      same.push("It ends exactly where this account's payments begin.")
  }

  const verdict: Verdict = differ.length ? 'different' : same.length ? 'same' : 'unsure'
  // When the evidence disagrees, show both sides so the owner can weigh it
  const reasons = [...(verdict === 'different' ? [...differ, ...same] : same), ...note]
  if (reasons.length === 0)
    reasons.push('Nothing in the statement links it to this account, or rules it out.')
  return {
    id: a.id,
    name: a.name,
    bank: a.bank,
    last4: a.last4,
    payments: a.n,
    from: a.first,
    to: a.last,
    verdict,
    reasons
  }
}

// Decide whether a statement belongs to an account the app already has. With no payments saved
// yet it simply goes into the first account. When it cannot tell, the owner is asked.
export function matchAccount(db: Db, c: StatementCheck): MatchOutcome {
  const accounts = db
    .prepare(
      `SELECT a.id, a.name, a.bank, a.last4, COUNT(t.id) AS n, MIN(t.txn_date) AS first, MAX(t.txn_date) AS last
       FROM accounts a JOIN transactions t ON t.account_id = a.id GROUP BY a.id ORDER BY a.id`
    )
    .all() as unknown as Stats[]
  if (accounts.length === 0) return { kind: 'use', accountId: ensureDefaultAccount(db) }

  const options = accounts.map((a) => judge(db, a, c))
  const sames = options.filter((o) => o.verdict === 'same')
  if (sames.length === 1) return { kind: 'use', accountId: sames[0].id }
  if (sames.length > 1) return { kind: 'choose', options, suggest: sames[0].id }
  if (options.every((o) => o.verdict === 'different'))
    return { kind: 'choose', options, suggest: 'new' }
  const unsure = options.filter((o) => o.verdict === 'unsure')
  return { kind: 'choose', options, suggest: unsure.length === 1 ? unsure[0].id : null }
}
