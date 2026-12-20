import { basename } from 'node:path'
import {
  inspectStatement,
  matchAccount,
  type AccountVerdict,
  type StatementCheck
} from './accountMatch'
import { createAccount, ensureDefaultAccount } from './accounts'
import { bankLabel } from './banks'
import type { Db } from './db'
import { runDetectionDetailed } from './detect/run'
import { importStatement } from './import/importStatement'
import { readSheetRows } from './import/readFile'
import { importBlockedReason } from './license'

// What the screens need to know after a statement is added.
export interface StatementResult {
  fileName: string
  accountId: number
  accountName: string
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

// The statement may be for an account the app doesn't know yet: the owner is asked which one.
export interface AccountChoice {
  fileName: string
  bankLabel: string
  last4: string | null
  options: AccountVerdict[]
  suggest: 'new' | number | null // what to preselect
  suggestedName: string // a name for a new account
}

// What the "add a statement" button gets back.
export type ImportResponse =
  | { status: 'cancelled' } // the owner closed the file picker
  | { status: 'error'; message: string }
  | { status: 'done'; result: StatementResult }
  | { status: 'choose'; choice: AccountChoice }

// Read a statement file, save its payments, then look for unusual ones.
export function importFile(
  db: Db,
  path: string,
  accountId: number = ensureDefaultAccount(db)
): StatementResult {
  const fileName = basename(path)
  const before = (
    db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM transactions').get() as { m: number }
  ).m
  const s = importStatement(db, accountId, fileName, readSheetRows(path))
  const detected = runDetectionDetailed(db, before)
  const accountName = (
    db.prepare('SELECT name FROM accounts WHERE id = ?').get(accountId) as { name: string }
  ).name
  return {
    fileName,
    accountId,
    accountName,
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

function suggestedName(c: StatementCheck): string {
  const bank = c.bank === 'generic' ? 'New account' : c.bankLabel
  return c.last4 ? `${bank} ending ${c.last4}` : bank
}

// Read a statement and either add it to the account it clearly belongs to, or ask which account.
export function prepareImport(db: Db, path: string): ImportResponse {
  const blocked = importBlockedReason(db, false)
  if (blocked) return { status: 'error', message: blocked }
  const check = inspectStatement(readSheetRows(path))
  const m = matchAccount(db, check)
  if (m.kind === 'use') return { status: 'done', result: importFile(db, path, m.accountId) }
  return {
    status: 'choose',
    choice: {
      fileName: basename(path),
      bankLabel: check.bankLabel,
      last4: check.last4,
      options: m.options,
      suggest: m.suggest,
      suggestedName: suggestedName(check)
    }
  }
}

// The owner's answer: an existing account, or a new one by name. Returns null for a bad answer.
export function importForChoice(db: Db, path: string, target: unknown): StatementResult | null {
  if (typeof target !== 'object' || target === null) return null
  const t = target as { accountId?: unknown; newName?: unknown }
  let accountId: number | null = null
  if (Number.isInteger(t.accountId)) {
    const ok = db.prepare('SELECT 1 AS x FROM accounts WHERE id = ?').get(t.accountId as number)
    accountId = ok ? (t.accountId as number) : null
  } else if (typeof t.newName === 'string') {
    accountId = createAccount(db, t.newName)
  }
  return accountId === null ? null : importFile(db, path, accountId)
}
