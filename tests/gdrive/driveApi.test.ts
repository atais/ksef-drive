import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/gdrive/driveApi'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { failNext, fakeWebLocks } from '../support/helpers'

const TOKEN = 'test-token'
let drive: FakeDrive

beforeEach(() => {
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  // A request the fake refused is recorded here too, so a caller that swallows the error cannot hide it.
  expect(drive.unsupported).toEqual([])
})

// The q parameter of the last request whose label starts with `label`.
const qOf = (label: string) => new URLSearchParams(label.slice(label.indexOf('?'))).get('q')

describe('queryFiles', () => {
  it('joins clauses with " and " and asks for the requested fields only', async () => {
    drive.seed('ksef/a.xml', '<x/>')
    const files = await api.queryFiles(TOKEN, ["name='a.xml'", 'trashed=false'])
    expect(files).toEqual([{ id: expect.any(String), name: 'a.xml' }])
    expect(Object.keys(files[0]).sort()).toEqual(['id', 'name'])
    expect(qOf(drive.requests[0])).toBe("name='a.xml' and trashed=false")
  })

  // B7: the Drive listing cap is a documented known limitation (README "Known Limitations"). Keep this failing test as its record.
  it.fails('returns every match, not only the first page of 1000 (nextPageToken is dropped, driveApi.ts:66-77)', async () => {
    for (let i = 0; i < 1001; i++) drive.seed(`big/f${i}.txt`, '')
    const files = await api.queryFiles(TOKEN, ['trashed=false'])
    expect(files).toHaveLength(1001)
  })
})

describe('listSubfolders', () => {
  it('lists direct subfolders only, not files, nested folders or trashed ones', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/2024/03')
    drive.seed('ksef/a.xml', '')
    await api.deleteFile(TOKEN, drive.seed('ksef/old'))
    const subfolders = await api.listSubfolders(TOKEN, ksef)
    expect(subfolders.map(f => f.name)).toEqual(['2024'])
  })
})

describe('listFilesOnly', () => {
  it('lists files directly in the folder, not folders or trashed files', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/a.xml', '1')
    drive.seed('ksef/2024')
    await api.deleteFile(TOKEN, drive.seed('ksef/old.xml', '2'))
    const files = await api.listFilesOnly(TOKEN, ksef)
    expect(files.map(f => f.name)).toEqual(['a.xml'])
  })
})

describe('findFolders', () => {
  it('finds folders by exact name, under a parent or anywhere in the drive', async () => {
    const ksef = drive.seed('ksef')
    const inside = drive.seed('ksef/archive')
    drive.seed('other/archive')
    expect((await api.findFolders(TOKEN, 'archive', ksef)).map(f => f.id)).toEqual([inside])
    expect(await api.findFolders(TOKEN, 'archive')).toHaveLength(2)
  })

  it('ignores a file with the same name', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/archive', '')
    expect(await api.findFolders(TOKEN, 'archive', ksef)).toEqual([])
  })

  it('matches names containing quotes, backslashes and " and " exactly', async () => {
    const name = `O'Brien \\ and "co"`
    const parent = drive.seed('ksef')
    const folder = drive.seed(`ksef/${name}`)
    expect((await api.findFolders(TOKEN, name, parent)).map(f => f.id)).toEqual([folder])
    expect((await api.findFolders(TOKEN, name)).map(f => f.id)).toEqual([folder])
  })
})

describe('findFilesNamed', () => {
  it('returns id, name and parents for same-named files, anywhere or in one folder', async () => {
    const a = drive.seed('a')
    const b = drive.seed('b')
    const fromA = drive.seed('a/x.json', '1')
    drive.seed('b/x.json', '2')
    const everywhere = await api.findFilesNamed(TOKEN, 'x.json')
    expect(everywhere).toHaveLength(2)
    expect(everywhere.find(f => f.id === fromA)?.parents).toEqual([a])
    expect(Object.keys(everywhere[0]).sort()).toEqual(['id', 'name', 'parents'])
    expect(await api.findFilesNamed(TOKEN, 'x.json', b)).toHaveLength(1)
  })
})

