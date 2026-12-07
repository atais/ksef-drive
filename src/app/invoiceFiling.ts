import { deleteFileByName, moveFileByName, putTextFile } from '../gdrive/driveApi'
import { downloadInvoiceXml, type InvoiceMetadata } from '../ksef/invoiceApi'
import { renderInvoicePdf } from '../ksef/invoicePdf'
import { sameNip } from '../ksef/nip'
import { ensureCategoryFolder } from './archive'
import { issueYearMonth, monthKey, parseMonthKey } from './dates'

export type InvoiceRole = 'seller' | 'buyer'

export interface FilingTarget {
  rootFolderId: string
  monthKey: string
  category: string
}

export function invoiceRole(invoice: InvoiceMetadata, userNip: string): InvoiceRole {
  return sameNip(userNip, invoice.seller?.nip) ? 'seller' : 'buyer'
}

export function invoiceMonthKey(invoice: InvoiceMetadata): string {
  const { year, month } = issueYearMonth(invoice.issueDate)
  return monthKey(month, year)
}

// The XML is the machine copy, so it is dot-prefixed to stay out of the way;
// the PDF is what the user sees.
export function invoiceFilename(ksefNumber: string): string {
  return `.${ksefNumber}.xml`
}

export function invoicePdfFilename(ksefNumber: string): string {
  return `${ksefNumber}.pdf`
}

export function ksefNumberFromFilename(filename: string): string {
  return filename.replace(/^\./, '').replace(/\.(xml|pdf)$/i, '')
}

function resolveFilingFolder(accessToken: string, target: FilingTarget): Promise<string> {
  const parsed = parseMonthKey(target.monthKey)
  if (!parsed) throw new Error(`Invalid month: ${target.monthKey}`)
  return ensureCategoryFolder(
    accessToken,
    target.rootFolderId,
    parsed.year,
    parsed.month,
    target.category
  )
}

export async function fileInvoice(
  accessToken: string,
  sessionToken: string,
  ksefNumber: string,
  target: FilingTarget
): Promise<void> {
  const folderId = await resolveFilingFolder(accessToken, target)
  const xml = await downloadInvoiceXml(sessionToken, ksefNumber)
  // PDF first: if rendering fails nothing is filed and the user can retry.
  const pdf = await renderInvoicePdf(xml, ksefNumber)
  await putTextFile(accessToken, folderId, invoiceFilename(ksefNumber), xml, 'application/xml')
  await putTextFile(accessToken, folderId, invoicePdfFilename(ksefNumber), pdf, 'application/pdf')
}

export async function unfileInvoice(accessToken: string, ksefNumber: string, target: FilingTarget): Promise<void> {
  const folderId = await resolveFilingFolder(accessToken, target)
  await deleteFileByName(accessToken, folderId, invoiceFilename(ksefNumber))
  await deleteFileByName(accessToken, folderId, invoicePdfFilename(ksefNumber))
}

export async function refileInvoice(
  accessToken: string,
  ksefNumber: string,
  from: FilingTarget,
  to: FilingTarget
): Promise<void> {
  const [fromFolderId, toFolderId] = await Promise.all([
    resolveFilingFolder(accessToken, from),
    resolveFilingFolder(accessToken, to),
  ])
  await moveFileByName(accessToken, fromFolderId, toFolderId, invoiceFilename(ksefNumber))
  await moveFileByName(accessToken, fromFolderId, toFolderId, invoicePdfFilename(ksefNumber))
}
