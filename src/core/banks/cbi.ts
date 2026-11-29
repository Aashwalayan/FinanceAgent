import { genericProfile } from './generic'
import type { BankProfile, Narration } from './types'

// Central Bank of India. Built from one real statement:
//  - UPI rows look like "UPI/RRN <ref>/<note>_<name>", cut off after 29 characters.
//  - On UPI debits the printed name was always the account holder's own, so the
//    payee is unknown. On UPI credits it is the sender's name.
const UPI_RE = /^UPI\/RRN\s+(\d{6,})\/(.*)$/i
const NEFT_RE = /^NEFT\s+(.*?)\s*\/XUTR\/(\S+)/i
const PSP_RE = /^(PSP[0-9A-Z]+)\s+(.+)$/i
const MANDATE_RE = /^(.+?)\s+(CBIN\d{8,})\s*$/i
const TITLE_RE = /^(mr|mrs|ms|miss|shri|smt|dr)\.?\s+/i
const NAME_OK = /^[A-Za-z][A-Za-z .&'()-]*[A-Za-z.)]$/

const UPI_FIELD_CUT = 29

function cleanName(raw: string): string | null {
  const s = raw.replace(/\s+/g, ' ').trim().replace(TITLE_RE, '')
  return s.length >= 3 && NAME_OK.test(s) ? s : null
}

function plain(mode: Narration['mode'], ref: string | null = null): Narration {
  return { name: null, vpa: null, mode, ref, truncated: false }
}

export const cbiProfile: BankProfile = {
  id: 'cbi',
  label: 'Central Bank of India',
  matches: (headerText) => /central bank of india/i.test(headerText),

  parseNarration(description, direction) {
    const d = description.trim()
    let m: RegExpExecArray | null

    if ((m = UPI_RE.exec(d))) {
      const [, ref, field] = m
      if (direction === 'debit') return plain('upi', ref)
      const i = field.lastIndexOf('_')
      return {
        name: i >= 0 ? cleanName(field.slice(i + 1)) : null,
        vpa: null,
        mode: 'upi',
        ref,
        truncated: field.length >= UPI_FIELD_CUT
      }
    }
    if (/^CASHRC/i.test(d)) return plain('cash')
    if (/^ATM\b/i.test(d)) return plain('atm')

    if ((m = NEFT_RE.exec(d))) {
      return { name: cleanName(m[1]), vpa: null, mode: 'neft', ref: m[2], truncated: false }
    }
    if ((m = PSP_RE.exec(d))) {
      const raw = m[2].trim()
      return {
        name: cleanName(raw),
        vpa: null,
        mode: 'other',
        ref: m[1],
        truncated: raw.length >= 30
      }
    }
    if ((m = MANDATE_RE.exec(d))) {
      const raw = m[1].trim()
      return {
        name: cleanName(raw),
        vpa: null,
        mode: 'other',
        ref: m[2],
        truncated: raw.length >= 20
      }
    }
    return genericProfile.parseNarration(d, direction)
  }
}
