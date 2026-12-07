import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { driveError500, englishStorage, entry, failNext, settle } from '../support/helpers'

const TOKEN = 'test-token'
const YEAR_2026 = 'ksef-drive/.config/invoices_db_2026.json'

let drive: FakeDrive
let config: string
// Fresh module instances per test: the store is a singleton.
let invoicesDb: typeof import('../../src/app/invoicesDbStore.svelte').invoicesDb
let session: typeof import('../../src/app/session.svelte').session

beforeEach(async () => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.resetModules()
  ;({ invoicesDb } = await import('../../src/app/invoicesDbStore.svelte'))
  ;({ session } = await import('../../src/app/session.svelte'))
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
      return Promise.resolve(driveError500())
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
        return Promise.resolve(driveError500())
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

describe('invoicesDb store: moved entries (B6)', () => {
  const YEAR_2025 = 'ksef-drive/.config/invoices_db_2025.json'
  const uploadPath = (path: string) => `/upload/drive/v3/files/${drive.entriesAt(path)[0].id}`

  // C's failed write leaves 2026 dirty and waiting. Then A moves from 2026 to 2025 and 2025's write fails.
  // 2026 is written first (phase 1, with C and A's old copy), so A stays in a file.
  it('a failed new-year write keeps a moved entry in its old year, even when the old year was already waiting', async () => {
    drive.seed(YEAR_2026, JSON.stringify({ A: entry('A', '03.2026') }))
    drive.seed(YEAR_2025, '{}')
    await invoicesDb.load()
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === uploadPath(YEAR_2026))
    await expect(invoicesDb.save(entry('C', '03.2026'))).rejects.toThrow()

    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === uploadPath(YEAR_2025))
    await expect(invoicesDb.save(entry('A', '12.2025'))).rejects.toThrow('Drive API error: 500')
    await settle()

    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2026)))).toContain('A')
    expect(drive.textAt(YEAR_2025)).toBe('{}')
  })

  it('a sync that moves an entry also rewrites its old year, so that file drops it', async () => {
    drive.seed(YEAR_2026, JSON.stringify({ A: entry('A', '03.2026') }))
    drive.seed(YEAR_2025, '{}')
    await invoicesDb.load()
    await invoicesDb.replaceAll({ A: entry('A', '12.2025') })
    expect(JSON.parse(drive.textAt(YEAR_2026))).toEqual({})
    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2025)))).toEqual(['A'])
  })
})

describe('invoicesDb store: updatedAt stamps (B6)', () => {
  const path = (year: number) => `ksef-drive/.config/invoices_db_${year}.json`
  const T1 = '2026-03-01T10:00:00.000Z'
  const T2 = '2026-03-05T10:00:00.000Z'
  // Pins Date so the stamp is the one under test. Only Date is faked: settle() and the fake use real timers.
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  it('a save stamps the entry it changed, and a save that changes nothing keeps the stamp', async () => {
    drive.seed(path(2026), '{}')
    await invoicesDb.load()
    vi.setSystemTime(new Date(T1))
    await invoicesDb.save(entry('A', '03.2026'))
    expect(invoicesDb.get('A')?.updatedAt).toBe(T1)
    expect(JSON.parse(drive.textAt(path(2026))).A.updatedAt).toBe(T1)

    vi.setSystemTime(new Date(T2))
    await invoicesDb.save(entry('A', '03.2026'))
    expect(invoicesDb.get('A')?.updatedAt).toBe(T1)
  })

  it('a sync keeps the stamp of entries it did not change and stamps the ones it did', async () => {
    drive.seed(path(2026), '{}')
    await invoicesDb.load()
    vi.setSystemTime(new Date(T1))
    await invoicesDb.save(entry('A', '03.2026'))
    await invoicesDb.save(entry('B', '03.2026'))

    vi.setSystemTime(new Date(T2))
    const { A, B } = invoicesDb.entries
    // A is a fresh object with the same content, as a sync builds it: still unchanged.
    await invoicesDb.replaceAll({ A: { ...A }, B: { ...B, category: null } })
    expect(invoicesDb.get('A')?.updatedAt).toBe(T1)
    expect(invoicesDb.get('B')?.updatedAt).toBe(T2)
  })

  it('an unfile stamps the entries it clears', async () => {
    drive.seed(path(2026), '{}')
    await invoicesDb.load()
    vi.setSystemTime(new Date(T1))
    await invoicesDb.save(entry('A', '03.2026'))
    vi.setSystemTime(new Date(T2))
    await invoicesDb.unfile(['A'])
    expect(invoicesDb.get('A')).toMatchObject({ accepted: false, category: null, updatedAt: T2 })
  })

  // B6 end to end: the move is written, the old year's write fails, and a reload keeps the newer (moved) copy.
  it('after a failed old-year write, a reload points the entry at its new year', async () => {
    drive.seed(path(2026), '{}')
    drive.seed(path(2025), '{}')
    await invoicesDb.load()
    vi.setSystemTime(new Date(T1))
    await invoicesDb.save(entry('A', '03.2026'))
    vi.setSystemTime(new Date(T2))
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === `/upload/drive/v3/files/${drive.entriesAt(path(2026))[0].id}`)
    await expect(invoicesDb.save(entry('A', '12.2025'))).rejects.toThrow('Drive API error: 500')
    await settle()

    await invoicesDb.load()
    expect(invoicesDb.get('A')?.monthKey).toBe('12.2025')
  })
})

