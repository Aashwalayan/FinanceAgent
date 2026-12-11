// Shared by the screens.

export function rupees(paise: number): string {
  const sign = paise < 0 ? '-' : ''
  return (
    sign +
    '₹' +
    (Math.abs(paise) / 100).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  )
}

// "2026-10-27" -> "27 Oct 2026"
export function day(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

// "2026-10" -> "Oct 2026"
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
}
