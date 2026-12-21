import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import type { Db } from './db'
import { PUBLIC_KEY_PEM } from './licensePublicKey'

// One app, three modes, decided by what the owner has entered:
//   trial       free for a while and a few statements, then read-only
//   full        one-time payment: everything that runs on this PC, no time limit
//   subscribed  everything in full, plus the AI insights that cost us money every month
// "Read-only" means the owner can still look at everything and export it, but cannot add new
// statements. Nobody is ever locked out of their own records.
export const TRIAL_DAYS = 14
export const TRIAL_MAX_IMPORTS = 5
export const TRIAL_MAX_ACCOUNTS = 2
export const GRACE_DAYS = 14 // after a subscription ends, adding statements keeps working this long

export type Tier = 'full' | 'subscription'

export interface LicensePayload {
  v: 1
  tier: Tier
  id: string // who the key was issued to, e.g. an order number. Not shown anywhere.
  issued: string // YYYY-MM-DD
  expires: string | null // YYYY-MM-DD; null for a one-time key
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

// ---- keys: signed with Ed25519, checked offline with the public key built into the app ----

// Used by tests. The real private key lives only on your machine, and scripts/license.mjs uses it.
export function signLicense(payload: LicensePayload, privatePem: string): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8')
  const sig = sign(null, data, createPrivateKey(privatePem))
  return `${data.toString('base64url')}.${sig.toString('base64url')}`
}

// Returns the key's contents if its signature is genuine, otherwise null. Never throws.
export function verifyLicense(
  key: string,
  publicPem: string = PUBLIC_KEY_PEM
): LicensePayload | null {
  if (!publicPem) return null
  const parts = key.replace(/\s+/g, '').split('.')
  if (parts.length !== 2) return null
  try {
    const data = Buffer.from(parts[0], 'base64url')
    const sig = Buffer.from(parts[1], 'base64url')
    if (!verify(null, data, createPublicKey(publicPem), sig)) return null
    const p = JSON.parse(data.toString('utf8')) as Partial<LicensePayload>
    const okTier = p.tier === 'full' || p.tier === 'subscription'
    const okId = typeof p.id === 'string' && p.id.length >= 1 && p.id.length <= 64
    const okIssued = typeof p.issued === 'string' && DATE.test(p.issued)
    const okExpires = p.expires === null || (typeof p.expires === 'string' && DATE.test(p.expires))
    if (p.v !== 1 || !okTier || !okId || !okIssued || !okExpires) return null
    if (p.tier === 'subscription' && p.expires === null) return null
    return p as LicensePayload
  } catch {
    return null
  }
}

// ---- dates ----

export function todayISO(d: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
}

function nice(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

// ---- storage (the settings table) ----

function getSetting(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    { value: string } | undefined
  return row ? row.value : null
}

function putSetting(db: Db, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value)
}

function storedKeys(db: Db): string[] {
  try {
    const v = JSON.parse(getSetting(db, 'license.keys') ?? '[]')
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []
  } catch {
    return []
  }
}

// The date to count from. It never goes backwards, so setting the PC clock back doesn't give
// the trial more days.
function effectiveToday(db: Db, today: string): string {
  const last = getSetting(db, 'clock.last_seen')
  const t = last !== null && DATE.test(last) && last > today ? last : today
  if (t !== last) putSetting(db, 'clock.last_seen', t)
  return t
}

function trialStart(db: Db, today: string): string {
  const s = getSetting(db, 'trial.started')
  if (s !== null && DATE.test(s)) return s
  putSetting(db, 'trial.started', today)
  return today
}

function importsUsed(db: Db): number {
  return (
    db.prepare('SELECT COUNT(*) AS n FROM imports WHERE rows_imported > 0').get() as { n: number }
  ).n
}

// ---- what the app is allowed to do ----

export type LicenseState = 'trial' | 'trial_ended' | 'full' | 'subscribed' | 'grace' | 'lapsed'

export interface LicenseStatus {
  state: LicenseState
  canAddStatements: boolean
  ai: boolean // the paid-monthly insights
  maxAccounts: number | null // null = no limit
  trial: { daysLeft: number; importsLeft: number } | null
  banner: boolean // worth showing a notice at the top of the app
  message: string // one plain sentence for that notice
}

interface Options {
  today?: string
  publicKey?: string
}

