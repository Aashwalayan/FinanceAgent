import { listAlerts, setAlertStatus, type AlertItem, type AlertStatus } from '../alerts'
import type { Db } from '../db'
import { todayISO } from '../license'
import { formatPaise } from '../money'
import { TelegramError, type Button, type TgApi, type TgUpdate } from './api'
import { getTelegram, linkChat, setLastSummary, setOffset, wrongCode } from './state'
import { buildWeeklySummary, mondayOnOrBefore } from './summary'

const TITLES: Record<string, string> = {
  unusual_amount: 'Unusual amount',
  new_payee_large: 'Large payment to a new payee',
  duplicate_payment: 'Possible duplicate payment',
  possible_duplicate: 'Possible duplicate payment',
  changed_identifier: 'Payee paid through a new account',
  large_payment: 'Large payment'
}

const HELP =
  'I send your new alerts and a summary every Monday.\n\nSend /alerts to see the alerts still open, or /summary for last week now.'

function niceDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

export function alertText(a: AlertItem): string {
  const sev = a.severity === 'high' ? 'High' : a.severity === 'medium' ? 'Medium' : 'Low'
  return [
    `${sev}: ${TITLES[a.rule] ?? 'Unusual payment'}`,
    `${formatPaise(a.amountPaise)} on ${niceDate(a.date)}${a.counterparty ? ` (${a.counterparty})` : ''}`,
    '',
    a.reason
  ].join('\n')
}

const decisionButtons = (id: number): Button[][] => [
  [
    { text: 'Expected', data: `d:${id}:e` },
    { text: 'Suspicious', data: `d:${id}:s` }
  ]
]

// ---- new alerts ----

const MAX_PER_RUN = 10

// Sends alerts that have not been sent yet, newest-risk first, and remembers each one so it is
// only ever sent once. If sending fails part-way the rest are tried again next time. Alerts the
// owner already decided in the app are skipped quietly.
export async function notifyNewAlerts(db: Db, api: TgApi): Promise<number> {
  const s = getTelegram(db)
  if (s.chatId === null || !s.alerts) return 0

  db.prepare("UPDATE alerts SET notified = 1 WHERE notified = 0 AND status != 'open'").run()
  const pending = new Set(
    (
      db.prepare('SELECT id FROM alerts WHERE notified = 0').all() as unknown as { id: number }[]
    ).map((r) => r.id)
  )
  if (pending.size === 0) return 0

  const todo = listAlerts(db, 'open').filter((a) => pending.has(a.id))
  const mark = db.prepare('UPDATE alerts SET notified = 1 WHERE id = ?')
  let sent = 0
  try {
    for (const a of todo.slice(0, MAX_PER_RUN)) {
      await api.sendMessage(s.chatId, alertText(a), decisionButtons(a.id))
      mark.run(a.id)
      sent++
    }
    const rest = todo.slice(MAX_PER_RUN)
    if (rest.length > 0) {
      await api.sendMessage(
        s.chatId,
        `And ${rest.length} more new ${rest.length === 1 ? 'alert' : 'alerts'}. Open the app to see them, or send /alerts.`
      )
      for (const a of rest) mark.run(a.id)
    }
  } catch {
    // leave the rest unsent; they go out on the next attempt
  }
  return sent
}

// ---- Monday summary ----

// Sends last week's summary once, on or after Monday, as soon as the app is open. Returns whether
// one was sent.
export async function maybeSendWeeklySummary(
  db: Db,
  api: TgApi,
  today: string = todayISO()
): Promise<boolean> {
  const s = getTelegram(db)
  if (s.chatId === null || !s.weekly) return false
  const monday = mondayOnOrBefore(today)
  if (s.lastSummary !== null && s.lastSummary >= monday) return false
  try {
    await api.sendMessage(s.chatId, buildWeeklySummary(db, monday))
  } catch {
    return false
  }
  setLastSummary(db, monday)
  return true
}

// ---- what the owner sends us ----

