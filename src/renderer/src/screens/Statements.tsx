import { useCallback, useEffect, useState } from 'react'

type Phase =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'done'; result: StatementResult }
  | { kind: 'error'; message: string }

// The database stores UTC times as "YYYY-MM-DD HH:MM:SS". Show them in the owner's time.
function when(utc: string): string {
  const d = new Date(utc.replace(' ', 'T') + 'Z')
  return Number.isNaN(d.getTime())
    ? utc
    : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function Stat({ label, value }: { label: string; value: number }): React.JSX.Element {
  return (
    <div className="stat">
      <b>{value.toLocaleString('en-IN')}</b>
      <span>{label}</span>
    </div>
  )
}

function Result({ r }: { r: StatementResult }): React.JSX.Element {
  const shown = r.warnings.slice(0, 20)
  return (
    <section className="card" aria-live="polite">
      <h2>{r.fileName}</h2>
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
      </div>
      {r.imported === 0 && r.duplicates > 0 && <p>Every row in this file was already in the app, so nothing changed.</p>}
      {shown.length > 0 && (
        <div className="warn">
          <h3>Rows to check ({r.warnings.length})</h3>
          <ul>
            {shown.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          {r.warnings.length > shown.length && <p className="muted">And {r.warnings.length - shown.length} more.</p>}
        </div>
      )}
    </section>
  )
}

export default function Statements(): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [history, setHistory] = useState<ImportRecord[]>([])

  const refresh = useCallback((): void => {
    window.api.importHistory().then(setHistory)
  }, [])
  useEffect(refresh, [refresh])

  const run = async (): Promise<void> => {
    setPhase({ kind: 'working' })
    const res = await window.api.importStatement()
    if (res.status === 'cancelled') setPhase({ kind: 'idle' })
    else if (res.status === 'error') setPhase({ kind: 'error', message: res.message })
    else {
      setPhase({ kind: 'done', result: res.result })
      refresh()
    }
  }

  return (
    <main className="screen">
      <h1>Statements</h1>
      <p className="lede">
        Download the Excel or CSV statement from your bank&apos;s website, then add it here. Adding the same statement twice
        is safe.
      </p>

      <button className="btn" onClick={run} disabled={phase.kind === 'working'}>
        {phase.kind === 'working' ? 'Reading the statement...' : 'Add a statement'}
      </button>

      {phase.kind === 'error' && (
        <section className="card bad" role="alert">
          <h2>That did not work</h2>
          <p>{phase.message}</p>
        </section>
      )}
      {phase.kind === 'done' && <Result r={phase.result} />}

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