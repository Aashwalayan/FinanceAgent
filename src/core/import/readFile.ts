import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import type { Row } from './types'

// Reads the first sheet of an .xlsx, .xls or .csv file as rows of cells.
// raw: true keeps text dates as text (so 25/11/2026 isn't guessed as a
// US-style date) and gives real Excel dates as serial numbers.
export function readSheetRows(path: string): Row[] {
  const wb = XLSX.read(readFileSync(path), { type: 'buffer', raw: true })
  const name = wb.SheetNames[0]
  if (!name) throw new Error('The file has no sheets')
  return XLSX.utils.sheet_to_json<Row>(wb.Sheets[name], {
    header: 1,
    raw: true,
    defval: null,
    blankrows: true
  })
}
