import { describe, it, expect } from 'vitest'
import { listAlerts } from '../alerts'
import { openDb, type Db } from '../db'
import { runDetection } from '../detect/run'
import { seedDemoData } from '../seed'
import { telegramApi, TelegramError, type Button, type TgApi, type TgUpdate } from './api'
import { maybeSendWeeklySummary, notifyNewAlerts, processUpdate, runPoller } from './bot'
import { cleanToken, TelegramHub } from './hub'
import { getTelegram, linkChat, saveConnection, setAlertsOn, setWeeklyOn } from './state'
import { buildWeeklySummary, mondayOnOrBefore } from './summary'

const CHAT = 4242
const MONDAY = '2026-11-23'

interface Sent {
  chat: number
  text: string
  buttons?: Button[][]
}

function fakeApi(
  over: Partial<TgApi> = {}
): TgApi & { sent: Sent[]; answers: string[]; cleared: number } {
  const sent: Sent[] = []
  const answers: string[] = []
  const state = { cleared: 0 }
  const api = {
    sent,
    answers,
    get cleared() {
      return state.cleared
    },
    getMe: async () => ({ username: 'shop_bot' }),
    deleteWebhook: async () => undefined,
    getUpdates: async () => [],
    sendMessage: async (chat: number, text: string, buttons?: Button[][]) => {
      sent.push({ chat, text, buttons })
    },
    answerCallback: async (_id: string, text: string) => {
      answers.push(text)
    },
    clearButtons: async () => {
      state.cleared++
    },
    ...over
  }
  return api as unknown as TgApi & { sent: Sent[]; answers: string[]; cleared: number }
}

const msg = (chat: number, text: string, id = 1): TgUpdate => ({
  update_id: id,
  message: { message_id: id, text, chat: { id: chat, type: 'private' } }
})
const press = (chat: number, data: string, id = 1, from = chat): TgUpdate => ({
  update_id: id,
  callback_query: {
    id: `cb${id}`,
    data,
    from: { id: from },
    message: { message_id: 9, chat: { id: chat, type: 'private' } }
  }
})

// A business with the four demo alerts, then a connected bot waiting for its code
function setup(): { db: Db; code: string } {
  const db = openDb(':memory:')
  seedDemoData(db)
  runDetection(db)
  const code = saveConnection(db, 'enc:abc', 'shop_bot')
  return { db, code }
}
function linked(): Db {
  const { db, code } = setup()
  linkChat(db, CHAT, MONDAY)
  void code
  return db
}

describe('telegram client', () => {
  it('sends the right requests and reads replies', async () => {
    const seen: { url: string; body: Record<string, unknown> }[] = []
    const fake = (async (url: string, init: RequestInit) => {
      seen.push({ url, body: JSON.parse(String(init.body)) })
      return new Response(
        JSON.stringify({ ok: true, result: url.endsWith('getMe') ? { username: 'b' } : [] })
      )
    }) as unknown as typeof fetch
    const api = telegramApi('123:TOKEN', fake)
    expect((await api.getMe()).username).toBe('b')
    await api.getUpdates(7, 25)
    await api.sendMessage(5, 'hi', [[{ text: 'Yes', data: 'd:1:e' }]])
    expect(seen[0].url).toBe('https://api.telegram.org/bot123:TOKEN/getMe')
    expect(seen[1].body).toEqual({
      offset: 7,
      timeout: 25,
      allowed_updates: ['message', 'callback_query']
    })
    expect(seen[2].body).toEqual({
      chat_id: 5,
      text: 'hi',
      reply_markup: { inline_keyboard: [[{ text: 'Yes', callback_data: 'd:1:e' }]] }
    })
  })

  it('turns Telegram errors into one error type, without leaking the token', async () => {
    const bad = (async () =>
      new Response(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }), {
        status: 401
      })) as unknown as typeof fetch
    const err = await telegramApi('123:SECRETTOKEN', bad)
      .getMe()
      .catch((e) => e)
    expect(err).toBeInstanceOf(TelegramError)
    expect(err.code).toBe(401)
    expect(String(err.message)).not.toMatch(/SECRETTOKEN/)
  })
})

