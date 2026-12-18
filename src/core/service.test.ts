import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from './db'
import { importFile, listImports } from './service'

const FIXTURE = join(process.cwd(), 'fixtures', 'cbi_fake_statement.xlsx')

describe('importFile', () => {
  it('imports a statement, names the bank and reports new alerts', () => {
    const db = openDb(':memory:')
    const r = importFile(db, FIXTURE)
    expect(r).toMatchObject({
      fileName: 'cbi_fake_statement.xlsx',
      bank: 'cbi',
      bankLabel: 'Central Bank of India',
      total: 60,
      imported: 60,
      duplicates: 0,
      warnings: [],
      alertsCreated: 4,
      alertsQuieted: 0
    })
  })

  it('adding the same file again changes nothing and creates no new alerts', () => {
    const db = openDb(':memory:')
    importFile(db, FIXTURE)
    const again = importFile(db, FIXTURE)
    expect(again).toMatchObject({ imported: 0, duplicates: 60, alertsCreated: 0 })
  })

  it('lists past imports, newest first', () => {
    const db = openDb(':memory:')
    importFile(db, FIXTURE)
    importFile(db, FIXTURE)
    const list = listImports(db)
    expect(list).toHaveLength(2)
    expect(list[0].id).toBeGreaterThan(list[1].id)
    expect(list[1]).toMatchObject({
      fileName: 'cbi_fake_statement.xlsx',
      total: 60,
      imported: 60,
      duplicates: 0
    })
    expect(list[0]).toMatchObject({ imported: 0, duplicates: 60 })
  })

  it('refuses a file that is not a bank statement, with a clear message', () => {
    const db = openDb(':memory:')
    const dir = mkdtempSync(join(tmpdir(), 'stmt-'))
    const bad = join(dir, 'notes.csv')
    writeFileSync(bad, 'hello,world\n1,2\n')
    expect(() => importFile(db, bad)).toThrow(/transaction table/)
    expect(listImports(db)).toHaveLength(0)
  })
})
