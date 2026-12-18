import { basename } from 'node:path'
import { ensureDefaultAccount } from './accounts'
import { bankLabel } from './banks'
import type { Db } from './db'
import { runDetectionDetailed } from './detect/run'
import { importStatement } from './import/importStatement'
import { readSheetRows } from './import/readFile'

// What the screens need to know after a statement is added.
export interface StatementResult {
  fileName: string
  bank: string // bank profile id, 'generic' if the bank wasn't recognised
  bankLabel: string
  total: number // rows read from the file
  imported: number // new payments saved
  duplicates: number // rows already added earlier
  warnings: string[]
  alertsCreated: number // new alerts found after this import
  alertsQuieted: number // alerts held back because of earlier Expected decisions or trusted payees
}

export interface ImportRecord {
  id: number
  fileName: string
  importedAt: string // UTC, "YYYY-MM-DD HH:MM:SS"
  total: number
  imported: number
  duplicates: number
}

// What the "add a statement" button gets back.
export type ImportResponse =
  | { status: 'cancelled' } // the owner closed the file picker
  | { status: 'error'; message: string }
  | { status: 'done'; result: StatementResult }

// Read a statement file, save its payments, then look for unusual ones.
export function importFile(db: Db, path: string): StatementResult {
  const fileName = basename(path)
  const before = (
    db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM transactions').get() as { m: number }
  ).m
  const s = importStatement(db, ensureDefaultAccount(db), fileName, readSheetRows(path))
  const detected = runDetectionDetailed(db, before)
  return {
    fileName,
    bank: s.bank,
    bankLabel: bankLabel(s.bank),
    total: s.total,
    imported: s.imported,
    duplicates: s.duplicates,
    warnings: s.warnings,
    alertsCreated: detected.created,
    alertsQuieted: detected.quieted
  }
}

export function listImports(db: Db, limit = 20): ImportRecord[] {
  const rows = db
    .prepare(
      'SELECT id, file_name, rows_total, rows_imported, rows_duplicate, created_at FROM imports ORDER BY id DESC LIMIT ?'
    )
    .all(limit) as unknown as {
    id: number
    file_name: string
    rows_total: number
    rows_imported: number
    rows_duplicate: number
    created_at: string
  }[]
  return rows.map((r) => ({
    id: r.id,
    fileName: r.file_name,
    importedAt: r.created_at,
    total: r.rows_total,
    imported: r.rows_imported,
    duplicates: r.rows_duplicate
  }))
}
