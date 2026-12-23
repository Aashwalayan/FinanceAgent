import { useCallback, useEffect, useState } from 'react'

// Connecting the app to a Telegram bot so new alerts and the Monday summary reach the owner's phone.
export default function TelegramSetup(): React.JSX.Element {
  const [st, setSt] = useState<TelegramStatus | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  const refresh = useCallback((): void => {
    window.api.telegramStatus().then(setSt)
  }, [])

  // While waiting for the owner to press Start in Telegram, check every few seconds
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 3000)
    return () => clearInterval(t)
  }, [refresh])

  const connect = async (): Promise<void> => {
    setBusy(true)
    setNote(null)
    const r = await window.api.telegramConnect(token)
    setBusy(false)
    if (r.status === 'ok') setToken('')
    else
      setNote(
        r.status === 'bad_format'
          ? 'That does not look like a bot token. It should look like 123456789:AAH... (numbers, a colon, then letters and numbers). Copy the whole line from BotFather.'
          : r.status === 'rejected'
            ? 'Telegram says that token is not valid. It may be mistyped or replaced. In BotFather, send /mybots, choose your bot, then API Token, and copy the current one.'
            : 'Could not reach Telegram. Check the internet connection and try again.'
      )
    refresh()
  }

  const test = async (): Promise<void> => {
    const r = await window.api.telegramTest()
    setNote(
      r === 'sent'
        ? 'Test message sent. Check Telegram.'
        : r === 'not_linked'
          ? 'Telegram is not connected yet.'
          : 'The test message could not be sent. Check the internet connection.'
    )
  }

  if (!st) return <section className="setting" />

  return (
    <section className="setting">
      <h2>Telegram alerts</h2>

      {st.state === 'off' && (
        <>
          <p>
            Get new alerts on your phone, with buttons to mark them Expected or Suspicious, and a
            short summary every Monday. It runs from this computer, so it works while the app is
            open.
          </p>
          <ol className="steps">
            <li>
              In Telegram, search for <b>BotFather</b> and send it <b>/newbot</b>.
            </li>
            <li>Choose a name and a username for your bot. BotFather then gives you a token.</li>
            <li>Paste the token here.</li>
          </ol>
          <label>
            Bot token
            <input
              className="tgtoken"
              value={token}
              placeholder="123456789:AA..."
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <div className="tools">
            <button className="btn" disabled={busy || !token.trim()} onClick={() => void connect()}>
              {busy ? 'Connecting...' : 'Connect'}
            </button>
          </div>
        </>
      )}

      {st.state === 'waiting' && (
        <>
          <p>
            Bot <b>@{st.bot}</b> is ready. One last step: in Telegram, open <b>@{st.bot}</b>, press{' '}
            <b>Start</b>, and send this message:
          </p>
          <p>
            <span className="code">/start {st.code}</span>
          </p>
          <p className="muted">This page updates by itself once the bot has heard from you.</p>
          <div className="tools">
            <button
              className="btn ghost"
              onClick={() => window.api.telegramNewCode().then(refresh)}
            >
              New code
            </button>
            <button
              className="btn ghost"
              onClick={() => window.api.telegramDisconnect().then(refresh)}
            >
              Cancel
            </button>
          </div>
        </>
      )}

      {st.state === 'linked' && (
        <>
          <p>
            Connected to your Telegram through <b>@{st.bot}</b>.
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={st.alerts}
              onChange={(e) => window.api.telegramSet({ alerts: e.target.checked }).then(setSt)}
            />
            Send new alerts
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={st.weekly}
              onChange={(e) => window.api.telegramSet({ weekly: e.target.checked }).then(setSt)}
            />
            Send a summary every Monday
          </label>
          <div className="tools">
            <button className="btn ghost" onClick={() => void test()}>
              Send a test message
            </button>
            <button
              className="btn ghost"
              onClick={() => window.api.telegramDisconnect().then(refresh)}
            >
              Disconnect
            </button>
          </div>
          <p className="muted">
            Messages include payee names and amounts, so keep this chat private. They are sent only
            while this app is open on your computer.
          </p>
        </>
      )}

      {st.problem && <p className="muted">{st.problem}</p>}
      {note && <p className="muted">{note}</p>}
    </section>
  )
}
