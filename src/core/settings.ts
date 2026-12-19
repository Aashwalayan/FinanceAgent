import type { Db } from './db'
import { DEFAULT_OPTIONS, type DetectOptions } from './detect/types'

export type Sensitivity = 'quiet' | 'balanced' | 'sensitive'

export interface AlertSettings {
  sensitivity: Sensitivity
  minAmountRupees: number // payments below this are never alerted on
}

export const DEFAULT_SETTINGS: AlertSettings = {
  sensitivity: 'balanced',
  minAmountRupees: DEFAULT_OPTIONS.minAmountPaise / 100
}

type Preset = Pick<
  DetectOptions,
  | 'amountRatio'
  | 'unattributedRatio'
  | 'minHistoryForAmount'
  | 'minHistoryForNewPayee'
  | 'duplicateWindowDays'
>

// "Balanced" is exactly what the app used before this was adjustable.
export const PRESETS: Record<Sensitivity, Preset> = {
  quiet: {
    amountRatio: 4,
    unattributedRatio: 8,
    minHistoryForAmount: 6,
    minHistoryForNewPayee: 15,
    duplicateWindowDays: 2
  },
  balanced: {
    amountRatio: DEFAULT_OPTIONS.amountRatio,
    unattributedRatio: DEFAULT_OPTIONS.unattributedRatio,
    minHistoryForAmount: DEFAULT_OPTIONS.minHistoryForAmount,
    minHistoryForNewPayee: DEFAULT_OPTIONS.minHistoryForNewPayee,
    duplicateWindowDays: DEFAULT_OPTIONS.duplicateWindowDays
  },
  sensitive: {
    amountRatio: 2,
    unattributedRatio: 3,
    minHistoryForAmount: 3,
    minHistoryForNewPayee: 6,
    duplicateWindowDays: 5
  }
}

const MAX_RUPEES = 10_000_000

export function parseSensitivity(value: unknown): Sensitivity | null {
  return value === 'quiet' || value === 'balanced' || value === 'sensitive' ? value : null
}

function readKey(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    { value: string } | undefined
  return row ? row.value : null
}

export function getAlertSettings(db: Db): AlertSettings {
  const rupees = Number(readKey(db, 'alert.min_rupees'))
  return {
    sensitivity: parseSensitivity(readKey(db, 'alert.sensitivity')) ?? DEFAULT_SETTINGS.sensitivity,
    minAmountRupees:
      Number.isInteger(rupees) && rupees >= 1 && rupees <= MAX_RUPEES
        ? rupees
        : DEFAULT_SETTINGS.minAmountRupees
  }
}

// The screens send plain values, so they are checked here. Returns false (and saves nothing)
// if either value is not acceptable.
export function saveAlertSettings(db: Db, value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  const v = value as { sensitivity?: unknown; minAmountRupees?: unknown }
  const sensitivity = parseSensitivity(v.sensitivity)
  const rupees = v.minAmountRupees
  if (
    sensitivity === null ||
    typeof rupees !== 'number' ||
    !Number.isInteger(rupees) ||
    rupees < 1 ||
    rupees > MAX_RUPEES
  ) {
    return false
  }
  const put = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  )
  db.exec('BEGIN')
  try {
    put.run('alert.sensitivity', sensitivity)
    put.run('alert.min_rupees', String(rupees))
    db.exec('COMMIT')
    return true
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function detectOptionsFor(s: AlertSettings): DetectOptions {
  return { ...DEFAULT_OPTIONS, ...PRESETS[s.sensitivity], minAmountPaise: s.minAmountRupees * 100 }
}
