import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { ensureDefaultAccount } from '../accounts'
import { openDb, type Db } from '../db'
import { importStatement } from './importStatement'
import { readSheetRows } from './readFile'

// Made-up statement that copies the layout of a real Central Bank of India export.
const FIXTURE = join(process.cwd(), 'fixtures', 'cbi_fake_statement.xlsx')

function count(db: Db, sql: string): number {
  return (db.prepare(sql).get() as { n: number }).n
}

describe('Central Bank of India statement', () => {
  it('imports every row, recognises the bank and is safe to import twice', () => {
    const db = openDb(':memory:')
    const account = ensureDefaultAccount(db)
    const rows = readSheetRows(FIXTURE)

    const first = importStatement(db, account, 'cbi_fake_statement.xlsx', rows)
    expect(first).toMatchObject({
      bank: 'cbi',
      total: 60,
      imported: 60,
      duplicates: 0,
      reversedOrder: false,
      warnings: []
    })
    expect(
      count(db, "SELECT COUNT(*) AS n FROM accounts WHERE bank = 'Central Bank of India'")
    ).toBe(1)

    const again = importStatement(db, account, 'cbi_fake_statement.xlsx', rows)
    expect(again).toMatchObject({ imported: 0, duplicates: 60 })
    expect(count(db, 'SELECT COUNT(*) AS n FROM transactions')).toBe(60)
  })

  it('names the senders of credits but not the payees of UPI debits', () => {
    const db = openDb(':memory:')
    importStatement(db, ensureDefaultAccount(db), 'cbi_fake_statement.xlsx', readSheetRows(FIXTURE))

    // This bank prints the account holder's own name on UPI debits, so the payee is unknown
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM transactions WHERE direction = 'debit' AND counterparty_id IS NULL"
      )
    ).toBe(46)
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM transactions WHERE direction = 'credit' AND counterparty_id IS NOT NULL"
      )
    ).toBe(11)
  })

  it('merges names that the bank cut off at different lengths', () => {
    const db = openDb(':memory:')
    importStatement(db, ensureDefaultAccount(db), 'cbi_fake_statement.xlsx', readSheetRows(FIXTURE))
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM transactions t
         JOIN counterparties c ON c.id = t.counterparty_id
         WHERE c.display_name LIKE 'SURESH KUMAR SHARMA%' AND t.direction = 'credit'`
      )
      .get() as { n: number }
    expect(row.n).toBe(3)
    expect(
      count(
        db,
        "SELECT COUNT(*) AS n FROM counterparties WHERE display_name LIKE 'SURESH KUMAR SHARMA%'"
      )
    ).toBe(1)
  })
})
