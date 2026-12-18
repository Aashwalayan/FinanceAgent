import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { alertCounts, listAlerts, setAlertStatus } from './alerts'
import { openDb, type Db } from './db'
import { runDetection, runDetectionDetailed } from './detect/run'
import { updatePayee } from './payees'
import { seedDemoData } from './seed'
import { importFile } from './service'

const FIXTURE = join(process.cwd(), 'fixtures', 'cbi_fake_statement.xlsx')

function demo(): Db {
  const db = openDb(':memory:')
  seedDemoData(db)
  runDetection(db)
  return db
}

function supplierX(db: Db): number {
  return (
    db.prepare("SELECT id FROM counterparties WHERE display_name = 'SUPPLIER X'").get() as {
      id: number
    }
  ).id
}

let n = 0
// A later payment to Supplier X through the same UPI ID, so only the amount rules can fire
function payX(db: Db, date: string, rupees: number): number {
  const res = db
    .prepare(
      `INSERT INTO transactions (account_id, txn_date, description, amount_paise, direction, counterparty_id, dedupe_hash)
       VALUES (1, ?, 'UPI/123456789012/SUPPLIER X/supplierx@okhdfc/Payment', ?, 'debit', ?, ?)`
    )
    .run(date, rupees * 100, supplierX(db), `quiet-test-${n++}`)
  return Number(res.lastInsertRowid)
}

function alertFor(db: Db, rule: string): number {
  return listAlerts(db).find((a) => a.rule === rule)!.id
}

describe('quieter alerts', () => {
  it('a payment marked Expected keeps similar later payments to that payee quiet', () => {
    const db = demo()
    const unusual = alertFor(db, 'unusual_amount') // 85,000 to Supplier X
    expect(setAlertStatus(db, unusual, 'expected')).toBe(true)

    const similar = payX(db, '2026-11-27', 90000) // within 1.25x of 85,000
    const bigger = payX(db, '2026-11-28', 120000) // well beyond it
    const out = runDetectionDetailed(db, similar - 1)
    expect(out).toEqual({ created: 1, quieted: 1 })

    const open = listAlerts(db, 'open')
    expect(open.some((a) => a.rule === 'unusual_amount' && a.amountPaise === 12000000)).toBe(true)
    expect(open.some((a) => a.amountPaise === 9000000)).toBe(false)
    expect(bigger).toBeGreaterThan(similar)
  })

  it('shows what an Expected alert now quiets, and undoing it brings the alerts back', () => {
    const db = demo()
    const id = alertFor(db, 'unusual_amount')
    setAlertStatus(db, id, 'expected')
    const card = listAlerts(db, 'expected').find((a) => a.id === id)!
    expect(card.quiet).toEqual({ scope: 'payee', limitPaise: Math.floor(8500000 * 1.25) })

    payX(db, '2026-11-27', 90000)
    expect(runDetection(db)).toBe(0)

    setAlertStatus(db, id, 'open')
    expect(listAlerts(db).find((a) => a.id === id)!.quiet).toBeNull()
    expect(runDetection(db)).toBe(1) // the 90,000 payment now alerts
  })

  it('never quiets duplicate or changed-account alerts', () => {
    const db = demo()
    for (const rule of ['duplicate_payment', 'changed_identifier']) {
      setAlertStatus(db, alertFor(db, rule), 'expected')
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM quiet_rules').get()).toEqual({ n: 0 })
    expect(alertCounts(db)).toEqual({ open: 2, expected: 2, suspicious: 0 })
  })

  it('suspicious does not quiet anything', () => {
    const db = demo()
    setAlertStatus(db, alertFor(db, 'unusual_amount'), 'suspicious')
    expect(db.prepare('SELECT COUNT(*) AS n FROM quiet_rules').get()).toEqual({ n: 0 })
  })

  it('payments with no named payee are quieted by scope: cash separately from the rest', () => {
    const db = openDb(':memory:')
    importFile(db, FIXTURE)
    const alerts = listAlerts(db)
    const cash = alerts.find((a) => a.reason.startsWith('Cash withdrawal'))!
    const other = alerts.find((a) => !a.reason.startsWith('Cash withdrawal'))!
    setAlertStatus(db, cash.id, 'expected')
    setAlertStatus(db, other.id, 'expected')
    const quiet = Object.fromEntries(listAlerts(db, 'expected').map((a) => [a.id, a.quiet?.scope]))
    expect(quiet[cash.id]).toBe('cash')
    expect(quiet[other.id]).toBe('unnamed')
  })

  it('a trusted payee gets room up to twice their biggest earlier payment', () => {
    const plain = demo()
    payX(plain, '2026-11-27', 60000)
    expect(runDetection(plain)).toBe(1) // 60,000 is over 3x the usual ~18,000

    const db = demo()
    updatePayee(db, supplierX(db), { trusted: true })
    payX(db, '2026-11-27', 60000)
    payX(db, '2026-11-28', 200000)
    const out = runDetectionDetailed(db)
    expect(out).toEqual({ created: 1, quieted: 1 }) // 60,000 quiet, 200,000 (> 2 x 85,000) not
  })

  it('counts only what this import held back', () => {
    const db = demo()
    setAlertStatus(db, alertFor(db, 'unusual_amount'), 'expected')
    const old = payX(db, '2026-11-26', 90000)
    expect(runDetectionDetailed(db, old).quieted).toBe(0)
    expect(runDetectionDetailed(db, old - 1).quieted).toBe(1)
  })
})
