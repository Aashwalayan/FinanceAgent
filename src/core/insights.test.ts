import { describe, it, expect } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'
import { handleExplain } from '../../server/src/handler'
import { UsageStore } from '../../server/src/store'
import { listAlerts } from './alerts'
import { openDb, type Db } from './db'
import { runDetection } from './detect/run'
import { aiConsent, buildFacts, requestInsight, setAiConsent } from './insights'
import { addLicenseKey, signLicense } from './license'
import { seedDemoData } from './seed'

const pair = generateKeyPairSync('ed25519')
const PUB = pair.publicKey.export({ type: 'spki', format: 'pem' }) as string
const PRIV = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
const TODAY = '2026-12-20'
const lic = { today: TODAY, publicKey: PUB }

const sub = signLicense(
  { v: 1, tier: 'subscription', id: 'ORDER-5', issued: '2026-12-01', expires: '2026-12-31' },
  PRIV
)
const full = signLicense(
  { v: 1, tier: 'full', id: 'ORDER-6', issued: '2026-12-01', expires: null },
  PRIV
)

function demo(): Db {
  const db = openDb(':memory:')
  seedDemoData(db)
  runDetection(db)
  return db
}
const alertId = (db: Db, rule: string): number => listAlerts(db).find((a) => a.rule === rule)!.id

// A pretend network: requests go straight into the real server logic
function service(
  model: (f: unknown) => Promise<string>,
  cap = 5
): { fetchImpl: typeof fetch; calls: number } {
  const store = new UsageStore()
  const state = { calls: 0 }
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    state.calls++
    const r = await handleExplain(JSON.parse(String(init.body)), {
      publicKey: PUB,
      store,
      model,
      today: () => TODAY,
      monthlyCap: cap
    })
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as unknown as typeof fetch
  return {
    fetchImpl,
    get calls() {
      return state.calls
    }
  }
}

const GOOD = async (): Promise<string> =>
  JSON.stringify({
    summary: 'This payment of 85,000 rupees is 4.8 times the usual 17,850 for this payee.',
    checks: ['Look for the matching invoice.']
  })

describe('what is sent out', () => {
  it('is numbers and labels only: no names, bank text or UPI ids', () => {
    const db = demo()
    for (const a of listAlerts(db)) {
      const f = buildFacts(db, a.id)!
      const text = JSON.stringify(f)
      expect(text).not.toMatch(/SUPPLIER|LANDLORD|QUICKTRADE|supplierx|upi|UPI|@/i)
      expect(Object.keys(f).sort()).toEqual(
        [
          'amountRupees',
          'daysSincePrevious',
          'earlierPayments',
          'isCash',
          'payeeKind',
          'payeeNamed',
          'ratio',
          'rule',
          'severity',
          'typicalRupees'
        ].sort()
      )
    }
  })

  it('carries the alert’s own numbers', () => {
    const db = demo()
    expect(buildFacts(db, alertId(db, 'unusual_amount'))).toMatchObject({
      rule: 'unusual_amount',
      amountRupees: 85000,
      typicalRupees: 17850,
      ratio: 4.8,
      earlierPayments: 11,
      payeeNamed: true
    })
    expect(buildFacts(db, alertId(db, 'duplicate_payment'))).toMatchObject({ daysSincePrevious: 1 })
    expect(buildFacts(db, 99999)).toBeNull()
  })
})

