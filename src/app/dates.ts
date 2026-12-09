export const MONTH_KEY_PATTERN = /^(0[1-9]|1[0-2])\.(\d{4})$/

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function isoMonthsAgo(months: number): string {
  const now = new Date()
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth() - months
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const day = Math.min(now.getUTCDate(), lastDay)
  return isoDate(new Date(Date.UTC(year, month, day + 1)))
}

const MAX_RANGE_DAYS = 100

// KSeF caps a query's range at 100 days (UTC).
export function maxToDate(fromValue: string): string {
  const date = new Date(fromValue)
  if (Number.isNaN(date.getTime())) return ''
  date.setUTCDate(date.getUTCDate() + MAX_RANGE_DAYS - 1)
  return isoDate(date)
}

export function endOfDayUtc(day: string): string {
  return `${day}T23:59:59.999Z`
}

// The same string names the Drive month folder and keys an invoice's filing month.
export function monthKey(month: number | string, year: number | string): string {
  return `${String(month).padStart(2, '0')}.${year}`
}

export function parseMonthKey(monthKey: string): { month: string; year: string } | null {
  const match = MONTH_KEY_PATTERN.exec(monthKey)
  return match ? { month: match[1], year: match[2] } : null
}

const ISSUE_DATE_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])/

// new Date() would parse a date-only string as UTC midnight, which is the previous day west of UTC.
export function issueYearMonth(dateStr: string): { year: number; month: number } {
  const match = ISSUE_DATE_PATTERN.exec(dateStr)
  if (match) return { year: Number(match[1]), month: Number(match[2]) }
  const now = new Date()
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 }
}

export function monthOptionsForDate(dateStr: string): string[] {
  const { year, month } = issueYearMonth(dateStr)
  const options: string[] = []

  for (let i = -1; i <= 3; i++) {
    const shifted = new Date(Date.UTC(year, month - 1 + i, 1))
    options.push(monthKey(shifted.getUTCMonth() + 1, shifted.getUTCFullYear()))
  }

  return options
}