describe('findFile', () => {
  it('returns null when the folder has no such file', async () => {
    const ksef = drive.seed('ksef')
    expect(await api.findFile(TOKEN, ksef, 'nope.json')).toBeNull()
  })

  it('returns one of the matches when the name is duplicated (Drive gives no order)', async () => {
    const ksef = drive.seed('ksef')
    const first = drive.seed('ksef/x.json', '1')
    const second = drive.seed('ksef/x.json', '2')
    expect([first, second]).toContain((await api.findFile(TOKEN, ksef, 'x.json'))?.id)
  })

  it('skips trashed files', async () => {
    const ksef = drive.seed('ksef')
    await api.deleteFile(TOKEN, drive.seed('ksef/x.json', '1'))
    expect(await api.findFile(TOKEN, ksef, 'x.json')).toBeNull()
  })

  it('also matches a folder with that name, since there is no folder filter (driveApi.ts:83-86)', async () => {
    const ksef = drive.seed('ksef')
    const folder = drive.seed('ksef/data')
    expect((await api.findFile(TOKEN, ksef, 'data'))?.id).toBe(folder)
  })
})

describe('ensureFolder', () => {
  it('creates the folder under the given parent, or under My Drive without one', async () => {
    const ksef = await api.ensureFolder(TOKEN, 'ksef-drive')
    await api.ensureFolder(TOKEN, 'years', ksef.id)
    expect(drive.paths()).toEqual(['ksef-drive/', 'ksef-drive/years/'])
  })

  it('is idempotent: a second call returns the same folder and creates nothing', async () => {
    const first = await api.ensureFolder(TOKEN, 'ksef-drive')
    const second = await api.ensureFolder(TOKEN, 'ksef-drive')
    expect(second.id).toBe(first.id)
    expect(drive.paths()).toEqual(['ksef-drive/'])
  })

  it('concurrent calls for one name share the lookup and create one folder', async () => {
    const results = await Promise.all([1, 2, 3].map(() => api.ensureFolder(TOKEN, 'ksef-drive')))
    expect(new Set(results.map(f => f.id)).size).toBe(1)
    expect(drive.paths()).toEqual(['ksef-drive/'])
  })

  it('finds again a name that needs escaping instead of creating a duplicate', async () => {
    const name = `it's \\ "x" and y`
    const first = await api.ensureFolder(TOKEN, name)
    const second = await api.ensureFolder(TOKEN, name)
    expect(second.id).toBe(first.id)
    expect(drive.paths()).toEqual([`${name}/`])
  })
})

