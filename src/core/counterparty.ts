import type { Narration } from './banks/types'
import type { Db } from './db'

export interface ParsedNarration {
  name: string | null
  vpa: string | null
  mode: 'upi' | 'neft' | 'imps' | 'rtgs' | 'other'
}

// UPI ID: letters/digits/dots/underscores, then @handle. Hyphen is excluded
// on purpose, because many banks use "-" as the field separator.
const VPA_RE = /[a-z0-9._]{2,}@[a-z][a-z0-9]{1,}/i
// A plausible payee name: letters, spaces and a few symbols, no digits.
// This also rules out reference numbers and IFSC codes automatically.
const NAME_RE = /^[A-Za-z][A-Za-z .&'()-]*[A-Za-z.)]$/
const STOP = new Set([
  'UPI',
  'UPIAR',
  'UPIOUT',
  'NEFT',
  'IMPS',
  'RTGS',
  'NA',
  'PAYMENT',
  'PAY',
  'TO',
  'FROM',
  'VIA',
  'TRANSFER',
  'IB',
  'ACH',
  'ECS',
  'POS',
  'ATM',
  'CHQ',
  'CHEQUE',
  'CASH',
  'DR',
  'CR'
])

function detectMode(upper: string): ParsedNarration['mode'] {
  if (/\bUPI/.test(upper)) return 'upi'
  if (/NEFT/.test(upper)) return 'neft'
  if (/IMPS/.test(upper)) return 'imps'
  if (/RTGS/.test(upper)) return 'rtgs'
  return 'other'
}

// Generic, bank-agnostic guess. Bank-specific parsing lives in ./banks.
export function parseNarration(description: string): ParsedNarration {
  const vpaMatch = VPA_RE.exec(description)
  const vpa = vpaMatch ? vpaMatch[0].toLowerCase() : null
  const rest = vpaMatch ? description.replace(VPA_RE, ' ') : description

  const tokens = (rest.includes('/') ? rest.split('/') : rest.split('-')).map((s) => s.trim())
  const name = tokens.find((t) => NAME_RE.test(t) && !STOP.has(t.toUpperCase())) ?? null

  return { name, vpa, mode: detectMode(description.toUpperCase()) }
}

export function normalizeName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z&\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Names cut off by the bank are stored as 'name_prefix' so they can be
// matched to the full name later. Prefixes shorter than this are too
// ambiguous to merge on.
const MIN_PREFIX = 10

function findByNamePrefix(db: Db, key: string, truncated: boolean): number | null {
  const rows = db
    .prepare(
      "SELECT counterparty_id AS id, kind, value FROM counterparty_identifiers WHERE kind IN ('name_variant', 'name_prefix')"
    )
    .all() as unknown as { id: number; kind: string; value: string }[]

  const hits = new Set<number>()
  for (const r of rows) {
    if (Math.min(r.value.length, key.length) < MIN_PREFIX) continue
    if (truncated) {
      // This name is cut off: it may be the start of a longer known name,
      // or overlap with another cut-off version of the same name.
      if (r.value.startsWith(key) || (r.kind === 'name_prefix' && key.startsWith(r.value))) {
        hits.add(r.id)
      }
    } else if (r.kind === 'name_prefix' && key.startsWith(r.value)) {
      // This name is complete: it may continue a known cut-off name.
      hits.add(r.id)
    }
  }
  // Only merge when exactly one counterparty fits. Ambiguous cases stay separate.
  return hits.size === 1 ? [...hits][0] : null
}

// Finds the counterparty for a parsed narration, or creates it.
// Match order: UPI ID, exact name, then prefix matching for cut-off names.
export function resolveCounterpartyParsed(db: Db, p: Narration, date: string): number | null {
  const nameKey = p.name ? normalizeName(p.name) : ''
  if (!p.vpa && !nameKey) return null

  const findId = (kind: string, value: string): number | null => {
    const row = db
      .prepare(
        'SELECT counterparty_id AS id FROM counterparty_identifiers WHERE kind = ? AND value = ?'
      )
      .get(kind, value) as { id: number } | undefined
    return row ? row.id : null
  }

  let id: number | null = p.vpa ? findId('upi_vpa', p.vpa) : null
  if (id === null && nameKey) {
    id =
      findId('name_variant', nameKey) ??
      findId('name_prefix', nameKey) ??
      findByNamePrefix(db, nameKey, p.truncated)
  }

  if (id === null) {
    const res = db
      .prepare('INSERT INTO counterparties (display_name, first_seen, last_seen) VALUES (?, ?, ?)')
      .run(p.name ?? p.vpa ?? 'Unknown', date, date)
    id = Number(res.lastInsertRowid)
  } else {
    db.prepare(
      `UPDATE counterparties
       SET first_seen = MIN(COALESCE(first_seen, ?), ?),
           last_seen = MAX(COALESCE(last_seen, ?), ?)
       WHERE id = ?`
    ).run(date, date, date, date, id)
    // A complete name replaces a shorter, cut-off display name
    if (p.name && !p.truncated) {
      db.prepare(
        'UPDATE counterparties SET display_name = ? WHERE id = ? AND renamed = 0 AND length(display_name) < ?'
      ).run(p.name, id, p.name.length)
    }
  }

  const addIdentifier = db.prepare(
    'INSERT OR IGNORE INTO counterparty_identifiers (counterparty_id, kind, value, first_seen) VALUES (?, ?, ?, ?)'
  )
  if (p.vpa) addIdentifier.run(id, 'upi_vpa', p.vpa, date)
  if (nameKey) addIdentifier.run(id, p.truncated ? 'name_prefix' : 'name_variant', nameKey, date)

  return id
}

// Bank-agnostic version, kept for the demo data and simple callers.
export function resolveCounterparty(db: Db, description: string, date: string): number | null {
  const p = parseNarration(description)
  return resolveCounterpartyParsed(db, { ...p, ref: null, truncated: false }, date)
}
