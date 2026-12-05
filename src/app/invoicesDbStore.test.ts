import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceMetadata } from '../ksef/invoiceApi'
import { createFakeDrive, type FakeDrive } from '../test/fakeDrive'
import type { InvoiceDbEntry } from './invoicesDb'

// i18n.svelte.ts and session.svelte.ts read localStorage when they load, and
// Node has none. Only the language key is read here; the rest is absent.
const storage = {
  getItem: (key: string) => (key === 'ksef-drive-lang' ? 'en' : null),
  setItem: () => {},
  removeItem: () => {},
}

const TOKEN = 'test-token'
const YEAR_2026 = 'ksef-drive/.config/invoices_db_2026.json'

let drive: FakeDrive
let config: string
// Fresh module instances per test: the store is a singleton.
let invoicesDb: typeof import('./invoicesDbStore.svelte').invoicesDb
let session: typeof import('./session.svelte').session

beforeEach(async () => {
  vi.stubGlobal('localStorage', storage)
  vi.resetModules()
  ;({ invoicesDb } = await import('./invoicesDbStore.svelte'))
  ;({ session } = await import('./session.svelte'))
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
  const root = drive.seed('ksef-drive')
  config = drive.seed('ksef-drive/.config')
  session.accessToken = TOKEN
  session.rootFolderId = root
  session.configFolderId = config
})

afterEach(() => {
  vi.unstubAllGlobals()
  expect(drive.unsupported).toEqual([])
})

function entry(ksefNumber: string, monthKey: string, patch: Partial<InvoiceDbEntry> = {}): InvoiceDbEntry {
  const metadata = { ksefNumber } as InvoiceMetadata
  return { metadata, accepted: true, ignored: false, monthKey, category: '_Koszty', ...patch }
}

describe('invoicesDb store: writes need a loaded DB (F1)', () => {
  it('loads a valid DB and saves it back with the new entry', async () => {
    drive.seed(YEAR_2026, JSON.stringify({ B: entry('B', '01.2026') }))
    await invoicesDb.load()
    await invoicesDb.save(entry('A', '03.2026'))
    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2026))).sort()).toEqual(['A', 'B'])
  })

  // The malformed file stands for a failed load (a corrupt year file, or a Drive error).
  it('a save after a failed load writes no year file and keeps the file as it was', async () => {
    drive.seed(YEAR_2026, '{nie json')
    await expect(invoicesDb.load()).rejects.toThrow(SyntaxError)
    await expect(invoicesDb.save(entry('A', '03.2026'))).rejects.toThrow()
    expect(drive.textAt(YEAR_2026)).toBe('{nie json')
  })

  it('a sync-shaped replaceAll after a failed load writes no year file', async () => {
    drive.seed(YEAR_2026, '{nie json')
    await expect(invoicesDb.load()).rejects.toThrow(SyntaxError)
    await expect(invoicesDb.replaceAll({ A: entry('A', '03.2026') })).rejects.toThrow()
    expect(drive.textAt(YEAR_2026)).toBe('{nie json')
  })
})

const YEAR_2027 = 'ksef-drive/.config/invoices_db_2027.json'
const pause = () => new Promise((resolve) => setTimeout(resolve, 10))

// Holds the first year-file upload until the returned release() runs. The first upload whose URL
// contains `failId` (if given) gets Drive's 500 instead.
function holdFirstUpload(failId?: string): () => void {
  const real = drive.fetch
  let held = false
  let failed = false
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const upload = (init?.method ?? 'GET').toUpperCase() === 'PATCH' && url.includes('/upload/')
    if (upload && failId && !failed && url.includes(failId)) {
      failed = true
      return Promise.resolve(new Response('{"error":{"code":500,"message":"injected"}}', { status: 500 }))
    }
    if (upload && !held) {
      held = true
      return gate.then(() => real(input, init))
    }
    return real(input, init)
  })
  return release
}

