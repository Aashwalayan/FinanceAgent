export type Mode = 'upi' | 'neft' | 'imps' | 'rtgs' | 'cash' | 'atm' | 'other'

// What a bank's narration text tells us about the other party.
export interface Narration {
  name: string | null // payee or payer name as printed (cleaned), if any
  vpa: string | null // UPI ID, if the narration has one
  mode: Mode
  ref: string | null // bank reference (RRN, UTR...) if present
  truncated: boolean // the name may have been cut off by the bank
}

export interface BankProfile {
  id: string
  label: string
  // headerText is all the text above the transaction table (bank name, branch...)
  matches(headerText: string): boolean
  parseNarration(description: string, direction: 'debit' | 'credit'): Narration
}
