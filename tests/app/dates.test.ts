import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isoDate,
  endOfDayUtc,
  isoMonthsAgo,
  maxToDate,
  monthKey,
  monthOptionsForDate,
  parseMonthKey,
} from '../../src/app/dates'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('isoDate', () => {
  it('formats a date as yyyy-mm-dd', () => {
    expect(isoDate(new Date(Date.UTC(2026, 11, 5, 12)))).toBe('2026-12-05')
  })

  // Guard: the TZ stub must be live here, or the zone test below passes for nothing.
  it('pins TZ to New York for the zone test below', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(2026, 11, 5, 20).getTimezoneOffset()).toBe(300)
  })

  it('is the UTC calendar day, not the local day, in a zone west of UTC', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(isoDate(new Date(2026, 11, 5, 20))).toBe('2026-12-06')
  })
})

describe('isoMonthsAgo', () => {
  it('steps back whole months and starts the day after', () => {
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 5, 12)))
    expect(isoMonthsAgo(3)).toBe('2026-09-06')
    expect(isoMonthsAgo(0)).toBe('2026-12-06')
  })

  it('counts months in UTC, whatever the local zone', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(Date.UTC(2026, 11, 1, 2)).getMonth()).toBe(10)
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 1, 2)))
    expect(isoMonthsAgo(3)).toBe('2026-09-02')
  })

  it('clamps to the end of a shorter month', () => {
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 31, 12)))
    expect(isoMonthsAgo(3)).toBe('2026-10-01')
  })
})

describe('maxToDate', () => {
  // Inferred: the spec does not say whether the 100-day range counts both ends; start + 99 days fits both readings.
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
  it('counts in UTC whatever the local zone', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(2026, 11, 5, 20).getTimezoneOffset()).toBe(300)
    expect(maxToDate('2026-01-01')).toBe('2026-04-10')
  })

  it('returns an empty string for an empty or unparsable start instead of throwing', () => {
    expect(maxToDate('')).toBe('')
    expect(maxToDate('2026-13-45')).toBe('')
  })
})

describe('endOfDayUtc', () => {
  it('is the last millisecond of that UTC day', () => {
    expect(endOfDayUtc('2026-12-05')).toBe('2026-12-05T23:59:59.999Z')
  })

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

  it('rejects a month outside 01-12', () => {
    expect(parseMonthKey('12.2026')).toEqual({ month: '12', year: '2026' })
    expect(parseMonthKey('00.2026')).toBeNull()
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

  // Guard: the TZ stub must be live here, or the zone tests below pass for nothing.
  it('pins TZ to New York for the zone test below', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(2026, 11, 1, 12).getTimezoneOffset()).toBe(300)
  })

  it('offers the issue month first for the 1st in a zone west of UTC', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(monthOptionsForDate('2026-12-01')[1]).toBe('12.2026')
  })

  it('falls back to the current UTC month for an unparseable date', () => {
    vi.stubEnv('TZ', 'America/New_York')
    vi.setSystemTime(new Date(Date.UTC(2026, 7, 1, 2)))
    expect(new Date(Date.UTC(2026, 7, 1, 2)).getMonth()).toBe(6)
    expect(monthOptionsForDate('not-a-date')).toEqual([
      '07.2026',
      '08.2026',
      '09.2026',
      '10.2026',
      '11.2026',
    ])
  })
})
