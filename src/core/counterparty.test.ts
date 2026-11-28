import { describe, it, expect } from 'vitest'
import { parseNarration, normalizeName } from './counterparty'

describe('parseNarration', () => {
  it('parses slash-separated UPI narrations', () => {
    expect(parseNarration('UPI/534216789012/SUPPLIER X/supplierx@okhdfc/Payment')).toEqual({
      name: 'SUPPLIER X',
      vpa: 'supplierx@okhdfc',
      mode: 'upi'
    })
  })

  it('parses hyphen-separated UPI narrations', () => {
    const p = parseNarration('UPI-SUPPLIER X-supplierx@okhdfc-HDFC0001234-534216789012-NA')
    expect(p.name).toBe('SUPPLIER X')
    expect(p.vpa).toBe('supplierx@okhdfc')
    expect(p.mode).toBe('upi')
  })

  it('parses NEFT and IMPS narrations', () => {
    const neft = parseNarration('NEFT-HDFCN52026112500123-CUSTOMER A-')
    expect(neft.name).toBe('CUSTOMER A')
    expect(neft.mode).toBe('neft')

    const imps = parseNarration('IMPS/P2A/534216789012/RAMESH KUMAR/HDFC')
    expect(imps.name).toBe('RAMESH KUMAR')
    expect(imps.mode).toBe('imps')
  })

  it('returns nulls when nothing looks like a payee', () => {
    const p = parseNarration('ATM WDL 1234')
    expect(p.name).toBeNull()
    expect(p.vpa).toBeNull()
  })
})

describe('normalizeName', () => {
  it('uppercases and collapses whitespace', () => {
    expect(normalizeName('  Supplier   x ')).toBe('SUPPLIER X')
  })
})
