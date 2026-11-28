export function median(values: number[]): number {
  if (values.length === 0) return 0
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

// Median absolute deviation: a spread measure that one outlier can't distort.
export function mad(values: number[], med: number = median(values)): number {
  return median(values.map((v) => Math.abs(v - med)))
}
