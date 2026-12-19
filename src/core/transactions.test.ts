import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { openDb, type Db } from './db'
import { listPayees } from './payees'
import { seedDemoData } from './seed'
import { importFile } from './service'
import {
  assignPayee,
  exportCsv,
  listTransactions,
  parseTxnFilter,
  type TxnFilter
} from './transactions'

const FIXTURE = join(process.cwd(), 'fixtures', 'cbi_fake_statement.xlsx')
const f = (o: unknown = {}): TxnFilter => parseTxnFilter(o)

function fake(): Db {
  const db = openDb(':memory:')
  importFile(db, FIXTURE)
  return db
}

describe('transactions', () => {
  it('lists newest first with totals for everything that matches', () => {
    const p = listTransactions(fake(), f({ limit: 10 }))
    expect(p.total).toBe(60)
    expect(p.items).toHaveLength(10)
    const dates = p.items.map((t) => t.date)
    expect(dates).toEqual([...dates].sort().reverse())
    expect(p.inPaise).toBe(2525858)
  })

  it('pages through results', () => {
    const db = fake()
    const a = listTransactions(db, f({ limit: 25, offset: 0 }))
    const b = listTransactions(db, f({ limit: 25, offset: 50 }))
    expect(b.items).toHaveLength(10)
    expect(new Set([...a.items, ...b.items].map((t) => t.id)).size).toBe(35)
  })

  it('filters by direction, dates, unnamed and search text', () => {
    const db = fake()
    expect(listTransactions(db, f({ direction: 'credit' })).total).toBe(13)
    expect(listTransactions(db, f({ direction: 'debit', unnamedOnly: true })).total).toBe(46)
    const oct = listTransactions(db, f({ from: '2026-10-01', to: '2026-10-31' }))
    expect(oct.items.every((t) => t.date.startsWith('2026-10'))).toBe(true)
    expect(
      listTransactions(db, f({ query: 'atm' })).items.every((t) => /atm/i.test(t.description))
    ).toBe(true)
    expect(
      listTransactions(db, f({ query: '5,000' })).items.some((t) => t.amountPaise === 500000)
    ).toBe(true)
    expect(listTransactions(db, f({ query: '%' })).total).toBe(0)
  })

  it('ignores junk filter values instead of failing', () => {
    expect(parseTxnFilter({ direction: 'x', from: 'tomorrow', limit: 'many', offset: -5 })).toEqual(
      {
        query: '',
        direction: 'all',
        from: null,
        to: null,
        unnamedOnly: false,
        accountId: null,
        limit: 50,
        offset: 0
      }
    )
    expect(parseTxnFilter(null).limit).toBe(50)
  })

  it('names an unnamed payment, under an existing or a new payee', () => {
    const db = fake()
    const unnamed = listTransactions(
      db,
      f({ direction: 'debit', unnamedOnly: true, limit: 2 })
    ).items
    expect(assignPayee(db, unnamed[0].id, { newName: '  Corner   shop ' })).toBe(true)
    const shop = listPayees(db, 'corner shop')[0]
    expect(shop.name).toBe('Corner shop')
    expect(assignPayee(db, unnamed[1].id, { payeeId: shop.id })).toBe(true)
    expect(listPayees(db, 'corner shop')[0].paidCount).toBe(2)
    expect(listTransactions(db, f({ unnamedOnly: true, direction: 'debit' })).total).toBe(44)
  })

  it('refuses bad targets and changes nothing', () => {
    const db = fake()
    const id = listTransactions(db, f({ limit: 1 })).items[0].id
    expect(assignPayee(db, id, { newName: '   ' })).toBe(false)
    expect(assignPayee(db, id, { payeeId: 99999 })).toBe(false)
    expect(assignPayee(db, id, {})).toBe(false)
    expect(assignPayee(db, 99999, { newName: 'X' })).toBe(false)
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM counterparties WHERE display_name = 'X'").get()
    ).toEqual({ n: 0 })
  })

  it('exports every match as CSV and defuses formulas', () => {
    const db = openDb(':memory:')
    seedDemoData(db)
    db.prepare('UPDATE transactions SET description = \'=HYPERLINK("x"),a\' WHERE id = 1').run()
    const csv = exportCsv(db, f({ limit: 1 }))
    const lines = csv.split('\r\n').slice(0, -1)
    expect(lines[0]).toBe('\uFEFFDate,Description,Payee,Money out,Money in,Balance')
    expect(lines).toHaveLength(1 + listTransactions(db, f()).total) // page limit ignored
    expect(csv).toContain(`"'=HYPERLINK(""x""),a"`)
    expect(csv).toMatch(/,\d+\.\d{2}\r\n/)
  })
})