describe('ensureFolder under a parent (B3): one copy across tabs; copies are never merged or trashed', () => {
  // A second module instance, as a second browser tab has: its own in-tab lock.
  async function otherTab(): Promise<typeof api> {
    vi.resetModules()
    return import('../../src/gdrive/driveApi')
  }

  // A same-named folder made on purpose, as another tab's create would (drive.seed would reuse the first one).
  async function newCopy(parent: string, name: string): Promise<string> {
    const response = await drive.fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] }),
    })
    return ((await response.json()) as { id: string }).id
  }

  // The value of one query parameter of a request label (method, path and query string).
  const paramOf = (label: string, key: string) => new URLSearchParams(label.slice(label.indexOf('?'))).get(key)
  const patches = () => drive.requests.filter((r) => r.startsWith('PATCH'))

  it('two tabs creating the folder at once share one Web Lock and end with one copy', async () => {
    const parent = drive.seed('p')
    const locks = fakeWebLocks()
    vi.stubGlobal('navigator', { locks })
    const tabA = await otherTab()
    const tabB = await otherTab()

    const [a, b] = await Promise.all([tabA.ensureFolder(TOKEN, '_Koszty', parent), tabB.ensureFolder(TOKEN, '_Koszty', parent)])

    expect(a.id).toBe(b.id)
    expect(drive.paths()).toEqual(['p/', 'p/_Koszty/'])
    expect(locks.names).toEqual([`ensureFolder:${parent}:_Koszty`, `ensureFolder:${parent}:_Koszty`])
  })

  it('without navigator.locks, concurrent calls in one tab still share one lookup and create', async () => {
    vi.stubGlobal('navigator', {})
    const parent = drive.seed('p')

    const results = await Promise.all([1, 2, 3].map(() => api.ensureFolder(TOKEN, '_Koszty', parent)))

    expect(new Set(results.map((f) => f.id)).size).toBe(1)
    expect(drive.paths()).toEqual(['p/', 'p/_Koszty/'])
  })

  it('a failed lookup releases the Web Lock, so the next call goes through', async () => {
    const parent = drive.seed('p')
    vi.stubGlobal('navigator', { locks: fakeWebLocks() })
    failNext(drive, (method, url) => method === 'GET' && url.searchParams.get('q')?.includes(`name='_Koszty'`) === true)

    await expect(api.ensureFolder(TOKEN, '_Koszty', parent)).rejects.toThrow('Drive API error: 500')
    const folder = await api.ensureFolder(TOKEN, '_Koszty', parent)

    expect(folder.name).toBe('_Koszty')
    expect(drive.paths()).toEqual(['p/', 'p/_Koszty/'])
  })

  it('a create is returned as it is: a listing that lags behind it does not fail the call', async () => {
    const parent = drive.seed('p')
    let created = false
    // After the create, every listing of the folder answers "none yet", as a lagging Drive would.
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      const laggingListing = created && (init?.method ?? 'GET') === 'GET' && url.searchParams.get('q')?.includes(`name='_Koszty'`) === true
      if (laggingListing) return new Response('{"files":[]}')
      const response = await drive.fetch(input, init)
      if (init?.method === 'POST') created = true
      return response
    })

    const folder = await api.ensureFolder(TOKEN, '_Koszty', parent)

    expect(drive.entriesAt('p/_Koszty').map((entry) => entry.id)).toEqual([folder.id])
    expect(drive.requests[drive.requests.length - 1].startsWith('POST')).toBe(true)
  })

  it('a lookup that finds two copies returns the oldest, and moves and trashes nothing', async () => {
    const parent = drive.seed('p')
    const newer = await newCopy(parent, '_Koszty')
    await api.uploadFile(TOKEN, newer, new File(['b'], 'b.xml'))
    const older = await newCopy(parent, '_Koszty')
    // The newer copy is listed first (created first), so only the createdTime tells them apart.
    drive.setCreatedTime(newer, '2030-01-01T00:00:00.000Z')

    const kept = await api.ensureFolder(TOKEN, '_Koszty', parent)

    expect(kept.id).toBe(older)
    expect(drive.entriesAt('p/_Koszty').map((entry) => entry.id)).toEqual([newer, older])
    expect(patches()).toEqual([])
  })

  it('copies with equal createdTime: the smaller id is returned, and nothing moves', async () => {
    const parent = drive.seed('p')
    const first = await newCopy(parent, '_Koszty')
    const second = await newCopy(parent, '_Koszty')
    drive.setCreatedTime(first, '2030-01-01T00:00:00.000Z')
    drive.setCreatedTime(second, '2030-01-01T00:00:00.000Z')

    const kept = await api.ensureFolder(TOKEN, '_Koszty', parent)

    expect(kept.id).toBe([first, second].sort((a, b) => a.localeCompare(b))[0])
    expect(patches()).toEqual([])
  })

  it('at My Drive root the oldest copy is returned, and nothing is moved or trashed', async () => {
    const first = drive.seed('Shared')
    await newCopy('root', 'Shared')

    const kept = await api.ensureFolder(TOKEN, 'Shared')

    expect(kept.id).toBe(first)
    expect(drive.entriesAt('Shared')).toHaveLength(2)
    expect(patches()).toEqual([])
  })

  it('findFolders asks for createdTime, which the oldest-copy choice needs', async () => {
    const parent = drive.seed('p')
    await newCopy(parent, '_Koszty')

    const [folder] = await api.findFolders(TOKEN, '_Koszty', parent)

    expect(paramOf(drive.requests[drive.requests.length - 1], 'fields')).toBe('files(id,name,createdTime)')
    expect(folder.createdTime).toEqual(expect.any(String))
  })
})


