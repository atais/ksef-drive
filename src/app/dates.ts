// Date helpers shared across the app. Month buckets are the app's own filing
// unit ("MM.YYYY"), used for both Drive folder names and DB entries.

export const MONTH_KEY_PATTERN = /^(\d{2})\.(\d{4})$/

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function isoMonthsAgo(months: number): string {
  const date = new Date()
  date.setMonth(date.getMonth() - months)
  date.setDate(date.getDate() + 1)
  return isoDate(date)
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

export function monthKeyOf(date: Date): string {
  return monthKey(date.getMonth() + 1, date.getFullYear())
}

// Parses "MM.YYYY" into its parts, or null if malformed.
export function parseMonthKey(monthKey: string): { month: string; year: string } | null {
  const match = MONTH_KEY_PATTERN.exec(monthKey)
  return match ? { month: match[1], year: match[2] } : null
}

// Month options for -1 to +3 months around an issue date.
export function monthOptionsForDate(dateStr: string): string[] {
  const date = new Date(dateStr)
  const options: string[] = []

  // Pin to the 1st so month arithmetic can't roll over into the next month
  // when the source day doesn't exist in the target month (e.g. the 31st).
  const base = new Date(date.getFullYear(), date.getMonth(), 1)

  for (let i = -1; i <= 3; i++) {
    const optDate = new Date(base)
    optDate.setMonth(optDate.getMonth() + i)
    options.push(monthKeyOf(optDate))
  }

  return options
}
