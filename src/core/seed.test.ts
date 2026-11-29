import { describe, it, expect } from 'vitest'
import { openDb } from './db'
import { runDetection } from './detect/run'
import { seedDemoData } from './seed'

describe('demo data', () => {
  it('produces exactly the four planted anomalies and nothing else', () => {
    const db = openDb(':memory:')
    const planted = seedDemoData(db)
    expect(planted).toHaveLength(4)
    expect(runDetection(db)).toBe(4)

    const alerts = db.prepare('SELECT transaction_id AS id, rule FROM alerts').all() as unknown as {
      id: number
      rule: string
    }[]
    const found = alerts.map((a) => `${a.id}:${a.rule}`).sort()
    const expected = planted.map((p) => `${p.transactionId}:${p.expectedRule}`).sort()
    expect(found).toEqual(expected)

    // Running again must not create duplicates
    expect(runDetection(db)).toBe(0)
  })
})
