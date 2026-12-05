// The local invoice database: KSeF invoice metadata plus our own filing
// decisions, persisted as one JSON file per year in the archive's .config folder.
// Lives in app/ rather than gdrive/ because it joins both domains.

import { listFilesOnly, readJsonById, writeJsonFile } from '../gdrive/driveApi'
import type { InvoiceMetadata } from '../ksef/invoiceApi'

export interface InvoiceDbEntry {
  metadata: InvoiceMetadata
  accepted: boolean
  ignored: boolean
  monthKey: string
  // Folder name the invoice is filed under, or null while it isn't filed.
  // Nothing is on Drive until the invoice is accepted, so there's no folder to
  // name before that — accepting fills it in, unaccepting clears it.
  category: string | null
}

export type InvoicesDb = Record<string, InvoiceDbEntry>

// Returns the entry as it looks once its XML is no longer on Drive. Both
// flags travel together: `category` only means something while the file is
// filed, so leaving it set would name a folder holding nothing.
export function unfiledEntry(entry: InvoiceDbEntry): InvoiceDbEntry {
  return { ...entry, accepted: false, category: null }
}

// Same, for a batch of invoices — used when a whole category folder goes and
// takes every invoice filed into it with it.
export function unfileEntries(db: InvoicesDb, ksefNumbers: string[]): { db: InvoicesDb; unfiled: number } {
  const next: InvoicesDb = { ...db }
  let unfiled = 0

  // A file list can name one invoice twice (K1.pdf and .K1.xml): count it once.
  for (const ksefNumber of new Set(ksefNumbers)) {
    const entry = next[ksefNumber]
    if (!entry) continue
    next[ksefNumber] = unfiledEntry(entry)
    unfiled += 1
  }

  return { db: next, unfiled }
}

// The DB is stored one file per year of the filing month ("monthKey" is
// "MM.YYYY"), so each file stays small and a new year starts a fresh one.
const FILE_PATTERN = /^invoices_db_\d{4}\.json$/

export const yearOf = (entry: InvoiceDbEntry) => entry.monthKey.slice(-4)

export async function loadInvoicesDb(accessToken: string, configFolderId: string): Promise<InvoicesDb> {
  const files = (await listFilesOnly(accessToken, configFolderId)).filter((file) => FILE_PATTERN.test(file.name))
  const parts = await Promise.all(files.map((file) => readJsonById<InvoicesDb>(accessToken, file.id)))
  return Object.assign({}, ...parts)
}

// Rewrites the file of each given year from `db`; a year left with no entries
// is written as an empty file.
export async function saveInvoicesDb(
  accessToken: string,
  configFolderId: string,
  db: InvoicesDb,
  years: Iterable<string>
): Promise<void> {
  const entries = Object.values(db)
  await Promise.all(
    [...years].map((year) =>
      writeJsonFile(
        accessToken,
        configFolderId,
        `invoices_db_${year}.json`,
        Object.fromEntries(entries.filter((e) => yearOf(e) === year).map((e) => [e.metadata.ksefNumber, e]))
      )
    )
  )
}
