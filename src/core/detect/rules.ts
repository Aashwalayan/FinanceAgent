import { formatPaise } from '../money'
import { mad, median } from './stats'
import { DEFAULT_OPTIONS, type AlertDraft, type DetectOptions, type TxnRecord } from './types'

interface PartyHistory {
  count: number
  debits: number[]
  recent: { date: string; amount: number }[]
  identifiers: Set<string>
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
}

// Pure function: transactions in, alert drafts out. Each transaction is
// judged only against what came before it, so results don't change as
// new data arrives later.
//
// Payments to a known payee are judged against that payee's history.
// Payments where the statement doesn't show the payee (common for UPI
// debits at some banks) are judged against the business as a whole.
export function detectAnomalies(
  input: TxnRecord[],
  options: Partial<DetectOptions> = {}
): AlertDraft[] {
  const opt: DetectOptions = { ...DEFAULT_OPTIONS, ...options }
  const txns = [...input].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id))

  const parties = new Map<number, PartyHistory>()
  const allDebits: number[] = []
  const recentUnattributed: { date: string; amount: number }[] = []
  const alerts: AlertDraft[] = []

  for (const t of txns) {
    const hist = t.counterpartyId !== null ? parties.get(t.counterpartyId) : undefined
    const name = t.counterpartyName ?? 'this payee'
    const cash = t.channel === 'cash'

    if (
      t.direction === 'debit' &&
      t.counterpartyId !== null &&
      t.amountPaise >= opt.minAmountPaise
    ) {
      // 1. Amount far above what this payee usually gets
      if (hist && hist.debits.length >= opt.minHistoryForAmount) {
        const med = median(hist.debits)
        const spread = Math.max(1.4826 * mad(hist.debits, med), med * 0.1)
        const limit = Math.max(med * opt.amountRatio, med + 4 * spread)
        if (med > 0 && t.amountPaise > limit) {
          const ratio = t.amountPaise / med
          alerts.push({
            transactionId: t.id,
            rule: 'unusual_amount',
            severity: ratio >= 5 ? 'high' : 'medium',
            reason: `Payment of ${formatPaise(t.amountPaise)} to ${name} is ${ratio.toFixed(1)}x the usual amount (median ${formatPaise(med)} over ${hist.debits.length} earlier payments).`,
            evidence: { medianPaise: med, ratio, earlierPayments: hist.debits.length }
          })
        }
      }

      // 2. First payment to someone new, and large for this business
      if (!hist && allDebits.length >= opt.minHistoryForNewPayee) {
        const overall = median(allDebits)
        if (t.amountPaise >= Math.max(opt.minAmountPaise, overall * opt.amountRatio)) {
          alerts.push({
            transactionId: t.id,
            rule: 'new_payee_large',
            severity: 'medium',
            reason: `First payment to ${name}, and ${formatPaise(t.amountPaise)} is large compared with your typical payment of ${formatPaise(overall)}.`,
            evidence: { overallMedianPaise: overall }
          })
        }
      }

      // 3. Same payee, same amount, within a few days
      if (hist) {
        const dup = hist.recent.find(
          (r) =>
            r.amount === t.amountPaise && daysBetween(r.date, t.date) <= opt.duplicateWindowDays
        )
        if (dup) {
          alerts.push({
            transactionId: t.id,
            rule: 'duplicate_payment',
            severity: 'high',
            reason: `${formatPaise(t.amountPaise)} was already paid to ${name} on ${dup.date}. This may be a duplicate payment.`,
            evidence: { previousDate: dup.date }
          })
        }
      }

      // 4. Known payee, but paid through an identifier never seen before
      if (
        hist &&
        t.identifier &&
        hist.count >= 2 &&
        hist.identifiers.size > 0 &&
        !hist.identifiers.has(t.identifier)
      ) {
        alerts.push({
          transactionId: t.id,
          rule: 'changed_identifier',
          severity: 'high',
          reason: `${name} was paid through ${t.identifier}, which hasn't been used for this payee before. Verify the payment details with them directly.`,
          evidence: { newIdentifier: t.identifier, knownIdentifiers: [...hist.identifiers] }
        })
      }
    }

    // Payments where the statement doesn't show who was paid
    if (
      t.direction === 'debit' &&
      t.counterpartyId === null &&
      t.amountPaise >= opt.minAmountPaise
    ) {
      // 5. Large compared with everything else the business pays
      if (allDebits.length >= opt.minHistoryForNewPayee) {
        const overall = median(allDebits)
        if (
          overall > 0 &&
          t.amountPaise >= Math.max(opt.minAmountPaise, overall * opt.unattributedRatio)
        ) {
          const ratio = t.amountPaise / overall
          alerts.push({
            transactionId: t.id,
            rule: 'large_payment',
            severity: ratio >= 8 ? 'high' : 'medium',
            reason: cash
              ? `Cash withdrawal of ${formatPaise(t.amountPaise)} is ${ratio.toFixed(1)}x your typical payment of ${formatPaise(overall)}.`
              : `Payment of ${formatPaise(t.amountPaise)} is ${ratio.toFixed(1)}x your typical payment of ${formatPaise(overall)}. The statement doesn't show who it went to.`,
            evidence: { overallMedianPaise: overall, ratio, cash }
          })
        }
      }

      // 6. Same amount paid twice within a few days (not for cash: repeat withdrawals are normal)
      const dup = cash
        ? undefined
        : recentUnattributed.find(
            (r) =>
              r.amount === t.amountPaise && daysBetween(r.date, t.date) <= opt.duplicateWindowDays
          )
      if (dup) {
        alerts.push({
          transactionId: t.id,
          rule: 'possible_duplicate',
          severity: 'medium',
          reason: `${formatPaise(t.amountPaise)} was also paid on ${dup.date}. The statement doesn't show the payee, so check whether this was paid twice.`,
          evidence: { previousDate: dup.date }
        })
      }
    }

    // Update history after judging, so a transaction never counts against itself
    if (t.counterpartyId !== null) {
      const h: PartyHistory = hist ?? {
        count: 0,
        debits: [],
        recent: [],
        identifiers: new Set<string>()
      }
      if (!hist) parties.set(t.counterpartyId, h)
      h.count++
      if (t.identifier) h.identifiers.add(t.identifier)
      if (t.direction === 'debit') {
        h.debits.push(t.amountPaise)
        h.recent.push({ date: t.date, amount: t.amountPaise })
      }
    } else if (t.direction === 'debit' && !cash) {
      recentUnattributed.push({ date: t.date, amount: t.amountPaise })
    }
    if (t.direction === 'debit') allDebits.push(t.amountPaise)
  }

  return alerts
}
