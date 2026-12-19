import { useEffect, useState } from 'react'
import { day, monthLabel, rupees } from '../format'

interface Props {
  go: (view: 'statements' | 'alerts') => void
  accountId: number | null
}

// Money in (filled bar) and money out (outlined bar) for each month.
function Chart({ months }: { months: MonthRow[] }): React.JSX.Element {
  const W = 700
  const H = 240
  const left = 8
  const bottom = 34
  const top = 12
  const max = Math.max(1, ...months.flatMap((m) => [m.incomePaise, m.expensePaise]))
  const slot = (W - left) / months.length
  const bar = Math.min(48, slot * 0.32)
  const plot = H - bottom - top
  const height = (v: number): number => (v > 0 ? Math.max(2, (v / max) * plot) : 0)
  // Long ranges get short labels: just the month, with the year on the first one and every January.
  const label = (m: string, i: number): string => {
    const full = monthLabel(m)
    if (months.length <= 8) return full
    const [mon, year] = full.split(' ')
    return i === 0 || mon === 'Jan' ? `${mon} ${year}` : mon
  }
  const summary = months
    .map(
      (m) => `${monthLabel(m.month)}: ${rupees(m.incomePaise)} in, ${rupees(m.expensePaise)} out`
    )
    .join('. ')

  return (
    <svg
      className="chart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Money in and out by month. ${summary}`}
    >
      <line x1={left} x2={W} y1={H - bottom} y2={H - bottom} />
      {months.map((m, i) => {
        const cx = left + slot * (i + 0.5)
        return (
          <g key={m.month}>
            <rect
              className="bar-in"
              x={cx - bar - 3}
              y={H - bottom - height(m.incomePaise)}
              width={bar}
              height={height(m.incomePaise)}
            />
            <rect
              className="bar-out"
              x={cx + 3}
              y={H - bottom - height(m.expensePaise)}
              width={bar}
              height={height(m.expensePaise)}
            />
            <text x={cx} y={H - 12} textAnchor="middle">
              {label(m.month, i)}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function Big({
  title,
  items,
  empty
}: {
  title: string
  items: BigPayment[]
  empty: string
}): React.JSX.Element {
  return (
    <section>
      <h2>{title}</h2>
      {items.length === 0 && <p className="muted">{empty}</p>}
      <ul className="big-list">
        {items.map((p) => (
          <li key={p.id}>
            <span>
              <span className="who">{p.who}</span>
              <br />
              <span className="when">{day(p.date)}</span>
              {!p.named && (
                <>
                  <br />
                  <span className="bank">{p.description}</span>
                </>
              )}
            </span>
            <span className="amt-s">{rupees(p.amountPaise)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function Dashboard({ go, accountId }: Props): React.JSX.Element {
  const [d, setD] = useState<DashboardData | null>(null)

  useEffect(() => {
    window.api.getDashboard(accountId).then(setD)
  }, [accountId])

  if (d === null) {
    return (
      <main className="screen">
        <h1>Dashboard</h1>
      </main>
    )
  }

  if (!d.hasData) {
    return (
      <main className="screen">
        <h1>Dashboard</h1>
        <p className="lede">
          Your money in and out will show up here once you have added a bank statement.
        </p>
        <button className="btn" onClick={() => go('statements')}>
          Add a statement
        </button>
      </main>
    )
  }

  const left = d.incomePaise - d.expensePaise

  return (
    <main className="screen">
      <h1>Dashboard</h1>
      <p className="lede">
        From {day(d.from!)} to {day(d.to!)}, {d.payments.toLocaleString('en-IN')} payments.
      </p>

      {d.openAlerts > 0 && (
        <section className="card nudge" aria-live="polite">
          <p>
            <b>{d.openAlerts}</b> {d.openAlerts === 1 ? 'alert' : 'alerts'} to check.
          </p>
          <button className="btn" onClick={() => go('alerts')}>
            Review alerts
          </button>
        </section>
      )}

      <div className="stats big">
        {d.balancePaise !== null && (
          <div className="stat">
            <b>{rupees(d.balancePaise)}</b>
            <span>balance after the last payment</span>
          </div>
        )}
        <div className="stat">
          <b>{rupees(d.incomePaise)}</b>
          <span>money in</span>
        </div>
        <div className="stat">
          <b>{rupees(d.expensePaise)}</b>
          <span>money out</span>
        </div>
        <div className="stat">
          <b>{rupees(left)}</b>
          <span>{left >= 0 ? 'more came in than went out' : 'more went out than came in'}</span>
        </div>
      </div>

      <section className="block">
        <h2>Month by month</h2>
        <div className="legend">
          <span>
            <span className="key in" />
            Money in
          </span>
          <span>
            <span className="key" />
            Money out
          </span>
        </div>
        <Chart months={d.months} />
        <table>
          <thead>
            <tr>
              <th>Month</th>
              <th className="num">Money in</th>
              <th className="num">Money out</th>
              <th className="num">Left over</th>
            </tr>
          </thead>
          <tbody>
            {[...d.months].reverse().map((m) => (
              <tr key={m.month}>
                <td>{monthLabel(m.month)}</td>
                <td className="num">{rupees(m.incomePaise)}</td>
                <td className="num">{rupees(m.expensePaise)}</td>
                <td className="num">{rupees(m.incomePaise - m.expensePaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="twin">
        <Big title="Biggest payments out" items={d.biggestOut} empty="No payments out yet." />
        <Big title="Biggest money in" items={d.biggestIn} empty="No money in yet." />
      </div>
    </main>
  )
}
