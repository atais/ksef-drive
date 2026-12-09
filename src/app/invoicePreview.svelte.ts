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

export const ksefPdf = (ksefNumber: string) => async () =>
  renderInvoicePdf(await downloadInvoiceXml(session.requireKsefSession(), ksefNumber), ksefNumber)

export const drivePdf = (pdfId: string) => () => downloadFileBlob(session.requireDrive().accessToken, pdfId)