describe('connecting a chat', () => {
  it('links with the right code, and sends only alerts found from then on', async () => {
    const { db, code } = setup()
    const api = fakeApi()
    await processUpdate(db, api, msg(CHAT, `/start ${code}`))
    expect(getTelegram(db)).toMatchObject({ chatId: CHAT, pairCode: null })
    expect(api.sent[0].text).toMatch(/^Connected/)
    expect(await notifyNewAlerts(db, api)).toBe(0) // the four existing alerts are not sent
    expect(api.sent).toHaveLength(1)
  })

  it('refuses a wrong code, and gives up on the code after five wrong tries', async () => {
    const { db, code } = setup()
    const api = fakeApi()
    for (let i = 0; i < 5; i++) await processUpdate(db, api, msg(999, '/start 000000', i + 1))
    expect(getTelegram(db).chatId).toBeNull()
    expect(getTelegram(db).pairCode).toBeNull() // cancelled
    await processUpdate(db, api, msg(CHAT, `/start ${code}`, 9)) // even the right one now fails
    expect(getTelegram(db).chatId).toBeNull()
  })

  it('does nothing for a stranger who is not linked and sends no code', async () => {
    const { db } = setup()
    const api = fakeApi()
    await processUpdate(db, api, msg(55, 'hello'))
    expect(api.sent).toEqual([])
  })

  it('ignores groups and other chats once linked', async () => {
    const db = linked()
    const api = fakeApi()
    await processUpdate(db, api, msg(777, '/alerts'))
    await processUpdate(db, api, {
      update_id: 2,
      message: { message_id: 2, text: '/alerts', chat: { id: CHAT, type: 'group' } }
    })
    expect(api.sent).toEqual([])
  })
})

describe('new alerts', () => {
  it('are sent once each, with buttons, and the numbers and payee', async () => {
    const db = linked()
    db.prepare("UPDATE alerts SET notified = 0 WHERE rule = 'unusual_amount'").run()
    const api = fakeApi()
    expect(await notifyNewAlerts(db, api)).toBe(1)
    expect(api.sent[0].chat).toBe(CHAT)
    expect(api.sent[0].text).toMatch(/Unusual amount/)
    expect(api.sent[0].text).toMatch(/₹85,000\.00/)
    expect(api.sent[0].text).toMatch(/SUPPLIER X/)
    expect(api.sent[0].buttons?.[0].map((b) => b.text)).toEqual(['Expected', 'Suspicious'])
    expect(await notifyNewAlerts(db, api)).toBe(0) // never twice
  })

  it('stay unsent if sending fails, and go out next time', async () => {
    const db = linked()
    db.prepare('UPDATE alerts SET notified = 0').run()
    const down = fakeApi({
      sendMessage: async () => {
        throw new Error('offline')
      }
    })
    expect(await notifyNewAlerts(db, down)).toBe(0)
    const up = fakeApi()
    expect(await notifyNewAlerts(db, up)).toBe(4)
  })

  it('skip ones already decided in the app, and cap a big batch', async () => {
    const db = linked()
    db.prepare('UPDATE alerts SET notified = 0').run()
    const first = listAlerts(db)[0]
    db.prepare("UPDATE alerts SET status = 'expected' WHERE id = ?").run(first.id)
    const api = fakeApi()
    expect(await notifyNewAlerts(db, api)).toBe(3)
    // a big batch: 25 more open alerts
    for (let i = 0; i < 25; i++) {
      db.prepare(
        "INSERT INTO alerts (transaction_id, rule, severity, reason, evidence_json) VALUES (1, 'large_payment', 'low', ?, '{}')"
      ).run(`extra ${i}`)
    }
    const big = fakeApi()
    expect(await notifyNewAlerts(db, big)).toBe(10)
    expect(big.sent.at(-1)!.text).toMatch(/^And 15 more/)
    expect(await notifyNewAlerts(db, fakeApi())).toBe(0)
  })

  it('are not sent when switched off, and switching on starts from now', async () => {
    const db = linked()
    setAlertsOn(db, false)
    db.prepare('UPDATE alerts SET notified = 0').run()
    const api = fakeApi()
    expect(await notifyNewAlerts(db, api)).toBe(0)
    setAlertsOn(db, true)
    expect(await notifyNewAlerts(db, api)).toBe(0) // nothing from the quiet period is dumped on them
  })
})

