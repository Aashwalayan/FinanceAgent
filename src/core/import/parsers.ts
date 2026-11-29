import { parseRupeesToPaise } from '../money'
import type { Cell, Direction } from './types'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function build(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d))
  const ok = dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
  return ok ? `${y}-${pad(m)}-${pad(d)}` : null
}

// Returns YYYY-MM-DD or null. Never uses new Date(string), because it
// guesses between day/month and month/day formats.
export function parseDate(cell: Cell): string | null {
  if (typeof cell === 'number') {
    // Excel serial date (days since 1899-12-30)
    if (cell < 20000 || cell > 80000) return null
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(cell) * 86400000)
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  }
  if (typeof cell !== 'string') return null

  const s = cell.trim()
  let m: RegExpExecArray | null

  // 2026-11-25 or 2026/11/25
  m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s)
  if (m) return build(+m[1], +m[2], +m[3])

  // 25/11/2026, 25-11-26, 25.11.2026
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s)
  if (m) {
    let y = +m[3]
    if (m[3].length === 2) y += 2000
    return build(y, +m[2], +m[1])
  }

  // 25-Nov-2026, 25 Nov 26, 25 November 2026
  m = /^(\d{1,2})[-\s/]([A-Za-z]{3})[a-z]*[-\s/,]*(\d{2,4})/.exec(s)
  if (m) {
    const month = MONTHS.indexOf(m[2].toLowerCase()) + 1
    if (month === 0) return null
    let y = +m[3]
    if (m[3].length === 2) y += 2000
    return build(y, month, +m[1])
  }

  return null
}

export interface AmountCell {
  paise: number // may be negative
  indicator: Direction | null // from a trailing Dr/Cr
}

export function parseAmountCell(cell: Cell): AmountCell | null {
  if (cell === null || cell === undefined || typeof cell === 'boolean') return null
  if (typeof cell === 'number') {
    return Number.isFinite(cell) ? { paise: Math.round(cell * 100), indicator: null } : null
  }

  let s = cell.trim()
  if (s === '' || s === '-') return null

  let indicator: Direction | null = null
  const m = /\s*(dr|cr)\.?$/i.exec(s)
  if (m) {
    indicator = m[1].toLowerCase() === 'dr' ? 'debit' : 'credit'
    s = s.slice(0, m.index)
  }

  try {
    return { paise: parseRupeesToPaise(s), indicator }
  } catch {
    return null
  }
}

export function parseDirection(cell: Cell): Direction | null {
  if (cell === null || cell === undefined) return null
  const s = String(cell).trim().toLowerCase()
  if (/^(dr|d|debit)\b/.test(s)) return 'debit'
  if (/^(cr|c|credit)\b/.test(s)) return 'credit'
  return null
}
