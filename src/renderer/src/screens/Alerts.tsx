import { useEffect, useState } from 'react'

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

function rupees(paise: number): string {
  return '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function day(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

function AlertCard({ a, onDecide }: { a: AlertItem; onDecide: (id: number, s: AlertStatus) => void }): React.JSX.Element {
  return (
    <li className="alert">
      <div className="top">
        <span>
          <span className={`chip ${a.severity}`}>{a.severity === 'high' ? 'High' : a.severity === 'medium' ? 'Medium' : 'Low'}</span>
          <h3>{TITLES[a.rule] ?? 'Unusual payment'}</h3>
        </span>
        <span className="amt">{rupees(a.amountPaise)}</span>
      </div>
      <p className="why">{a.reason}</p>
      <p className="meta">
        <span>{day(a.date)}</span>
        {a.counterparty && <span>{a.counterparty}</span>}
      </p>
      <p className="bank" title="How your bank wrote this payment, so you can find it on the statement">
        {a.description}
      </p>
      <div className="decide" role="group" aria-label="Your decision">
        {FILTERS.map((f) => (
          <button key={f.id} aria-pressed={a.status === f.id} onClick={() => a.status !== f.id && onDecide(a.id, f.id)}>
            {f.label}
          </button>
        ))}
      </div>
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
        Payments worth a second look. An alert is a prompt to check, not a verdict. Mark each one as expected or
        suspicious once you have looked at it.
      </p>

      <div className="filters" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label} <b>{counts[f.id]}</b>
          </button>
        ))}
      </div>

      {items !== null && items.length === 0 && <p className="empty">{EMPTY[filter]}</p>}
      <ul className="alerts">
        {items?.map((a) => (
          <AlertCard key={a.id} a={a} onDecide={decide} />
        ))}
      </ul>
    </main>
  )
}