describe('deleteFile', () => {
  it('moves the file to the trash with PATCH trashed:true, never a DELETE', async () => {
    const id = drive.seed('ksef/x.json', '1')
    await api.deleteFile(TOKEN, id)
    expect(drive.paths()).toEqual(['ksef/'])
    expect(drive.requests.filter(r => r.startsWith('PATCH'))).toHaveLength(1)
    expect(drive.requests.some(r => r.startsWith('DELETE'))).toBe(false)
  })

  it('trashing a folder hides everything inside it', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/2024/a.xml', '1')
    await api.deleteFile(TOKEN, ksef)
    expect(drive.paths()).toEqual([])
  })

  it('an unknown id fails with Drive API error 404 and its JSON body', async () => {
    await expect(api.deleteFile(TOKEN, 'nope')).rejects.toThrow('Drive API error: 404 - ')
    await expect(api.deleteFile(TOKEN, 'nope')).rejects.toThrow('File not found: nope.')
  })
})

describe('moveFile', () => {
  it('re-parents the file in one PATCH (addParents and removeParents)', async () => {
    const a = drive.seed('a')
    const b = drive.seed('b')
    const id = drive.seed('a/x.json', '1')
    await api.moveFile(TOKEN, id, a, b)
    expect(drive.paths()).toEqual(['a/', 'b/', 'b/x.json'])
  })

  it('refuses a move from a folder the file is not in (403), leaving it where it was', async () => {
    const id = drive.seed('a/x.json', '1')
    const b = drive.seed('b')
    const c = drive.seed('c')
    await expect(api.moveFile(TOKEN, id, b, c)).rejects.toThrow('Drive API error: 403')
    expect(drive.paths()).toEqual(['a/', 'a/x.json', 'b/', 'c/'])
  })

  it('an unknown target folder fails and leaves the file where it was', async () => {
    const a = drive.seed('a')
    const id = drive.seed('a/x.json', '1')
    await expect(api.moveFile(TOKEN, id, a, 'ghost')).rejects.toThrow('Drive API error: 404')
    expect(drive.paths()).toEqual(['a/', 'a/x.json'])
  })
})

describe('downloadFileBlob', () => {
  it('returns the file content as a Blob', async () => {
    const id = drive.seed('a/x.txt', 'hello')
    const blob = await api.downloadFileBlob(TOKEN, id)
    expect(blob).toBeInstanceOf(Blob)
    expect(await blob.text()).toBe('hello')
  })
})

describe('putTextFile', () => {
  it('creates the file when absent, with the application/json default type', async () => {
    const ksef = drive.seed('ksef')
    await api.putTextFile(TOKEN, ksef, 'categories.json', '[]')
    expect(drive.textAt('ksef/categories.json')).toBe('[]')
    expect(drive.entriesAt('ksef/categories.json')[0].mimeType).toBe('application/json')
  })

  it('updates the existing file in place: same id, still one file', async () => {
    const ksef = drive.seed('ksef')
    await api.putTextFile(TOKEN, ksef, 'data.json', 'old')
    const [before] = drive.entriesAt('ksef/data.json')
    await api.putTextFile(TOKEN, ksef, 'data.json', 'new')
    expect(drive.entriesAt('ksef/data.json')).toEqual([before])
    expect(drive.textAt('ksef/data.json')).toBe('new')
  })

  // S12: legacy duplicates. Every copy must carry the new bytes, or a later read of the stale one returns old data.
  it('writes the new bytes to every same-named copy, not only the first (S12)', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/data.json', 'old 1')
    drive.seed('ksef/data.json', 'old 2')
    await api.putTextFile(TOKEN, ksef, 'data.json', 'new')
    const copies = drive.entriesAt('ksef/data.json')
    expect(copies).toHaveLength(2)
    for (const copy of copies) expect(await (await api.downloadFileBlob(TOKEN, copy.id)).text()).toBe('new')
  })

  it('stores a Blob payload byte for byte and keeps an explicit mime type', async () => {
    const ksef = drive.seed('ksef')
    await api.putTextFile(TOKEN, ksef, 'data.bin', new Blob([new Uint8Array([0, 255, 10])]), 'application/octet-stream')
    expect(drive.bytesAt('ksef/data.bin')).toEqual(new Uint8Array([0, 255, 10]))
    expect(drive.entriesAt('ksef/data.bin')[0].mimeType).toBe('application/octet-stream')
  })
})

