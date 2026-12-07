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

  // Owner decision (2026-12-06): KSeF counts ranges in UTC, so the day is the UTC day.
  // 20:00 in New York is 01:00 UTC the next day.
  // TZ stub needs the forks pool (vitest.config.ts); threads ignore it.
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

  // Owner decision (2026-12-06): computed in UTC. 02:00 UTC on Dec 1 is still Nov 30 in
  // New York; local month arithmetic from Nov 30 would start the window on Sep 1.
  // TZ stub needs the forks pool (vitest.config.ts).
  it('counts months in UTC, whatever the local zone', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(Date.UTC(2026, 11, 1, 2)).getMonth()).toBe(10)
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 1, 2)))
    expect(isoMonthsAgo(3)).toBe('2026-09-02')
  })

  // Owner decision (2026-12-06): clamps to the end of a shorter month, in UTC.
  // Sep 31 clamps to Sep 30, so the window starts on Oct 1.
  it('clamps to the end of a shorter month', () => {
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 31, 12)))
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

  // Owner decision (2026-12-06): months 01-12 only. invoiceFiling.ts parses the
  // key before it names a Drive folder, so 00 and 13 must not parse.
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

  // Owner decision (2026-12-06): the month comes from the issueDate string, not Date parsing.
  // TZ stub needs the forks pool (vitest.config.ts); threads ignore it.
  it('offers the issue month first for the 1st in a zone west of UTC', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(monthOptionsForDate('2026-12-01')[1]).toBe('12.2026')
  })

  // Owner decision (2026-12-06): an unparseable date keeps the fallback of the current UTC month.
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
