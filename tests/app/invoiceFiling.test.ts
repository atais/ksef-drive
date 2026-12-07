import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'
import {
  invoiceFilename,
  invoiceMonthKey,
  invoicePdfFilename,
  invoiceRole,
  ksefNumberFromFilename,
} from '../../src/app/invoiceFiling'

function invoice(patch: Partial<InvoiceMetadata> = {}): InvoiceMetadata {
  return {
    ksefNumber: '1234567890-20260314-ABC-01',
    invoiceNumber: 'FV/1/2026',
    issueDate: '2026-03-14',
    invoicingDate: '2026-03-14',
    acquisitionDate: '2026-03-14',
    permanentStorageDate: '2026-03-14',
    seller: { nip: '1111111111', name: 'Seller' },
    buyer: { identifier: { type: 'Nip', value: '2222222222' }, name: 'Buyer' },
    netAmount: 100,
    grossAmount: 123,
    vatAmount: 23,
    currency: 'PLN',
    invoicingMode: 'Online',
    invoiceType: 'Vat',
    ...patch,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('invoiceRole', () => {
  it('is seller when our NIP matches the seller NIP, in any spelling', () => {
    expect(invoiceRole(invoice(), '111-111-11-11')).toBe('seller')
  })

  it('is buyer when our NIP is someone else', () => {
    expect(invoiceRole(invoice(), '2222222222')).toBe('buyer')
  })

  it('is buyer when the seller NIP is missing', () => {
    expect(invoiceRole(invoice({ seller: {} }), '1111111111')).toBe('buyer')
  })

  it('is buyer when our own NIP is empty', () => {
    expect(invoiceRole(invoice(), '')).toBe('buyer')
  })
})

describe('invoiceMonthKey', () => {
  it('uses the issue date month', () => {
    expect(invoiceMonthKey(invoice({ issueDate: '2026-03-14' }))).toBe('03.2026')
  })

  it('falls back to the current month when the issue date is unparseable', () => {
    vi.setSystemTime(new Date(2026, 6, 9, 12))
    expect(invoiceMonthKey(invoice({ issueDate: 'not-a-date' }))).toBe('07.2026')
    expect(invoiceMonthKey(invoice({ issueDate: '' }))).toBe('07.2026')
  })

  // Guard: the TZ stub must be live here, or the zone tests below pass for nothing.
  it('pins TZ to New York for the zone test below', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(new Date(2026, 11, 1, 12).getTimezoneOffset()).toBe(300)
  })

  // Owner decision (2026-12-06): the month comes from the issueDate string, not Date parsing.
  // TZ stub needs the forks pool (vitest.config.ts); threads ignore it.
  it('files a 1st-of-month invoice into its own month in a zone west of UTC', () => {
    vi.stubEnv('TZ', 'America/New_York')
    expect(invoiceMonthKey(invoice({ issueDate: '2026-12-01' }))).toBe('12.2026')
  })

  // Owner decision (2026-12-06): an unparseable date falls back to the current UTC month.
  it('falls back to the current UTC month, not the local one, for an unparseable date', () => {
    vi.stubEnv('TZ', 'America/New_York')
    vi.setSystemTime(new Date(Date.UTC(2026, 7, 1, 2)))
    expect(new Date(Date.UTC(2026, 7, 1, 2)).getMonth()).toBe(6)
    expect(invoiceMonthKey(invoice({ issueDate: 'not-a-date' }))).toBe('08.2026')
  })
})

describe('invoiceFilename and invoicePdfFilename', () => {
  it('names the hidden XML and the visible PDF after the KSeF number', () => {
    expect(invoiceFilename('ABC-1')).toBe('.ABC-1.xml')
    expect(invoicePdfFilename('ABC-1')).toBe('ABC-1.pdf')
  })
})

describe('ksefNumberFromFilename', () => {
  const numbers = ['1234567890-20260314-ABC-01', 'a.pdf.b', 'x.pdf']

  it.each(numbers)('round trips the XML name of %s', (number) => {
    expect(ksefNumberFromFilename(invoiceFilename(number))).toBe(number)
  })

  it.each(numbers)('round trips the PDF name of %s', (number) => {
    expect(ksefNumberFromFilename(invoicePdfFilename(number))).toBe(number)
  })

  it('strips the dot prefix and the extension case-insensitively', () => {
    expect(ksefNumberFromFilename('.ABC-1.XML')).toBe('ABC-1')
  })
})
