// What may be sent to the AI service about a flagged payment, and what may come back.
// Only numbers and a few fixed labels go out. No names, no bank text, no account or UPI details.
// The rules already decided the payment is unusual; the model only puts that into plain words,
// and any answer that mentions a figure the rules did not produce is thrown away.

export const FACT_RULES = [
  'unusual_amount',
  'new_payee_large',
  'duplicate_payment',
  'possible_duplicate',
  'changed_identifier',
  'large_payment'
] as const
export type FactRule = (typeof FACT_RULES)[number]

const SEVERITIES = ['low', 'medium', 'high'] as const
const KINDS = ['unknown', 'supplier', 'customer', 'employee', 'utility', 'other'] as const

export interface ExplainFacts {
  rule: FactRule
  severity: (typeof SEVERITIES)[number]
  amountRupees: number
  typicalRupees: number | null // what is normal: this payee's median, or the business's
  ratio: number | null // amount / typical, one decimal
  earlierPayments: number | null
  daysSincePrevious: number | null // for duplicates
  payeeKind: (typeof KINDS)[number]
  payeeNamed: boolean // false when the statement doesn't show who was paid
  isCash: boolean
}

export interface Insight {
  summary: string
  checks: string[]
}

const KEYS: (keyof ExplainFacts)[] = [
  'rule',
  'severity',
  'amountRupees',
  'typicalRupees',
  'ratio',
  'earlierPayments',
  'daysSincePrevious',
  'payeeKind',
  'payeeNamed',
  'isCash'
]

const num = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max
const nullable = (v: unknown, max: number): boolean => v === null || num(v, max)

// Strict: anything unexpected, including extra fields, is refused. The server uses this on what it
// receives, so a changed or malicious app cannot smuggle other text through to the model.
export function validateFacts(v: unknown): ExplainFacts | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (Object.keys(o).some((k) => !(KEYS as string[]).includes(k))) return null
  if (!(FACT_RULES as readonly string[]).includes(o.rule as string)) return null
  if (!(SEVERITIES as readonly string[]).includes(o.severity as string)) return null
  if (!(KINDS as readonly string[]).includes(o.payeeKind as string)) return null
  if (typeof o.payeeNamed !== 'boolean' || typeof o.isCash !== 'boolean') return null
  if (!num(o.amountRupees, 1e9)) return null
  if (!nullable(o.typicalRupees, 1e9) || !nullable(o.ratio, 1e6)) return null
  if (!nullable(o.earlierPayments, 1e6) || !nullable(o.daysSincePrevious, 1e6)) return null
  return o as unknown as ExplainFacts
}

// Every figure in the model's text must be one we gave it (or a tiny count like "2 checks").
export function numbersAllowed(text: string, f: ExplainFacts): boolean {
  const allowed = [f.amountRupees, f.typicalRupees, f.ratio, f.earlierPayments, f.daysSincePrevious]
    .filter((x): x is number => x !== null)
    .flatMap((x) => [x, Math.round(x)])
  const found = text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []
  return found.every((raw) => {
    const n = Number(raw.replace(/,/g, ''))
    return Number.isFinite(n) && (n <= 3 || allowed.some((a) => Math.abs(n - a) <= 0.51))
  })
}

export function validateInsight(v: unknown, facts: ExplainFacts): Insight | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as { summary?: unknown; checks?: unknown }
  if (typeof o.summary !== 'string' || !Array.isArray(o.checks)) return null
  const summary = o.summary.trim()
  if (summary.length < 1 || summary.length > 400) return null
  if (o.checks.length > 3) return null
  const checks: string[] = []
  for (const c of o.checks) {
    if (typeof c !== 'string') return null
    const t = c.trim()
    if (t.length < 1 || t.length > 160) return null
    checks.push(t)
  }
  if (![summary, ...checks].every((t) => numbersAllowed(t, facts))) return null
  return { summary, checks }
}