describe('deciding from the phone', () => {
  it('marks the alert and says what it will now keep quiet', async () => {
    const db = linked()
    const id = listAlerts(db).find((a) => a.rule === 'unusual_amount')!.id
    const api = fakeApi()
    await processUpdate(db, api, press(CHAT, `d:${id}:e`))
    expect(listAlerts(db, 'expected').map((a) => a.id)).toContain(id)
    expect(api.answers[0]).toMatch(
      /Marked as expected\. Similar payments up to ₹1,06,250\.00 will stay quiet/
    )
    expect(api.cleared).toBe(1)
  })

  it('works for Suspicious, and says so if it was already decided', async () => {
    const db = linked()
    const id = listAlerts(db)[0].id
    const api = fakeApi()
    await processUpdate(db, api, press(CHAT, `d:${id}:s`))
    expect(listAlerts(db, 'suspicious').map((a) => a.id)).toEqual([id])
    await processUpdate(db, api, press(CHAT, `d:${id}:e`, 2))
    expect(api.answers[1]).toBe('Already decided in the app.')
    expect(listAlerts(db, 'suspicious').map((a) => a.id)).toEqual([id]) // unchanged
  })

  it('ignores presses from other chats, junk data and missing alerts', async () => {
    const db = linked()
    const id = listAlerts(db)[0].id
    const api = fakeApi()
    await processUpdate(db, api, press(777, `d:${id}:e`))
    await processUpdate(db, api, press(CHAT, `d:${id}:e`, 2, 888)) // pressed by someone else
    await processUpdate(db, api, press(CHAT, 'drop table', 3))
    await processUpdate(db, api, press(CHAT, 'd:99999:e', 4))
    expect(listAlerts(db, 'open')).toHaveLength(4)
    expect(api.answers).toEqual(['Already decided in the app.']) // only the unknown alert got an answer
  })

  it('lists open alerts on /alerts', async () => {
    const db = linked()
    const api = fakeApi()
    await processUpdate(db, api, msg(CHAT, '/alerts'))
    expect(api.sent).toHaveLength(4)
    expect(api.sent.every((s) => s.buttons)).toBe(true)
  })
})