describe('uploadFile', () => {
  it('uploads binary content unchanged and returns only id and name', async () => {
    const ksef = drive.seed('ksef')
    const bytes = new Uint8Array([0, 255, 13, 10, 45, 45, 1])
    const result = await api.uploadFile(TOKEN, ksef, new File([bytes], 'KSeF-1.pdf', { type: 'application/pdf' }))
    expect(result).toEqual({ id: expect.any(String), name: 'KSeF-1.pdf' })
    expect(drive.bytesAt('ksef/KSeF-1.pdf')).toEqual(bytes)
    expect(drive.entriesAt('ksef/KSeF-1.pdf')[0].mimeType).toBe('application/pdf')
  })

  it('always creates, so same-named files are kept side by side', async () => {
    const ksef = drive.seed('ksef')
    const one = await api.uploadFile(TOKEN, ksef, new File(['a'], 'x.pdf'))
    const two = await api.uploadFile(TOKEN, ksef, new File(['b'], 'x.pdf'))
    expect(one.id).not.toBe(two.id)
    expect(drive.entriesAt('ksef/x.pdf')).toHaveLength(2)
  })

  it('falls back to application/octet-stream when the File has no type', async () => {
    const ksef = drive.seed('ksef')
    await api.uploadFile(TOKEN, ksef, new File(['a'], 'raw'))
    expect(drive.entriesAt('ksef/raw')[0].mimeType).toBe('application/octet-stream')
  })
})

describe('folderPath', () => {
  it('joins the names from My Drive down to the folder', async () => {
    const id = drive.seed('ksef-drive/2024/03')
    expect(await api.folderPath(TOKEN, id)).toBe('My Drive / ksef-drive / 2024 / 03')
  })

  // B8/D: a request error throws, so no partial path is shown. The caller (session.svelte.ts) keeps archivePath ''
  // and ArchiveLocation.svelte falls back to the folder name.
  it('throws when an ancestor cannot be read (404), instead of showing a partial path', async () => {
    const ksef = drive.seed('ksef-drive')
    const child = drive.seed('ksef-drive/2024')
    drive.hideMetadata(ksef)
    await expect(api.folderPath(TOKEN, child)).rejects.toThrow('Drive API error: 404')
  })

  it('starts with … when an ancestor has no parents in its metadata, e.g. a shared folder (driveApi.ts:272)', async () => {
    const shared = drive.seed('shared-with-me')
    const child = drive.seed('shared-with-me/2024')
    drive.hideParents(shared)
    expect(await api.folderPath(TOKEN, child)).toBe('… / shared-with-me / 2024')
  })

  it("throws on an auth error instead of showing '…'", async () => {
    const id = drive.seed('ksef')
    await expect(api.folderPath('wrong-token', id)).rejects.toThrow('Drive API error: 401')
  })

  // B8/D: no depth marker. 25 levels, from the 20-level cap that used to cut the path.
  it('prints a 25-level path in full, with no depth marker', async () => {
    const names = Array.from({ length: 25 }, (_, i) => `level-${i + 1}`)
    const deepest = drive.seed(names.join('/'))
    expect(await api.folderPath(TOKEN, deepest)).toBe(['My Drive', ...names].join(' / '))
  })

  // B8/D cycle guard: a folder moved into its own child makes b -> a -> b. The walk stops at the repeat, once each.
  it('ends a walk that comes back to a folder it has seen, once each, with no marker (cycle guard)', async () => {
    const a = drive.seed('a')
    const b = drive.seed('a/b')
    await api.moveFile(TOKEN, a, 'root', b)
    expect(await api.folderPath(TOKEN, b)).toBe('a / b')
  })
})

