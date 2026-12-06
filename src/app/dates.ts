// Date helpers shared across the app. Month buckets are the app's own filing
// unit ("MM.YYYY"), used for both Drive folder names and DB entries.

export const MONTH_KEY_PATTERN = /^(0[1-9]|1[0-2])\.(\d{4})$/

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

// The day the window starts: the day after the same day-of-month `months` back,
// in UTC. A day the shorter month lacks clamps to its last day (Dec 31 minus 3
// months is Sep 30, so the window starts Oct 1).
export function isoMonthsAgo(months: number): string {
  const now = new Date()
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth() - months
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const day = Math.min(now.getUTCDate(), lastDay)
  return isoDate(new Date(Date.UTC(year, month, day + 1)))
}

const MAX_RANGE_DAYS = 100

// KSeF caps a single query's date range at 100 days, counted in UTC. Given a
// "from" date, returns the latest "to" day (yyyy-mm-dd) that still fits. Sync
// sends "from" as its start of day and "to" as its end of day (endOfDayUtc), so
// start day plus 99 more keeps the span under 100 days.
export function maxToDate(fromValue: string): string {
  const date = new Date(fromValue)
  // A cleared or partial "from" has no range yet, so there is no cap.
  if (Number.isNaN(date.getTime())) return ''
  date.setUTCDate(date.getUTCDate() + MAX_RANGE_DAYS - 1)
  return isoDate(date)
}

// The "to" bound sent to KSeF: the last millisecond of that UTC day, so the
// day's invoices are included.
export function endOfDayUtc(day: string): string {
  return `${day}T23:59:59.999Z`
}

// Builds a "MM.YYYY" key. The same string names the Drive month folder and
// keys an invoice's filing month, so it has exactly one constructor.
export function monthKey(month: number | string, year: number | string): string {
  return `${String(month).padStart(2, '0')}.${year}`
}

// Parses "MM.YYYY" into its parts, or null if malformed.
export function parseMonthKey(monthKey: string): { month: string; year: string } | null {
  const match = MONTH_KEY_PATTERN.exec(monthKey)
  return match ? { month: match[1], year: match[2] } : null
}

const ISSUE_DATE_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])/

// Year and month of a KSeF issueDate ("yyyy-mm-dd"), read from the string itself.
// new Date() would parse a date-only string as UTC midnight, which is the
// previous day west of UTC. An unparseable value falls back to the current UTC month.
export function issueYearMonth(dateStr: string): { year: number; month: number } {
  const match = ISSUE_DATE_PATTERN.exec(dateStr)
  if (match) return { year: Number(match[1]), month: Number(match[2]) }
  const now = new Date()
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 }
}

// Month options for -1 to +3 months around an issue date.
export function monthOptionsForDate(dateStr: string): string[] {
  const { year, month } = issueYearMonth(dateStr)
  const options: string[] = []

  for (let i = -1; i <= 3; i++) {
    // Date.UTC carries out-of-range months, so -1 rolls back into the previous year.
    const shifted = new Date(Date.UTC(year, month - 1 + i, 1))
    options.push(monthKey(shifted.getUTCMonth() + 1, shifted.getUTCFullYear()))
  }

  return options
}
