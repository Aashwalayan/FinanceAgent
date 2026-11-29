import { describe, it, expect } from 'vitest'
import { cbiProfile } from './cbi'
import { detectBank } from './index'

const parse = cbiProfile.parseNarration

describe('Central Bank of India narrations', () => {
  it('ignores the holder name on UPI debits', () => {
    const n = parse('UPI/RRN 627000000001/UPI_Mr RAHUL  SHARMA', 'debit')
    expect(n).toEqual({ name: null, vpa: null, mode: 'upi', ref: '627000000001', truncated: false })
  })

  it('reads the sender name on UPI credits', () => {
    const a = parse('UPI/RRN 627000000002/UPI_Miss PRIYA  SHARMA', 'credit')
    expect(a.name).toBe('PRIYA SHARMA')
    expect(a.truncated).toBe(false)
    const b = parse('UPI/RRN 627000000003/Paid via Navi UPI_RITA YADAV', 'credit')
    expect(b.name).toBe('RITA YADAV')
  })

  it('flags names cut off at 29 characters', () => {
    const n = parse('UPI/RRN 627000000004/UPI_SURESH KUMAR SHARMA SO MO', 'credit')
    expect(n.name).toBe('SURESH KUMAR SHARMA SO MO')
    expect(n.truncated).toBe(true)
  })

  it('returns no name when the note cuts the name off entirely', () => {
    const n = parse('UPI/RRN 627000000005/Payment to merchant via Google P', 'credit')
    expect(n.name).toBeNull()
  })

  it('handles NEFT, cash, ATM and mandate rows', () => {
    const neft = parse('NEFT SAMPLE INVEST TECH  /XUTR/AXNH262900000001', 'credit')
    expect(neft).toMatchObject({
      name: 'SAMPLE INVEST TECH',
      mode: 'neft',
      ref: 'AXNH262900000001'
    })
    expect(parse('CASHRC:Deposit by', 'credit').mode).toBe('cash')
    expect(parse('ATM TCDN000123  DEMONAGAR RAIPUR CG000000000123', 'debit').mode).toBe('atm')
    const emi = parse('DEMOFIN CAPITAL PRIVAT CBIN7000000000000001', 'debit')
    expect(emi).toMatchObject({ name: 'DEMOFIN CAPITAL PRIVAT', mode: 'other', truncated: true })
  })

  it('falls back to generic parsing for unknown shapes', () => {
    const n = parse('IMPS/P2A/534216789012/RAMESH KUMAR/HDFC', 'credit')
    expect(n.name).toBe('RAMESH KUMAR')
    expect(n.mode).toBe('imps')
  })
})

describe('detectBank', () => {
  it('recognises Central Bank of India from the header block', () => {
    expect(
      detectBank('Central Bank of India DEMO001_SAMPLE NAGAR RAIPUR Branch Code: 9999').id
    ).toBe('cbi')
  })
  it('falls back to the generic profile', () => {
    expect(detectBank('Some Other Bank Statement').id).toBe('generic')
  })
})
