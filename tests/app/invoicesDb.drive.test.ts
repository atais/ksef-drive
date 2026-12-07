import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { entry, failNext, settle } from '../support/helpers'
import { loadInvoicesDb, saveInvoicesDb, unfileEntries, type InvoiceDbEntry, type InvoicesDb } from '../../src/app/invoicesDb'

const TOKEN = 'test-token'
const CONFIG = 'ksef-drive/.config'
// Stamps for the entry's copies: LATER is the move, EARLIER the copy it replaced.
const EARLIER = '2026-03-01T10:00:00.000Z'
const LATER = '2026-03-02T10:00:00.000Z'

let drive: FakeDrive
let config: string

beforeEach(() => {
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
  config = drive.seed(CONFIG)
})

afterEach(() => {
  vi.unstubAllGlobals()
  expect(drive.unsupported).toEqual([])
})

// The keys of the year file on Drive, read back from the fake.
const keysIn = (year: number) => Object.keys(JSON.parse(drive.textAt(`${CONFIG}/invoices_db_${year}.json`))).sort()

// The id of a year file on Drive, for failing one write.
const idOf = (year: number) => drive.entriesAt(`${CONFIG}/invoices_db_${year}.json`)[0].id

// A moved entry: A saved under 2026, and the 2025 file exists (empty).
async function seedA2026(): Promise<void> {
  await saveInvoicesDb(TOKEN, config, { A: entry('A', '03.2026') }, ['2026', '2025'])
}

// Checked by a plain test too: it.fails passes on any throw, so a broken setup inside it.fails would hide there.
function expectSeedA2026(): void {
  expect(keysIn(2026)).toEqual(['A'])
  expect(keysIn(2025)).toEqual([])
}

describe('loadInvoicesDb', () => {
  it('returns an empty db when the config folder has no DB files', async () => {
    expect(await loadInvoicesDb(TOKEN, config)).toEqual({})
  })

  it('ignores files that are not year files of the DB', async () => {
    drive.seed(`${CONFIG}/notes.json`, JSON.stringify({ N: entry('N', '01.2026') }))
    drive.seed(`${CONFIG}/invoices_db_2026.json.bak`, JSON.stringify({ B: entry('B', '01.2026') }))
    drive.seed(`${CONFIG}/invoices_db_26.json`, JSON.stringify({ C: entry('C', '01.2026') }))
    const before = drive.paths()
    expect(await loadInvoicesDb(TOKEN, config)).toEqual({})
    expect(drive.paths()).toEqual(before)
  })

  // Pinned, Suspected bug S6 (invoicesDb.ts:50-54): one bad year file rejects the whole load.
  it('throws a SyntaxError when one year file is not JSON, so no year loads (S6: invoicesDb.ts:50-54)', async () => {
    await saveInvoicesDb(TOKEN, config, { A: entry('A', '03.2026') }, ['2026'])
    drive.seed(`${CONFIG}/invoices_db_2024.json`, '{nie json')
    await expect(loadInvoicesDb(TOKEN, config)).rejects.toThrow(SyntaxError)
  })
})

