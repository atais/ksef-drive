import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isoDate,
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
  it('returns three months minus one day from the start', () => {
    expect(maxToDate('2026-09-06')).toBe('2026-12-05')
    expect(maxToDate('2026-08-15')).toBe('2026-11-14')
  })

  it('crosses a year boundary', () => {
    expect(maxToDate('2026-11-15')).toBe('2027-02-14')
  })

  // Suspected bug: Nov 30 + 3 months = Feb 30 rolls over to Mar 2, so the
  // window runs to 2027-03-01, one day past a 3-month window ending 2027-02-28.
  // Expected value assumes end-of-month clamping; the KSeF rule is UNVERIFIED
  // (questions/2-ksef-te-reference.md, item 2 not run yet).
  it.fails('clamps a 30th to the end of a shorter month (dates.ts:21-22)', () => {
    expect(maxToDate('2026-11-30')).toBe('2027-02-28')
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