describe('asking for an explanation', () => {
  it('works for an opted-in subscriber, is kept, and costs nothing the second time', async () => {
    const db = demo()
    addLicenseKey(db, sub, lic)
    setAiConsent(db, true)
    const svc = service(GOOD)
    const id = alertId(db, 'unusual_amount')

    const first = await requestInsight(db, id, {
      url: 'http://x',
      fetchImpl: svc.fetchImpl,
      license: lic
    })
    expect(first).toMatchObject({ status: 'ok', cached: false })
    const again = await requestInsight(db, id, {
      url: 'http://x',
      fetchImpl: svc.fetchImpl,
      license: lic
    })
    expect(again).toMatchObject({ status: 'ok', cached: true })
    expect(svc.calls).toBe(1)
    expect(listAlerts(db).find((a) => a.id === id)!.insight?.summary).toMatch(/4\.8 times/)
  })

  it('asks for consent first, and sends nothing until given', async () => {
    const db = demo()
    addLicenseKey(db, sub, lic)
    const svc = service(GOOD)
    const deps = { url: 'http://x', fetchImpl: svc.fetchImpl, license: lic }
    const id = alertId(db, 'unusual_amount')
    expect(aiConsent(db)).toBe(false)
    expect(await requestInsight(db, id, deps)).toEqual({ status: 'consent' })
    expect(svc.calls).toBe(0)
    setAiConsent(db, true)
    expect((await requestInsight(db, id, deps)).status).toBe('ok')
    setAiConsent(db, false)
    expect(aiConsent(db)).toBe(false)
  })

  it('is for subscribers only', async () => {
    const svc = service(GOOD)
    const deps = { url: 'http://x', fetchImpl: svc.fetchImpl, license: lic }
    const trial = demo()
    setAiConsent(trial, true)
    expect(await requestInsight(trial, alertId(trial, 'unusual_amount'), deps)).toEqual({
      status: 'not_subscribed'
    })
    const oneTime = demo()
    addLicenseKey(oneTime, full, lic)
    setAiConsent(oneTime, true)
    expect(await requestInsight(oneTime, alertId(oneTime, 'unusual_amount'), deps)).toEqual({
      status: 'not_subscribed'
    })
    expect(svc.calls).toBe(0)
  })

  it('keeps showing an earlier explanation after the subscription ends', async () => {
    const db = demo()
    addLicenseKey(db, sub, lic)
    setAiConsent(db, true)
    const id = alertId(db, 'unusual_amount')
    await requestInsight(db, id, {
      url: 'http://x',
      fetchImpl: service(GOOD).fetchImpl,
      license: lic
    })
    const later = { today: '2027-03-01', publicKey: PUB }
    expect((await requestInsight(db, id, { url: '', license: later })).status).toBe('ok')
    expect(
      (await requestInsight(db, alertId(db, 'duplicate_payment'), { url: '', license: later }))
        .status
    ).toBe('not_subscribed')
  })

  it('reports the monthly limit, with when it resets', async () => {
    const db = demo()
    addLicenseKey(db, sub, lic)
    setAiConsent(db, true)
    const svc = service(GOOD, 1)
    const deps = { url: 'http://x', fetchImpl: svc.fetchImpl, license: lic }
    expect((await requestInsight(db, alertId(db, 'unusual_amount'), deps)).status).toBe('ok')
    expect(await requestInsight(db, alertId(db, 'changed_identifier'), deps)).toEqual({
      status: 'limit',
      resetsOn: '2027-01-01'
    })
  })

  it('falls back quietly when the service is missing, down or gives a bad answer', async () => {
    const db = demo()
    addLicenseKey(db, sub, lic)
    setAiConsent(db, true)
    const id = alertId(db, 'unusual_amount')
    expect(await requestInsight(db, id, { url: '', license: lic })).toEqual({
      status: 'unavailable'
    })
    const down = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(
      await requestInsight(db, id, { url: 'http://x', fetchImpl: down, license: lic })
    ).toEqual({ status: 'unavailable' })
    const invented = service(async () =>
      JSON.stringify({ summary: 'It is 90,000 rupees.', checks: [] })
    )
    expect(
      await requestInsight(db, id, { url: 'http://x', fetchImpl: invented.fetchImpl, license: lic })
    ).toEqual({ status: 'unavailable' })
    expect(listAlerts(db).find((a) => a.id === id)!.insight).toBeNull() // nothing kept, wording unchanged
  })

  it('does not trust a service that returns invented figures', async () => {
    const db = demo()
    addLicenseKey(db, sub, lic)
    setAiConsent(db, true)
    const rogue = (async () =>
      new Response(JSON.stringify({ summary: 'This is 7,77,000 rupees.', checks: [] }), {
        status: 200
      })) as unknown as typeof fetch
    expect(
      await requestInsight(db, alertId(db, 'unusual_amount'), {
        url: 'http://x',
        fetchImpl: rogue,
        license: lic
      })
    ).toEqual({ status: 'unavailable' })
  })
})
