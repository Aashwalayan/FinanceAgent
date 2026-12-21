import { validateFacts, validateInsight } from '../../src/core/insightFacts'
import { verifyLicense } from '../../src/core/license'
import type { Model } from './model'
import type { UsageStore } from './store'

export interface Deps {
  publicKey: string
  store: UsageStore
  model: Model
  today: () => string // YYYY-MM-DD
  monthlyCap: number
}

export interface Reply {
  status: number
  body: Record<string, unknown>
}

function nextMonthStart(today: string): string {
  const [y, m] = today.split('-').map(Number)
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
}

// The model is asked for JSON, but may wrap it in a code fence.
function parseJson(text: string): unknown {
  const t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  try {
    return JSON.parse(t)
  } catch {
    return null
  }
}

// One request: { key, facts }. Checks, in order: the request is well formed, the key is a genuine
// subscription that has not ended, the monthly cap has room, then asks the model, and only returns
// an answer that passes the checks in insightFacts. A failed answer costs the customer nothing.
export async function handleExplain(raw: unknown, d: Deps): Promise<Reply> {
  if (typeof raw !== 'object' || raw === null)
    return { status: 400, body: { error: 'bad_request' } }
  const { key, facts: rawFacts } = raw as { key?: unknown; facts?: unknown }
  if (typeof key !== 'string' || key.length > 2000)
    return { status: 400, body: { error: 'bad_request' } }
  const facts = validateFacts(rawFacts)
  if (facts === null) return { status: 400, body: { error: 'bad_facts' } }

  const license = verifyLicense(key, d.publicKey)
  if (license === null) return { status: 401, body: { error: 'bad_key' } }
  const today = d.today()
  if (license.tier !== 'subscription' || license.expires === null || today > license.expires) {
    return { status: 403, body: { error: 'not_subscribed' } }
  }

  const month = today.slice(0, 7)
  const remaining = d.store.reserve(license.id, month, d.monthlyCap)
  if (remaining === null) {
    return { status: 429, body: { error: 'limit', resetsOn: nextMonthStart(today) } }
  }

  try {
    const insight = validateInsight(parseJson(await d.model(facts)), facts)
    if (insight === null) {
      d.store.release(license.id, month)
      return { status: 502, body: { error: 'bad_model_output' } }
    }
    return { status: 200, body: { ...insight, remaining } }
  } catch {
    d.store.release(license.id, month)
    return { status: 502, body: { error: 'model_failed' } }
  }
}
