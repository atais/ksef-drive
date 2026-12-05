import { describe, expect, it } from 'vitest'
import type { InvoiceMetadata } from '../ksef/invoiceApi'
import { unfileEntries, unfiledEntry, yearOf, type InvoiceDbEntry, type InvoicesDb } from './invoicesDb'

function entry(ksefNumber: string, monthKey: string, patch: Partial<InvoiceDbEntry> = {}): InvoiceDbEntry {
  const metadata = { ksefNumber } as InvoiceMetadata
  return { metadata, accepted: true, ignored: false, monthKey, category: '_Koszty', ...patch }
}

describe('unfiledEntry', () => {
  it('clears accepted and category, keeping everything else', () => {
    const original = entry('A', '03.2026', { ignored: true })
    expect(unfiledEntry(original)).toEqual({
      metadata: original.metadata,
      accepted: false,
      ignored: true,
      monthKey: '03.2026',
      category: null,
    })
  })

  it('does not modify the entry it was given', () => {
    const original = entry('A', '03.2026')
    unfiledEntry(original)
    expect(original.accepted).toBe(true)
    expect(original.category).toBe('_Koszty')
  })
})

describe('unfileEntries', () => {
  const db: InvoicesDb = {
    A: entry('A', '03.2026'),
    B: entry('B', '04.2026'),
    C: entry('C', '12.2027'),
  }

  it('unfiles the listed entries and counts them', () => {
    const result = unfileEntries(db, ['A', 'C'])
    expect(result.unfiled).toBe(2)
    expect(result.db.A).toMatchObject({ accepted: false, category: null })
    expect(result.db.C).toMatchObject({ accepted: false, category: null })
  })

  it('leaves unlisted entries as they were', () => {
    const result = unfileEntries(db, ['A'])
    expect(result.db.B).toBe(db.B)
    expect(result.db.C).toBe(db.C)
  })

  it('skips keys that are not in the db without counting them', () => {
    const result = unfileEntries(db, ['missing'])
    expect(result.unfiled).toBe(0)
    expect(result.db).toEqual(db)
  })

  it('returns zero and an equal db for an empty list', () => {
    const result = unfileEntries(db, [])
    expect(result).toEqual({ db, unfiled: 0 })
  })

  it('does not modify the db it was given', () => {
    unfileEntries(db, ['A'])
    expect(db.A.accepted).toBe(true)
  })

  // Suspected bug: each listed key is counted, so a duplicate key counts twice
  // (invoicesDb.ts:38). Count of unfiled invoices is 1, not 2.
  it.fails('counts a duplicated key once (invoicesDb.ts:38)', () => {
    expect(unfileEntries(db, ['A', 'A']).unfiled).toBe(1)
  })
})

describe('yearOf', () => {
  it('reads the year from the MM.YYYY month key', () => {
    expect(yearOf(entry('A', '03.2026'))).toBe('2026')
    expect(yearOf(entry('B', '12.2027'))).toBe('2027')
  })
})
