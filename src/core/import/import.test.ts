import { describe, it, expect } from 'vitest'
import { parseAmountCell, parseDate } from './parsers'
import { parseStatementRows } from './parseStatement'
import { assignDedupeHashes, orderAndCheck } from './integrity'
import type { NormalizedTxn, Row } from './types'

const header: Row = [
  'Date',
  'Narration',
  'Chq./Ref.No.',
  'Value Dt',
  'Withdrawal Amt.',
  'Deposit Amt.',
  'Closing Balance'
]
const junk: Row[] = [
  ['ACME TRADERS', null, null, null, null, null, null],
  ['Statement of account', null, null, null, null, null, null],
  [],
  header
]
const r1: Row = ['01/11/26', 'UPI-SUPPLIER X-supplierx@okhdfc', '0000111', '01/11/26', '18,000.00', '', '82,000.00']
const r2: Row = ['02/11/26', 'NEFT-CUSTOMER A', '0000112', '02/11/26', '', '50,000.00', '1,32,000.00']
const r3: Row = ['05/11/26', 'UPI-ELECTRICITY BOARD', '0000113', '05/11/26', '3,500.50', '', '1,28,499.50']

describe('parseDate', () => {
  it('parses common bank formats', () => {
    expect(parseDate('25/11/2026')).toBe('2026-11-25')
    expect(parseDate('25-11-26')).toBe('2026-11-25')
    expect(parseDate('25-Nov-2026')).toBe('2026-11-25')
    expect(parseDate('25 November 2026')).toBe('2026-11-25')
    expect(parseDate('2026-11-25')).toBe('2026-11-25')
  })
  it('parses Excel serial dates', () => {
    expect(parseDate(46351)).toBe('2026-11-25')
  })
  it('rejects invalid dates', () => {
    expect(parseDate('31/02/26')).toBeNull()
    expect(parseDate('abc')).toBeNull()
    expect(parseDate(null)).toBeNull()
  })
})

describe('parseAmountCell', () => {
  it('handles text, numbers, blanks and Dr/Cr suffixes', () => {
    expect(parseAmountCell('1,000.00 Dr')).toEqual({ paise: 100000, indicator: 'debit' })
    expect(parseAmountCell('250.50')).toEqual({ paise: 25050, indicator: null })
    expect(parseAmountCell(12.5)).toEqual({ paise: 1250, indicator: null })
    expect(parseAmountCell('')).toBeNull()
    expect(parseAmountCell(null)).toBeNull()
  })
})

describe('parseStatementRows', () => {
  it('finds the header below junk rows and parses transactions', () => {
    const res = parseStatementRows([...junk, r1, r2, r3])
    expect(res.transactions).toHaveLength(3)
    expect(res.transactions[0]).toMatchObject({
      date: '2026-11-01',
      amountPaise: 1800000,
      direction: 'debit',
      balancePaise: 8200000
    })
    expect(res.transactions[1]).toMatchObject({ direction: 'credit', amountPaise: 5000000 })
    expect(res.transactions[2].amountPaise).toBe(350050)
    expect(res.warnings).toEqual([])
  })

  it('keeps the text above the table so the bank can be recognised', () => {
    const res = parseStatementRows([...junk, r1, r2, r3])
    expect(res.preamble).toContain('ACME TRADERS')
  })

  it('skips totals and footer rows quietly', () => {
    const footer: Row = ['TOTAL', null, null, null, '21,500.50', '50,000.00', null]
    const res = parseStatementRows([...junk, r1, r2, r3, footer])
    expect(res.transactions).toHaveLength(3)
    expect(res.warnings).toEqual([])
  })

  it('supports a single amount column with a Dr/Cr column', () => {
    const rows: Row[] = [
      ['Txn Date', 'Description', 'Amount', 'Dr/Cr', 'Balance'],
      ['25/11/26', 'UPI-X', '500.00', 'Dr', '9,500.00']
    ]
    const res = parseStatementRows(rows)
    expect(res.transactions[0]).toMatchObject({ amountPaise: 50000, direction: 'debit' })
  })

  it('throws a clear error when no table is found', () => {
    expect(() => parseStatementRows([['hello', 'world']])).toThrow(/transaction table/)
  })
})

describe('orderAndCheck', () => {
  it('keeps oldest-first statements as they are', () => {
    const txns = parseStatementRows([...junk, r1, r2, r3]).transactions
    const { ordered, report } = orderAndCheck(txns)
    expect(report.reversed).toBe(false)
    expect(report.mismatches).toEqual([])
    expect(ordered[0].date).toBe('2026-11-01')
  })

  it('detects newest-first statements and reorders them', () => {
    const txns = parseStatementRows([...junk, r3, r2, r1]).transactions
    const { ordered, report } = orderAndCheck(txns)
    expect(report.reversed).toBe(true)
    expect(report.mismatches).toEqual([])
    expect(ordered[0].date).toBe('2026-11-01')
  })

  it('reports rows where the balance does not add up', () => {
    const bad: Row = [...r3]
    bad[6] = '1,00,000.00'
    const txns = parseStatementRows([...junk, r1, r2, bad]).transactions
    const { report } = orderAndCheck(txns)
    expect(report.mismatches).toEqual([2])
  })
})

describe('assignDedupeHashes', () => {
  it('is stable and keeps identical rows distinct', () => {
    const t: NormalizedTxn = {
      date: '2026-11-25',
      description: 'UPI-X',
      amountPaise: 50000,
      direction: 'debit',
      balancePaise: null,
      rowIndex: 5
    }
    const h = assignDedupeHashes([t, t])
    expect(h[0]).not.toBe(h[1])
    expect(assignDedupeHashes([t, t])).toEqual(h)
  })
})

describe('manual column mapping fallback', () => {
  const weird: Row[] = [
    ['When', 'What', 'Out', 'In', 'Left'],
    ['25/11/26', 'UPI-X', '500.00', '', '9,500.00'],
    ['26/11/26', 'NEFT-Y', '', '1,000.00', '10,500.00']
  ]

  it('fails auto-detection on unknown headers', () => {
    expect(() => parseStatementRows(weird)).toThrow(/transaction table/)
  })

  it('parses with a user-supplied mapping', () => {
    const res = parseStatementRows(weird, {
      headerRowIndex: 0,
      map: { date: 0, description: 1, debit: 2, credit: 3, amount: null, type: null, balance: 4 }
    })
    expect(res.transactions).toHaveLength(2)
    expect(res.transactions[0]).toMatchObject({ direction: 'debit', amountPaise: 50000 })
    expect(res.transactions[1]).toMatchObject({ direction: 'credit', amountPaise: 100000 })
  })
})
