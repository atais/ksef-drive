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
  // ISO time of the entry's last change, set when invoicesDbStore saves it. Absent on entries saved before this field.
  updatedAt?: string
}

export type InvoicesDb = Record<string, InvoiceDbEntry>

// Stamps each entry that differs from its copy in `prev` with `now`. An unchanged entry keeps its copy, stamp included.
// A key-order difference counts as a change: that only refreshes the stamp.
export function stampChanged(db: InvoicesDb, prev: InvoicesDb, now: string): InvoicesDb {
  return Object.fromEntries(
    Object.entries(db).map(([ksefNumber, entry]) => {
      const old = prev[ksefNumber]
      const same = old && (old === entry || JSON.stringify({ ...old, updatedAt: undefined }) === JSON.stringify({ ...entry, updatedAt: undefined }))
      return [ksefNumber, same ? old : { ...entry, updatedAt: now }]
    })
  )
}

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

// "invoices_db_2026.json" -> "2026"
const yearOfFile = (name: string) => name.slice(-9, -5)

// An entry can be in two year files: a move writes the new year, then drops the entry from the old one, and a
// failure in between leaves both (saveInvoicesDb). When exactly one copy carries updatedAt, that copy wins (a stamp
// only comes from a change made after this version). When both carry it, the newer copy wins. Otherwise the copy
// kept is the one from the file whose year equals yearOf(that copy). If both or neither copies match, the copy from
// the later file name wins (files are visited in name order, so later replaces earlier).
export async function loadInvoicesDb(accessToken: string, configFolderId: string): Promise<InvoicesDb> {
  // Drive lists files in no fixed order; the rule above needs name order.
  const files = (await listFilesOnly(accessToken, configFolderId))
    .filter((file) => FILE_PATTERN.test(file.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const parts = await Promise.all(files.map((file) => readJsonById<InvoicesDb>(accessToken, file.id)))
  const db: InvoicesDb = {}
  const keptFromYear = new Map<string, string>()
  files.forEach((file, index) => {
    const year = yearOfFile(file.name)
    // `?? {}`: a file holding JSON null loads as empty, as Object.assign did before.
    for (const [ksefNumber, copy] of Object.entries(parts[index] ?? {})) {
      const kept = db[ksefNumber]
      if (kept && keptBeats(kept, keptFromYear.get(ksefNumber), copy, year)) continue
      db[ksefNumber] = copy
      keptFromYear.set(ksefNumber, year)
    }
  })
  return db
}

// True when the kept copy stays over this copy. ISO strings from toISOString compare in time order.
// ponytail: updatedAt is the client clock, so a slow device clock can stamp a move older than a stale copy. Upgrade: server time or a version counter.
function keptBeats(kept: InvoiceDbEntry, keptYear: string | undefined, copy: InvoiceDbEntry, year: string): boolean {
  if (kept.updatedAt && copy.updatedAt && kept.updatedAt !== copy.updatedAt) return kept.updatedAt > copy.updatedAt
  // Exactly one stamp: that copy is a change made after this version, so it wins.
  if (Boolean(kept.updatedAt) !== Boolean(copy.updatedAt)) return Boolean(kept.updatedAt)
  // Skip this copy only when it is the wrong year and the kept copy is the right one.
  return yearOf(copy) !== year && yearOf(kept) === keptYear
}

// Rewrites the file of each given year from `db`; a year left with no entries
// is written as an empty file. `saved` is what the files hold after the last
// successful write (invoicesDbStore.svelte.ts). An entry whose year differs from
// its saved copy has moved, and its saved copy stays in the old year's file.
//
// Two phases, so a failure at any write leaves every entry in at least one file.
// Phase 1 writes the given years, each with its entries and the saved copies still
// filed in it. Phase 2 rewrites the old years without those copies. Writes run one
// at a time; the first failed write stops the rest.
export async function saveInvoicesDb(
  accessToken: string,
  configFolderId: string,
  db: InvoicesDb,
  years: Iterable<string>,
  saved: InvoicesDb = {}
): Promise<void> {
  const leaving: InvoicesDb = {}
  for (const [ksefNumber, old] of Object.entries(saved)) {
    const now = db[ksefNumber]
    if (now && yearOf(now) !== yearOf(old)) leaving[ksefNumber] = old
  }
  for (const year of years) await writeYear(accessToken, configFolderId, db, year, leaving)
  for (const year of new Set(Object.values(leaving).map(yearOf))) {
    await writeYear(accessToken, configFolderId, db, year, {})
  }
}

// Writes one year file: the entries of `db` filed in `year`, plus the `kept` copies filed in it.
// A key is never in both (kept copies differ in year from their db entry), so no copy is dropped.
async function writeYear(
  accessToken: string,
  configFolderId: string,
  db: InvoicesDb,
  year: string,
  kept: InvoicesDb
): Promise<void> {
  const filed = [...Object.entries(db), ...Object.entries(kept)].filter(([, e]) => yearOf(e) === year)
  await writeJsonFile(accessToken, configFolderId, `invoices_db_${year}.json`, Object.fromEntries(filed))
}