describe('Monday summary', () => {
  it('finds the Monday on or before a date', () => {
    expect(mondayOnOrBefore('2026-11-23')).toBe('2026-11-23')
    expect(mondayOnOrBefore('2026-11-26')).toBe('2026-11-23')
    expect(mondayOnOrBefore('2026-11-29')).toBe('2026-11-23') // Sunday
    expect(mondayOnOrBefore('2026-11-30')).toBe('2026-11-30')
  })

  it('reports the previous seven days from the saved payments', () => {
    const { db } = setup()
    const text = buildWeeklySummary(db, '2026-11-23')
    expect(text).toMatch(/^Your week, 16 Nov to 22 Nov/)
    expect(text).toMatch(/Money in: ₹/)
    expect(text).toMatch(/Biggest payment out: ₹85,000\.00 on 18 Nov to SUPPLIER X/)
    expect(text).toMatch(/Alerts to check: 4/)
  })

  it('says so when there are no payments, and nudges when the statement is old', () => {
    const { db } = setup()
    const empty = buildWeeklySummary(db, '2027-02-01')
    expect(empty).toMatch(/No payments were recorded this week/)
    expect(empty).toMatch(/latest statement ends on 25 Nov 2026/)
    expect(buildWeeklySummary(openDb(':memory:'), MONDAY)).toMatch(
      /No statements have been added yet/
    )
  })

  it('goes out once per week, catches up mid-week, and not before the first Monday', async () => {
    const db = linked() // linked on Monday 23 Nov: first summary is the next Monday
    const api = fakeApi()
    expect(await maybeSendWeeklySummary(db, api, '2026-11-25')).toBe(false)
    expect(await maybeSendWeeklySummary(db, api, '2026-11-30')).toBe(true)
    expect(await maybeSendWeeklySummary(db, api, '2026-11-30')).toBe(false)
    expect(await maybeSendWeeklySummary(db, api, '2026-12-02')).toBe(false)
    // the app was shut over the next Monday and opened on Wednesday: still sent
    expect(await maybeSendWeeklySummary(db, api, '2026-12-09')).toBe(true)
    expect(api.sent).toHaveLength(2)
  })

  it('is not sent when off, and retries if sending failed', async () => {
    const db = linked()
    setWeeklyOn(db, false, MONDAY)
    expect(await maybeSendWeeklySummary(db, fakeApi(), '2026-12-07')).toBe(false)
    setWeeklyOn(db, true, '2026-11-25')
    const down = fakeApi({
      sendMessage: async () => {
        throw new Error('offline')
      }
    })
    expect(await maybeSendWeeklySummary(db, down, '2026-12-07')).toBe(false)
    expect(await maybeSendWeeklySummary(db, fakeApi(), '2026-12-07')).toBe(true)
  })

  it('answers /summary on demand', async () => {
    const db = linked()
    const api = fakeApi()
    await processUpdate(db, api, msg(CHAT, '/summary'))
    expect(api.sent[0].text).toMatch(/^Your week/)
  })
})

describe('the polling loop', () => {
  it('handles messages in order, remembers where it got to, and survives a bad one', async () => {
    const { db, code } = setup()
    const ctrl = new AbortController()
    const batches: TgUpdate[][] = [
      [msg(CHAT, `/start ${code}`, 10), msg(CHAT, '/summary', 11), msg(CHAT, '/help', 12)],
      []
    ]
    const api = fakeApi({
      getUpdates: async () => {
        const next = batches.shift()
        if (!next) {
          ctrl.abort()
          return []
        }
        return next
      },
      sendMessage: async (chat: number, text: string) => {
        if (text.startsWith('Your week')) throw new Error('send failed')
        api.sent.push({ chat, text })
      }
    })
    const errors: unknown[] = []
    await runPoller(db, api, ctrl.signal, { onError: (e) => errors.push(e) })
    expect(getTelegram(db)).toMatchObject({ chatId: CHAT, offset: 13 })
    expect(errors).toHaveLength(1) // the failed /summary
    expect(api.sent.map((s) => s.text.slice(0, 9))).toEqual(['Connected', 'I send yo'])
  })

  it('waits and retries after a network error, and stops on a rejected token', async () => {
    const { db } = setup()
    const ctrl = new AbortController()
    let calls = 0
    const waits: number[] = []
    const api = fakeApi({
      getUpdates: async () => {
        calls++
        if (calls < 3) throw new Error('network')
        ctrl.abort()
        return []
      }
    })
    await runPoller(db, api, ctrl.signal, { sleep: async (ms) => void waits.push(ms) })
    expect(calls).toBe(3)
    expect(waits).toEqual([2000, 4000])

    const revoked = fakeApi({
      getUpdates: async () => {
        throw new TelegramError(401, 'Unauthorized')
      }
    })
    await runPoller(db, revoked, new AbortController().signal) // returns instead of looping forever
  })
})

