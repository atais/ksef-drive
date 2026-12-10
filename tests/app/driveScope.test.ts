import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { englishStorage, memoryStorage } from '../support/helpers'

const TOKEN = 'test-token'
const GOOGLE_USER = { email: 'a@example.test', name: 'A' }
const DEFAULT_ARCHIVE = 'KSEFdrive'
const IN_PARENTS = /'((?:[^'\\]|\\[\\'])*)' in parents/g
const CREDENTIALS = { method: 'certificate' as const, nip: '1234567890', certPem: 'CERT-PEM', keyPem: 'KEY-PEM', keyPassword: 'PW' }

interface Call {
  method: string
  url: URL
  body: string
}

let session: typeof import('../../src/app/session.svelte').session
let folderTree: typeof import('../../src/app/folderTree.svelte').folderTree
let drive: FakeDrive
let calls: Call[]

beforeEach(async () => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.resetModules()
  ;({ session } = await import('../../src/app/session.svelte'))
  ;({ folderTree } = await import('../../src/app/folderTree.svelte'))
  drive = createFakeDrive(TOKEN)
  calls = []
  const real = drive.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname === '/oauth2/v2/userinfo') return new Response(JSON.stringify(GOOGLE_USER))
    const body = init?.body instanceof Blob ? await init.body.text() : typeof init?.body === 'string' ? init.body : ''
    calls.push({ method: (init?.method ?? 'GET').toUpperCase(), url, body })
    return real(input, init)
  })
  sessionStorage.setItem('gdrive_session', JSON.stringify({ accessToken: TOKEN, user: GOOGLE_USER }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  expect(drive.unsupported).toEqual([])
})

function violations(defaultArchive: boolean): string[] {
  const root = session.rootFolderId ?? ''
  const ancestors = drive.ancestorsOf(root)
  const found: string[] = []
  for (const call of calls) {
    const label = `${call.method} ${call.url.pathname}${call.url.search}`
    const path = call.url.pathname
    const fileId = /\/files\/([^/?]+)$/.exec(path)?.[1]
    if (fileId !== undefined) {
      const fields = call.url.searchParams.get('fields')
      const pathName = call.method === 'GET' && fields === 'name,parents' && ancestors.includes(fileId)
      const rootId = call.method === 'GET' && fields === 'id' && fileId === 'root'
      if (!drive.within(fileId, root) && !pathName && !rootId) found.push(`file id outside archive: ${label}`)
    } else if (call.method === 'GET') {
      const q = call.url.searchParams.get('q') ?? ''
      const parents = [...q.matchAll(IN_PARENTS)].map((match) => match[1].replace(/\\(.)/g, '$1'))
      if (parents.length === 0) found.push(`q without in parents: ${label}`)
      for (const parent of parents) {
        const allowed = parent === 'root' ? defaultArchive && q.includes(`name='${DEFAULT_ARCHIVE}'`) : drive.within(parent, root)
        if (!allowed) found.push(`q parent outside archive: ${label}`)
      }
    } else if (path.startsWith('/upload/')) {
      const parent = /"parents":\["([^"]+)"\]/.exec(call.body)?.[1]
      if (parent === undefined || !drive.within(parent, root)) found.push(`upload outside archive: ${label}`)
    } else {
      const body: { name?: string; parents?: string[] } = JSON.parse(call.body || '{}')
      const parent = body.parents?.[0] ?? ''
      const archiveItself = defaultArchive && parent === 'root' && body.name === DEFAULT_ARCHIVE
      if (!archiveItself && !drive.within(parent, root)) found.push(`create outside archive: ${label} ${call.body}`)
    }
  }
  return found
}

async function signInAndLoadSidebar(): Promise<void> {
  await session.restore()
  folderTree.load()
  await vi.waitFor(() => expect(folderTree.loading).toBe(false))
  await vi.waitFor(() => expect(session.driveSyncing).toBe(false))
  await new Promise((resolve) => setTimeout(resolve, 20))
}

describe.each([
  {
    scenario: 'no pick (default KSEFdrive)',
    archive: DEFAULT_ARCHIVE,
    defaultArchive: true,
    pick: () => {},
  },
  {
    scenario: 'a picked folder',
    archive: 'Picked',
    defaultArchive: false,
    pick: () => {
      session.archiveFolder = { id: drive.seed('Picked'), name: 'Picked' }
    },
  },
])('Drive calls during sign-in, archive open and sidebar load: $scenario', ({ archive, defaultArchive, pick }) => {
  it('stay inside the archive, except the path reads: every q has a parent clause, every id and parent is in the archive', async () => {
    pick()

    await signInAndLoadSidebar()

    expect(calls.length).toBeGreaterThan(0)
    expect(session.rootFolderId).not.toBeNull()
    expect(session.archivePath).not.toBe('')
    expect(violations(defaultArchive)).toEqual([])
    expect(drive.paths().filter((path) => !path.startsWith(`${archive}/`) && path !== `${archive}/`)).toEqual([])
  })

  it('still fails a whole-Drive query and a read of a folder that is neither in the archive nor above it', async () => {
    pick()
    await signInAndLoadSidebar()
    const elsewhere = drive.seed('Elsewhere')
    calls.push(
      { method: 'GET', url: new URL(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent("trashed=false")}`), body: '' },
      { method: 'GET', url: new URL(`https://www.googleapis.com/drive/v3/files/${elsewhere}?fields=name,parents`), body: '' }
    )

    expect(violations(defaultArchive)).toEqual([
      'q without in parents: GET /drive/v3/files?q=trashed%3Dfalse',
      `file id outside archive: GET /drive/v3/files/${elsewhere}?fields=name,parents`,
    ])
  })
})

describe('a picked folder that cannot be opened after a restore', () => {
  it('writes nothing into the archive of the earlier session', async () => {
    const previousConfig = drive.seed('Previous/.config')
    sessionStorage.setItem(
      'gdrive_session',
      JSON.stringify({ accessToken: TOKEN, user: GOOGLE_USER, configFolderId: previousConfig })
    )
    session.archiveFolder = { id: 'missing-folder', name: 'Gone' }

    await session.restore()

    expect(session.archiveError).not.toBeNull()
    expect(session.configFolderId).toBeNull()
    const saved = session.saveKsefCredentials(CREDENTIALS).catch((error: unknown) => error)
    expect(await saved).toBeInstanceOf(Error)
    expect(drive.paths().filter((path) => path.endsWith('ksef_credentials.json'))).toEqual([])
  })
})
