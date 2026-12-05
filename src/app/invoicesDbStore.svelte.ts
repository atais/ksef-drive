// The one in-memory copy of the invoice DB.
//
// Both pages act on the same entries — Invoices files and unfiles them, Files
// deletes their XML off Drive, and removing a category unfiles a batch — so
// they share this store rather than each loading and writing the JSON behind
// the others' backs.

import { loadInvoicesDb, saveInvoicesDb, unfileEntries, unfiledEntry, yearOf, type InvoiceDbEntry, type InvoicesDb } from './invoicesDb'
import { ksefNumberFromFilename } from './invoiceFiling'
import { session } from './session.svelte'

export class InvoicesDbStore {
  entries = $state<InvoicesDb>({})
  loading = $state(false)
  private loaded = false
  // Years whose file is out of date on Drive. Cleared once written, so a
  // failed write is retried by the next save.
  private dirty = new Set<string>()

  get(ksefNumber: string): InvoiceDbEntry | undefined {
    return this.entries[ksefNumber]
  }

  // Filed invoices are saved as "<ksefNumber>.pdf", so a Drive filename is
  // enough to find the entry it came from.
  entryForFilename(filename: string): InvoiceDbEntry | undefined {
    return this.get(ksefNumberFromFilename(filename))
  }

  // Throws rather than swallowing: callers already report their own errors,
  // and a silently empty DB reads as "no invoices yet".
  async load(): Promise<void> {
    const { accessToken, configFolderId } = session.requireDrive()
    this.loading = true
    try {
      this.entries = await loadInvoicesDb(accessToken, configFolderId)
      this.loaded = true
    } finally {
      this.loading = false
    }
  }

  // For callers that need the DB but didn't put it on screen — removing a
  // category has to unfile invoices whether or not the Invoices page has ever
  // been opened this session.
  ensureLoaded(): Promise<void> {
    return this.loaded ? Promise.resolve() : this.load()
  }

  // `years` are the years of the entries that changed, old and new.
  private async persist(next: InvoicesDb, years: string[]): Promise<void> {
    const { accessToken, configFolderId } = session.requireDrive()
    this.entries = next
    years.forEach((year) => this.dirty.add(year))
    await saveInvoicesDb(accessToken, configFolderId, next, this.dirty)
    this.dirty.clear()
  }

  save(entry: InvoiceDbEntry): Promise<void> {
    const old = this.entries[entry.metadata.ksefNumber]
    return this.persist({ ...this.entries, [entry.metadata.ksefNumber]: entry }, [
      yearOf(entry),
      ...(old ? [yearOf(old)] : []),
    ])
  }

  // Wholesale replacement, for a sync that has merged fresh KSeF metadata
  // into every entry at once.
  replaceAll(next: InvoicesDb): Promise<void> {
    return this.persist(next, Object.values(next).map(yearOf))
  }

  // Clears the filing state of invoices whose XML is no longer on Drive, so
  // the Invoices page offers them for filing again instead of pointing at a
  // folder that's gone. Returns how many entries that touched.
  async unfile(ksefNumbers: string[]): Promise<number> {
    if (ksefNumbers.length === 0) return 0
    await this.ensureLoaded()
    const { db, unfiled } = unfileEntries(this.entries, ksefNumbers)
    if (unfiled > 0) await this.persist(db, ksefNumbers.flatMap((n) => (this.entries[n] ? [yearOf(this.entries[n])] : [])))
    return unfiled
  }

  unfileOne(entry: InvoiceDbEntry): Promise<void> {
    return this.save(unfiledEntry(entry))
  }
}

export const invoicesDb = new InvoicesDbStore()
