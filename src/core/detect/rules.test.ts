import { describe, it, expect } from 'vitest'
import { detectAnomalies } from './rules'
import type { TxnRecord } from './types'

let nextId = 1
function tx(
  date: string,
  rupees: number,
  party: number | null,
  ident: string | null = null
): TxnRecord {
  return {
    id: nextId++,
    date,
    description: '',
    amountPaise: Math.round(rupees * 100),
    direction: 'debit',
    counterpartyId: party,
    counterpartyName: party === null ? null : `PARTY ${party}`,
    identifier: ident
  }
}

const BASE = [18000, 17500, 18500, 18200, 17800, 18300, 18100, 17900]

function steady(party: number, n: number, ident = 'p@bank'): TxnRecord[] {
  return Array.from({ length: n }, (_, i) =>
    tx(`2026-0${(i % 9) + 1}-10`, BASE[i % BASE.length], party, ident)
  )
}

const names = (a: { rule: string }[]): string[] => a.map((x) => x.rule)

describe('detectAnomalies', () => {
  it('flags a payment far above the payee history', () => {
    const last = tx('2026-11-18', 85000, 1, 'p@bank')
    const alerts = detectAnomalies([...steady(1, 8), last])
    expect(names(alerts)).toEqual(['unusual_amount'])
    expect(alerts[0].transactionId).toBe(last.id)
    expect(alerts[0].severity).toBe('medium')
  })

  it('does not flag a normal payment', () => {
    expect(detectAnomalies([...steady(1, 8), tx('2026-11-18', 19000, 1, 'p@bank')])).toEqual([])
  })

  it('ignores amounts below the minimum', () => {
    const small = Array.from({ length: 6 }, (_, i) => tx(`2026-0${i + 1}-05`, 200, 3, 'c@bank'))
    expect(detectAnomalies([...small, tx('2026-11-01', 900, 3, 'c@bank')])).toEqual([])
  })

  it('flags a duplicate payment within the window', () => {
    const alerts = detectAnomalies([
      tx('2026-10-14', 6200, 2, 'q@bank'),
      tx('2026-10-15', 6200, 2, 'q@bank')
    ])
    expect(names(alerts)).toEqual(['duplicate_payment'])
  })

  it('does not flag the same amount a week apart', () => {
    expect(
      detectAnomalies([tx('2026-10-07', 6200, 2, 'q@bank'), tx('2026-10-14', 6200, 2, 'q@bank')])
    ).toEqual([])
  })

  it('flags a known payee paid through a new identifier', () => {
    const alerts = detectAnomalies([...steady(1, 4), tx('2026-11-22', 18500, 1, 'new@ybl')])
    expect(names(alerts)).toEqual(['changed_identifier'])
  })

  it('flags a large first payment to a new payee', () => {
    const alerts = detectAnomalies([...steady(1, 12), tx('2026-11-24', 60000, 9, 'z@bank')])
    expect(names(alerts)).toEqual(['new_payee_large'])
  })

  it('stays quiet about new payees when there is little history', () => {
    expect(detectAnomalies([...steady(1, 3), tx('2026-11-24', 60000, 9, 'z@bank')])).toEqual([])
  })
})

describe('payments where the statement does not show the payee', () => {
  // Twelve ordinary payments of about ₹7,000 spread over the year, no payee known
  const usual = [7000, 7100, 6900, 7050, 6950, 7200, 6800, 7150, 6850, 7020, 6980, 7080].map(
    (r, i) => tx(`2026-${String(i + 1).padStart(2, '0')}-15`, r, null)
  )

  it('flags a payment far above the usual', () => {
    const alerts = detectAnomalies([...usual, tx('2026-12-20', 60000, null)])
    expect(names(alerts)).toEqual(['large_payment'])
    expect(alerts[0].severity).toBe('high')
  })

  it('does not flag an ordinary payment', () => {
    expect(detectAnomalies([...usual, tx('2026-12-20', 7300, null)])).toEqual([])
  })

  it('flags the same amount paid twice within the window', () => {
    const alerts = detectAnomalies([tx('2026-10-14', 6200, null), tx('2026-10-15', 6200, null)])
    expect(names(alerts)).toEqual(['possible_duplicate'])
  })

  it('does not flag the same amount a week apart', () => {
    expect(detectAnomalies([tx('2026-10-07', 6200, null), tx('2026-10-14', 6200, null)])).toEqual(
      []
    )
  })

  it('ignores small payments', () => {
    expect(detectAnomalies([tx('2026-10-14', 90, null), tx('2026-10-15', 90, null)])).toEqual([])
  })
})

describe('cash withdrawals', () => {
  const usual = [7000, 7100, 6900, 7050, 6950, 7200, 6800, 7150, 6850, 7020, 6980, 7080].map((r, i) =>
    tx(`2026-${String(i + 1).padStart(2, '0')}-15`, r, null)
  )
  const cash = (date: string, rupees: number): TxnRecord => ({ ...tx(date, rupees, null), channel: 'cash' })

  it('words a large withdrawal as cash, not as an unknown payee', () => {
    const alerts = detectAnomalies([...usual, cash('2026-12-20', 60000)])
    expect(names(alerts)).toEqual(['large_payment'])
    expect(alerts[0].reason).toMatch(/^Cash withdrawal of/)
    expect(alerts[0].reason).not.toMatch(/doesn't show who/)
  })

  it('does not treat repeat withdrawals of the same amount as duplicates', () => {
    expect(detectAnomalies([cash('2026-10-14', 6200), cash('2026-10-15', 6200)])).toEqual([])
  })
})