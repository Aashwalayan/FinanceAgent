import { useEffect, useState } from 'react'
import { day, rupees } from '../format'

const TYPES: { id: PayeeType; label: string }[] = [
  { id: 'unknown', label: 'Not set' },
  { id: 'supplier', label: 'Supplier' },
  { id: 'customer', label: 'Customer' },
  { id: 'employee', label: 'Employee' },
  { id: 'utility', label: 'Utility' },
  { id: 'other', label: 'Other' }
]

function span(p: PayeeItem): string {
  if (!p.firstSeen || !p.lastSeen) return ''
  return p.firstSeen === p.lastSeen ? day(p.firstSeen) : `${day(p.firstSeen)} to ${day(p.lastSeen)}`
}

export default function Payees(): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<PayeeItem[] | null>(null)
  const [tick, setTick] = useState(0) // bumped after a change so the list reloads
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null)
  const [merging, setMerging] = useState<{ id: number; into: number | null } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let stale = false // ignore an answer that arrives after the search text changed
    window.api.listPayees(query).then((list) => {
      if (!stale) setItems(list)
    })
    return () => {
      stale = true
    }
  }, [query, tick])

  const change = async (ok: Promise<boolean>): Promise<void> => {
    setFailed(!(await ok))
    setTick((t) => t + 1)
  }

  const saveName = async (): Promise<void> => {
    if (!renaming) return
    const { id, name } = renaming
    setRenaming(null)
    await change(window.api.updatePayee(id, { name }))
  }

  const doMerge = async (): Promise<void> => {
    if (!merging || merging.into === null) return
    const { id, into } = merging
    setMerging(null)
    await change(window.api.mergePayees(id, into))
  }

  return (
    <main className="screen">
      <h1>Payees</h1>
      <p className="lede">
        The people and businesses your statements show. Give them a name you recognise, say what
        each one is, and merge the same payee if it appears twice. A trusted payee can be paid up to
        twice their biggest earlier payment without an amount alert. Duplicate payments and payments
        through a new account still show.
      </p>

      <input
        className="search"
        type="search"
        placeholder="Search by name"
        aria-label="Search payees"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {failed && (
        <section className="card bad" role="alert">
          <p>That change was not saved. Try again.</p>
        </section>
      )}

      {items !== null && items.length === 0 && (
        <p className="empty">
          {query
            ? 'No payee matches that name.'
            : 'No payees yet. Add a statement and the names it shows will appear here.'}
        </p>
      )}

      <ul className="payees">
        {items?.map((p) => (
          <li key={p.id} className="payee">
            <div className="top">
              <div>
                {renaming?.id === p.id ? (
                  <form
                    className="rename"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void saveName()
                    }}
                  >
                    <input
                      autoFocus
                      aria-label="Payee name"
                      maxLength={80}
                      value={renaming.name}
                      onChange={(e) => setRenaming({ id: p.id, name: e.target.value })}
                    />
                    <button className="btn ghost" type="submit" disabled={!renaming.name.trim()}>
                      Save
                    </button>
                    <button className="btn ghost" type="button" onClick={() => setRenaming(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <h3>
                    {p.name}
                    {p.trusted && <span className="tag">Trusted</span>}
                  </h3>
                )}
                <p className="meta">
                  <span>{span(p)}</span>
                  {p.openAlerts > 0 && (
                    <span>
                      {p.openAlerts} open {p.openAlerts === 1 ? 'alert' : 'alerts'}
                    </span>
                  )}
                </p>
              </div>
              <div className="sums">
                {p.paidCount > 0 && (
                  <p>
                    <b>{rupees(p.paidPaise)}</b> paid, {p.paidCount}x
                  </p>
                )}
                {p.receivedCount > 0 && (
                  <p>
                    <b>{rupees(p.receivedPaise)}</b> received, {p.receivedCount}x
                  </p>
                )}
              </div>
            </div>
            {p.upiIds.length > 0 && <p className="ids">{p.upiIds.join('  ')}</p>}

            <div className="tools">
              <label>
                Kind
                <select
                  value={p.type}
                  onChange={(e) =>
                    void change(window.api.updatePayee(p.id, { type: e.target.value as PayeeType }))
                  }
                >
                  {TYPES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="btn ghost"
                aria-pressed={p.trusted}
                onClick={() => void change(window.api.updatePayee(p.id, { trusted: !p.trusted }))}
              >
                {p.trusted ? 'Trusted' : 'Trust this payee'}
              </button>
              <button className="btn ghost" onClick={() => setRenaming({ id: p.id, name: p.name })}>
                Rename
              </button>
              <button className="btn ghost" onClick={() => setMerging({ id: p.id, into: null })}>
                Merge into...
              </button>
            </div>

            {merging?.id === p.id && (
              <div className="confirm">
                <p>
                  Everything for <b>{p.name}</b> moves to the payee you pick, and <b>{p.name}</b> is
                  removed. This cannot be undone.
                </p>
                <div className="tools">
                  <select
                    aria-label="Merge into"
                    value={merging.into ?? ''}
                    onChange={(e) =>
                      setMerging({ id: p.id, into: e.target.value ? Number(e.target.value) : null })
                    }
                  >
                    <option value="">Choose a payee</option>
                    {items
                      .filter((o) => o.id !== p.id)
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                  </select>
                  <button
                    className="btn ghost"
                    disabled={merging.into === null}
                    onClick={() => void doMerge()}
                  >
                    Merge
                  </button>
                  <button className="btn ghost" onClick={() => setMerging(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </main>
  )
}
