export interface TxnRecord {
  id: number
  date: string // YYYY-MM-DD
  description: string
  amountPaise: number
  direction: 'debit' | 'credit'
  counterpartyId: number | null
  counterpartyName: string | null
  identifier: string | null // e.g. the UPI ID used in this transaction
  channel?: 'cash' | null // ATM withdrawls and cash deposits
}

export type Severity = 'low' | 'medium' | 'high'

export interface AlertDraft {
  transactionId: number
  rule: string
  severity: Severity
  reason: string
  evidence: Record<string, unknown>
}

export interface DetectOptions {
  minAmountPaise: number // ignore payments below this
  minHistoryForAmount: number // earlier payments needed before judging an amount
  minHistoryForNewPayee: number // overall debits needed before judging new payees
  amountRatio: number // "unusual" means at least this multiple of the median
  unattributedRatio: number // same, for payments where the payee is unknown
  duplicateWindowDays: number
}

export const DEFAULT_OPTIONS: DetectOptions = {
  minAmountPaise: 100000, // ₹1,000
  minHistoryForAmount: 4,
  minHistoryForNewPayee: 10,
  amountRatio: 3,
  unattributedRatio: 5,
  duplicateWindowDays: 3
}
