import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceMetadata } from '../ksef/invoiceApi'
import { createFakeDrive, type FakeDrive } from '../test/fakeDrive'
import { loadInvoicesDb, saveInvoicesDb, unfileEntries, type InvoiceDbEntry, type InvoicesDb } from './invoicesDb'

const TOKEN = 'test-token'
const CONFIG = 'ksef-drive/.config'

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

function entry(ksefNumber: string, monthKey: string, patch: Partial<InvoiceDbEntry> = {}): InvoiceDbEntry {
  const metadata = { ksefNumber } as InvoiceMetadata
  return { metadata, accepted: true, ignored: false, monthKey, category: '_Koszty', ...patch }
}

// The keys of the year file on Drive, read back from the fake.
const keysIn = (year: number) => Object.keys(JSON.parse(drive.textAt(`${CONFIG}/invoices_db_${year}.json`))).sort()

// The id of a year file on Drive, for failing one write.
const idOf = (year: number) => drive.entriesAt(`${CONFIG}/invoices_db_${year}.json`)[0].id

// Makes the next request that `match` accepts fail with Drive's 500. Every other request goes to the fake.
function failNext(match: (method: string, url: URL) => boolean): void {
  const real = drive.fetch
  let armed = true
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (armed && match((init?.method ?? 'GET').toUpperCase(), url)) {
      armed = false
      return Promise.resolve(new Response('{"error":{"code":500,"message":"injected"}}', { status: 500 }))
    }
    return real(input, init)
  })
}

// Promise.all rejects on the first failure while the other writes are still in flight. Let them finish.
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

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

  // M4: store.save passes both the new and the old year (invoicesDbStore.svelte.ts:59-65), so the old file is rewritten.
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

  // M4, pinned. Suspected bug S9 (latent): with only the new year passed, the old file keeps its copy, and load
  // picks one copy by listing order (invoicesDb.ts:53). No current caller does this: refile goes through save,
  // which passes both years (invoicesDbStore.svelte.ts:59-65), and sync never changes an existing monthKey
  // (invoicesStore.svelte.ts:167-182), so replaceAll (invoicesDbStore.svelte.ts:69-71) never moves an entry.
  it('an entry moved to another year, with only the new year passed: two files hold it and load returns one copy (S9)', async () => {
    await seedA2026()
    await saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025') }, ['2025'])

    expect(keysIn(2026)).toEqual(['A'])
    expect(keysIn(2025)).toEqual(['A'])
    expect(Object.keys(await loadInvoicesDb(TOKEN, config))).toEqual(['A'])
  })

  // M3, pinned Drive end state. The year writes run in parallel with no rollback (invoicesDb.ts:65-74): the old
  // year (2026) is emptied, the new year (2025) write fails, and A is in neither file. See S8 below.
  it('a failed new-year write: the old year file is emptied and the new year file keeps its old content', async () => {
    await seedA2026()
    failNext((method, url) => method === 'PATCH' && url.pathname === `/upload/drive/v3/files/${idOf(2025)}`)

    await expect(saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025') }, ['2025', '2026'])).rejects.toThrow(
      'Drive API error: 500'
    )
    await settle()

    expect(keysIn(2026)).toEqual([])
    expect(keysIn(2025)).toEqual([])
    expect(drive.paths()).toEqual([
      'ksef-drive/',
      'ksef-drive/.config/',
      'ksef-drive/.config/invoices_db_2025.json',
      'ksef-drive/.config/invoices_db_2026.json',
    ])
  })

  // Suspected bug S8 (invoicesDb.ts:65-74): the same failed write as above loses the moved entry from Drive.
  it.fails('a failed new-year write does not lose a moved entry (S8: invoicesDb.ts:65-74)', async () => {
    await seedA2026()
    expectSeedA2026()
    failNext((method, url) => method === 'PATCH' && url.pathname === `/upload/drive/v3/files/${idOf(2025)}`)

    await expect(saveInvoicesDb(TOKEN, config, { A: entry('A', '12.2025') }, ['2025', '2026'])).rejects.toThrow(
      'Drive API error: 500'
    )
    await settle()
    expect(await loadInvoicesDb(TOKEN, config)).toHaveProperty('A')
  })
})