describe('deleteFileByName', () => {
  it('trashes the named file in that folder', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/x.json', '1')
    await api.deleteFileByName(TOKEN, ksef, 'x.json')
    expect(drive.paths()).toEqual(['ksef/'])
  })

  // S10 / F5: a folder that holds the name twice (e.g. after a refile) loses both copies.
  it('trashes every same-named copy in that folder, not only the first (S10)', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/x.json', '1')
    drive.seed('ksef/x.json', '2')
    await api.deleteFileByName(TOKEN, ksef, 'x.json')
    expect(drive.paths()).toEqual(['ksef/'])
  })

  // Guard for the copies rule above: a folder with the same name is not a copy, and trashing it would take its contents.
  it('leaves a folder with the same name, and its contents, alone', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/x.json')
    drive.seed('ksef/x.json', '1')
    drive.seed('ksef/x.json/inner.txt', '2')
    await api.deleteFileByName(TOKEN, ksef, 'x.json')
    expect(drive.paths()).toEqual(['ksef/', 'ksef/x.json/', 'ksef/x.json/inner.txt'])
  })

  it('does nothing when the file is missing: only the lookup is sent', async () => {
    const ksef = drive.seed('ksef')
    const before = drive.requests.length
    await api.deleteFileByName(TOKEN, ksef, 'missing.json')
    expect(drive.requests.slice(before).every(r => r.startsWith('GET'))).toBe(true)
    expect(drive.paths()).toEqual(['ksef/'])
  })
})

describe('moveFileByName', () => {
  it('moves the named file from the source folder to the target', async () => {
    const a = drive.seed('a')
    drive.seed('b')
    drive.seed('a/x.json', '1')
    await api.moveFileByName(TOKEN, a, drive.seed('b'), 'x.json')
    expect(drive.paths()).toEqual(['a/', 'b/', 'b/x.json'])
  })

  it('is a no-op, with no request at all, when source and target are the same folder', async () => {
    const a = drive.seed('a')
    drive.seed('a/x.json', '1')
    const before = drive.requests.length
    await api.moveFileByName(TOKEN, a, a, 'x.json')
    expect(drive.requests).toHaveLength(before)
  })

  it('does nothing when the file is not in the source folder', async () => {
    const a = drive.seed('a')
    const b = drive.seed('b')
    await api.moveFileByName(TOKEN, a, b, 'x.json')
    expect(drive.paths()).toEqual(['a/', 'b/'])
  })

  // Two refiles of one file into one folder at once. The second listing of the target waits until the first move
  // has landed, so the second call sees the file the first one moved and must not trash it.
  it('a concurrent second move of the same file does not trash the copy the first one landed', async () => {
    const a = drive.seed('a')
    const b = drive.seed('b')
    drive.seed('a/x.json', 'from a')
    let landed!: () => void
    const moved = new Promise<void>((resolve) => (landed = resolve))
    let targetListings = 0
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      const listsTarget = (init?.method ?? 'GET') === 'GET' && url.searchParams.get('q')?.includes(`'${b}' in parents`)
      if (listsTarget && ++targetListings === 2) await moved
      const response = await drive.fetch(input, init)
      if (init?.method === 'PATCH' && url.searchParams.has('addParents')) landed()
      return response
    })
    await Promise.allSettled([api.moveFileByName(TOKEN, a, b, 'x.json'), api.moveFileByName(TOKEN, a, b, 'x.json')])
    expect(drive.entriesAt('b/x.json')).toHaveLength(1)
    expect(drive.textAt('b/x.json')).toBe('from a')
  })

  // M1: two moves of one name from different sources at once, onto a target that already holds an old copy. Both
  // target listings wait until both have run, so each listing sees the target before either move lands. Both calls
  // trash the old copy; a copy one call lands must not be trashed by the other.
  it('two moves of one name from different sources at once leave at least one copy (M1)', async () => {
    const a = drive.seed('a')
    const c = drive.seed('c')
    const t = drive.seed('t')
    drive.seed('a/x.json', 'from a')
    drive.seed('c/x.json', 'from c')
    drive.seed('t/x.json', 'old')
    let listed = 0
    let bothListed!: () => void
    const bothReady = new Promise<void>((resolve) => (bothListed = resolve))
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      const listsTarget = (init?.method ?? 'GET') === 'GET' && url.searchParams.get('q')?.includes(`'${t}' in parents`)
      if (listsTarget && ++listed === 2) bothListed()
      if (listsTarget) await bothReady
      return drive.fetch(input, init)
    })
    await Promise.allSettled([api.moveFileByName(TOKEN, a, t, 'x.json'), api.moveFileByName(TOKEN, c, t, 'x.json')])
    expect(drive.entriesAt('t/x.json').length).toBeGreaterThan(0)
  })

  it('does not leave two same-named files when the target already has the name (F5)', async () => {
    const a = drive.seed('a')
    const b = drive.seed('b')
    drive.seed('a/x.json', 'from a')
    drive.seed('b/x.json', 'already there')
    await api.moveFileByName(TOKEN, a, b, 'x.json')
    expect(drive.entriesAt('b/x.json')).toHaveLength(1)
    expect(drive.textAt('b/x.json')).toBe('from a')
    expect(drive.paths()).toEqual(['a/', 'b/', 'b/x.json'])
  })
})

