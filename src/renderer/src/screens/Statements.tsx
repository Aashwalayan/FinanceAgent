import { useCallback, useEffect, useState } from 'react'
import { day } from '../format'

type Phase =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'choose'; choice: AccountChoice; pick: 'new' | number | null; name: string }
  | { kind: 'done'; result: StatementResult }
  | { kind: 'error'; message: string }

// The database stores UTC times as "YYYY-MM-DD HH:MM:SS". Show them in the owner's time.
function when(utc: string): string {
  const d = new Date(utc.replace(' ', 'T') + 'Z')
  return Number.isNaN(d.getTime())
    ? utc
    : d.toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      })
}

function Stat({ label, value }: { label: string; value: number }): React.JSX.Element {
  return (
    <div className="stat">
      <b>{value.toLocaleString('en-IN')}</b>
      <span>{label}</span>
    </div>
  )
}

function detail(a: {
  bank: string | null
  last4: string | null
  payments: number
  from: string | null
  to: string | null
}): string {
  const parts = [
    a.bank,
    a.last4 ? `account ending ${a.last4}` : null,
    `${a.payments.toLocaleString('en-IN')} payments`
  ]
  if (a.from && a.to) parts.push(`${day(a.from)} to ${day(a.to)}`)
  return parts.filter(Boolean).join(', ')
}

