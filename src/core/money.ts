// All money is stored as integer paise. Never use floats for amounts.

export function parseRupeesToPaise(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error(`Invalid amount: ${input}`)
    return Math.round(input * 100)
  }

  let s = input.trim()
  if (s === '') throw new Error('Empty amount')

  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }

  s = s.replace(/[₹,\s]|INR|Rs\.?/gi, '')

  if (s.startsWith('-')) {
    negative = !negative
    s = s.slice(1)
  }

  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Invalid amount: ${input}`)

  const [whole, frac = ''] = s.split('.')
  const paise = parseInt(whole, 10) * 100 + parseInt(frac.padEnd(2, '0'), 10)
  return negative ? -paise : paise
}

export function formatPaise(paise: number): string {
  const sign = paise < 0 ? '-' : ''
  const abs = Math.abs(paise)
  const rupees = Math.floor(abs / 100)
  const rest = abs % 100
  const grouped = new Intl.NumberFormat('en-IN').format(rupees)
  return `${sign}₹${grouped}.${String(rest).padStart(2, '0')}`
}