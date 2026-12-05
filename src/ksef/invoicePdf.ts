// PDF visualisation of an invoice, rendered by the Ministry of Finance's own
// generator (CIRFMF/ksef-pdf-generator, vendored in vendor/ because it isn't on
// npm) so it looks like the one on the KSeF site. Imported lazily: it is ~3 MB.

export async function renderInvoicePdf(xml: string, ksefNumber: string): Promise<Blob> {
  const { generateInvoice } = await import('@akmf/ksef-fe-invoice-converter')
  const file = new File([xml], `${ksefNumber}.xml`, { type: 'application/xml' })
  return generateInvoice(file, { nrKSeF: ksefNumber, creator: 'ksef-drive' }, 'blob')
}
