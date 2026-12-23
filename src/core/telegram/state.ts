import { randomInt } from 'node:crypto'
import type { Db } from '../db'
import { mondayOnOrBefore } from './summary'

// Everything about the Telegram link lives in the settings table under tg.* keys.
// The bot token is kept in the form the main process gave us (encrypted when the system allows).

export interface TelegramState {
  token: string | null
  bot: string | null // the bot's @username
  chatId: number | null // the owner's chat, once linked
  pairCode: string | null // shown in the app until the owner sends it to the bot
  alerts: boolean
  weekly: boolean
  lastSummary: string | null // the Monday of the last summary sent
  offset: number
}

const MAX_WRONG_CODES = 5

function get(db: Db, key: string): string | null {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    { value: string } | undefined
  return r ? r.value : null
}

function put(db: Db, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value)
}

export function getTelegram(db: Db): TelegramState {
  const chat = Number(get(db, 'tg.chat'))
  const offset = Number(get(db, 'tg.offset'))
  return {
    token: get(db, 'tg.token'),
    bot: get(db, 'tg.bot'),
    chatId: Number.isSafeInteger(chat) && get(db, 'tg.chat') !== null ? chat : null,
    pairCode: get(db, 'tg.pair'),
    alerts: get(db, 'tg.alerts') !== '0',
    weekly: get(db, 'tg.weekly') !== '0',
    lastSummary: get(db, 'tg.last_summary'),
    offset: Number.isSafeInteger(offset) && offset > 0 ? offset : 0
  }
}

function newCode(db: Db): string {
  const code = String(randomInt(100000, 1000000))
  put(db, 'tg.pair', code)
  put(db, 'tg.tries', '0')
  return code
}

// A new bot token: forget any earlier link and start pairing again. Returns the pairing code.
export function saveConnection(db: Db, storedToken: string, bot: string): string {
  db.exec('BEGIN')
  try {
    disconnect(db)
    put(db, 'tg.token', storedToken)
    put(db, 'tg.bot', bot)
    const code = newCode(db)
    db.exec('COMMIT')
    return code
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function newPairingCode(db: Db): string | null {
  const s = getTelegram(db)
  return s.token && !s.chatId ? newCode(db) : null
}

// The code the owner sent was wrong. After a few wrong tries the code is cancelled, so a stranger
// who finds the bot cannot simply guess their way in.
export function wrongCode(db: Db): void {
  const tries = Number(get(db, 'tg.tries') ?? '0') + 1
  if (tries >= MAX_WRONG_CODES) {
    db.prepare("DELETE FROM settings WHERE key IN ('tg.pair', 'tg.tries')").run()
  } else {
    put(db, 'tg.tries', String(tries))
  }
}

// The owner's chat is now linked. Alerts that already exist are not sent: only new ones from now
// on. The first weekly summary comes on the next Monday.
export function linkChat(db: Db, chatId: number, today: string): void {
  db.exec('BEGIN')
  try {
    put(db, 'tg.chat', String(chatId))
    db.prepare("DELETE FROM settings WHERE key IN ('tg.pair', 'tg.tries')").run()
    db.prepare('UPDATE alerts SET notified = 1').run()
    put(db, 'tg.last_summary', mondayOnOrBefore(today))
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function disconnect(db: Db): void {
  db.prepare("DELETE FROM settings WHERE key LIKE 'tg.%'").run()
}

export function setAlertsOn(db: Db, on: boolean): void {
  put(db, 'tg.alerts', on ? '1' : '0')
  // Switching it back on starts from now, rather than sending everything found in between
  if (on) db.prepare('UPDATE alerts SET notified = 1').run()
}

export function setWeeklyOn(db: Db, on: boolean, today: string): void {
  put(db, 'tg.weekly', on ? '1' : '0')
  if (on) put(db, 'tg.last_summary', mondayOnOrBefore(today))
}

export function setOffset(db: Db, offset: number): void {
  put(db, 'tg.offset', String(offset))
}

export function setLastSummary(db: Db, monday: string): void {
  put(db, 'tg.last_summary', monday)
}