describe('invoicesDb store: a failed move is retried with the old year last (B6)', () => {
  const path = (year: number) => `ksef-drive/.config/invoices_db_${year}.json`

  // Phase 1 writes 2025 and 2024; phase 2 then rewrites 2026, which lost A.
  it('the retry after a failed new-year write rewrites the old year last', async () => {
    drive.seed(path(2026), JSON.stringify({ A: entry('A', '03.2026') }))
    drive.seed(path(2025), '{}')
    drive.seed(path(2024), '{}')
    await invoicesDb.load()
    const id = (year: number) => drive.entriesAt(path(year))[0].id
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === `/upload/drive/v3/files/${id(2025)}`)
    await expect(invoicesDb.save(entry('A', '12.2025'))).rejects.toThrow('Drive API error: 500')
    await settle()

    const real = drive.fetch
    const uploaded: Array<number | string> = []
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if ((init?.method ?? 'GET').toUpperCase() === 'PATCH' && url.includes('/upload/')) {
        uploaded.push([2024, 2025, 2026].find((year) => url.includes(id(year))) ?? url)
      }
      return real(input, init)
    })
    await invoicesDb.save(entry('C', '03.2024'))
    expect(uploaded).toEqual([2025, 2024, 2026])
  })
})

describe('invoicesDb store: two-phase writes (B6 guarantee)', () => {
  const path = (year: number) => `ksef-drive/.config/invoices_db_${year}.json`
  const uploadPath = (year: number) => `/upload/drive/v3/files/${drive.entriesAt(path(year))[0].id}`
  const keysOf = (year: number) => Object.keys(JSON.parse(drive.textAt(path(year)))).sort()
  // Every copy of every entry in the year files, so an entry in two files appears twice.
  const copiesOnDrive = () => [2024, 2025, 2026].flatMap((year) => Object.keys(JSON.parse(drive.textAt(path(year)))))
  const T1 = '2026-03-01T10:00:00.000Z'
  const T2 = '2026-03-05T10:00:00.000Z'
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  // Fails the k-th year-file upload from now with Drive's 500. The result says whether that upload was reached.
  function failUploadAt(k: number): () => boolean {
    const real = drive.fetch
    let uploads = 0
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const upload = (init?.method ?? 'GET').toUpperCase() === 'PATCH' && String(input).includes('/upload/')
      if (upload && ++uploads === k) return Promise.resolve(driveError500())
      return real(input, init)
    })
    return () => uploads >= k
  }

  // The paths of the year-file uploads from now, in order.
  function recordUploads(): string[] {
    const real = drive.fetch
    const uploads: string[] = []
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'PATCH' && String(input).includes('/upload/')) {
        uploads.push(new URL(String(input)).pathname)
      }
      return real(input, init)
    })
    return uploads
  }

  // (a) A 2026 -> 2025, the old-year write fails: the entry is in both files, and a reload keeps the newer copy.
  it('a single move whose old-year write fails leaves the entry in both files; a reload keeps the newer copy', async () => {
    drive.seed(path(2026), '{}')
    drive.seed(path(2025), '{}')
    await invoicesDb.load()
    vi.setSystemTime(new Date(T1))
    await invoicesDb.save(entry('A', '03.2026'))
    vi.setSystemTime(new Date(T2))
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === uploadPath(2026))
    await expect(invoicesDb.save(entry('A', '12.2025'))).rejects.toThrow('Drive API error: 500')
    await settle()

    expect(keysOf(2025)).toEqual(['A'])
    expect(keysOf(2026)).toEqual(['A'])
    await invoicesDb.load()
    expect(invoicesDb.get('A')?.monthKey).toBe('12.2025')
  })

  // (b) A 2026 -> 2025, the new-year write fails: the entry is still in its old file, alone.
  it('a single move whose new-year write fails leaves the entry in its old year only', async () => {
    drive.seed(path(2026), JSON.stringify({ A: entry('A', '03.2026') }))
    drive.seed(path(2025), '{}')
    await invoicesDb.load()
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === uploadPath(2025))
    await expect(invoicesDb.save(entry('A', '12.2025'))).rejects.toThrow('Drive API error: 500')
    await settle()

    expect(keysOf(2026)).toEqual(['A'])
    expect(keysOf(2025)).toEqual([])
  })

  // Chained moves: A 2026 -> 2025 and B 2025 -> 2024. C's failed save leaves 2026 dirty, so the moves' writes
  // start with 2026, the year the old write order dropped A from before 2025 gained it.
  async function seedChain() {
    drive.seed(path(2026), JSON.stringify({ A: entry('A', '03.2026') }))
    drive.seed(path(2025), JSON.stringify({ B: entry('B', '02.2025') }))
    drive.seed(path(2024), '{}')
    await invoicesDb.load()
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === uploadPath(2026))
    await expect(invoicesDb.save(entry('C', '03.2026'))).rejects.toThrow('Drive API error: 500')
    await settle()
  }

  // (c) Both moves in one batch (replaceAll). Five uploads: phase 1 writes 2026, 2025, 2024; phase 2 writes
  // 2026 and 2025. The r2 order (2024, 2026, 2025) fails at upload 3: A is in no file.
  it.each([1, 2, 3, 4, 5])('chained moves: a failed write %i leaves no entry in no file', async (k) => {
    await seedChain()
    const reached = failUploadAt(k)
    const next = { A: entry('A', '12.2025'), B: entry('B', '11.2024'), C: entry('C', '03.2026') }
    await expect(invoicesDb.replaceAll(next)).rejects.toThrow('Drive API error: 500')
    await settle()

    expect(reached()).toBe(true)
    expect(copiesOnDrive()).toEqual(expect.arrayContaining(['A', 'B']))
    await invoicesDb.replaceAll(next)
    expect(keysOf(2026)).toEqual(['C'])
    expect(keysOf(2025)).toEqual(['A'])
    expect(keysOf(2024)).toEqual(['B'])
  })

  // (d) A 2026 -> 2025 and B 2025 -> 2026 in one batch: each year gains one entry and loses the other.
  // Four uploads: phase 1 writes 2025, 2026; phase 2 writes 2026 and 2025. The r2 order (2025, 2026) fails at
  // upload 2: B is in no file.
  it.each([1, 2, 3, 4])('cycle: a failed write %i leaves no entry in no file', async (k) => {
    drive.seed(path(2026), JSON.stringify({ A: entry('A', '03.2026') }))
    drive.seed(path(2025), JSON.stringify({ B: entry('B', '02.2025') }))
    drive.seed(path(2024), '{}')
    await invoicesDb.load()
    const reached = failUploadAt(k)
    const next = { A: entry('A', '12.2025'), B: entry('B', '03.2026') }
    await expect(invoicesDb.replaceAll(next)).rejects.toThrow('Drive API error: 500')
    await settle()

    expect(reached()).toBe(true)
    expect(copiesOnDrive()).toEqual(expect.arrayContaining(['A', 'B']))
    await invoicesDb.replaceAll(next)
    expect(keysOf(2025)).toEqual(['A'])
    expect(keysOf(2026)).toEqual(['B'])
  })

  // (e) A save that moves nothing writes its year once; a sync that changes two years writes each once.
  it('a save that moves nothing writes its year once, and a sync that changes two years writes each once', async () => {
    drive.seed(path(2026), JSON.stringify({ A: entry('A', '03.2026') }))
    drive.seed(path(2025), JSON.stringify({ B: entry('B', '02.2025') }))
    await invoicesDb.load()
    const uploads = recordUploads()

    await invoicesDb.save(entry('A', '03.2026', { category: '_Inne' }))
    expect(uploads).toEqual([uploadPath(2026)])

    uploads.length = 0
    await invoicesDb.replaceAll({
      A: entry('A', '03.2026', { category: '_Inne' }),
      B: entry('B', '02.2025', { category: '_Inne' }),
    })
    expect(uploads.sort()).toEqual([uploadPath(2025), uploadPath(2026)].sort())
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
