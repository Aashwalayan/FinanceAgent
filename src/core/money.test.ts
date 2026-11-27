import { describe, it, expect } from 'vitest'
import { parseRupeesToPaise, formatPaise } from './money'

describe('parseRupeesToPaise', () => {
  it('parses plain and Indian-grouped amounts', () => {
    expect(parseRupeesToPaise('75000')).toBe(7500000)
    expect(parseRupeesToPaise('1,23,456.78')).toBe(12345678)
    expect(parseRupeesToPaise('₹ 500.5')).toBe(50050)
  })
  it('handles negatives', () => {
    expect(parseRupeesToPaise('-250.00')).toBe(-25000)
    expect(parseRupeesToPaise('(250.00)')).toBe(-25000)
  })
  it('accepts numeric cells from Excel', () => {
    expect(parseRupeesToPaise(18000.25)).toBe(1800025)
  })
  it('rejects garbage', () => {
    expect(() => parseRupeesToPaise('abc')).toThrow()
    expect(() => parseRupeesToPaise('')).toThrow()
  })
})

describe('formatPaise', () => {
  it('formats with Indian grouping', () => {
    expect(formatPaise(15000000)).toBe('₹1,50,000.00')
    expect(formatPaise(-7550)).toBe('-₹75.50')
  })
})