describe('the hub', () => {
  function hubWith(api: TgApi, db: Db = openDb(':memory:')): TelegramHub {
    return new TelegramHub({
      db,
      protect: (p) => `enc:${p}`,
      reveal: (s) => (s.startsWith('enc:') ? s.slice(4) : null),
      makeApi: () => api,
      today: () => MONDAY,
      checkEveryMs: 10_000_000
    })
  }
  const TOKEN = '123456789:AAHabcdefghijklmnopqrstuvwxyz012345'

  it('takes the token out of the usual copy mistakes', () => {
    const forms = [
      TOKEN,
      `  ${TOKEN}\n`,
      `"${TOKEN}"`,
      `bot${TOKEN}`,
      `https://api.telegram.org/bot${TOKEN}/getMe`,
      `${TOKEN.slice(0, 15)} ${TOKEN.slice(15)}`, // a space or line break in the middle
      `${TOKEN.slice(0, 10)}\n${TOKEN.slice(10)}`
    ]
    for (const f of forms) expect(cleanToken(f)).toBe(TOKEN)
  })

  it('connects a bot, stores the token protected, and waits for the code', async () => {
    const db = openDb(':memory:')
    const hub = hubWith(fakeApi(), db)
    expect(hub.status()).toMatchObject({ state: 'off', code: null })
    const r = await hub.connect(`  ${TOKEN}  `)
    expect(r).toMatchObject({ status: 'ok', bot: 'shop_bot' })
    expect(getTelegram(db).token).toBe(`enc:${TOKEN}`) // never stored as typed
    const st = hub.status()
    expect(st).toMatchObject({ state: 'waiting', bot: 'shop_bot' })
    expect(st.code).toMatch(/^\d{6}$/)
    hub.stop()
  })

  it('rejects a badly formed token, a token Telegram refuses, and an unreachable Telegram', async () => {
    const hub = hubWith(fakeApi())
    expect(await hub.connect('not a token')).toEqual({ status: 'bad_format' })
    const refused = hubWith(
      fakeApi({
        getMe: async () => {
          throw new TelegramError(401, 'Unauthorized')
        }
      })
    )
    expect(await refused.connect(TOKEN)).toEqual({ status: 'rejected' })
    const offline = hubWith(
      fakeApi({
        getMe: async () => {
          throw new Error('offline')
        }
      })
    )
    expect(await offline.connect(TOKEN)).toEqual({ status: 'unreachable' })
    expect(offline.status().state).toBe('off')
  })

  it('shows linked, sends a test, notifies, and disconnects cleanly', async () => {
    const db = openDb(':memory:')
    seedDemoData(db)
    runDetection(db)
    const api = fakeApi()
    const hub = hubWith(api, db)
    await hub.connect(TOKEN)
    linkChat(db, CHAT, MONDAY)
    expect(hub.status().state).toBe('linked')
    expect(await hub.sendTest()).toBe('sent')
    db.prepare("UPDATE alerts SET notified = 0 WHERE rule = 'duplicate_payment'").run()
    expect(await hub.notify()).toBe(1)
    hub.setOptions({ alerts: false, weekly: false })
    expect(hub.status()).toMatchObject({ alerts: false, weekly: false })
    hub.disconnect()
    expect(hub.status().state).toBe('off')
    expect(getTelegram(db).token).toBeNull()
    expect(await hub.sendTest()).toBe('not_linked')
  })

  it('starts listening again from a saved token when the app reopens', async () => {
    const db = openDb(':memory:')
    saveConnection(db, `enc:${TOKEN}`, 'shop_bot')
    let polled = 0
    const api = fakeApi({
      getUpdates: async (_o, _t, signal) => {
        polled++
        await new Promise((r) => signal?.addEventListener('abort', r))
        return []
      }
    })
    const hub = hubWith(api, db)
    hub.start()
    await new Promise((r) => setTimeout(r, 20))
    expect(polled).toBe(1)
    hub.stop()
    await new Promise((r) => setTimeout(r, 20))
    expect(polled).toBe(1) // stopped for good
  })

  it('reports a problem to show the owner, and clears it when Telegram answers', async () => {
    const db = openDb(':memory:')
    saveConnection(db, `enc:${TOKEN}`, 'shop_bot')
    let n = 0
    const api = fakeApi({
      getUpdates: async (_o, _t, signal) => {
        n++
        if (n === 1) throw new TelegramError(409, 'Conflict')
        await new Promise((r) => signal?.addEventListener('abort', r))
        return []
      }
    })
    const hub = hubWith(api, db)
    hub.start()
    await new Promise((r) => setTimeout(r, 20))
    expect(hub.status().problem).toMatch(/Another copy/)
    hub.stop()
  })
})