function Result({ r }: { r: StatementResult }): React.JSX.Element {
  const shown = r.warnings.slice(0, 20)
  return (
    <section className="card" aria-live="polite">
      <h2>{r.fileName}</h2>
      <p>
        Added to <b>{r.accountName}</b>.
      </p>
      <p className="muted">
        {r.bank === 'generic'
          ? 'We do not have a profile for this bank yet, so some payees may not be recognised. The payments were still added.'
          : `Read as a ${r.bankLabel} statement.`}
      </p>
      <div className="stats">
        <Stat label="rows read" value={r.total} />
        <Stat label="new payments" value={r.imported} />
        <Stat label="already added" value={r.duplicates} />
        <Stat label="new alerts" value={r.alertsCreated} />
        {r.alertsQuieted > 0 && <Stat label="kept quiet" value={r.alertsQuieted} />}
      </div>
      {r.imported === 0 && r.duplicates > 0 && (
        <p>Every row in this file was already in the app, so nothing changed.</p>
      )}
      {shown.length > 0 && (
        <div className="warn">
          <h3>Rows to check ({r.warnings.length})</h3>
          <ul>
            {shown.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          {r.warnings.length > shown.length && (
            <p className="muted">And {r.warnings.length - shown.length} more.</p>
          )}
        </div>
      )}
    </section>
  )
}

interface Props {
  accounts: AccountInfo[]
  onAccountsChanged: () => void
}

export default function Statements({ accounts, onAccountsChanged }: Props): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [history, setHistory] = useState<ImportRecord[]>([])
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null)

  const refresh = useCallback((): void => {
    window.api.importHistory().then(setHistory)
  }, [])
  useEffect(refresh, [refresh])

  const run = async (): Promise<void> => {
    setPhase({ kind: 'working' })
    const res = await window.api.importStatement()
    if (res.status === 'cancelled') setPhase({ kind: 'idle' })
    else show(res)
  }

  // Shows what the main process answered: a result, an error, or a question about the account
  const show = (res: ImportResponse): void => {
    if (res.status === 'cancelled') setPhase({ kind: 'idle' })
    else if (res.status === 'error') setPhase({ kind: 'error', message: res.message })
    else if (res.status === 'choose') {
      const { suggest, suggestedName } = res.choice
      setPhase({ kind: 'choose', choice: res.choice, pick: suggest, name: suggestedName })
    } else {
      setPhase({ kind: 'done', result: res.result })
      refresh()
      onAccountsChanged()
    }
  }

  const confirm = async (): Promise<void> => {
    if (phase.kind !== 'choose' || phase.pick === null) return
    const target = phase.pick === 'new' ? { newName: phase.name } : { accountId: phase.pick }
    setPhase({ kind: 'working' })
    show(await window.api.confirmImport(target))
  }

  const cancel = async (): Promise<void> => {
    await window.api.discardImport()
    setPhase({ kind: 'idle' })
  }

  const saveName = async (): Promise<void> => {
    if (!renaming) return
    const { id, name } = renaming
    setRenaming(null)
    await window.api.renameAccount(id, name)
    onAccountsChanged()
  }

  return (
    <main className="screen">
      <h1>Statements</h1>
      <p className="lede">
        Download the Excel or CSV statement from your bank&apos;s website, then add it here. Adding
        the same statement twice is safe.
      </p>

      <button className="btn" onClick={run} disabled={phase.kind === 'working'}>
        {phase.kind === 'working' ? 'Reading the statement...' : 'Add a statement'}
      </button>

      {phase.kind === 'choose' && (
        <section className="card" role="group" aria-label="Which account is this statement for?">
          <h2>
            {phase.choice.suggest === 'new'
              ? 'This looks like a different account'
              : 'Which account is this?'}
          </h2>
          <p>
            {phase.choice.fileName} ({phase.choice.bankLabel}
            {phase.choice.last4 ? `, account ending ${phase.choice.last4}` : ''})
          </p>
          {phase.choice.options.map((o) => (
            <label key={o.id} className="opt" data-on={phase.pick === o.id}>
              <input
                type="radio"
                name="account"
                checked={phase.pick === o.id}
                onChange={() => setPhase({ ...phase, pick: o.id })}
              />
              <span>
                <b>Add to {o.name}</b>
                <br />
                <span className="muted">{detail(o)}</span>
                <ul>
                  {o.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </span>
            </label>
          ))}
          <label className="opt" data-on={phase.pick === 'new'}>
            <input
              type="radio"
              name="account"
              checked={phase.pick === 'new'}
              onChange={() => setPhase({ ...phase, pick: 'new' })}
            />
            <span>
              <b>A different account</b>
              <br />
              <span className="muted">
                It gets its own dashboard and its own history of payments.
              </span>
              {phase.pick === 'new' && (
                <input
                  aria-label="New account name"
                  maxLength={60}
                  value={phase.name}
                  onChange={(e) => setPhase({ ...phase, name: e.target.value })}
                />
              )}
            </span>
          </label>
          <div className="tools">
            <button
              className="btn"
              disabled={phase.pick === null || (phase.pick === 'new' && !phase.name.trim())}
              onClick={() => void confirm()}
            >
              Add statement
            </button>
            <button className="btn ghost" onClick={() => void cancel()}>
              Cancel
            </button>
          </div>
        </section>
      )}

      {phase.kind === 'error' && (
        <section className="card bad" role="alert">
          <h2>That did not work</h2>
          <p>{phase.message}</p>
        </section>
      )}
      {phase.kind === 'done' && <Result r={phase.result} />}

      {accounts.length > 0 && (
        <section className="past">
          <h2>Accounts</h2>
          <ul className="accts">
            {accounts.map((a) => (
              <li key={a.id}>
                {renaming?.id === a.id ? (
                  <form
                    className="rename"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void saveName()
                    }}
                  >
                    <input
                      autoFocus
                      aria-label="Account name"
                      maxLength={60}
                      value={renaming.name}
                      onChange={(e) => setRenaming({ id: a.id, name: e.target.value })}
                    />
                    <button className="btn ghost" type="submit" disabled={!renaming.name.trim()}>
                      Save
                    </button>
                    <button className="btn ghost" type="button" onClick={() => setRenaming(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <span>
                      <b>{a.name}</b>
                      <br />
                      <span className="muted">{detail(a)}</span>
                    </span>
                    <button
                      className="btn ghost"
                      onClick={() => setRenaming({ id: a.id, name: a.name })}
                    >
                      Rename
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {history.length > 0 && (
        <section className="past">
          <h2>Added so far</h2>
          <table>
            <thead>
              <tr>
                <th>File</th>
                <th>Added</th>
                <th className="num">Rows</th>
                <th className="num">New</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{h.fileName}</td>
                  <td>{when(h.importedAt)}</td>
                  <td className="num">{h.total}</td>
                  <td className="num">{h.imported}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  )
}
