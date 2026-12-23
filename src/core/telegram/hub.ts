import type { Db } from '../db'
import { todayISO } from '../license'
import { TelegramError, type TgApi } from './api'
import { maybeSendWeeklySummary, notifyNewAlerts, runPoller } from './bot'
import {
  disconnect,
  getTelegram,
  newPairingCode,
  saveConnection,
  setAlertsOn,
  setWeeklyOn
} from './state'

export interface TelegramStatus {
  state: 'off' | 'waiting' | 'linked'
  bot: string | null
  code: string | null // while waiting: what the owner sends to the bot
  alerts: boolean
  weekly: boolean
  problem: string | null // something to tell the owner, e.g. Telegram cannot be reached
}

export type ConnectResult =
  | { status: 'ok'; bot: string; code: string }
  | { status: 'bad_format' } // not shaped like a bot token at all
  | { status: 'rejected' } // shaped right, but Telegram says it is not a valid token
  | { status: 'unreachable' }

// What the hub needs from outside. The main process supplies the Electron-specific parts
// (encrypting the token) and tests supply fakes.
export interface HubDeps {
  db: Db
  protect: (plain: string) => string
  reveal: (stored: string) => string | null
  makeApi: (token: string) => TgApi
  today?: () => string
  checkEveryMs?: number
}

// A real bot token looks like 123456789:AAH... (numbers, a colon, then letters, digits, _ and -)
const TOKEN = /^\d{5,15}:[A-Za-z0-9_-]{20,60}$/

// People paste the token in many forms: with spaces or a line break in the middle, in quotes, with
// "bot" in front, or as a whole https://api.telegram.org/bot.../getMe address. Take the token out.
export function cleanToken(input: string): string {
  let t = input.trim()
  const url = /api\.telegram\.org\/bot([^/\s]+)/i.exec(t)
  if (url) t = url[1]
  return t
    .replace(/\s+/g, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/^bot(?=\d)/i, '')
}

// Owns the connection to Telegram while the app is open: listens for the owner's replies, sends
// new alerts, and sends the Monday summary.
export class TelegramHub {
  private api: TgApi | null = null
  private ctrl: AbortController | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private problem: string | null = null

  constructor(private d: HubDeps) {}

  private today(): string {
    return (this.d.today ?? todayISO)()
  }

  // Start listening if a bot is already set up (call when the app opens).
  start(): void {
    this.stop()
    const token = getTelegram(this.d.db).token
    const plain = token ? this.d.reveal(token) : null
    if (!plain) return
    const api = this.d.makeApi(plain)
    this.api = api
    const ctrl = new AbortController()
    this.ctrl = ctrl
    void runPoller(this.d.db, api, ctrl.signal, {
      onOk: () => {
        this.problem = null
      },
      onError: (e) => {
        this.problem = describe(e)
      }
    })
    void this.weeklyCheck()
    this.timer = setInterval(() => void this.weeklyCheck(), this.d.checkEveryMs ?? 30 * 60_000)
  }

  stop(): void {
    this.ctrl?.abort()
    this.ctrl = null
    this.api = null
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async connect(token: string): Promise<ConnectResult> {
    const clean = cleanToken(token)
    if (!TOKEN.test(clean)) return { status: 'bad_format' }
    const api = this.d.makeApi(clean)
    let username: string
    try {
      username = (await api.getMe()).username
      await api.deleteWebhook().catch(() => undefined) // a leftover webhook would block listening
    } catch (e) {
      return e instanceof TelegramError && (e.code === 401 || e.code === 404)
        ? { status: 'rejected' }
        : { status: 'unreachable' }
    }
    const code = saveConnection(this.d.db, this.d.protect(clean), username)
    this.problem = null
    this.start()
    return { status: 'ok', bot: username, code }
  }

  disconnect(): void {
    this.stop()
    disconnect(this.d.db)
    this.problem = null
  }

  status(): TelegramStatus {
    const s = getTelegram(this.d.db)
    const state = !s.token ? 'off' : s.chatId === null ? 'waiting' : 'linked'
    return {
      state,
      bot: s.bot,
      code: state === 'waiting' ? s.pairCode : null,
      alerts: s.alerts,
      weekly: s.weekly,
      problem: state === 'off' ? null : this.problem
    }
  }

  newCode(): string | null {
    return newPairingCode(this.d.db)
  }

  setOptions(o: { alerts?: boolean; weekly?: boolean }): void {
    if (typeof o.alerts === 'boolean') setAlertsOn(this.d.db, o.alerts)
    if (typeof o.weekly === 'boolean') setWeeklyOn(this.d.db, o.weekly, this.today())
  }

  // Send any alerts that have not gone out yet. Safe to call as often as you like.
  async notify(): Promise<number> {
    return this.api ? notifyNewAlerts(this.d.db, this.api) : 0
  }

  async weeklyCheck(): Promise<void> {
    if (this.api) await maybeSendWeeklySummary(this.d.db, this.api, this.today())
  }

  async sendTest(): Promise<'sent' | 'not_linked' | 'failed'> {
    const chat = getTelegram(this.d.db).chatId
    if (!this.api || chat === null) return 'not_linked'
    try {
      await this.api.sendMessage(
        chat,
        'This is a test message from your finance app. Telegram is working.'
      )
      return 'sent'
    } catch {
      return 'failed'
    }
  }
}

function describe(e: unknown): string {
  if (e instanceof TelegramError) {
    if (e.code === 401 || e.code === 404)
      return 'Telegram no longer accepts this bot token. Disconnect and connect again.'
    if (e.code === 409)
      return 'Another copy of this bot is running somewhere else, so this one cannot listen.'
  }
  return 'Cannot reach Telegram right now. It will keep trying.'
}
