// Vendored in vendor/ because CIRFMF/ksef-pdf-generator isn't on npm; imported lazily (~2.5 MB).
export async function renderInvoicePdf(xml: string, ksefNumber: string): Promise<Blob> {
  const { generateInvoice } = await import('@akmf/ksef-fe-invoice-converter')
  const file = new File([xml], `${ksefNumber}.xml`, { type: 'application/xml' })
  return generateInvoice(file, { nrKSeF: ksefNumber, creator: 'ksef-drive' }, 'blob')
}
