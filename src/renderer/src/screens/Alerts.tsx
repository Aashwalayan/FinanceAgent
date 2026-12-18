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

function AlertCard({
  a,
  onDecide
}: {
  a: AlertItem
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
          <AlertCard key={a.id} a={a} onDecide={decide} />
        ))}
      </ul>
    </main>
  )
}
