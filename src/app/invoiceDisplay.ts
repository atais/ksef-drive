import type { InvoiceMetadata } from '../ksef/invoiceApi'
import type { InvoiceRole } from './invoiceFiling'

export function counterpartyName(invoice: InvoiceMetadata, role: InvoiceRole): string | undefined {
  return role === 'seller'
    ? invoice.buyer?.name ?? invoice.buyer?.identifier?.value
    : invoice.seller?.name ?? invoice.seller?.nip
}

// Intl handles the separators and currency placement per locale; an unknown
// currency code would throw, so it falls back to the plain "amount CODE" form.
export function formatAmount(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value)
  } catch {
    return `${value.toFixed(2)} ${currency}`
  }
}