export async function processUpdate(db: Db, api: TgApi, u: TgUpdate): Promise<void> {
  const s = getTelegram(db)

  const cq = u.callback_query
  if (cq) {
    const chat = cq.message?.chat
    // Only the linked private chat may decide on alerts
    if (
      !chat ||
      chat.type !== 'private' ||
      s.chatId === null ||
      chat.id !== s.chatId ||
      cq.from.id !== s.chatId
    ) {
      return
    }
    const m = /^d:(\d+):([es])$/.exec(cq.data ?? '')
    if (!m) return
    const id = Number(m[1])
    const status: AlertStatus = m[2] === 'e' ? 'expected' : 'suspicious'
    const alert = listAlerts(db).find((a) => a.id === id)
    let note = 'Already decided in the app.'
    if (alert && alert.status === 'open') {
      setAlertStatus(db, id, status)
      note = `Marked as ${status}.`
      const quiet = listAlerts(db, 'expected').find((a) => a.id === id)?.quiet
      if (quiet) note += ` Similar payments up to ${formatPaise(quiet.limitPaise)} will stay quiet.`
    }
    await api.answerCallback(cq.id, note)
    if (cq.message) await api.clearButtons(chat.id, cq.message.message_id).catch(() => undefined)
    return
  }

  const msg = u.message
  if (!msg || msg.chat.type !== 'private') return
  const text = (msg.text ?? '').trim()

  const start = /^\/start(?:@\w+)?(?:\s+(\d{6}))?$/.exec(text)
  if (s.chatId === null) {
    // Not linked yet: the only thing we answer is the pairing code
    if (!start) return
    if (start[1] && s.pairCode !== null && start[1] === s.pairCode) {
      linkChat(db, msg.chat.id, todayISO())
      await api.sendMessage(
        msg.chat.id,
        `Connected. New alerts will come here, with buttons to mark them Expected or Suspicious, and a summary every Monday.\n\n${HELP}`
      )
    } else if (start[1]) {
      wrongCode(db)
      await api.sendMessage(
        msg.chat.id,
        'That code did not match. Check the code shown in the app, in Settings.'
      )
    } else {
      await api.sendMessage(
        msg.chat.id,
        'To connect, send /start followed by the 6-digit code shown in the app, in Settings.'
      )
    }
    return
  }

  // Linked: only that chat is listened to; everyone else is ignored
  if (msg.chat.id !== s.chatId) return

  if (/^\/alerts(?:@\w+)?$/.test(text)) {
    const open = listAlerts(db, 'open')
    if (open.length === 0) {
      await api.sendMessage(s.chatId, 'Nothing to check right now.')
      return
    }
    for (const a of open.slice(0, 5))
      await api.sendMessage(s.chatId, alertText(a), decisionButtons(a.id))
    if (open.length > 5)
      await api.sendMessage(s.chatId, `And ${open.length - 5} more. Open the app to see them.`)
  } else if (/^\/summary(?:@\w+)?$/.test(text)) {
    await api.sendMessage(s.chatId, buildWeeklySummary(db, mondayOnOrBefore(todayISO())))
  } else {
    await api.sendMessage(s.chatId, HELP)
  }
}

// ---- the polling loop ----

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(t)
      resolve()
    })
  })

interface PollHooks {
  onError?: (e: unknown) => void
  onOk?: () => void
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

// Asks Telegram for new messages again and again until stopped. It uses long polling (Telegram
// holds the request open until something arrives), so it needs no public address and works from
// a PC at a shop. Where it left off is saved, so nothing is handled twice after a restart.
export async function runPoller(
  db: Db,
  api: TgApi,
  signal: AbortSignal,
  hooks: PollHooks = {}
): Promise<void> {
  const sleep = hooks.sleep ?? wait
  let delay = 2000
  while (!signal.aborted) {
    try {
      const updates = await api.getUpdates(getTelegram(db).offset, 25, signal)
      hooks.onOk?.()
      delay = 2000
      for (const u of updates) {
        try {
          await processUpdate(db, api, u)
        } catch (e) {
          hooks.onError?.(e) // one bad message must not stop the rest
        }
        setOffset(db, u.update_id + 1)
      }
    } catch (e) {
      if (signal.aborted) break
      hooks.onError?.(e)
      // A rejected token will not fix itself: stop instead of asking every few seconds
      if (e instanceof TelegramError && (e.code === 401 || e.code === 404)) break
      await sleep(delay, signal)
      delay = Math.min(delay * 2, 60_000)
    }
  }
}