describe('saveInvoicesDb', () => {
  it('writes one file per year of the filing month, each with only that year', async () => {
    const db: InvoicesDb = {
      A: entry('A', '03.2026'),
      B: entry('B', '12.2025'),
      C: entry('C', '01.2026'),
    }

    await saveInvoicesDb(TOKEN, config, db, ['2026', '2025'])

    expect(drive.paths()).toEqual([
      'ksef-drive/',
      'ksef-drive/.config/',
      'ksef-drive/.config/invoices_db_2025.json',
      'ksef-drive/.config/invoices_db_2026.json',
    ])
    expect(keysIn(2026)).toEqual(['A', 'C'])
    expect(keysIn(2025)).toEqual(['B'])
  })

  it('loads back the whole db across both years', async () => {
    const db: InvoicesDb = {
      A: entry('A', '03.2026'),
      B: entry('B', '12.2025', { accepted: false, category: null }),
    }
    await saveInvoicesDb(TOKEN, config, db, ['2026', '2025'])
    expect(await loadInvoicesDb(TOKEN, config)).toEqual(db)
  })

  it('rewrites only the years it is given', async () => {
    const db: InvoicesDb = { A: entry('A', '03.2026'), B: entry('B', '12.2025') }
    await saveInvoicesDb(TOKEN, config, db, ['2026', '2025'])

    // A changed in memory, but only 2025 is passed: the 2026 file keeps its old content.
    const changed: InvoicesDb = { A: entry('A', '03.2026', { accepted: false, category: null }), B: db.B }
    await saveInvoicesDb(TOKEN, config, changed, ['2025'])

    expect(JSON.parse(drive.textAt(`${CONFIG}/invoices_db_2026.json`)).A.accepted).toBe(true)
  })

  it('a year left with no entries is written as {} and its file is kept, not deleted', async () => {
    await saveInvoicesDb(TOKEN, config, { A: entry('A', '03.2026'), B: entry('B', '12.2025') }, ['2026', '2025'])

    // A is dropped from the db; 2026 is still passed, so its file must be rewritten empty.
    await saveInvoicesDb(TOKEN, config, { B: entry('B', '12.2025') }, ['2026'])

    expect(drive.textAt(`${CONFIG}/invoices_db_2026.json`)).toBe('{}')
    expect(drive.paths()).toContain('ksef-drive/.config/invoices_db_2026.json')
    expect(await loadInvoicesDb(TOKEN, config)).toEqual({ B: entry('B', '12.2025') })
  })

  it('an unfiled invoice is saved back into its year file with accepted false and no category', async () => {
    const db: InvoicesDb = { A: entry('A', '03.2026') }
    await saveInvoicesDb(TOKEN, config, db, ['2026'])

    const { db: unfiled, unfiled: count } = unfileEntries(db, ['A'])
    expect(count).toBe(1)
    await saveInvoicesDb(TOKEN, config, unfiled, ['2026'])

    expect(await loadInvoicesDb(TOKEN, config)).toEqual({
      A: entry('A', '03.2026', { accepted: false, category: null }),
    })
  })

  it('saving the same year twice keeps one file for it', async () => {
    const db: InvoicesDb = { A: entry('A', '03.2026') }
    await saveInvoicesDb(TOKEN, config, db, ['2026'])
    await saveInvoicesDb(TOKEN, config, db, ['2026'])
    expect(drive.entriesAt(`${CONFIG}/invoices_db_2026.json`)).toHaveLength(1)
  })

  it('setup: A is saved in its 2026 file and the 2025 file is empty', async () => {
    await seedA2026()
    expectSeedA2026()
  })

  // M4: both years passed, so the old file is rewritten without A. The store passes only the new year and gets the old one from `saved`.
  it('an entry moved to another year, with both years passed: the old file becomes {} and the new file holds it', async () => {
    await seedA2026()
    await saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025') }, ['2025', '2026'])

    expect(drive.paths()).toEqual([
      'ksef-drive/',
      'ksef-drive/.config/',
      'ksef-drive/.config/invoices_db_2025.json',
      'ksef-drive/.config/invoices_db_2026.json',
    ])
    expect(keysIn(2026)).toEqual([])
    expect(keysIn(2025)).toEqual(['A'])
    expect(await loadInvoicesDb(TOKEN, config)).toEqual({ A: entry('A', '12.2025') })
  })

  // M4, pinned. Suspected bug S9 (latent): with only the new year passed and no `saved` copies, the old file keeps
  // its copy, and load picks one copy by listing order (invoicesDb.ts:53). The store always passes `saved`, so its
  // moves drop the old copy (two-phase writes, invoicesDb.ts saveInvoicesDb). Sync never changes an existing
  // monthKey (invoicesStore.svelte.ts:167-182), so replaceAll never moves an entry.
  it('an entry moved to another year, with only the new year passed: two files hold it and load returns one copy (S9)', async () => {
    await seedA2026()
    await saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025') }, ['2025'])

    expect(keysIn(2026)).toEqual(['A'])
    expect(keysIn(2025)).toEqual(['A'])
    expect(Object.keys(await loadInvoicesDb(TOKEN, config))).toEqual(['A'])
  })

  it('writes the years one at a time, in the order given: the second waits for the first', async () => {
    await seedA2026()
    const real = drive.fetch
    const uploads: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const upload = (init?.method ?? 'GET').toUpperCase() === 'PATCH' && String(input).includes('/upload/')
      if (!upload) return real(input, init)
      uploads.push(String(input))
      return uploads.length === 1 ? gate.then(() => real(input, init)) : real(input, init)
    })

    const writing = saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025') }, ['2025', '2026'])
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(uploads).toHaveLength(1)
    expect(uploads[0]).toContain(idOf(2025))

    release()
    await writing
    expect(uploads).toHaveLength(2)
    expect(uploads[1]).toContain(idOf(2026))
  })

  // S8 (fixed by the order above): the new year is written first, so a failure there leaves the old year as it was.
  it('a failed new-year write does not lose a moved entry (S8)', async () => {
    await seedA2026()
    expectSeedA2026()
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === `/upload/drive/v3/files/${idOf(2025)}`)

    await expect(saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025') }, ['2025', '2026'])).rejects.toThrow(
      'Drive API error: 500'
    )
    await settle()
    expect(keysIn(2026)).toEqual(['A'])
    expect(keysIn(2025)).toEqual([])
    expect(await loadInvoicesDb(TOKEN, config)).toHaveProperty('A')
  })

  // The other failure order: the new year is written, then the old year's write fails. A is in both files until
  // the old file is rewritten. Both copies carry updatedAt; the move is newer, so load keeps the post-move copy.
  // The save rejects, so the store keeps its years dirty and the next save rewrites them.
  it('a failed old-year write after the new year is written leaves the entry in both files; load keeps the newer copy', async () => {
    await saveInvoicesDb(TOKEN, config, { A: entry('A', '03.2026', { updatedAt: EARLIER }) }, ['2026', '2025'])
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === `/upload/drive/v3/files/${idOf(2026)}`)

    await expect(
      saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025', { updatedAt: LATER }) }, ['2025', '2026'])
    ).rejects.toThrow('Drive API error: 500')
    await settle()
    expect(keysIn(2025)).toEqual(['A'])
    expect(keysIn(2026)).toEqual(['A'])
    expect((await loadInvoicesDb(TOKEN, config)).A.monthKey).toBe('12.2025')
  })

  // The old copy is a legacy entry (no updatedAt, saved before the stamp existed); the move is stamped by the store.
  // Exactly one stamped copy: it wins, so load keeps the post-move copy.
  it('a failed write after a move of a legacy entry: load keeps the stamped post-move copy', async () => {
    await seedA2026()
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === `/upload/drive/v3/files/${idOf(2026)}`)

    await expect(
      saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025', { updatedAt: LATER }) }, ['2025', '2026'])
    ).rejects.toThrow('Drive API error: 500')
    await settle()
    expect(keysIn(2025)).toEqual(['A'])
    expect(keysIn(2026)).toEqual(['A'])
    expect((await loadInvoicesDb(TOKEN, config)).A.monthKey).toBe('12.2025')
  })
})

