import { useState } from 'react'
import Backdrop from './components/Backdrop'
import SlideGroup from './components/SlideGroup'
import Alerts from './screens/Alerts'
import Dashboard from './screens/Dashboard'
import Statements from './screens/Statements'

type View = 'dashboard' | 'statements' | 'alerts'

const VIEWS: { id: View; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'statements', label: 'Statements' },
  { id: 'alerts', label: 'Alerts' }
]

// Layers, bottom to top: the window background, gold blobs, glare, then the menu and screens on translucent panels.
export default function App(): React.JSX.Element {
  const [view, setView] = useState<View>('dashboard')

  return (
    <div className="shell">
      <Backdrop />
      <nav className="side" aria-label="Screens">
        <span className="brand">Business Finance Agent</span>
        <SlideGroup
          items={VIEWS}
          value={view}
          onSelect={setView}
          label="Screens"
          variant="nav"
          vertical
        />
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