export function getLicenseStatus(db: Db, opts: Options = {}): LicenseStatus {
  const today = effectiveToday(db, opts.today ?? todayISO())
  const licenses = storedKeys(db)
    .map((k) => verifyLicense(k, opts.publicKey ?? PUBLIC_KEY_PEM))
    .filter((p): p is LicensePayload => p !== null)

  const subs = licenses.filter((l) => l.tier === 'subscription')
  const latest = subs.reduce<string | null>(
    (m, l) => (m === null || l.expires! > m ? l.expires! : m),
    null
  )

  if (latest !== null && today <= latest) {
    return {
      state: 'subscribed',
      canAddStatements: true,
      ai: true,
      maxAccounts: null,
      trial: null,
      banner: false,
      message: `Subscription active until ${nice(latest)}.`
    }
  }
  if (latest !== null && daysBetween(latest, today) <= GRACE_DAYS) {
    const left = GRACE_DAYS - daysBetween(latest, today)
    return {
      state: 'grace',
      canAddStatements: true,
      ai: false,
      maxAccounts: null,
      trial: null,
      banner: true,
      message: `Your subscription ended on ${nice(latest)}. Adding statements keeps working for ${left} more ${left === 1 ? 'day' : 'days'}; renew to keep the AI insights.`
    }
  }
  if (licenses.some((l) => l.tier === 'full')) {
    return {
      state: 'full',
      canAddStatements: true,
      ai: false,
      maxAccounts: null,
      trial: null,
      banner: false,
      message: 'Licensed. Thank you.'
    }
  }
  if (latest !== null) {
    return {
      state: 'lapsed',
      canAddStatements: false,
      ai: false,
      maxAccounts: null,
      trial: null,
      banner: true,
      message:
        'Your subscription has ended. You can still look at everything and export it. Renew, or enter a license key, to add new statements.'
    }
  }

  const daysLeft = Math.max(0, TRIAL_DAYS - daysBetween(trialStart(db, today), today))
  const importsLeft = Math.max(0, TRIAL_MAX_IMPORTS - importsUsed(db))
  if (daysLeft === 0 || importsLeft === 0) {
    return {
      state: 'trial_ended',
      canAddStatements: false,
      ai: false,
      maxAccounts: TRIAL_MAX_ACCOUNTS,
      trial: { daysLeft, importsLeft },
      banner: true,
      message:
        'Your free trial has ended. Your data is safe, and you can still look at everything and export it. Enter a license key to keep adding statements.'
    }
  }
  return {
    state: 'trial',
    canAddStatements: true,
    ai: false,
    maxAccounts: TRIAL_MAX_ACCOUNTS,
    trial: { daysLeft, importsLeft },
    banner: true,
    message: `Free trial: ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} and ${importsLeft} statement ${importsLeft === 1 ? 'import' : 'imports'} left.`
  }
}

// Why a statement can't be added right now, or null if it can. This is checked in the main
// process, so it can't be bypassed from the screens. `newAccount` is true when the statement
// would create an account the app doesn't have yet.
export function importBlockedReason(
  db: Db,
  newAccount: boolean,
  opts: Options = {}
): string | null {
  const s = getLicenseStatus(db, opts)
  if (!s.canAddStatements) return s.message
  if (newAccount && s.maxAccounts !== null) {
    const n = (
      db.prepare('SELECT COUNT(DISTINCT account_id) AS n FROM transactions').get() as { n: number }
    ).n
    if (n >= s.maxAccounts) {
      return `The free trial covers ${s.maxAccounts} accounts. Enter a license key to add more.`
    }
  }
  return null
}

// The subscription key to present to the AI service: the genuine one that ends latest, as long as it
// has not ended. Null if there is none.
export function activeSubscriptionKey(db: Db, opts: Options = {}): string | null {
  const today = effectiveToday(db, opts.today ?? todayISO())
  let best: { key: string; expires: string } | null = null
  for (const k of storedKeys(db)) {
    const p = verifyLicense(k, opts.publicKey ?? PUBLIC_KEY_PEM)
    if (p === null || p.tier !== 'subscription' || p.expires === null || today > p.expires) continue
    if (best === null || p.expires > best.expires) best = { key: k, expires: p.expires }
  }
  return best ? best.key : null
}

export type AddKeyResult =
  { status: 'ok'; license: LicenseStatus } | { status: 'invalid' } | { status: 'expired' }

// Check a key the owner typed in and, if it is genuine, keep it. Keys that ended long ago are
// refused with their own message so the owner knows it is not a typing mistake.
export function addLicenseKey(db: Db, key: string, opts: Options = {}): AddKeyResult {
  const payload = verifyLicense(key, opts.publicKey ?? PUBLIC_KEY_PEM)
  if (payload === null) return { status: 'invalid' }
  const today = effectiveToday(db, opts.today ?? todayISO())
  if (payload.expires !== null && daysBetween(payload.expires, today) > GRACE_DAYS) {
    return { status: 'expired' }
  }
  const clean = key.replace(/\s+/g, '')
  const keys = storedKeys(db)
  if (!keys.includes(clean)) putSetting(db, 'license.keys', JSON.stringify([...keys, clean]))
  return { status: 'ok', license: getLicenseStatus(db, opts) }
}
