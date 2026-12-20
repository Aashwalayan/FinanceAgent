import { useCallback, useEffect, useState } from 'react'
import Backdrop from './components/Backdrop'
import SlideGroup from './components/SlideGroup'
import Alerts from './screens/Alerts'
import Dashboard from './screens/Dashboard'
import Payees from './screens/Payees'
import Transactions from './screens/Transactions'
import Statements from './screens/Statements'
import Settings from './screens/Settings'

type View = 'dashboard' | 'statements' | 'alerts' | 'payees' | 'transactions' | 'settings'

const VIEWS: { id: View; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'statements', label: 'Statements' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'payees', label: 'Payees' },
  { id: 'settings', label: 'Settings' }
]

// Layers, bottom to top: the window background, gold blobs, glare, then the menu and screens on translucent panels.
export default function App(): React.JSX.Element {
  const [view, setView] = useState<View>('dashboard')
  const [accounts, setAccounts] = useState<AccountInfo[]>([])
  const [account, setAccount] = useState<number | null>(null) // null = every account together
  const [license, setLicense] = useState<LicenseStatus | null>(null)

  const refreshAccounts = useCallback((): void => {
    window.api.listAccounts().then((list) => {
      setAccounts(list)
      setAccount((cur) => (cur !== null && !list.some((a) => a.id === cur) ? null : cur))
    })
  }, [])
  useEffect(refreshAccounts, [refreshAccounts])

  // Checked again whenever you move between screens, so a new key or a used-up trial shows at once
  useEffect(() => {
    window.api.getLicense().then(setLicense)
  }, [view])

  return (
    <div className="shell">
      <Backdrop />
      <nav className="side" aria-label="Screens">
        <span className="brand">Business Finance Agent</span>
        {accounts.length > 1 && (
          <label className="acct-pick">
            Showing
            <select
              aria-label="Account"
              value={account ?? ''}
              onChange={(e) => setAccount(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">All accounts</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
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
        {license?.banner && (
          <div className="banner" role="status">
            <span>{license.message}</span>
            {view !== 'settings' && (
              <button className="btn ghost" onClick={() => setView('settings')}>
                Enter license key
              </button>
            )}
          </div>
        )}
        {/* Dashboard and Alerts load fresh each time you open them. Statements stays mounted so
            the last result is still there when you come back. */}
        {view === 'dashboard' && (
          <Dashboard key={account ?? 'all'} go={setView} accountId={account} />
        )}
        <div hidden={view !== 'statements'}>
          <Statements accounts={accounts} onAccountsChanged={refreshAccounts} />
        </div>
        {view === 'alerts' && <Alerts />}
        {view === 'payees' && <Payees />}
        {view === 'settings' && <Settings />}
        {view === 'transactions' && <Transactions key={account ?? 'all'} accountId={account} />}
      </div>
    </div>
  )
}