// Seeds a year file from raw entries, so a test can place a copy in a file whose year does not match it.
function seedYear(year: number, entries: InvoiceDbEntry[]): void {
  const db = Object.fromEntries(entries.map((e) => [e.metadata.ksefNumber, e]))
  drive.seed(`${CONFIG}/invoices_db_${year}.json`, JSON.stringify(db))
}

describe('loadInvoicesDb: an entry in two year files (B6)', () => {
  // The file listing order is creation order in the fake, so each test seeds the file that must NOT win last.
  it('keeps the copy whose file year matches its monthKey, when the other file was listed later', async () => {
    seedYear(2025, [entry('A', '12.2025', { category: 'MATCH' })])
    seedYear(2026, [entry('A', '12.2025', { category: 'WRONG_FILE' })])
    expect((await loadInvoicesDb(TOKEN, config)).A.category).toBe('MATCH')
  })

  it('when neither copy matches its file year, keeps the copy from the later file name', async () => {
    seedYear(2026, [entry('A', '03.2024', { category: 'LATER' })])
    seedYear(2025, [entry('A', '03.2023', { category: 'EARLIER' })])
    expect((await loadInvoicesDb(TOKEN, config)).A.category).toBe('LATER')
  })

  it('when both copies match their file years, keeps the copy from the later file name', async () => {
    seedYear(2026, [entry('A', '03.2026', { category: 'LATER' })])
    seedYear(2025, [entry('A', '12.2025', { category: 'EARLIER' })])
    expect((await loadInvoicesDb(TOKEN, config)).A.category).toBe('LATER')
  })

  it('when both copies carry updatedAt, keeps the newer one, even though the other file is listed later', async () => {
    seedYear(2025, [entry('A', '12.2025', { category: 'NEWER', updatedAt: LATER })])
    seedYear(2026, [entry('A', '03.2026', { category: 'OLDER', updatedAt: EARLIER })])
    const a = (await loadInvoicesDb(TOKEN, config)).A
    expect([a.category, a.monthKey]).toEqual(['NEWER', '12.2025'])
  })

  it('when only one copy carries updatedAt, that copy wins, even though the other file is listed later', async () => {
    seedYear(2025, [entry('A', '12.2025', { category: 'STAMPED', updatedAt: LATER })])
    seedYear(2026, [entry('A', '03.2026', { category: 'UNSTAMPED' })])
    expect((await loadInvoicesDb(TOKEN, config)).A.category).toBe('STAMPED')
  })
})
