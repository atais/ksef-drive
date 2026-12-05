// Shared state for the invoice preview modal, which shows the PDF
// visualisation. Where the PDF comes from depends on the page: pending
// invoices are rendered from KSeF's XML, filed ones are read from Drive. The
// caller hands over the loader, so pages never touch session tokens.

import { downloadFileBlob } from '../gdrive/driveApi'
import { downloadInvoiceXml } from '../ksef/invoiceApi'
import { renderInvoicePdf } from '../ksef/invoicePdf'
import { errorMessage } from './errors'
import { i18n } from './i18n.svelte'
import { session } from './session.svelte'

export class PdfPreview {
  url = $state<string | null>(null)
  loading = $state(false)
  error = $state<string | null>(null)
  private openKey = $state<string | null>(null)

  readonly isOpen = $derived(this.openKey !== null)

  // `key` identifies the invoice so a slow load for a closed or replaced modal is ignored.
  async open(key: string, load: () => Promise<Blob>) {
    this.close()
    this.openKey = key
    this.loading = true
    try {
      const blob = await load()
      if (this.openKey === key) this.url = URL.createObjectURL(blob)
    } catch (error) {
      if (this.openKey === key) this.error = errorMessage(error, i18n.t('preview.failedLoadInvoice'))
    } finally {
      if (this.openKey === key) this.loading = false
    }
  }

  close() {
    if (this.url) URL.revokeObjectURL(this.url)
    this.openKey = null
    this.url = null
    this.error = null
  }
}

// Not-yet-filed invoice: rendered from KSeF's XML.
export const ksefPdf = (ksefNumber: string) => async () =>
  renderInvoicePdf(await downloadInvoiceXml(session.requireKsefSession(), ksefNumber), ksefNumber)

// Filed invoice: its PDF from Drive.
export const drivePdf = (pdfId: string) => () => downloadFileBlob(session.requireDrive().accessToken, pdfId)
