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

// Finds the counterparty for a transaction narration, or creates it.
// Match order: UPI ID first, then normalized name. A known name that shows
// up with a new UPI ID stays the same counterparty and gains a new
// identifier, which is exactly what the "changed identifier" rule looks for.
export function resolveCounterparty(db: Db, description: string, date: string): number | null {
  const p = parseNarration(description)
  const nameKey = p.name ? normalizeName(p.name) : null
  if (!p.vpa && !nameKey) return null

  const findId = (kind: string, value: string): number | null => {
    const row = db
      .prepare(
        'SELECT counterparty_id AS id FROM counterparty_identifiers WHERE kind = ? AND value = ?'
      )
      .get(kind, value) as { id: number } | undefined
    return row ? row.id : null
  }

  let id = p.vpa ? findId('upi_vpa', p.vpa) : null
  if (id === null && nameKey) id = findId('name_variant', nameKey)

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
  }

  const addIdentifier = db.prepare(
    'INSERT OR IGNORE INTO counterparty_identifiers (counterparty_id, kind, value, first_seen) VALUES (?, ?, ?, ?)'
  )
  if (p.vpa) addIdentifier.run(id, 'upi_vpa', p.vpa, date)
  if (nameKey) addIdentifier.run(id, 'name_variant', nameKey, date)

  return id
}
