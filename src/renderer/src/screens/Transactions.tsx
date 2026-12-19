import { useEffect, useState } from 'react'
import SlideGroup from '../components/SlideGroup'
import { day, rupees } from '../format'

type Dir = TxnFilter['direction']
const DIRECTIONS: { id: Dir; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'debit', label: 'Money out' },
  { id: 'credit', label: 'Money in' }
]
const PAGE = 50

export default function Transactions({
  accountId
}: {
  accountId: number | null
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [direction, setDirection] = useState<Dir>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [unnamedOnly, setUnnamedOnly] = useState(false)
  const [page, setPage] = useState(0)
  const [data, setData] = useState<TxnPage | null>(null)
  const [tick, setTick] = useState(0) // bumped after a change so the list reloads
  const [naming, setNaming] = useState<{
    id: number
    payees: PayeeItem[]
    pick: string
    name: string
  } | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const filter = (): Partial<TxnFilter> => ({
    query,
    direction,
    from: from || null,
    to: to || null,
    unnamedOnly,
    accountId
  })

  // Any change to the filters goes back to the first page
  const set =
    <T,>(setter: (v: T) => void) =>
    (v: T): void => {
      setter(v)
      setPage(0)
    }

  useEffect(() => {
    let stale = false // ignore an answer that arrives after the filters changed
    window.api.listTransactions({ ...filter(), limit: PAGE, offset: page * PAGE }).then((d) => {
      if (!stale) setData(d)
    })
    return () => {
      stale = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, direction, from, to, unnamedOnly, accountId, page, tick])

  const openNaming = async (id: number): Promise<void> => {
    const payees = await window.api.listPayees('')
    setNaming({ id, payees, pick: '', name: '' })
  }

  const saveNaming = async (): Promise<void> => {
    if (!naming) return
    const target = naming.pick ? { payeeId: Number(naming.pick) } : { newName: naming.name }
    const ok = await window.api.assignPayee(naming.id, target)
    setNaming(null)
    setNote(ok ? null : 'That could not be saved. Pick a payee or type a name.')
    setTick((t) => t + 1)
  }

  const download = async (): Promise<void> => {
    const r = await window.api.exportTransactions(filter())
    setNote(
      r.status === 'saved'
        ? `Saved to ${r.path}`
        : r.status === 'error'
          ? 'The file could not be saved.'
          : null
    )
  }

  const total = data?.total ?? 0
  const first = total === 0 ? 0 : page * PAGE + 1
  const last = Math.min(total, (page + 1) * PAGE)

  return (
    <main className="screen">
      <h1>Transactions</h1>
      <p className="lede">
        Every payment you have added. Search the bank&apos;s text, a payee name or an exact amount,
        and name payments the statement does not name.
      </p>

      <div className="filterbar">
        <input
          className="search"
          type="search"
          placeholder="Search text, name or amount"
          aria-label="Search payments"
          value={query}
          onChange={(e) => set(setQuery)(e.target.value)}
        />
        <SlideGroup
          className="filters"
          variant="toggle"
          label="Show"
          items={DIRECTIONS}
          value={direction}
          onSelect={set(setDirection)}
        />
      </div>
      <div className="filterbar">
        <label>
          From
          <input
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => set(setFrom)(e.target.value)}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => set(setTo)(e.target.value)}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={unnamedOnly}
            onChange={(e) => set(setUnnamedOnly)(e.target.checked)}
          />
          Only payments with no payee
        </label>
      </div>

      {data !== null && (
        <p className="sumline" aria-live="polite">
          <b>{total.toLocaleString('en-IN')}</b> {total === 1 ? 'payment' : 'payments'}:{' '}
          {rupees(data.inPaise)} in, {rupees(data.outPaise)} out.{' '}
          {total > 0 && (
            <button className="btn ghost" onClick={() => void download()}>
              Download as CSV
            </button>
          )}
        </p>
      )}
      {note && <p className="muted">{note}</p>}

      {data !== null && total === 0 && (
        <p className="empty">Nothing matches. Clear a filter or add a statement.</p>
      )}

      <ul className="txns">
        {data?.items.map((t) => (
          <li key={t.id} className="txn">
            <span className="when">{day(t.date)}</span>
            <span className="what">
              <b>{t.payee ?? (t.direction === 'debit' ? 'Payee not shown' : 'Sender not shown')}</b>
              {t.openAlerts > 0 && <span className="tag">Alert</span>}
              <p className="bank">{t.description}</p>
            </span>
            <span className="money">
              <b>
                {t.direction === 'debit' ? '-' : '+'}
                {rupees(t.amountPaise)}
              </b>
              {t.balancePaise !== null && <span>balance {rupees(t.balancePaise)}</span>}
            </span>
            <span className="name">
              {naming?.id === t.id ? (
                <>
                  <select
                    aria-label="Existing payee"
                    value={naming.pick}
                    onChange={(e) => setNaming({ ...naming, pick: e.target.value })}
                  >
                    <option value="">A new payee...</option>
                    {naming.payees.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {!naming.pick && (
                    <input
                      autoFocus
                      aria-label="New payee name"
                      placeholder="Name"
                      maxLength={80}
                      value={naming.name}
                      onChange={(e) => setNaming({ ...naming, name: e.target.value })}
                    />
                  )}
                  <button
                    className="btn ghost"
                    disabled={!naming.pick && !naming.name.trim()}
                    onClick={() => void saveNaming()}
                  >
                    Save
                  </button>
                  <button className="btn ghost" onClick={() => setNaming(null)}>
                    Cancel
                  </button>
                </>
              ) : (
                <button className="btn ghost" onClick={() => void openNaming(t.id)}>
                  {t.payeeId === null ? 'Name this payee' : 'Change payee'}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>

      {total > PAGE && (
        <div className="pager">
          <button className="btn ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Newer
          </button>
          <span>
            {first.toLocaleString('en-IN')} to {last.toLocaleString('en-IN')} of{' '}
            {total.toLocaleString('en-IN')}
          </span>
          <button className="btn ghost" disabled={last >= total} onClick={() => setPage(page + 1)}>
            Older
          </button>
        </div>
      )}
    </main>
  )
}
