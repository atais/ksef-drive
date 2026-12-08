import { loadInvoicesDb, saveInvoicesDb, stampChanged, unfileEntries, unfiledEntry, yearOf, type InvoiceDbEntry, type InvoicesDb } from './invoicesDb'
import { ksefNumberFromFilename } from './invoiceFiling'
import { i18n } from './i18n.svelte'
import { session } from './session.svelte'

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault()
}

export class InvoicesDbStore {
  entries = $state<InvoicesDb>({})
  loading = $state(false)
  // A save built from an empty or stale copy would replace whole year files.
  loaded = $state(false)
  private dirty = new Set<string>()
  private saved: InvoicesDb = {}
  private queue: Promise<void> = Promise.resolve()
  private pendingWrites = 0
  private inFlight: Promise<void> | null = null

  get(ksefNumber: string): InvoiceDbEntry | undefined {
    return this.entries[ksefNumber]
  }

  entryForFilename(filename: string): InvoiceDbEntry | undefined {
    return this.get(ksefNumberFromFilename(filename))
  }

  // A second read could finish first and apply a copy older than a save made meanwhile.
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

  ensureLoaded(): Promise<void> {
    return this.loaded ? Promise.resolve() : this.load()
  }

  // A slower earlier write must not land last with an older copy.
  private async persist(next: InvoicesDb, years: string[]): Promise<void> {
    this.requireLoaded()
    const { accessToken, configFolderId } = session.requireDrive()
    this.entries = stampChanged(next, this.entries, new Date().toISOString())
    years.forEach((year) => this.dirty.add(year))
    const write = this.queue.then(async () => {
      // Taken before the await: a save made during this write marks its year dirty again and is written by the next queued write.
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
    this.pendingWrites++
    if (this.pendingWrites === 1) addEventListener('beforeunload', warnBeforeUnload)
    this.queue = write.catch(() => {}).finally(() => {
      if (--this.pendingWrites === 0) removeEventListener('beforeunload', warnBeforeUnload)
    })
    return write
  }

  idle(): Promise<void> {
    return this.queue
  }

  save(entry: InvoiceDbEntry): Promise<void> {
    return this.persist({ ...this.entries, [entry.metadata.ksefNumber]: entry }, [yearOf(entry)])
  }

  replaceAll(next: InvoicesDb): Promise<void> {
    return this.persist(next, Object.values(next).map(yearOf))
  }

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
