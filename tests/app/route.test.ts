import { describe, expect, it } from 'vitest'
import type { YearFolder } from '../../src/app/archive'
import { monthIdByName, parseRoute, routeHash } from '../../src/app/route'

const YEARS: YearFolder[] = [
  { id: 'y26', name: '2026', months: [{ id: 'm11', name: '11.2026' }, { id: 'm10', name: '10.2026' }] },
  { id: 'y25', name: '2025', months: [{ id: 'm12', name: '12.2025' }] },
]

describe('parseRoute', () => {
  it('maps each view path', () => {
    expect(parseRoute('#/ksef')).toEqual({ view: 'invoices', month: null })
    expect(parseRoute('#/drive')).toEqual({ view: 'files', month: null })
    expect(parseRoute('#/settings')).toEqual({ view: 'settings', month: null })
  })

  it('reads the month of the drive view', () => {
    expect(parseRoute('#/drive/11.2026')).toEqual({ view: 'files', month: '11.2026' })
    expect(parseRoute('#/drive/Moje%20faktury')).toEqual({ view: 'files', month: 'Moje faktury' })
  })

  it('ignores a month on views that have none', () => {
    expect(parseRoute('#/ksef/11.2026')).toEqual({ view: 'invoices', month: null })
  })

  it('drops a malformed month instead of throwing', () => {
    expect(parseRoute('#/drive/%E0%A4%A')).toEqual({ view: 'files', month: null })
  })

  it('returns null for anything that is not a route', () => {
    expect(parseRoute('')).toBeNull()
    expect(parseRoute('#')).toBeNull()
    expect(parseRoute('#pl')).toBeNull()
    expect(parseRoute('#/unknown')).toBeNull()
  })
})

describe('routeHash', () => {
  it('writes the view and, for the drive view, the month', () => {
    expect(routeHash('invoices', null)).toBe('#/ksef')
    expect(routeHash('settings', '11.2026')).toBe('#/settings')
    expect(routeHash('files', null)).toBe('#/drive')
    expect(routeHash('files', '11.2026')).toBe('#/drive/11.2026')
  })

  it('escapes the month and round-trips through parseRoute', () => {
    const hash = routeHash('files', 'Moje faktury/2026')
    expect(hash).toBe('#/drive/Moje%20faktury%2F2026')
    expect(parseRoute(hash)).toEqual({ view: 'files', month: 'Moje faktury/2026' })
  })
})

describe('monthIdByName', () => {
  it('finds a month across years', () => {
    expect(monthIdByName(YEARS, '10.2026')).toBe('m10')
    expect(monthIdByName(YEARS, '12.2025')).toBe('m12')
  })

  it('is null for a missing name or no name', () => {
    expect(monthIdByName(YEARS, '01.2030')).toBeNull()
    expect(monthIdByName(YEARS, null)).toBeNull()
    expect(monthIdByName([], '11.2026')).toBeNull()
  })
})
