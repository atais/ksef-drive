import { describe, expect, it } from 'vitest'
import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'
import { counterpartyName, formatAmount } from '../../src/app/invoiceDisplay'

function invoice(patch: Partial<InvoiceMetadata> = {}): InvoiceMetadata {
  return {
    ksefNumber: '1234567890-20261205-ABC-01',
    invoiceNumber: 'FV/1/2026',
    issueDate: '2026-12-05',
    invoicingDate: '2026-12-05',
    acquisitionDate: '2026-12-05',
    permanentStorageDate: '2026-12-05',
    seller: { nip: '1111111111', name: 'Seller Sp. z o.o.' },
    buyer: { identifier: { type: 'Nip', value: '2222222222' }, name: 'Buyer SA' },
    netAmount: 100,
    grossAmount: 123,
    vatAmount: 23,
    currency: 'PLN',
    invoicingMode: 'Online',
    invoiceType: 'Vat',
    ...patch,
  }
}

describe('counterpartyName', () => {
  it('shows the buyer when we are the seller', () => {
    expect(counterpartyName(invoice(), 'seller')).toBe('Buyer SA')
  })

  it('shows the seller when we are the buyer', () => {
    expect(counterpartyName(invoice(), 'buyer')).toBe('Seller Sp. z o.o.')
  })

  it('falls back to the buyer identifier when there is no buyer name', () => {
    expect(counterpartyName(invoice({ buyer: { identifier: { type: 'Nip', value: '2222222222' } } }), 'seller')).toBe(
      '2222222222'
    )
  })

  it('falls back to the seller NIP when there is no seller name', () => {
    expect(counterpartyName(invoice({ seller: { nip: '1111111111' } }), 'buyer')).toBe('1111111111')
  })

  it('returns undefined when the other party has no name and no identifier', () => {
    expect(counterpartyName(invoice({ seller: {} }), 'buyer')).toBeUndefined()
  })

  // Owner decision 2026-12-06: an empty name from KSeF stays empty, so the
  // identifier fallback does not run for "". `??` in invoiceDisplay.ts:13 is kept on purpose.
  it('keeps an empty buyer name empty, with no identifier fallback (owner decision 2026-12-06)', () => {
    expect(counterpartyName(invoice({ buyer: { identifier: { type: 'Nip', value: '2222222222' }, name: '' } }), 'seller')).toBe(
      ''
    )
  })
})

describe('formatAmount', () => {
  it('formats with the platform currency format for a valid code', () => {
    expect(formatAmount(1234.5, 'EUR')).toBe(
      new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(1234.5)
    )
  })

  it('falls back to "amount CODE" when the currency code is malformed', () => {
    expect(formatAmount(1234.5, 'PL')).toBe('1234.50 PL')
  })
})
