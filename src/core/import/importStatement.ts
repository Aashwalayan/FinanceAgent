import { accountLast4 } from '../accountMatch'
import { detectBank } from '../banks'
import { resolveCounterpartyParsed } from '../counterparty'
import type { Db } from '../db'
import { assignDedupeHashes, orderAndCheck } from './integrity'
import { parseStatementRows, type MappingOverride } from './parseStatement'
import type { Row } from './types'

export interface ImportSummary {
  importId: number
  bank: string // id of the bank profile used ('generic' if the bank wasn't recognised)
  total: number
  imported: number
  duplicates: number
  reversedOrder: boolean
  warnings: string[]
}

export function importStatement(
  db: Db,
  accountId: number,
  fileName: string,
  rows: Row[],
  override?: MappingOverride
): ImportSummary {
  const parsed = parseStatementRows(rows, override)
  const profile = detectBank(parsed.preamble)
  const { ordered, report } = orderAndCheck(parsed.transactions)
  const hashes = assignDedupeHashes(ordered)

  const warnings = [...parsed.warnings]
  for (const idx of report.mismatches) {
    warnings.push(
      `Row ${ordered[idx].rowIndex + 1}: running balance doesn't match, a row may be missing or misread`
    )
  }

  db.exec('BEGIN')
  try {
    const imp = db
      .prepare('INSERT INTO imports (account_id, file_name, rows_total) VALUES (?, ?, ?)')
      .run(accountId, fileName, ordered.length)
    const importId = Number(imp.lastInsertRowid)

    if (profile.id !== 'generic') {
      db.prepare('UPDATE accounts SET bank = COALESCE(bank, ?) WHERE id = ?').run(
        profile.label,
        accountId
      )
    }

    const last4 = accountLast4(parsed.preamble)
    if (last4) {
      db.prepare('UPDATE accounts SET last4 = COALESCE(last4, ?) WHERE id = ?').run(
        last4,
        accountId
      )
    }

    const insert = db.prepare(
      `INSERT OR IGNORE INTO transactions
        (account_id, import_id, txn_date, description, amount_paise, direction, balance_paise, counterparty_id, dedupe_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    let imported = 0
    ordered.forEach((t, i) => {
      const narration = profile.parseNarration(t.description, t.direction)
      const counterpartyId = resolveCounterpartyParsed(db, narration, t.date)
      const r = insert.run(
        accountId,
        importId,
        t.date,
        t.description,
        t.amountPaise,
        t.direction,
        t.balancePaise,
        counterpartyId,
        hashes[i]
      )
      imported += Number(r.changes)
    })

    const duplicates = ordered.length - imported
    db.prepare('UPDATE imports SET rows_imported = ?, rows_duplicate = ? WHERE id = ?').run(
      imported,
      duplicates,
      importId
    )
    db.exec('COMMIT')

    return {
      importId,
      bank: profile.id,
      total: ordered.length,
      imported,
      duplicates,
      reversedOrder: report.reversed,
      warnings
    }
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