describe('invoicesDb store: concurrent saves (F8)', () => {
  // Before the fix: the first save wrote {A} and was held; the second wrote {A, B} at once; released last, the
  // older {A} snapshot landed on top and B was gone from Drive.
  it('two overlapping saves of one year leave both entries on Drive', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    const release = holdFirstUpload()
    const first = invoicesDb.save(entry('A', '03.2026'))
    const second = invoicesDb.save(entry('B', '03.2026'))
    await pause()
    release()
    await Promise.all([first, second])
    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2026))).sort()).toEqual(['A', 'B'])
  })

  // Before the fix: the first write (snapshot {A}) cleared 2026 from dirty when it finished, so the queued second
  // write saw no dirty year and wrote nothing. Drive kept {A} while memory held {A, B}.
  it('a save made while a write of its year is in flight still reaches Drive', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    const release = holdFirstUpload()
    const first = invoicesDb.save(entry('A', '03.2026'))
    await pause()
    const second = invoicesDb.save(entry('B', '03.2026'))
    release()
    await Promise.all([first, second])
    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2026))).sort()).toEqual(['A', 'B'])
    expect(Object.keys(invoicesDb.entries).sort()).toEqual(['A', 'B'])
  })

  // A failed write must keep its years dirty so the next save rewrites them.
  it('a failed write leaves its year dirty, and the next save rewrites it', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    const real = drive.fetch
    let failed = false
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const upload = (init?.method ?? 'GET').toUpperCase() === 'PATCH' && String(input).includes('/upload/')
      if (upload && !failed) {
        failed = true
        return Promise.resolve(new Response('{"error":{"code":500,"message":"injected"}}', { status: 500 }))
      }
      return real(input, init)
    })
    await expect(invoicesDb.save(entry('A', '03.2026'))).rejects.toThrow()
    await invoicesDb.save(entry('B', '03.2026'))
    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2026))).sort()).toEqual(['A', 'B'])
  })

  // Before the fix: the first write's success cleared every dirty year, including 2027 whose write was still
  // pending and failed. A later save of 2026 then never rewrote 2027, so B stayed out of that file.
  it('a failed write of one year is still retried after an overlapping save of another year', async () => {
    drive.seed(YEAR_2026, '{}')
    drive.seed(YEAR_2027, '{}')
    await invoicesDb.load()
    const release = holdFirstUpload(drive.entriesAt(YEAR_2027)[0].id)
    const first = invoicesDb.save(entry('A', '03.2026'))
    const second = invoicesDb.save(entry('B', '03.2027'))
    // Handlers attached before the pause: the injected 500 can land during it.
    const settled = Promise.allSettled([first, second])
    await pause()
    release()
    await settled
    await invoicesDb.save(entry('C', '03.2026'))
    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2027)))).toEqual(['B'])
  })
})

describe('invoicesDb store: a reload behind queued writes (F8)', () => {
  // Before the fix: the reload read Drive while both saves were still held, got {} and replaced the entries with it.
  // The queued second write then wrote that {} over the year file, and A and B were both lost.
  it('a reload waits for the writes queued before it, so it reads them back', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    const release = holdFirstUpload()
    const first = invoicesDb.save(entry('A', '03.2026'))
    const second = invoicesDb.save(entry('B', '03.2026'))
    await pause()
    const reloading = invoicesDb.load()
    await pause()
    release()
    await Promise.all([first, second, reloading])
    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2026))).sort()).toEqual(['A', 'B'])
    expect(Object.keys(invoicesDb.entries).sort()).toEqual(['A', 'B'])
  })
})

describe('invoicesDb store: overlapping loads (F13)', () => {
  // Holds every Drive listing until release() runs.
  function holdListings(): () => void {
    const real = drive.fetch
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const listing = (init?.method ?? 'GET').toUpperCase() === 'GET' && String(input).includes('/files?')
      return listing ? gate.then(() => real(input, init)) : real(input, init)
    })
    return release
  }

  // Before the fix: the second load ran its own Drive read (two listings) and had its own promise. Its
  // read could finish after a save made meanwhile and drop that save from memory.
  it('a load called while one is in flight joins it: one Drive listing, the same promise', async () => {
    drive.seed(YEAR_2026, '{}')
    const release = holdListings()
    const first = invoicesDb.load()
    const second = invoicesDb.load()
    release()
    await Promise.all([first, second])
    expect(second).toBe(first)
    expect(drive.requests.filter((r) => r.startsWith('GET ') && r.includes('/files?'))).toHaveLength(1)
  })

  // Guard for the same window: saves are refused while a load is in flight, so no load can apply a
  // copy older than a save made after it started.
  it('a save is refused while a load is in flight', async () => {
    drive.seed(YEAR_2026, '{}')
    const release = holdListings()
    const loading = invoicesDb.load()
    await expect(invoicesDb.save(entry('A', '03.2026'))).rejects.toThrow()
    release()
    await loading
    expect(drive.textAt(YEAR_2026)).toBe('{}')
  })
})
