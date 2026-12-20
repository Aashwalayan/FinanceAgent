import { describe, it, expect } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, type Db } from './db'
import {
  GRACE_DAYS,
  TRIAL_DAYS,
  TRIAL_MAX_ACCOUNTS,
  TRIAL_MAX_IMPORTS,
  addLicenseKey,
  getLicenseStatus,
  importBlockedReason,
  signLicense,
  todayISO,
  verifyLicense,
  type LicensePayload
} from './license'

const pair = generateKeyPairSync('ed25519')
const PUB = pair.publicKey.export({ type: 'spki', format: 'pem' }) as string
const PRIV = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string

const day = (base: string, n: number): string =>
  new Date(Date.parse(`${base}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const D0 = '2026-12-01'

function key(p: Partial<LicensePayload> & { tier: LicensePayload['tier'] }): string {
  return signLicense({ v: 1, id: 'ORDER-1', issued: D0, expires: null, ...p }, PRIV)
}
const status = (db: Db, today: string): ReturnType<typeof getLicenseStatus> =>
  getLicenseStatus(db, { today, publicKey: PUB })
const add = (db: Db, k: string, today: string): ReturnType<typeof addLicenseKey> =>
  addLicenseKey(db, k, { today, publicKey: PUB })

// Pretend n statements were added (what the trial counts)
function fakeImports(db: Db, n: number): void {
  db.prepare("INSERT INTO accounts (name) VALUES ('A')").run()
  for (let i = 0; i < n; i++) {
    db.prepare(
      'INSERT INTO imports (account_id, file_name, rows_total, rows_imported) VALUES (1, ?, 5, 5)'
    ).run(`f${i}`)
  }
}

describe('license keys', () => {
  it('a genuine key checks out and a changed or foreign one does not', () => {
    const k = key({ tier: 'full' })
    expect(verifyLicense(k, PUB)).toMatchObject({ tier: 'full', id: 'ORDER-1' })
    const [body, sig] = k.split('.')
    const forged = Buffer.from(
      JSON.stringify({ v: 1, tier: 'subscription', id: 'x', issued: D0, expires: '2099-01-01' })
    ).toString('base64url')
    expect(verifyLicense(`${forged}.${sig}`, PUB)).toBeNull()
    expect(verifyLicense(`${body}.${sig.slice(2)}AA`, PUB)).toBeNull()
    const other = generateKeyPairSync('ed25519').publicKey.export({
      type: 'spki',
      format: 'pem'
    }) as string
    expect(verifyLicense(k, other)).toBeNull()
  })

  it('ignores whitespace, garbage and a missing public key', () => {
    const k = key({ tier: 'full' })
    expect(verifyLicense(`  ${k.slice(0, 10)}\n${k.slice(10)} `, PUB)).not.toBeNull()
    for (const bad of ['', 'abc', 'a.b', 'a.b.c', '....'])
      expect(verifyLicense(bad, PUB)).toBeNull()
    expect(verifyLicense(k, '')).toBeNull() // before the real public key is pasted in
  })

  it('refuses a subscription with no end date', () => {
    expect(verifyLicense(key({ tier: 'subscription', expires: null }), PUB)).toBeNull()
  })
})

describe('free trial', () => {
  it('starts on first use and counts days down', () => {
    const db = openDb(':memory:')
    expect(status(db, D0)).toMatchObject({ state: 'trial', canAddStatements: true, ai: false })
    expect(status(db, D0).trial).toEqual({ daysLeft: TRIAL_DAYS, importsLeft: TRIAL_MAX_IMPORTS })
    expect(status(db, day(D0, TRIAL_DAYS - 1)).trial?.daysLeft).toBe(1)
    expect(status(db, day(D0, TRIAL_DAYS))).toMatchObject({
      state: 'trial_ended',
      canAddStatements: false
    })
  })

  it('ends after the allowed number of statements', () => {
    const db = openDb(':memory:')
    fakeImports(db, TRIAL_MAX_IMPORTS - 1)
    expect(status(db, D0)).toMatchObject({ state: 'trial', trial: { importsLeft: 1 } })
    fakeImports(db, 1)
    expect(status(db, D0)).toMatchObject({ state: 'trial_ended', canAddStatements: false })
  })

  it('does not count a statement added a second time', () => {
    const db = openDb(':memory:')
    fakeImports(db, 1)
    db.prepare(
      'INSERT INTO imports (account_id, file_name, rows_total, rows_imported, rows_duplicate) VALUES (1, ?, 5, 0, 5)'
    ).run('again')
    expect(status(db, D0).trial?.importsLeft).toBe(TRIAL_MAX_IMPORTS - 1)
  })

  it('does not get longer by setting the clock back', () => {
    const db = openDb(':memory:')
    status(db, D0)
    expect(status(db, day(D0, 30)).state).toBe('trial_ended')
    expect(status(db, D0).state).toBe('trial_ended') // clock turned back to day 0
  })

  it('stops new statements but names the reason', () => {
    const db = openDb(':memory:')
    status(db, D0)
    const reason = importBlockedReason(db, false, { today: day(D0, 20), publicKey: PUB })
    expect(reason).toMatch(/trial has ended/)
    expect(reason).toMatch(/still look at everything and export/)
  })

  it('limits how many accounts the trial can hold', () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO accounts (name) VALUES ('A'), ('B')").run()
    for (let a = 1; a <= TRIAL_MAX_ACCOUNTS; a++) {
      db.prepare(
        `INSERT INTO transactions (account_id, txn_date, description, amount_paise, direction, dedupe_hash)
         VALUES (?, '2026-12-01', 'x', 100, 'debit', ?)`
      ).run(a, `h${a}`)
    }
    const o = { today: D0, publicKey: PUB }
    expect(importBlockedReason(db, false, o)).toBeNull() // adding to an existing account is fine
    expect(importBlockedReason(db, true, o)).toMatch(/covers 2 accounts/)
    add(db, key({ tier: 'full' }), D0)
    expect(importBlockedReason(db, true, o)).toBeNull()
  })
})

describe('one-time license', () => {
  it('lasts forever, works after the trial would have ended, and has no AI', () => {
    const db = openDb(':memory:')
    expect(add(db, key({ tier: 'full' }), D0).status).toBe('ok')
    const later = day(D0, 800)
    expect(status(db, later)).toMatchObject({
      state: 'full',
      canAddStatements: true,
      ai: false,
      maxAccounts: null,
      banner: false
    })
  })

  it('is kept once and survives reopening', () => {
    const db = openDb(':memory:')
    const k = key({ tier: 'full' })
    add(db, k, D0)
    add(db, k, D0)
    const stored = db.prepare("SELECT value FROM settings WHERE key = 'license.keys'").get() as {
      value: string
    }
    expect(JSON.parse(stored.value)).toHaveLength(1)
  })

  it('refuses nonsense', () => {
    const db = openDb(':memory:')
    expect(add(db, 'not a key', D0)).toEqual({ status: 'invalid' })
    expect(status(db, D0).state).toBe('trial')
  })
})

describe('subscription', () => {
  const end = day(D0, 30)
  const sub = (): string => key({ tier: 'subscription', expires: end })

  it('turns the AI on while active, including its last day', () => {
    const db = openDb(':memory:')
    add(db, sub(), D0)
    expect(status(db, D0)).toMatchObject({
      state: 'subscribed',
      ai: true,
      canAddStatements: true,
      banner: false
    })
    expect(status(db, end).state).toBe('subscribed')
  })

  it('keeps adding statements through a grace period, without the AI', () => {
    const db = openDb(':memory:')
    add(db, sub(), D0)
    const s = status(db, day(end, 1))
    expect(s).toMatchObject({ state: 'grace', ai: false, canAddStatements: true, banner: true })
    expect(s.message).toMatch(new RegExp(`${GRACE_DAYS - 1} more days`))
    expect(status(db, day(end, GRACE_DAYS)).state).toBe('grace')
  })

  it('then goes read-only, and does not hand back a free trial or a lifetime license', () => {
    const db = openDb(':memory:')
    add(db, sub(), D0)
    const s = status(db, day(end, GRACE_DAYS + 1))
    expect(s).toMatchObject({ state: 'lapsed', canAddStatements: false, ai: false })
    expect(s.message).toMatch(/still look at everything and export/)
  })

  it('renewing with a new key restores everything', () => {
    const db = openDb(':memory:')
    add(db, sub(), D0)
    const lapsed = day(end, 40)
    expect(status(db, lapsed).state).toBe('lapsed')
    expect(add(db, key({ tier: 'subscription', expires: day(lapsed, 30) }), lapsed).status).toBe(
      'ok'
    )
    expect(status(db, lapsed)).toMatchObject({ state: 'subscribed', ai: true })
  })

  it('an owner with a one-time license falls back to it when a subscription lapses', () => {
    const db = openDb(':memory:')
    add(db, key({ tier: 'full' }), D0)
    add(db, sub(), D0)
    expect(status(db, D0).state).toBe('subscribed')
    expect(status(db, day(end, 100))).toMatchObject({
      state: 'full',
      canAddStatements: true,
      ai: false
    })
  })

  it('refuses a key that ended long ago, with its own answer', () => {
    const db = openDb(':memory:')
    expect(add(db, sub(), day(end, GRACE_DAYS + 5))).toEqual({ status: 'expired' })
  })
})

describe('the key tool', () => {
  it('makes keys that the app accepts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lic-'))
    const run = (...args: string[]): string =>
      execFileSync(process.execPath, ['scripts/license.mjs', ...args], {
        env: { ...process.env, LICENSE_KEY_DIR: dir },
        encoding: 'utf8'
      })
    const out = run('keygen')
    const pub = out.slice(
      out.indexOf('-----BEGIN PUBLIC KEY-----'),
      out.indexOf('-----END PUBLIC KEY-----') + 24
    )
    expect(readFileSync(join(dir, 'license-private.pem'), 'utf8')).toContain('PRIVATE KEY')
    expect(() => run('keygen')).toThrow() // never overwrites an existing private key

    expect(
      verifyLicense(run('issue', '--tier', 'full', '--id', 'ORDER-7').trim(), pub)
    ).toMatchObject({ tier: 'full', id: 'ORDER-7', expires: null })
    const s = verifyLicense(
      run('issue', '--tier', 'subscription', '--id', 'ORDER-8', '--days', '31').trim(),
      pub
    )
    expect(s).toMatchObject({ tier: 'subscription', issued: todayISO() })
    expect(s?.expires).toBe(day(todayISO(), 31))
    expect(() => run('issue', '--tier', 'gold', '--id', 'x')).toThrow()
  })
})
