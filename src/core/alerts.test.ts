import { describe, it, expect } from 'vitest'
import { join } from 'node:path'
import { alertCounts, listAlerts, parseStatus, setAlertStatus } from './alerts'
import { openDb } from './db'
import { runDetection } from './detect/run'
import { importFile } from './service'

const FIXTURE = join(process.cwd(), 'fixtures', 'cbi_fake_statement.xlsx')

function loaded() {
  const db = openDb(':memory:')
  importFile(db, FIXTURE)
  return db
}

describe('alerts', () => {
  it('lists open alerts with the payment details, most serious first', () => {
    const db = loaded()
    const list = listAlerts(db)
    expect(list).toHaveLength(4)
    expect(list.every((a) => a.status === 'open' && a.direction === 'debit' && a.amountPaise >= 100000)).toBe(true)
    const rank = { high: 0, medium: 1, low: 2 }
    const ranks = list.map((a) => rank[a.severity])
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    expect(alertCounts(db)).toEqual({ open: 4, expected: 0, suspicious: 0 })
  })

  it('words the cash withdrawal as cash, and the others as an unknown payee', () => {
    const list = listAlerts(loaded())
    const cash = list.filter((a) => a.reason.startsWith('Cash withdrawal'))
    expect(cash).toHaveLength(1)
    expect(cash[0].reason).not.toMatch(/doesn't show who/)
    expect(list.filter((a) => /doesn't show who/.test(a.reason))).toHaveLength(3)
  })

  it('saves a decision, and detection never undoes it', () => {
    const db = loaded()
    const [first] = listAlerts(db)
    expect(setAlertStatus(db, first.id, 'expected')).toBe(true)
    expect(alertCounts(db)).toEqual({ open: 3, expected: 1, suspicious: 0 })
    expect(listAlerts(db, 'expected').map((a) => a.id)).toEqual([first.id])
    expect(listAlerts(db, 'open')).toHaveLength(3)

    expect(runDetection(db)).toBe(0)
    expect(alertCounts(db)).toEqual({ open: 3, expected: 1, suspicious: 0 })

    setAlertStatus(db, first.id, 'suspicious')
    expect(alertCounts(db)).toEqual({ open: 3, expected: 0, suspicious: 1 })
    setAlertStatus(db, first.id, 'open')
    expect(alertCounts(db).open).toBe(4)
  })

  it('refreshes the wording of an open alert but leaves a decided one alone', () => {
    const db = loaded()
    const [a, b] = listAlerts(db)
    db.prepare('UPDATE alerts SET reason = ? WHERE id IN (?, ?)').run('old wording', a.id, b.id)
    setAlertStatus(db, b.id, 'expected')
    runDetection(db)
    const now = new Map(listAlerts(db).map((x) => [x.id, x.reason]))
    expect(now.get(a.id)).not.toBe('old wording')
    expect(now.get(b.id)).toBe('old wording')
  })

  it('reports a missing alert and rejects bad status values', () => {
    const db = loaded()
    expect(setAlertStatus(db, 99999, 'expected')).toBe(false)
    expect(parseStatus('expected')).toBe('expected')
    expect(parseStatus('deleted')).toBeNull()
    expect(parseStatus(undefined)).toBeNull()
    expect(parseStatus(3)).toBeNull()
  })
})