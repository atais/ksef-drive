// The one in-memory copy of the invoice DB.
//
// Both pages act on the same entries — Invoices files and unfiles them, Files
// deletes their XML off Drive, and removing a category unfiles a batch — so
// they share this store rather than each loading and writing the JSON behind
// the others' backs.

import { loadInvoicesDb, saveInvoicesDb, stampChanged, unfileEntries, unfiledEntry, yearOf, type InvoiceDbEntry, type InvoicesDb } from './invoicesDb'
import { ksefNumberFromFilename } from './invoiceFiling'
import { i18n } from './i18n.svelte'
import { session } from './session.svelte'

export class InvoicesDbStore {
  entries = $state<InvoicesDb>({})
  loading = $state(false)
  // True only while the last load succeeded. Writes need it: a save built from
  // an empty or stale copy would replace whole year files.
  loaded = $state(false)
  // Years whose file is out of date on Drive. Cleared once written, so a
  // failed write is retried by the next save.
  private dirty = new Set<string>()
  // The entries as the files on Drive hold them after the last successful write (or load).
  // saveInvoicesDb finds each moved entry's old copy here.
  private saved: InvoicesDb = {}
  private queue: Promise<void> = Promise.resolve()
  private inFlight: Promise<void> | null = null

  get(ksefNumber: string): InvoiceDbEntry | undefined {
    return this.entries[ksefNumber]
  }

  // Filed invoices are saved as "<ksefNumber>.pdf", so a Drive filename is
  // enough to find the entry it came from.
  entryForFilename(filename: string): InvoiceDbEntry | undefined {
    return this.get(ksefNumberFromFilename(filename))
  }

  // Throws rather than swallowing: callers already report their own errors,
  // and a silently empty DB reads as "no invoices yet". One read at a time: a
  // call made mid-read joins it, since a second read could finish first and
  // apply a copy older than a save made meanwhile.
  load(): Promise<void> {
    if (!this.inFlight) this.inFlight = this.read().finally(() => (this.inFlight = null))
    return this.inFlight
  }

  private async read(): Promise<void> {
    const { accessToken, configFolderId } = session.requireDrive()
    this.loading = true
    this.loaded = false
    try {
      // Writes already queued finish first, so the copy read here includes them.
      await this.queue
      this.entries = await loadInvoicesDb(accessToken, configFolderId)
      this.saved = this.entries
      this.loaded = true
    } finally {
      this.loading = false
    }
  }

  // Callers that act on Drive first (filing, unfiling) check this before they
  // touch Drive, so a reload in progress refuses them instead of half-filing.
  requireLoaded() {
    if (!this.loaded) throw new Error(i18n.t('invoices.dbNotLoaded'))
  }

  // For callers that need the DB but didn't put it on screen — removing a
  // category has to unfile invoices whether or not the Invoices page has ever
  // been opened this session.
  ensureLoaded(): Promise<void> {
    return this.loaded ? Promise.resolve() : this.load()
  }

  // `years` are the years the changed entries are filed in now. Writes run one at a time, each from the
  // entries as they are when it runs, so a slower earlier write can't land last with an older copy.
  // A moved entry's old year needs no entry here: saveInvoicesDb finds the move from `saved`.
  private async persist(next: InvoicesDb, years: string[]): Promise<void> {
    this.requireLoaded()
    const { accessToken, configFolderId } = session.requireDrive()
    // Every writer (save, replaceAll, unfile) comes through here, so changed entries are stamped in one place.
    this.entries = stampChanged(next, this.entries, new Date().toISOString())
    years.forEach((year) => this.dirty.add(year))
    const write = this.queue.then(async () => {
      // Taken before the await: a save made during this write marks its year dirty again and is
      // written by the next queued write. A failure puts the years back so that write retries them.
      const written = [...this.dirty]
      const entries = this.entries
      this.dirty.clear()
      try {
        await saveInvoicesDb(accessToken, configFolderId, entries, written, this.saved)
        this.saved = entries
      } catch (error) {
        written.forEach((year) => this.dirty.add(year))
        throw error
      }
    })
    this.queue = write.catch(() => {})
    return write
  }

  // Settles once every write queued so far has finished, whether it succeeded or not.
  idle(): Promise<void> {
    return this.queue
  }

  save(entry: InvoiceDbEntry): Promise<void> {
    return this.persist({ ...this.entries, [entry.metadata.ksefNumber]: entry }, [yearOf(entry)])
  }

  // Wholesale replacement, for a sync that has merged fresh KSeF metadata
  // into every entry at once. An entry that moves to another year drops out of
  // its old year's file too (saveInvoicesDb).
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
    if (unfiled > 0) {
      const years = ksefNumbers.flatMap((n) => (this.entries[n] ? [yearOf(this.entries[n])] : []))
      await this.persist(db, years)
    }
    return unfiled
  }

  unfileOne(entry: InvoiceDbEntry): Promise<void> {
    return this.save(unfiledEntry(entry))
  }
}

export const invoicesDb = new InvoicesDbStore()
