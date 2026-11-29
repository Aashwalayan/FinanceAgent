import type { Cell, ColumnMap, Row } from './types'

function norm(cell: Cell): string {
  if (cell === null || cell === undefined) return ''
  return String(cell).toLowerCase().replace(/\s+/g, ' ').trim()
}

const PATTERNS = {
  type: [/^(dr ?\/ ?cr|cr ?\/ ?dr|type|debit ?\/ ?credit|txn type|transaction type)$/],
  date: [
    /^(txn|transaction|tran)\.? ?(date|dt)\.?$/,
    /^date$/,
    /^(post(ing)?|value) ?(date|dt)\.?$/
  ],
  description: [/narration|description|particulars|remarks|details/],
  debit: [/\b(debit|withdrawal|withdrawals|dr)\b/],
  credit: [/\b(credit|deposit|deposits|cr)\b/],
  amount: [/^(transaction )?amount( ?\(.*\))?$/],
  balance: [/balance|^bal\.?$/]
}

// Statements start with account details before the real header row.
// Scan the first rows for one that looks like a transaction table header.
export function detectHeader(
  rows: Row[],
  maxScan = 60
): { rowIndex: number; map: ColumnMap } | null {
  const limit = Math.min(rows.length, maxScan)

  for (let i = 0; i < limit; i++) {
    const headers = (rows[i] ?? []).map(norm)
    if (headers.filter((h) => h !== '').length < 3) continue

    const claimed = new Set<number>()
    const find = (patterns: RegExp[]): number => {
      for (const p of patterns) {
        for (let c = 0; c < headers.length; c++) {
          if (!claimed.has(c) && p.test(headers[c])) {
            claimed.add(c)
            return c
          }
        }
      }
      return -1
    }

    // Order matters: claim the Dr/Cr indicator column first so it
    // isn't mistaken for a debit or credit amount column.
    const type = find(PATTERNS.type)
    const date = find(PATTERNS.date)
    const description = find(PATTERNS.description)
    const debit = find(PATTERNS.debit)
    const credit = find(PATTERNS.credit)
    const amount = find(PATTERNS.amount)
    const balance = find(PATTERNS.balance)

    const split = debit >= 0 && credit >= 0
    if (date >= 0 && description >= 0 && (split || amount >= 0)) {
      const orNull = (n: number): number | null => (n >= 0 ? n : null)
      return {
        rowIndex: i,
        map: {
          date,
          description,
          debit: split ? debit : null,
          credit: split ? credit : null,
          amount: split ? null : amount,
          type: split ? null : orNull(type),
          balance: orNull(balance)
        }
      }
    }
  }
  return null
}
