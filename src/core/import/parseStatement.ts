import { detectHeader } from './header'
import { parseAmountCell, parseDate, parseDirection } from './parsers'
import {
  StatementFormatError,
  type Cell,
  type ColumnMap,
  type Direction,
  type NormalizedTxn,
  type ParseResult,
  type Row
} from './types'

// Rows like totals, opening balance and footers are skipped quietly.
const SKIP_TEXT = /total|summary|closing|opening|statement|brought forward|carried forward|b\/f/i

export interface MappingOverride {
  headerRowIndex: number
  map: ColumnMap
}

function clean(cell: Cell): string {
  if (cell === null || cell === undefined) return ''
  return String(cell).replace(/\s+/g, ' ').trim()
}

function buildPreamble(rows: Row[], headerRowIndex: number): string {
  const parts: string[] = []
  for (let i = 0; i < headerRowIndex; i++) {
    for (const c of rows[i] ?? []) {
      if (c !== null && c !== undefined && String(c).trim() !== '') parts.push(String(c).trim())
    }
  }
  return parts.join(' ')
}

function extractAmount(
  row: Row,
  map: ColumnMap
): { paise: number; direction: Direction } | 'both' | null {
  if (map.debit !== null && map.credit !== null) {
    const debit = Math.abs(parseAmountCell(row[map.debit])?.paise ?? 0)
    const credit = Math.abs(parseAmountCell(row[map.credit])?.paise ?? 0)
    if (debit > 0 && credit > 0) return 'both'
    if (debit > 0) return { paise: debit, direction: 'debit' }
    if (credit > 0) return { paise: credit, direction: 'credit' }
    return null
  }

  if (map.amount === null) return null
  const a = parseAmountCell(row[map.amount])
  if (!a || a.paise === 0) return null

  const fromType = map.type !== null ? parseDirection(row[map.type]) : null
  const direction = fromType ?? a.indicator ?? (a.paise < 0 ? 'debit' : 'credit')
  return { paise: Math.abs(a.paise), direction }
}

function readBalance(row: Row, map: ColumnMap): number | null {
  if (map.balance === null) return null
  const b = parseAmountCell(row[map.balance])
  if (!b) return null
  return b.indicator === 'debit' ? -Math.abs(b.paise) : b.paise
}

// Parses everything below the header row using the given column mapping.
// Used by auto-detection and by a mapping the user picked manually.
export function parseWithMap(rows: Row[], headerRowIndex: number, map: ColumnMap): ParseResult {
  const transactions: NormalizedTxn[] = []
  const warnings: string[] = []

  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i]
    if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue

    const date = parseDate(row[map.date])
    const description = clean(row[map.description])
    const amount = extractAmount(row, map)
    const rowText = row.map((c) => (c === null || c === undefined ? '' : String(c))).join(' ')

    if (!date) {
      if (amount && !SKIP_TEXT.test(rowText)) {
        warnings.push(`Row ${i + 1}: has an amount but no valid date, skipped`)
      }
      continue
    }
    if (amount === 'both') {
      warnings.push(`Row ${i + 1}: both debit and credit are filled, skipped`)
      continue
    }
    if (!amount) {
      if (!SKIP_TEXT.test(rowText)) warnings.push(`Row ${i + 1}: has a date but no amount, skipped`)
      continue
    }

    transactions.push({
      date,
      description,
      amountPaise: amount.paise,
      direction: amount.direction,
      balancePaise: readBalance(row, map),
      rowIndex: i
    })
  }

  if (transactions.length === 0) {
    throw new StatementFormatError('Found the header row but no transactions below it.')
  }

  return { transactions, warnings, headerRowIndex, preamble: buildPreamble(rows, headerRowIndex) }
}

export function parseStatementRows(rows: Row[], override?: MappingOverride): ParseResult {
  if (override) return parseWithMap(rows, override.headerRowIndex, override.map)

  const header = detectHeader(rows)
  if (!header) {
    throw new StatementFormatError(
      'Could not find the transaction table. Expected columns like Date, Narration, Debit/Withdrawal and Credit/Deposit.'
    )
  }
  return parseWithMap(rows, header.rowIndex, header.map)
}
