import { useEffect, useState } from 'react'
import SlideGroup from '../components/SlideGroup'
import { day, rupees } from '../format'

const TITLES: Record<string, string> = {
  unusual_amount: 'Unusual amount',
  new_payee_large: 'Large payment to a new payee',
  duplicate_payment: 'Possible duplicate payment',
  possible_duplicate: 'Possible duplicate payment',
  changed_identifier: 'Payee paid through a new account',
  large_payment: 'Large payment'
}

const FILTERS: { id: AlertStatus; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'expected', label: 'Expected' },
  { id: 'suspicious', label: 'Suspicious' }
]

const EMPTY: Record<AlertStatus, string> = {
  open: 'Nothing to check right now. Add a statement and any unusual payments will show up here.',
  expected: 'Nothing has been marked as expected yet.',
  suspicious: 'Nothing has been marked as suspicious.'
}

// What an Expected decision now does, in plain words.
function quietNote(q: NonNullable<AlertItem['quiet']>, payee: string | null): string {
  const upTo = rupees(q.limitPaise)
  if (q.scope === 'payee')
    return `Later payments to ${payee ?? 'this payee'} up to ${upTo} will stay quiet.`
  if (q.scope === 'cash') return `Later cash withdrawals up to ${upTo} will stay quiet.`
  return `Later payments the statement does not name, up to ${upTo}, will stay quiet. That covers any payee, so only keep this if you recognise the payment.`
}

const AI_MESSAGES: Record<string, string> = {
  not_subscribed: 'AI explanations are part of the subscription.',
  unavailable: 'The explanation could not be fetched right now. The alert above still stands.'
}

// An AI-written explanation, asked for per alert. It only restates what the rules found.
function AiExplain({ a }: { a: AlertItem }): React.JSX.Element {
  const [insight, setInsight] = useState<Insight | null>(a.insight)
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [needsConsent, setNeedsConsent] = useState(false)

  const ask = async (): Promise<void> => {
    setAsking(true)
    setNote(null)
    const r = await window.api.requestInsight(a.id)
    setAsking(false)
    if (r.status === 'ok') {
      setInsight(r.insight)
      setNeedsConsent(false)
    } else if (r.status === 'consent') setNeedsConsent(true)
    else if (r.status === 'limit')
      setNote(
        `You have used this month's AI explanations.${r.resetsOn ? ' They reset on ' + day(r.resetsOn) + '.' : ''}`
      )
    else setNote(AI_MESSAGES[r.status])
  }

  const allow = async (): Promise<void> => {
    await window.api.setAiConsent(true)
    await ask()
  }

  if (insight) {
    return (
      <div className="insight">
        <p>{insight.summary}</p>
        {insight.checks.length > 0 && (
          <ul>
            {insight.checks.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        )}
        <p className="muted">
          AI-written from a few numbers about this payment. The alert itself comes from fixed rules.
        </p>
      </div>
    )
  }
  return (
    <div className="insight">
      {needsConsent ? (
        <div className="confirm">
          <p>
            To explain this, a few numbers about the payment (the amount, how it compares with the
            usual, and the kind of payee) are sent to our service. Names, the bank&apos;s text and
            account details are never sent. You can turn this off in Settings.
          </p>
          <div className="tools">
            <button className="btn ghost" disabled={asking} onClick={() => void allow()}>
              Allow and explain
            </button>
            <button className="btn ghost" onClick={() => setNeedsConsent(false)}>
              Not now
            </button>
          </div>
        </div>
      ) : (
        <button className="btn ghost" disabled={asking} onClick={() => void ask()}>
          {asking ? 'Asking...' : 'Explain with AI'}
        </button>
      )}
      {note && <p className="muted">{note}</p>}
    </div>
  )
}

function AlertCard({
  a,
  ai,
  onDecide
}: {
  a: AlertItem
  ai: boolean
  onDecide: (id: number, s: AlertStatus) => void
}): React.JSX.Element {
  return (
    <li className="alert">
      <div className="top">
        <span>
          <span className={`chip ${a.severity}`}>
            {a.severity === 'high' ? 'High' : a.severity === 'medium' ? 'Medium' : 'Low'}
          </span>
          <h3>{TITLES[a.rule] ?? 'Unusual payment'}</h3>
        </span>
        <span className="amt">{rupees(a.amountPaise)}</span>
      </div>
      <p className="why">{a.reason}</p>
      <p className="meta">
        <span>{day(a.date)}</span>
        {a.counterparty && <span>{a.counterparty}</span>}
      </p>
      <p
        className="bank"
        title="How your bank wrote this payment, so you can find it on the statement"
      >
        {a.description}
      </p>

      {a.status === 'expected' && a.quiet && (
        <p className="quiet">{quietNote(a.quiet, a.counterparty)}</p>
      )}

      {(ai || a.insight) && <AiExplain a={a} />}

      <SlideGroup
        className="decide"
        variant="toggle"
        label="Your decision"
        items={FILTERS}
        value={a.status}
        onSelect={(next) => next !== a.status && onDecide(a.id, next)}
      />
    </li>
  )
}

export default function Alerts(): React.JSX.Element {
  const [filter, setFilter] = useState<AlertStatus>('open')
  const [items, setItems] = useState<AlertItem[] | null>(null)
  const [counts, setCounts] = useState<AlertCounts>({ open: 0, expected: 0, suspicious: 0 })
  const [tick, setTick] = useState(0) // bumped after a decision so the list reloads

  useEffect(() => {
    let stale = false // ignore an answer that arrives after the owner switched filter
    Promise.all([window.api.listAlerts(filter), window.api.alertCounts()]).then(([list, c]) => {
      if (stale) return
      setItems(list)
      setCounts(c)
    })
    return () => {
      stale = true
    }
  }, [filter, tick])
  const [ai, setAi] = useState(false) // the subscription includes AI explanations

  useEffect(() => {
    window.api.getLicense().then((l) => setAi(l.ai))
  }, [])

  const decide = async (id: number, status: AlertStatus): Promise<void> => {
    await window.api.setAlertStatus(id, status)
    setTick((t) => t + 1)
  }

  return (
    <main className="screen">
      <h1>Alerts</h1>
      <p className="lede">
        Payments worth a second look. An alert is a prompt to check, not a verdict. Mark each one as
        expected or suspicious once you have looked at it.
      </p>

      <SlideGroup
        className="filters"
        variant="toggle"
        label="Show"
        items={FILTERS.map((f) => ({ ...f, count: counts[f.id] }))}
        value={filter}
        onSelect={setFilter}
      />

      {items !== null && items.length === 0 && <p className="empty">{EMPTY[filter]}</p>}
      <ul className="alerts">
        {items?.map((a) => (
          <AlertCard key={a.id} a={a} ai={ai} onDecide={decide} />
        ))}
      </ul>
    </main>
  )
}
