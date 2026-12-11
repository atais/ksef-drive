import { DOMParser } from '@xmldom/xmldom'
import { describe, expect, it } from 'vitest'
import { MOCK_INVOICES, OWNER, buildInvoiceXml, isValidNipChecksum } from '../../scripts/screenshots/mockData'

describe('screenshot mock data', () => {
  it('uses valid NIPs and builds FA(3) XML matching each invoice row', () => {
    const nips = [OWNER.nip, ...MOCK_INVOICES.flatMap((row) => [row.seller.nip, row.buyer.identifier.value])]
    for (const nip of nips) {
      expect(isValidNipChecksum(nip), `NIP ${nip}`).toBe(true)
    }

    for (const row of MOCK_INVOICES) {
      const parser = new DOMParser({
        onError: (level, message) => {
          if (level === 'error' || level === 'fatalError') throw new Error(`${row.invoiceNumber}: ${message}`)
        },
      })
      const doc = parser.parseFromString(buildInvoiceXml(row), 'text/xml')
      expect(doc.getElementsByTagName('P_2')[0]?.textContent).toBe(row.invoiceNumber)
      expect(doc.getElementsByTagName('P_15')[0]?.textContent).toBe(row.grossAmount.toFixed(2))
    }
  })
})
