import { createHash } from 'node:crypto'
import type { NormalizedTxn } from './types'

export interface BalanceReport {
  reversed: boolean
  checked: number
  mismatches: number[] // indexes into the ordered list
}

function scan(txns: NormalizedTxn[]): { checked: number; matches: number; bad: number[] } {
  let checked = 0
  let matches = 0
  const bad: number[] = []
  for (let i = 1; i < txns.length; i++) {
    const prev = txns[i - 1].balancePaise
    const cur = txns[i]
    if (prev === null || cur.balancePaise === null) continue
    checked++
    const expected = prev + (cur.direction === 'credit' ? cur.amountPaise : -cur.amountPaise)
    if (expected === cur.balancePaise) matches++
    else bad.push(i)
  }
  return { checked, matches, bad }
}

// Some banks list newest first. Use the running balance to work out
// the order, and report rows where the balance doesn't add up.
export function orderAndCheck(txns: NormalizedTxn[]): {
  ordered: NormalizedTxn[]
  report: BalanceReport
} {
  const fwd = scan(txns)
  const reversedList = [...txns].reverse()
  const rev = scan(reversedList)

  let reversed: boolean
  if (fwd.checked === 0 && rev.checked === 0) {
    // No balance column: fall back to the dates
    reversed = txns.length > 1 && txns[0].date > txns[txns.length - 1].date
  } else {
    reversed = rev.matches > fwd.matches
  }

  const ordered = reversed ? reversedList : txns
  const s = reversed ? rev : fwd
  return { ordered, report: { reversed, checked: s.checked, mismatches: s.bad } }
}

// A stable hash per row so re-importing an overlapping statement doesn't
// create duplicates. The occurrence counter keeps genuinely identical
// rows (same day, amount and text) from collapsing into one.
export function assignDedupeHashes(txns: NormalizedTxn[]): string[] {
  const seen = new Map<string, number>()
  return txns.map((t) => {
    const key = [
      t.date,
      t.amountPaise,
      t.direction,
      t.description.toLowerCase(),
      t.balancePaise ?? ''
    ].join('|')
    const n = seen.get(key) ?? 0
    seen.set(key, n + 1)
    return createHash('sha256').update(`${key}|${n}`).digest('hex')
  })
}
