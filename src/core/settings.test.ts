import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backupTo } from './backup'
import { getUserVersion, openDb, type Db } from './db'
import { runDetection } from './detect/run'
import { DEFAULT_OPTIONS } from './detect/types'
import { seedDemoData } from './seed'
import { DEFAULT_SETTINGS, detectOptionsFor, getAlertSettings, saveAlertSettings } from './settings'

function alertsWith(settings: unknown): number {
  const db = openDb(':memory:')
  seedDemoData(db)
  if (settings) expect(saveAlertSettings(db, settings)).toBe(true)
  return runDetection(db)
}

describe('alert settings', () => {
  it('start balanced, with the same numbers the app always used', () => {
    const db = openDb(':memory:')
    expect(getAlertSettings(db)).toEqual(DEFAULT_SETTINGS)
    expect(detectOptionsFor(getAlertSettings(db))).toEqual(DEFAULT_OPTIONS)
  })

  it('are saved and read back, and saving again replaces them', () => {
    const db = openDb(':memory:')
    expect(saveAlertSettings(db, { sensitivity: 'quiet', minAmountRupees: 2500 })).toBe(true)
    expect(getAlertSettings(db)).toEqual({ sensitivity: 'quiet', minAmountRupees: 2500 })
    expect(saveAlertSettings(db, { sensitivity: 'sensitive', minAmountRupees: 500 })).toBe(true)
    expect(getAlertSettings(db)).toEqual({ sensitivity: 'sensitive', minAmountRupees: 500 })
    expect(detectOptionsFor(getAlertSettings(db)).minAmountPaise).toBe(50000)
  })

  it('refuse bad values and keep what was saved', () => {
    const db = openDb(':memory:')
    saveAlertSettings(db, { sensitivity: 'quiet', minAmountRupees: 2500 })
    for (const bad of [
      null,
      {},
      { sensitivity: 'loud', minAmountRupees: 100 },
      { sensitivity: 'quiet', minAmountRupees: 0 },
      { sensitivity: 'quiet', minAmountRupees: 12.5 },
      { sensitivity: 'quiet', minAmountRupees: '100' },
      { sensitivity: 'quiet', minAmountRupees: 99_999_999_999 }
    ]) {
      expect(saveAlertSettings(db, bad)).toBe(false)
    }
    expect(getAlertSettings(db)).toEqual({ sensitivity: 'quiet', minAmountRupees: 2500 })
  })

  it('change how many alerts the same payments produce', () => {
    const balanced = alertsWith(null)
    expect(balanced).toBe(4) // the four planted anomalies
    const quiet = alertsWith({ sensitivity: 'quiet', minAmountRupees: 1000 })
    const sensitive = alertsWith({ sensitivity: 'sensitive', minAmountRupees: 1000 })
    expect(quiet).toBeLessThanOrEqual(balanced)
    expect(sensitive).toBeGreaterThanOrEqual(balanced)
    // A high minimum hides everything below it
    expect(alertsWith({ sensitivity: 'balanced', minAmountRupees: 70000 })).toBeLessThan(balanced)
  })
})

describe('backup', () => {
  function copyOf(db: Db): Db {
    const path = join(mkdtempSync(join(tmpdir(), 'bak-')), 'copy.db')
    backupTo(db, path)
    backupTo(db, path) // saving over an existing copy works
    return openDb(path)
  }

  it('saves a copy that opens with all the data', () => {
    const db = openDb(':memory:')
    seedDemoData(db)
    runDetection(db)
    saveAlertSettings(db, { sensitivity: 'quiet', minAmountRupees: 2500 })
    const copy = copyOf(db)
    const n = (d: Db, t: string): number =>
      (d.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
    for (const t of ['transactions', 'counterparties', 'alerts']) expect(n(copy, t)).toBe(n(db, t))
    expect(getUserVersion(copy)).toBe(getUserVersion(db))
    expect(getAlertSettings(copy)).toEqual({ sensitivity: 'quiet', minAmountRupees: 2500 })
  })
})