describe('readJsonFile', () => {
  it('parses the named file', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/categories.json', JSON.stringify({ a: 1 }))
    expect(await api.readJsonFile<{ a: number }>(TOKEN, ksef, 'categories.json')).toEqual({ a: 1 })
  })

  it('returns null when the file does not exist', async () => {
    const ksef = drive.seed('ksef')
    expect(await api.readJsonFile(TOKEN, ksef, 'categories.json')).toBeNull()
  })

  it('throws on malformed JSON (no catch here; callers decide)', async () => {
    const ksef = drive.seed('ksef')
    drive.seed('ksef/categories.json', '{not json')
    await expect(api.readJsonFile(TOKEN, ksef, 'categories.json')).rejects.toThrow(SyntaxError)
  })
})

describe('readJsonById', () => {
  it('parses the file content by id', async () => {
    const id = drive.seed('ksef/data.json', '[1,2]')
    expect(await api.readJsonById<number[]>(TOKEN, id)).toEqual([1, 2])
  })

  it('throws on malformed JSON', async () => {
    const id = drive.seed('ksef/data.json', '{')
    await expect(api.readJsonById(TOKEN, id)).rejects.toThrow(SyntaxError)
  })
})

describe('writeJsonFile', () => {
  it('writes 2-space indented JSON and overwrites the same file on the next write', async () => {
    const ksef = drive.seed('ksef')
    await api.writeJsonFile(TOKEN, ksef, 'data.json', { a: 1, b: [2] })
    expect(drive.textAt('ksef/data.json')).toBe(JSON.stringify({ a: 1, b: [2] }, null, 2))
    await api.writeJsonFile(TOKEN, ksef, 'data.json', { c: 3 })
    expect(drive.entriesAt('ksef/data.json')).toHaveLength(1)
    expect(drive.textAt('ksef/data.json')).toBe(JSON.stringify({ c: 3 }, null, 2))
  })
})

describe('Drive API errors', () => {
  it('a bad token surfaces as "Drive API error: 401 - <body>"', async () => {
    const id = drive.seed('ksef/x.json', '1')
    await expect(api.deleteFile('wrong-token', id)).rejects.toThrow(/^Drive API error: 401 - .*Invalid Credentials/)
  })

  it('a file given as parent is refused with 400, creating nothing', async () => {
    const id = drive.seed('ksef/x.json', '1')
    await expect(api.putTextFile(TOKEN, id, 'y.json', 'y')).rejects.toThrow('Drive API error: 400')
    expect(drive.paths()).toEqual(['ksef/', 'ksef/x.json'])
  })
})

