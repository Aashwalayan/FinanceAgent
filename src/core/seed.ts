import { createHash } from 'node:crypto'
import { resolveCounterparty } from './counterparty'
import type { Db } from './db'
import { ensureDefaultAccount } from './accounts'

export interface PlantedAnomaly {
  transactionId: number
  expectedRule: string
  note: string
}

interface Entry {
  date: string
  description: string
  paise: number
  direction: 'debit' | 'credit'
  plant?: { rule: string; note: string }
}

// Small deterministic random generator, so the demo data is the same every time.
function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function addDays(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
}

// Builds ~6 months of a believable small business (rent, salaries, two
// suppliers, electricity, customer payments) and plants four anomalies.
export function seedDemoData(db: Db, seed = 42): PlantedAnomaly[] {
  const rand = mulberry32(seed)
  const rupees = (min: number, max: number, step = 50): number =>
    Math.round((min + rand() * (max - min)) / step) * step
  const ref = (): string => String(Math.floor(rand() * 9e11) + 1e11)
  const upi = (name: string, vpa: string): string => `UPI/${ref()}/${name}/${vpa}/Payment`
  const neft = (name: string, tag: string): string => `NEFT-HDFCN${ref()}-${name}-${tag}`

  const entries: Entry[] = []
  const debit = (date: string, description: string, r: number, plant?: Entry['plant']): void => {
    entries.push({ date, description, paise: r * 100, direction: 'debit', plant })
  }
  const credit = (date: string, description: string, r: number): void => {
    entries.push({ date, description, paise: r * 100, direction: 'credit' })
  }

  for (let m = 6; m <= 11; m++) {
    const ym = `2026-${String(m).padStart(2, '0')}`
    debit(`${ym}-01`, neft('RAVI VERMA', 'SALARY'), 18000)
    debit(`${ym}-01`, neft('SITA YADAV', 'SALARY'), 15000)
    debit(`${ym}-05`, upi('LANDLORD SHARMA', 'landlord.sharma@oksbi'), 25000)
    debit(`${ym}-08`, upi('SUPPLIER X', 'supplierx@okhdfc'), rupees(16500, 19500))
    debit(`${ym}-12`, upi('CSPDCL ELECTRICITY', 'cspdcl@paytm'), rupees(3000, 4200, 10))
    if (m !== 11) debit(`${ym}-22`, upi('SUPPLIER X', 'supplierx@okhdfc'), rupees(16500, 19500))
  }

  // Supplier Y: weekly
  for (let d = '2026-06-03'; d <= '2026-11-25'; d = addDays(d, 7)) {
    const amount = rupees(5500, 7000, 100)
    debit(d, upi('SUPPLIER Y', 'suppliery@okaxis'), amount)
    if (d === '2026-10-14') {
      debit(addDays(d, 1), upi('SUPPLIER Y', 'suppliery@okaxis'), amount, {
        rule: 'duplicate_payment',
        note: 'Supplier Y paid the same amount twice on consecutive days'
      })
    }
  }

  // Customer payments
  const customers = [
    'ANITA TRADERS',
    'MEHTA STORES',
    'GUPTA & SONS',
    'RAJESH KUMAR',
    'PATEL ENTERPRISES',
    'VERMA AGENCY'
  ]
  for (let d = '2026-06-01'; d <= '2026-11-25'; d = addDays(d, 1)) {
    if (rand() < 0.55) {
      const c = customers[Math.floor(rand() * customers.length)]
      const handle = `${c.toLowerCase().replace(/[^a-z]/g, '')}@okicici`
      credit(d, rand() < 0.5 ? neft(c, 'INV') : upi(c, handle), rupees(5000, 45000, 100))
    }
  }

  // Planted anomalies
  debit('2026-11-18', upi('SUPPLIER X', 'supplierx@okhdfc'), 85000, {
    rule: 'unusual_amount',
    note: 'Supplier X paid 85,000 against a usual ~18,000'
  })
  debit('2026-11-22', upi('SUPPLIER X', 'supplierx.pay@ybl'), 18500, {
    rule: 'changed_identifier',
    note: 'Supplier X paid through a UPI ID never used before'
  })
  debit('2026-11-24', upi('QUICKTRADE ENTERPRISES', 'quicktrade@icici'), 60000, {
    rule: 'new_payee_large',
    note: 'Large first payment to a brand new payee'
  })

  const sorted = entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.date < b.e.date ? -1 : a.e.date > b.e.date ? 1 : a.i - b.i))

  const accountId = ensureDefaultAccount(db)
  const insert = db.prepare(
    `INSERT INTO transactions
      (account_id, txn_date, description, amount_paise, direction, balance_paise, counterparty_id, dedupe_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )

  let balance = 10000000 // ₹1,00,000 opening balance
  const planted: PlantedAnomaly[] = []

  db.exec('BEGIN')
  try {
    sorted.forEach(({ e }, i) => {
      balance += e.direction === 'credit' ? e.paise : -e.paise
      const counterpartyId = resolveCounterparty(db, e.description, e.date)
      const hash = createHash('sha256').update(`seed|${seed}|${i}`).digest('hex')
      const res = insert.run(
        accountId,
        e.date,
        e.description,
        e.paise,
        e.direction,
        balance,
        counterpartyId,
        hash
      )
      if (e.plant) {
        planted.push({
          transactionId: Number(res.lastInsertRowid),
          expectedRule: e.plant.rule,
          note: e.plant.note
        })
      }
    })
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  return planted
}
