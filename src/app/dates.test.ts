import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isoDate,
  endOfDayUtc,
  isoMonthsAgo,
  maxToDate,
  monthKey,
  monthKeyOf,
  monthOptionsForDate,
  parseMonthKey,
} from './dates'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('isoDate', () => {
  it('formats a date as yyyy-mm-dd', () => {
    expect(isoDate(new Date(2026, 11, 5, 12))).toBe('2026-12-05')
  })

  // Guard, kept outside it.fails: inside it.fails a dead TZ stub would pass silently.
  it('pins TZ to New York for the zone test below', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(2026, 11, 5, 20).getTimezoneOffset()).toBe(300)
  })

  // Suspected bug: isoDate uses toISOString (UTC). In a zone west of UTC an
  // evening local time is already the next UTC day.
  // TZ stub needs the forks pool (vitest.config.ts); threads ignore it.
  it.fails('keeps the local calendar day in a zone west of UTC (dates.ts:7)', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(isoDate(new Date(2026, 11, 5, 20))).toBe('2026-12-05')
  })
})

describe('isoMonthsAgo', () => {
  it('steps back whole months and starts the day after', () => {
    vi.setSystemTime(new Date(2026, 11, 5, 12))
    expect(isoMonthsAgo(3)).toBe('2026-09-06')
    expect(isoMonthsAgo(0)).toBe('2026-12-06')
  })

  // Suspected bug: Sep 31 rolls over to Oct 1 instead of clamping to Sep 30,
  // so the window starts one day late and misses 2026-10-01.
  it.fails('clamps to the end of a shorter month (dates.ts:12-13)', () => {
    vi.setSystemTime(new Date(2026, 11, 31, 12))
    expect(isoMonthsAgo(3)).toBe('2026-10-01')
  })
})

describe('maxToDate', () => {
  // KSeF: the date range is at most 100 days in UTC (open-api.json:17719). The
  // window counts both ends, so "to" is start + 99 days (inferred: the spec does
  // not say whether the range is inclusive; 99 fits both readings).
  it('returns the 100th day counting the start day', () => {
    expect(maxToDate('2026-09-06')).toBe('2026-12-14')
    expect(maxToDate('2026-08-15')).toBe('2026-11-22')
  })

  it('crosses a year boundary', () => {
    expect(maxToDate('2026-11-15')).toBe('2027-02-22')
  })

  it('counts days, so a 30th never rolls over into the next month', () => {
    expect(maxToDate('2026-11-30')).toBe('2027-03-09')
  })

  it('counts a leap February', () => {
    expect(maxToDate('2028-02-01')).toBe('2028-05-10')
  })

  // Guard: the TZ stub must be live here, or the zone check below passes for nothing.
  // TZ stub needs the forks pool (vitest.config.ts).
  // from crosses the New York DST change (Mar 8): a local-time setDate lands on 2026-04-09.
  it('counts in UTC whatever the local zone', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(2026, 11, 5, 20).getTimezoneOffset()).toBe(300)
    expect(maxToDate('2026-01-01')).toBe('2026-04-10')
  })

  // F4: a cleared "from" date input is '' (or a partial value): the Invalid Date threw RangeError.
  it('returns an empty string for an empty or unparsable start instead of throwing (F4)', () => {
    expect(maxToDate('')).toBe('')
    expect(maxToDate('2026-13-45')).toBe('')
  })
})

describe('endOfDayUtc', () => {
  it('is the last millisecond of that UTC day', () => {
    expect(endOfDayUtc('2026-12-05')).toBe('2026-12-05T23:59:59.999Z')
  })

  // Sync sends "from" at start of day, so start to end of maxToDate's day must stay under 100 days.
  it('keeps the widest allowed range under 100 days', () => {
    const from = '2026-09-06'
    const span = new Date(endOfDayUtc(maxToDate(from))).getTime() - new Date(from).getTime()
    expect(span).toBeLessThan(100 * 24 * 60 * 60 * 1000)
  })
})

describe('monthKey', () => {
  it('pads the month and joins it with the year', () => {
    expect(monthKey(3, 2026)).toBe('03.2026')
    expect(monthKey('11', 2026)).toBe('11.2026')
    expect(monthKey(12, '2027')).toBe('12.2027')
  })
})

describe('monthKeyOf', () => {
  it('reads the local month and year of a date', () => {
    expect(monthKeyOf(new Date(2026, 0, 1, 12))).toBe('01.2026')
    expect(monthKeyOf(new Date(2026, 11, 31, 12))).toBe('12.2026')
  })

  it('moves to the next year at the boundary', () => {
    expect(monthKeyOf(new Date(2027, 0, 1, 0, 30))).toBe('01.2027')
  })
})

describe('parseMonthKey', () => {
  it('splits a valid key into month and year', () => {
    expect(parseMonthKey('03.2026')).toEqual({ month: '03', year: '2026' })
  })

  it('returns null for malformed keys', () => {
    expect(parseMonthKey('3.2026')).toBeNull()
    expect(parseMonthKey('03-2026')).toBeNull()
    expect(parseMonthKey('03.26')).toBeNull()
    expect(parseMonthKey('')).toBeNull()
  })

  // Suspected bug: MONTH_KEY_PATTERN accepts any two digits, so month 13 or 00
  // parses. invoiceFiling.ts:53 then files into a folder named after it.
  it.fails('rejects a month outside 01-12 (dates.ts:4)', () => {
    expect(parseMonthKey('13.2026')).toBeNull()
  })
})

describe('monthOptionsForDate', () => {
  it('offers one month back through three months ahead', () => {
    expect(monthOptionsForDate('2026-12-05')).toEqual([
      '11.2026',
      '12.2026',
      '01.2027',
      '02.2027',
      '03.2027',
    ])
  })

  it('crosses the year boundary going back', () => {
    expect(monthOptionsForDate('2026-01-15')).toEqual([
      '12.2025',
      '01.2026',
      '02.2026',
      '03.2026',
      '04.2026',
    ])
  })

  it('does not skip a month when the issue day is the 31st', () => {
    expect(monthOptionsForDate('2026-08-31')).toEqual([
      '07.2026',
      '08.2026',
      '09.2026',
      '10.2026',
      '11.2026',
    ])
  })

  // Guard, kept outside it.fails: inside it.fails a dead TZ stub would pass silently.
  it('pins TZ to New York for the zone test below', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(2026, 11, 1, 12).getTimezoneOffset()).toBe(300)
  })

  // Suspected bug: a date-only string parses as UTC midnight, so west of UTC
  // the 1st of a month reads as the last day of the previous month.
  // TZ stub needs the forks pool (vitest.config.ts); threads ignore it.
  it.fails('offers the issue month first for the 1st in a zone west of UTC (dates.ts:44)', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(monthOptionsForDate('2026-12-01')[1]).toBe('12.2026')
  })
})