describe('fake Drive', () => {
  const auth = { Authorization: `Bearer ${TOKEN}` }

  it('refuses an unsupported q clause, naming method, path and the clause', async () => {
    const url = 'https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({ q: "modifiedTime > '2020-01-01'", spaces: 'drive', fields: 'files(id)', pageSize: '10' })
    await expect(drive.fetch(url, { headers: auth })).rejects.toThrow(
      /^FakeDrive: GET \/drive\/v3\/files\?.*unsupported q clause "modifiedTime > '2020-01-01'"$/
    )
    expect(drive.unsupported).toHaveLength(1)
    drive.unsupported.splice(0)
  })

  it('refuses a method or path it does not model, naming them (a stray DELETE too)', async () => {
    for (const method of ['PUT', 'DELETE']) {
      await expect(drive.fetch('https://www.googleapis.com/drive/v3/files/x', { method, headers: auth })).rejects.toThrow(
        `FakeDrive: ${method} /drive/v3/files/x: ${method} not modelled`
      )
    }
    drive.unsupported.splice(0)
  })

  it("refuses a q-string escape other than \\\\ and \\' (a quote() regression fails loudly)", async () => {
    const url = 'https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({ q: "name='a\\nb'", spaces: 'drive', fields: 'files(id)', pageSize: '10' })
    await expect(drive.fetch(url, { headers: auth })).rejects.toThrow('unsupported q clause "name=\'a\\nb\'"')
    drive.unsupported.splice(0)
  })
})

describe('request timeout (F14)', () => {
  // AbortSignal.timeout is stood in for by one controller per limit (fake timers do not drive it).
  // A test fires the limit it wants; fire() is a no-op when no request uses that limit.
  const timeouts = new Map<number, AbortController>()
  const fire = (ms: number) => timeouts.get(ms)?.abort(new DOMException('timed out', 'TimeoutError'))
  const stubTimeouts = () =>
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController()
      timeouts.set(ms, controller)
      return controller.signal
    })
  const flush = () => new Promise((done) => setTimeout(done, 0))

  afterEach(() => {
    vi.restoreAllMocks()
    timeouts.clear()
  })

  // Never answers; rejects only when its signal aborts, as fetch does.
  const hang = (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      signal?.addEventListener('abort', () => reject(signal.reason))
    })

  // Listings answer with these files; every other call (upload, PATCH) hangs.
  const listingsOnly = (files: { id: string; name: string }[]) => (input: RequestInfo | URL, init?: RequestInit) =>
    init?.method && init.method !== 'GET'
      ? hang(input, init)
      : Promise.resolve(new Response(JSON.stringify({ files }), { status: 200 }))

  // Once the upload is in flight: still pending at 60 s, failed with the 10 min error at 10 min.
  async function expectUploadNotCutAt60s(run: () => Promise<unknown>) {
    stubTimeouts()
    let error: string | undefined
    const pending = run().then(
      () => undefined,
      (failure: Error) => {
        error = failure.message
      }
    )
    await flush()
    fire(60_000)
    await flush()
    expect(error).toBeUndefined()
    fire(600_000)
    await pending
    expect(error).toBe('Drive request timed out after 600 s')
    expect(AbortSignal.timeout).toHaveBeenLastCalledWith(600_000)
  }

  it('gives up on a listing that never answers, after 60 s, with a clear error', async () => {
    stubTimeouts()
    vi.stubGlobal('fetch', hang)
    const failed = expect(api.listFilesOnly(TOKEN, 'parent')).rejects.toThrow('Drive request timed out after 60 s')
    fire(60_000)
    await failed
    expect(AbortSignal.timeout).toHaveBeenCalledWith(60_000)
  })

  it('does not cut a user-file upload short at 60 s', async () => {
    vi.stubGlobal('fetch', hang)
    await expectUploadNotCutAt60s(() =>
      api.uploadFile(TOKEN, 'parent', new File(['%PDF-1.4'], 'faktura.pdf', { type: 'application/pdf' }))
    )
  })

  it('does not cut a putTextFile create (multipart) short at 60 s', async () => {
    vi.stubGlobal('fetch', listingsOnly([]))
    await expectUploadNotCutAt60s(() => api.putTextFile(TOKEN, 'parent', 'faktura.xml', '<x/>'))
  })

  it('does not cut a putTextFile overwrite (media PATCH) short at 60 s', async () => {
    vi.stubGlobal('fetch', listingsOnly([{ id: 'file-1', name: 'faktura.xml' }]))
    await expectUploadNotCutAt60s(() => api.putTextFile(TOKEN, 'parent', 'faktura.xml', '<x/>'))
  })
})
