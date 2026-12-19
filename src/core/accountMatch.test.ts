import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { accountLast4, inspectStatement, matchAccount } from './accountMatch'
import { createAccount, ensureDefaultAccount, listAccounts, renameAccount } from './accounts'
import { getDashboard } from './dashboard'
import { openDb, type Db } from './db'
import { importStatement } from './import/importStatement'
import type { Row } from './import/types'
import { importForChoice, importFile, prepareImport } from './service'

const FIXTURE = join(process.cwd(), 'fixtures', 'cbi_fake_statement.xlsx')
const HEAD: Row = ['Date', 'Narration', 'Debit', 'Credit', 'Balance']

// A small statement, optionally with an account number line above the table
function stmt(rows: Row[], number?: string): Row[] {
  return [...(number ? [[`Account Number: ${number}`] as Row] : []), HEAD, ...rows]
}

const OCT: Row[] = [
  ['01/10/26', 'PAY A', '100', '', '900'],
  ['02/10/26', 'PAY B', '100', '', '800'],
  ['03/10/26', 'PAY C', '', '50', '850']
]

function withOct(number?: string): Db {
  const db = openDb(':memory:')
  importStatement(db, ensureDefaultAccount(db), 'oct', stmt(OCT, number))
  return db
}

describe('account number', () => {
  it('reads the last 4 digits from plain and masked numbers', () => {
    expect(accountLast4('Branch Code: 9999 Account Number: 1234567890 Product')).toBe('7890')
    expect(accountLast4('Account Number XXXXXX1234 Account Type')).toBe('1234')
    expect(accountLast4('A/c No. 0012 3456 Branch')).toBe('3456')
    expect(accountLast4('Account Type SAVINGS')).toBeNull()
  })

  it('is saved on the account when a statement is imported', () => {
    const db = withOct('111122223333')
    expect(listAccounts(db)[0].last4).toBe('3333')
  })
})

describe('which account does a statement belong to', () => {
  it('goes into the first account when nothing is saved yet', () => {
    const db = openDb(':memory:')
    const m = matchAccount(db, inspectStatement(stmt(OCT)))
    expect(m).toEqual({ kind: 'use', accountId: 1 })
  })

  it('same account number: it is the same account', () => {
    const db = withOct('111122223333')
    const next: Row[] = [['20/12/26', 'PAY D', '10', '', '123']]
    expect(matchAccount(db, inspectStatement(stmt(next, 'XXXXXXXX3333')))).toEqual({
      kind: 'use',
      accountId: 1
    })
  })

  it('different account number: asks, and suggests a new account', () => {
    const db = withOct('111122223333')
    const m = matchAccount(db, inspectStatement(stmt(OCT, '999988887777')))
    expect(m.kind).toBe('choose')
    if (m.kind === 'choose') {
      expect(m.suggest).toBe('new')
      expect(m.options[0].verdict).toBe('different')
      expect(m.options[0].reasons[0]).toMatch(/ends in 3333.*ending in 7777/)
    }
  })

  it('an overlapping statement with matching payments is the same account', () => {
    const db = withOct()
    const again: Row[] = [OCT[1], OCT[2], ['05/10/26', 'PAY D', '50', '', '800']]
    expect(matchAccount(db, inspectStatement(stmt(again)))).toEqual({ kind: 'use', accountId: 1 })
  })

  it('same dates but different payments is a different account', () => {
    const db = withOct()
    const other: Row[] = [
      ['01/10/26', 'SHOP X', '70', '', '3000'],
      ['02/10/26', 'SHOP Y', '70', '', '2930'],
      ['03/10/26', 'SHOP Z', '70', '', '2860']
    ]
    const m = matchAccount(db, inspectStatement(stmt(other)))
    expect(m).toMatchObject({ kind: 'choose', suggest: 'new' })
  })

  it('a statement that carries on from the last balance is the same account', () => {
    const db = withOct()
    const next: Row[] = [
      ['05/11/26', 'PAY E', '50', '', '800'],
      ['06/11/26', 'PAY F', '50', '', '750']
    ]
    expect(matchAccount(db, inspectStatement(stmt(next)))).toEqual({ kind: 'use', accountId: 1 })
  })

  it('a statement that cannot be linked asks, preselecting the only account', () => {
    const db = withOct()
    const next: Row[] = [['05/11/26', 'PAY E', '50', '', '5000']]
    const m = matchAccount(db, inspectStatement(stmt(next)))
    expect(m).toMatchObject({ kind: 'choose', suggest: 1 })
    if (m.kind === 'choose') expect(m.options[0].verdict).toBe('unsure')
  })
})

describe('importing with a choice', () => {
  it('prepareImport adds a clear match straight away, and asks otherwise', () => {
    const db = openDb(':memory:')
    expect(prepareImport(db, FIXTURE).status).toBe('done')
    expect(prepareImport(db, FIXTURE).status).toBe('done') // the same statement again
  })

  it('a new account keeps its own payments and its own dashboard', () => {
    const db = openDb(':memory:')
    importFile(db, FIXTURE)
    // Pretend the same file is a different account by changing the saved number
    db.prepare('UPDATE accounts SET last4 = ?, bank = ?').run('0000', 'Central Bank of India')
    const r = prepareImport(db, FIXTURE)
    expect(r.status).toBe('choose')
    if (r.status !== 'choose') return
    expect(r.choice.suggest).toBe('new') // the payments match but the account numbers disagree
    const res = importForChoice(db, FIXTURE, { newName: '  Savings ' })
    expect(res).toMatchObject({ accountName: 'Savings', imported: 60, duplicates: 0 })
    expect(listAccounts(db).map((a) => a.name)).toEqual(['Primary account', 'Savings'])
    expect(getDashboard(db, 1).payments).toBe(60)
    expect(getDashboard(db, 2).payments).toBe(60)
    expect(getDashboard(db).payments).toBe(120)
    expect(getDashboard(db, 99).hasData).toBe(false)
  })

  it('refuses a bad answer and an unknown account', () => {
    const db = openDb(':memory:')
    expect(importForChoice(db, FIXTURE, { newName: '   ' })).toBeNull()
    expect(importForChoice(db, FIXTURE, { accountId: 99 })).toBeNull()
    expect(importForChoice(db, FIXTURE, null)).toBeNull()
    expect(listAccounts(db)).toEqual([])
  })

  it('creates and renames accounts, rejecting empty names', () => {
    const db = openDb(':memory:')
    const id = createAccount(db, ' Current  account ')!
    expect(createAccount(db, '')).toBeNull()
    expect(renameAccount(db, id, 'Shop')).toBe(true)
    expect(renameAccount(db, id, '  ')).toBe(false)
    expect(renameAccount(db, 999, 'X')).toBe(false)
  })
})
