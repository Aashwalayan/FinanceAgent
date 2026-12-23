import { useEffect, useState } from 'react'
import SlideGroup from '../components/SlideGroup'
import TelegramSetup from '../components/TelegramSetup'

type Level = AlertSettings['sensitivity']

const LEVELS: { id: Level; label: string }[] = [
  { id: 'quiet', label: 'Fewer alerts' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'sensitive', label: 'More alerts' }
]

const EXPLAIN: Record<Level, string> = {
  quiet:
    'Only clearly unusual payments: about 4 times what a payee usually gets, or 8 times your typical payment when the payee is not shown. Needs more history before judging.',
  balanced:
    'Recommended. About 3 times what a payee usually gets, or 5 times your typical payment when the payee is not shown.',
  sensitive:
    'Flags smaller differences: 2 times and 3 times, and starts judging after less history. Expect more false alarms.'
}

export default function Settings(): React.JSX.Element {
  const [saved, setSaved] = useState<AlertSettings | null>(null)
  const [level, setLevel] = useState<Level>('balanced')
  const [minimum, setMinimum] = useState('1000')
  const [note, setNote] = useState<string | null>(null)
  const [backupNote, setBackupNote] = useState<string | null>(null)
  const [license, setLicense] = useState<LicenseStatus | null>(null)
  const [keyText, setKeyText] = useState('')
  const [keyNote, setKeyNote] = useState<string | null>(null)
  const [aiOn, setAiOn] = useState(false)

  useEffect(() => {
    window.api.getLicense().then(setLicense)
    window.api.aiConsent().then(setAiOn)
  }, [])

  useEffect(() => {
    window.api.getSettings().then((s) => {
      setSaved(s)
      setLevel(s.sensitivity)
      setMinimum(String(s.minAmountRupees))
    })
  }, [])

  const rupees = Number(minimum)
  const valid = Number.isInteger(rupees) && rupees >= 1 && rupees <= 10_000_000
  const changed =
    saved !== null && (saved.sensitivity !== level || saved.minAmountRupees !== rupees)

  const save = async (): Promise<void> => {
    const next = { sensitivity: level, minAmountRupees: rupees }
    const res = await window.api.saveSettings(next)
    if (res.status === 'invalid') {
      setNote('That could not be saved. Check the amount.')
      return
    }
    setSaved(next)
    setNote(
      `Saved. Your payments were checked again and found ${res.newAlerts} new ${res.newAlerts === 1 ? 'alert' : 'alerts'}. Alerts you already have stay until you decide on them.`
    )
  }

  const activate = async (): Promise<void> => {
    const r = await window.api.addLicenseKey(keyText)
    if (r.status === 'ok') {
      setLicense(r.license)
      setKeyText('')
      setKeyNote('License key accepted. Thank you.')
    } else {
      setKeyNote(
        r.status === 'expired'
          ? 'That key ended some time ago. Ask us for a current one.'
          : 'That key was not recognised. Check that you copied all of it, with no extra characters.'
      )
    }
  }

  const backup = async (): Promise<void> => {
    const r = await window.api.backupData()
    setBackupNote(
      r.status === 'saved'
        ? `Saved to ${r.path}`
        : r.status === 'error'
          ? 'The backup could not be saved. Try another folder.'
          : null
    )
  }

  return (
    <main className="screen">
      <h1>Settings</h1>
      <p className="lede">
        Choose how easily the app raises an alert. An alert is only a prompt to look, so this is
        about how many prompts you want.
      </p>

      <section className="setting">
        <h2>License</h2>
        <p>{license ? license.message : ''}</p>
        {license?.state === 'trial' || license?.state === 'trial_ended' ? (
          <p className="muted">
            The trial lasts 14 days and 5 statements, and covers 2 accounts. After that you can
            still look at everything and export it, but not add new statements.
          </p>
        ) : null}
        <label>
          License key
          <input
            className="keybox"
            value={keyText}
            placeholder="Paste your key here"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setKeyText(e.target.value)}
          />
        </label>
        <div className="tools">
          <button className="btn" disabled={!keyText.trim()} onClick={() => void activate()}>
            Activate
          </button>
        </div>
        {keyNote && <p className="muted">{keyNote}</p>}
      </section>

      {license?.ai && (
        <section className="setting">
          <h2>AI explanations</h2>
          <label className="check">
            <input
              type="checkbox"
              checked={aiOn}
              onChange={(e) => window.api.setAiConsent(e.target.checked).then(setAiOn)}
            />
            Allow AI explanations for alerts
          </label>
          <p className="muted">
            When you ask for one, a few numbers about that payment (the amount, how it compares with
            the usual, and the kind of payee) are sent to our service. Names, the bank&apos;s text
            and account details are never sent. The alert itself always comes from fixed rules; the
            AI only puts it into words.
          </p>
        </section>
      )}

      <TelegramSetup />

      <section className="setting">
        <h2>How many alerts</h2>
        <SlideGroup
          className="filters"
          variant="toggle"
          label="How many alerts"
          items={LEVELS}
          value={level}
          onSelect={setLevel}
        />
        <p>{EXPLAIN[level]}</p>
      </section>

      <section className="setting">
        <h2>Smallest payment to check</h2>
        <label>
          Rupees
          <input
            type="number"
            min={1}
            max={10000000}
            step={100}
            value={minimum}
            aria-invalid={!valid}
            onChange={(e) => setMinimum(e.target.value)}
          />
        </label>
        <p className="muted">
          Payments below this are never alerted on, however unusual. A shop with small everyday
          payments may want this lower.
        </p>
      </section>

      <div className="tools">
        <button className="btn" disabled={!valid || !changed} onClick={() => void save()}>
          Save settings
        </button>
      </div>
      {note && <p className="muted">{note}</p>}

      <section className="setting">
        <h2>Backup</h2>
        <p>
          Everything lives on this computer only. Save a copy to a USB drive or another folder now
          and then, so a broken disk does not take your history with it. The copy includes your
          payments, payees, alerts and settings.
        </p>
        <button className="btn ghost" onClick={() => void backup()}>
          Save a backup copy
        </button>
        {backupNote && <p className="muted">{backupNote}</p>}
      </section>
    </main>
  )
}
