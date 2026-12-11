import { useState } from 'react'
import Alerts from './screens/Alerts'
import Dashboard from './screens/Dashboard'
import Statements from './screens/Statements'

type View = 'dashboard' | 'statements' | 'alerts'

const VIEWS: { id: View; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'statements', label: 'Statements' },
  { id: 'alerts', label: 'Alerts' }
]

export default function App(): React.JSX.Element {
  const [view, setView] = useState<View>('dashboard')

  return (
    <div className="shell">
      <nav className="side" aria-label="Screens">
        <span className="brand">Business Finance Agent</span>
        {VIEWS.map((v) => (
          <button
            key={v.id}
            className={view === v.id ? 'on' : ''}
            aria-current={view === v.id ? 'page' : undefined}
            onClick={() => setView(v.id)}
          >
            {v.label}
          </button>
        ))}
      </nav>
      <div className="main">
        {/* Dashboard and Alerts load fresh each time you open them. Statements stays mounted so
            the last result is still there when you come back. */}
        {view === 'dashboard' && <Dashboard go={setView} />}
        <div hidden={view !== 'statements'}>
          <Statements />
        </div>
        {view === 'alerts' && <Alerts />}
      </div>
    </div>
  )
}
