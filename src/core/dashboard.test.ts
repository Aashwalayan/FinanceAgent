import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { openDb } from './db'
import { getDashboard } from './dashboard'
import { seedDemoData } from './seed'
import { importFile } from './service'

const FIXTURE = join(process.cwd(), 'fixtures', 'cbi_fake_statement.xlsx')

describe('getDashboard', () => {
  it('is empty before any statement is added', () => {
    const d = getDashboard(openDb(':memory:'))
    expect(d).toMatchObject({
      hasData: false,
      payments: 0,
      balancePaise: null,
      months: [],
      biggestOut: [],
      biggestIn: [],
      openAlerts: 0
    })
  })

  it('adds up the fake statement: money in, money out and the balance agree', () => {
    const db = openDb(':memory:')
    importFile(db, FIXTURE)
    const d = getDashboard(db)
    expect(d.hasData).toBe(true)
    expect(d).toMatchObject({ from: '2026-10-01', to: '2026-11-01', payments: 60, openAlerts: 4 })
    expect(d.incomePaise).toBe(2525858)
    expect(d.balancePaise).toBe(471367)
    // Opening balance + money in - money out = closing balance (opening was 4,192.90)
    expect(419290 + d.incomePaise - d.expensePaise).toBe(d.balancePaise)
    expect(d.months.map((m) => m.month)).toEqual(['2026-10', '2026-11'])
    expect(d.months.reduce((s, m) => s + m.incomePaise, 0)).toBe(d.incomePaise)
    expect(d.months.reduce((s, m) => s + m.expensePaise, 0)).toBe(d.expensePaise)
  })

  it('lists the biggest payments each way, with plain labels where the statement is silent', () => {
    const db = openDb(':memory:')
    importFile(db, FIXTURE)
    const d = getDashboard(db)
    expect(d.biggestOut).toHaveLength(5)
    expect(d.biggestOut.map((p) => p.amountPaise)).toEqual([500000, 500000, 352500, 300000, 231751])
    expect(d.biggestOut[0].who).toBe('ATM withdrawal')
    expect(d.biggestOut[0].named).toBe(false)
    expect(d.biggestIn[0].named).toBe(true)
    expect(d.biggestOut.some((p) => p.who === 'Payee not shown on the statement')).toBe(true)
    expect(d.biggestIn[0].amountPaise).toBe(842018)
    const sorted = [...d.biggestIn].sort((a, b) => b.amountPaise - a.amountPaise)
    expect(d.biggestIn).toEqual(sorted)
  })

  it('fills in months with no payments so the chart has no gaps', () => {
    const db = openDb(':memory:')
    seedDemoData(db) // June to November 2026
    const d = getDashboard(db)
    expect(d.months.map((m) => m.month)).toEqual([
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11'
    ])
    expect(d.months.every((m) => m.incomePaise > 0 && m.expensePaise > 0)).toBe(true)
    expect(d.balancePaise).not.toBeNull()
  })
})
