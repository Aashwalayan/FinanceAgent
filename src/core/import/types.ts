export type Cell = string | number | boolean | null | undefined
export type Row = Cell[]

export type Direction = 'debit' | 'credit'

export interface NormalizedTxn {
  date: string // YYYY-MM-DD
  description: string
  amountPaise: number // always >= 0
  direction: Direction
  balancePaise: number | null
  rowIndex: number // 0-based row in the source sheet
}

export interface ColumnMap {
  date: number
  description: number
  debit: number | null
  credit: number | null
  amount: number | null
  type: number | null
  balance: number | null
}

export interface ParseResult {
  transactions: NormalizedTxn[]
  warnings: string[]
  headerRowIndex: number
  preamble: string // all text above the table (bank name, branch, account details)
}

export class StatementFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StatementFormatError'
  }
}
