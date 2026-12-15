import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { driveError500, englishStorage, memoryStorage } from '../support/helpers'
import type { InvoiceDbEntry } from '../../src/app/invoicesDb'

vi.mock('../../src/ksef/xadesSigning', () => ({ signXmlWithCertificate: async (xml: string) => xml }))

const TOKEN = 'test-token'
const YEAR_2026 = 'KSEFdrive/.config/invoices_db_2026.json'
const pause = () => new Promise((resolve) => setTimeout(resolve, 10))

let session: typeof import('../../src/app/session.svelte').session
let invoicesDb: typeof import('../../src/app/invoicesDbStore.svelte').invoicesDb
let drive: FakeDrive
let reloads: number

beforeEach(async () => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.resetModules()
  ;({ session } = await import('../../src/app/session.svelte'))
  ;({ invoicesDb } = await import('../../src/app/invoicesDbStore.svelte'))
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
  reloads = 0
  vi.stubGlobal('location', { reload: () => reloads++ })
  session.accessToken = TOKEN
  session.rootFolderId = drive.seed('KSEFdrive')
  session.configFolderId = drive.seed('KSEFdrive/.config')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function entry(ksefNumber: string): InvoiceDbEntry {
  return { metadata: { ksefNumber } as InvoiceMetadata, accepted: true, ignored: false, monthKey: '03.2026', category: '_Koszty' }
}

function holdFirstUpload(fail = false): () => void {
  const real = drive.fetch
  let held = false
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const upload = (init?.method ?? 'GET').toUpperCase() === 'PATCH' && String(input).includes('/upload/')
    if (upload && !held) {
      held = true
      return gate.then(() =>
        fail ? driveError500() : real(input, init)
      )
    }
    return real(input, init)
  })
  return release
}

describe('logout', () => {
  it('clears the stored session, then reloads the page', async () => {
    const calls: string[] = []
    vi.stubGlobal('sessionStorage', {
      ...memoryStorage(),
      removeItem: (key: string) => calls.push(`removeItem:${key}`),
    })
    vi.stubGlobal('location', { reload: () => calls.push('reload') })

    await session.logout()

    expect(calls).toEqual(['removeItem:gdrive_session', 'reload'])
  })

  it('reloads only after a held invoice DB write has settled', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    const release = holdFirstUpload()
    const save = invoicesDb.save(entry('A'))
    await pause()
    const logout = session.logout()
    await pause()
    expect(reloads).toBe(0)
    release()
    await Promise.all([save, logout])
    expect(reloads).toBe(1)
    expect(Object.keys(JSON.parse(drive.textAt(YEAR_2026)))).toEqual(['A'])
  })

  it('a failed held write does not block logout', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    const release = holdFirstUpload(true)
    const save = invoicesDb.save(entry('A'))
    const saveFailed = expect(save).rejects.toThrow()
    await pause()
    const logout = session.logout()
    release()
    await saveFailed
    await logout
    expect(reloads).toBe(1)
  })

  it('reloads only after a write queued once logout had begun has settled', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    let writtenAtReload: string[] = []
    vi.stubGlobal('location', {
      reload: () => {
        reloads++
        writtenAtReload = Object.keys(JSON.parse(drive.textAt(YEAR_2026)))
      },
    })
    const release = holdFirstUpload()
    const first = invoicesDb.save(entry('A'))
    await pause()
    const logout = session.logout()
    const second = invoicesDb.save(entry('B'))
    await pause()
    release()
    await Promise.all([first, second, logout])
    expect(reloads).toBe(1)
    expect(writtenAtReload).toEqual(['A', 'B'])
  })

  it('does not revoke the Google grant, and drops the stored token', async () => {
    const revoke = vi.fn()
    vi.stubGlobal('window', Object.assign(new EventTarget(), { google: { accounts: { oauth2: { revoke } } } }))
    sessionStorage.setItem('gdrive_session', JSON.stringify({ accessToken: TOKEN }))

    await session.logout()

    expect(revoke).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('gdrive_session')).toBeNull()
  })

  it('forgets the picked archive folder', async () => {
    const removed: string[] = []
    vi.stubGlobal('localStorage', { ...englishStorage, removeItem: (key: string) => void removed.push(key) })

    await session.logout()

    expect(removed).toContain('ksef-drive-archive-folder')
  })
})

describe('archive when the account opens', () => {
  beforeEach(() => {
    drive = createFakeDrive(TOKEN)
    session.rootFolderId = null
    session.configFolderId = null
    sessionStorage.setItem('gdrive_session', JSON.stringify({ accessToken: TOKEN, user: GOOGLE_USER }))
    stubNetwork()
  })

  it('with no pick, opens KSEFdrive in My Drive root, creating it when absent', async () => {
    await session.restore()

    expect(drive.paths()).toContain('KSEFdrive/.config/')
    expect(session.rootFolderId).toBe(drive.seed('KSEFdrive'))
    expect(session.archiveFolder).toBeNull()
  })

  it('with a pick, opens the picked folder and looks up no KSEFdrive', async () => {
    const picked = drive.seed('Picked')
    session.archiveFolder = { id: picked, name: 'Picked' }

    await session.restore()

    expect(session.rootFolderId).toBe(picked)
    expect(drive.paths().some((path) => path.startsWith('KSEFdrive'))).toBe(false)
    expect(drive.requests.some((label) => label.includes('KSEFdrive'))).toBe(false)
  })

  it('a pick that cannot be opened is reported and not replaced by KSEFdrive', async () => {
    session.archiveFolder = { id: 'gone', name: 'Gone' }

    await session.restore()

    expect(session.archiveError).not.toBeNull()
    expect(session.rootFolderId).toBeNull()
    expect(session.archiveFolder).toEqual({ id: 'gone', name: 'Gone' })
    expect(drive.paths()).toEqual([])
  })

  it('shows the archive path once opened: My Drive down to the archive', async () => {
    await session.restore()
    await vi.waitFor(() => expect(session.driveSyncing).toBe(false))

    expect(session.archivePath).toBe('My Drive / KSEFdrive')
  })

  it('a path that cannot be read leaves the archive open and the path empty', async () => {
    const network = globalThis.fetch
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      new URL(String(input)).searchParams.get('fields') === 'name,parents' ? Promise.resolve(driveError500()) : network(input, init)
    )

    await session.restore()
    await vi.waitFor(() => expect(session.driveSyncing).toBe(false))

    expect(session.archiveError).toBeNull()
    expect(session.rootFolderId).toBe(drive.seed('KSEFdrive'))
    expect(session.archivePath).toBe('')
  })
})

const CREDENTIALS = { method: 'certificate' as const, nip: '1234567890', certPem: 'CERT-PEM-MARK', keyPem: 'KEY-PEM-MARK', keyPassword: 'PW-MARK' }
const NEWER_CREDENTIALS = { ...CREDENTIALS, keyPem: 'KEY-PEM-NEWER' }
const CREDENTIALS_FILE = 'KSEFdrive/.config/ksef_credentials.json'
const KSEF_TOKEN = { token: 'op-token', validUntil: '2030-01-01T00:00:00Z' }
const GOOGLE_USER = { email: 'a@example.test', name: 'A' }
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

function stubNetwork(answers: { challenge?: Response; poll?: Response } = {}) {
  const real = drive.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/oauth2/v2/userinfo')) return ok(GOOGLE_USER)
    if (!url.includes('/auth/')) return real(input, init)
    if (url.endsWith('/auth/challenge')) return answers.challenge ?? ok({ challenge: 'c', timestamp: '', timestampMs: 0 })
    if (url.endsWith('/auth/xades-signature')) return ok({ referenceNumber: 'r', authenticationToken: KSEF_TOKEN })
    if (url.endsWith('/auth/token/redeem')) return ok({ accessToken: KSEF_TOKEN, refreshToken: KSEF_TOKEN })
    return answers.poll ?? ok({ status: { code: 200, description: 'OK' } })
  })
}

describe('KSeF relay', () => {
  const RELAY = 'https://relay.example.test'
  const EVIL = 'https://evil.example.test'
  const SEEN = 'ksef-drive-relay-seen'
  let storage: ReturnType<typeof memoryStorage>
  let authUrls: string[]

  beforeEach(() => {
    storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    drive = createFakeDrive(TOKEN)
    sessionStorage.setItem('gdrive_session', JSON.stringify({ accessToken: TOKEN, user: GOOGLE_USER }))
    stubNetwork()
    authUrls = []
    const inner = globalThis.fetch
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/auth/')) authUrls.push(String(input))
      return inner(input, init)
    })
  })

  const seedCredentials = (credentials: object) => drive.seed(CREDENTIALS_FILE, JSON.stringify(credentials))

  it('saving credentials records the relay and sends KSeF traffic to it', async () => {
    session.user = GOOGLE_USER
    session.accessToken = TOKEN
    session.configFolderId = drive.seed('KSEFdrive/.config')

    await session.saveKsefCredentials({ ...CREDENTIALS, proxyUrl: RELAY })

    expect(storage.getItem(SEEN)).toBe(RELAY)
    expect(authUrls.length).toBeGreaterThan(0)
    expect(authUrls.every((url) => url.startsWith(`${RELAY}/auth/`))).toBe(true)
  })

  it('a browser with no recorded relay trusts the default relay', async () => {
    seedCredentials(CREDENTIALS)

    await session.restore()

    expect(session.pendingRelay).toBeNull()
    expect(storage.getItem(SEEN)).toBe('')
    await vi.waitFor(() => expect(session.isConnected).toBe(true))
  })

  it('a custom relay never seen on this browser needs the trust click, even the first', async () => {
    seedCredentials({ ...CREDENTIALS, proxyUrl: RELAY })

    await session.restore()

    expect(session.pendingRelay).toBe(RELAY)
    expect(authUrls).toEqual([])
    expect(storage.getItem(SEEN)).toBeNull()
  })

  it.each(['http://evil.example.test', 'https://good.example.test@evil.example.test', 'https://evil.example.test?x=1', 42])(
    'a stored proxyUrl the form would reject (%j) is never contacted, even when it was "seen"',
    async (proxyUrl) => {
      storage.setItem(SEEN, String(proxyUrl))
      seedCredentials({ ...CREDENTIALS, proxyUrl })

      await session.restore()

      expect(session.ksefError).toMatch(/https/)
      expect(session.pendingRelay).toBeNull()
      expect(authUrls).toEqual([])
      expect(session.isConnected).toBe(false)
    },
  )

  it('a stored proxyUrl with a trailing slash is normalized before use', async () => {
    storage.setItem(SEEN, RELAY)
    seedCredentials({ ...CREDENTIALS, proxyUrl: `${RELAY}/` })

    await session.restore()

    await vi.waitFor(() => expect(session.isConnected).toBe(true))
    expect(authUrls.every((url) => url.startsWith(`${RELAY}/auth/`))).toBe(true)
  })

  it('a custom relay answering 460 does not get the stored credentials deleted', async () => {
    storage.setItem(SEEN, RELAY)
    seedCredentials({ ...CREDENTIALS, proxyUrl: RELAY })
    stubNetwork({ poll: ok({ status: { code: 460, description: 'Certyfikat odwołany' } }) })

    await session.restore()

    await vi.waitFor(() => expect(session.ksefError).toMatch(/Certyfikat/))
    expect(session.ksefCredentials).not.toBeNull()
    expect(drive.paths().includes(CREDENTIALS_FILE)).toBe(true)
  })

  it('a relay that differs from the last one seen holds KSeF back until trusted', async () => {
    storage.setItem(SEEN, RELAY)
    seedCredentials({ ...CREDENTIALS, proxyUrl: EVIL })

    await session.restore()

    expect(session.pendingRelay).toBe(EVIL)
    expect(session.ksefError).toMatch(/relay/i)
    expect(authUrls).toEqual([])
    expect(storage.getItem(SEEN)).toBe(RELAY)

    await session.trustPendingRelay()

    expect(session.pendingRelay).toBeNull()
    expect(storage.getItem(SEEN)).toBe(EVIL)
    expect(authUrls.length).toBeGreaterThan(0)
    expect(authUrls.every((url) => url.startsWith(EVIL))).toBe(true)
  })

  it('adding a relay to credentials that had none is also held back', async () => {
    storage.setItem(SEEN, '')
    seedCredentials({ ...CREDENTIALS, proxyUrl: EVIL })

    await session.restore()

    expect(session.pendingRelay).toBe(EVIL)
    expect(authUrls).toEqual([])
  })

  it('an unchanged relay connects without a prompt', async () => {
    storage.setItem(SEEN, RELAY)
    seedCredentials({ ...CREDENTIALS, proxyUrl: RELAY })

    await session.restore()

    expect(session.pendingRelay).toBeNull()
    await vi.waitFor(() => expect(session.isConnected).toBe(true))
  })
})

describe('KSeF auth failure', () => {
  beforeEach(() => {
    session.user = { email: 'a@example.test', name: 'A' }
    session.ksefCredentials = CREDENTIALS
    drive.seed(CREDENTIALS_FILE, '{}')
  })

  it.each([
    ['a certificate error (status 460)', { poll: ok({ status: { code: 460, description: 'Certyfikat odwołany' } }) }, true],
    ['a 401 on the challenge', { challenge: new Response('unauthorized', { status: 401 }) }, false],
    ['a 401 on the poll (operation token)', { poll: new Response('unauthorized', { status: 401 }) }, false],
    ['a 503 whose body contains 401', { challenge: new Response('{"serviceCode":"A401B"}', { status: 503 }) }, false],
    ['a permission error (status 415)', { poll: ok({ status: { code: 415, description: 'Brak przypisanych uprawnień' } }) }, false],
    ['a revoked user authorization (status 425)', { poll: ok({ status: { code: 425, description: 'Autoryzacja odwołana' } }) }, false],
    ['a bad token (status 450)', { poll: ok({ status: { code: 450, description: 'Nieprawidłowy token' } }) }, false],
    ['a deceased person method (status 470)', { poll: ok({ status: { code: 470, description: 'Metoda osoby zmarłej' } }) }, false],
    ['a blocked subject (status 480)', { poll: ok({ status: { code: 480, description: 'Zablokowany' } }) }, false],
    ['a server error (status 500)', { poll: ok({ status: { code: 500, description: 'Błąd serwera' } }) }, false],
    ['an unexpected status (status 550)', { poll: ok({ status: { code: 550, description: 'Nieoczekiwany błąd' } }) }, false],
  ])('after %s the stored credentials are discarded: %s', async (_, answers, discarded) => {
    stubNetwork(answers)

    await session.authenticateKsef(CREDENTIALS)

    expect(session.ksefCredentials === null).toBe(discarded)
    expect(drive.paths().includes(CREDENTIALS_FILE)).toBe(!discarded)
  })

  it('records a kept KSeF failure in ksefError and lets saveKsefCredentials resolve', async () => {
    stubNetwork({ challenge: new Response('{"serviceCode":"A401B"}', { status: 503 }) })

    await expect(session.saveKsefCredentials(CREDENTIALS)).resolves.toBeUndefined()

    expect(session.ksefError).toBe('KSEF 503 - {"serviceCode":"A401B"}')
    expect(session.ksefCredentials).toEqual(CREDENTIALS)
  })

  it('records a discarded KSeF failure in ksefError and makes saveKsefCredentials reject', async () => {
    stubNetwork({ poll: ok({ status: { code: 460, description: 'Certyfikat odwołany' } }) })

    await expect(session.saveKsefCredentials(CREDENTIALS)).rejects.toThrow('KSEF auth failed: Certyfikat odwołany')

    expect(session.ksefError).toBe('KSEF auth failed: Certyfikat odwołany')
    expect(session.ksefCredentials).toBeNull()
  })

  it('clears ksefError once a connection succeeds', async () => {
    stubNetwork({ challenge: new Response('{}', { status: 503 }) })
    await session.authenticateKsef(CREDENTIALS)
    expect(session.ksefError).not.toBeNull()

    stubNetwork()
    await session.authenticateKsef(CREDENTIALS)

    expect(session.ksefError).toBeNull()
    expect(session.ksefSessionToken).toBe('op-token')
  })
})

function overlappingAuth(olderOutcome: 'rejected' | 'accepted'): () => void {
  const real = drive.fetch
  let challenges = 0
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (!url.includes('/auth/')) return real(input, init)
    if (url.endsWith('/auth/challenge')) {
      const n = ++challenges
      if (n === 1) await held
      return ok({ challenge: `c${n}`, timestamp: '', timestampMs: 0 })
    }
    if (url.endsWith('/auth/xades-signature')) {
      const n = String(init?.body).match(/<Challenge>c(\d)<\/Challenge>/)![1]
      return ok({ referenceNumber: `ref-${n}`, authenticationToken: { token: `op-${n}`, validUntil: '' } })
    }
    if (url.endsWith('/auth/token/redeem')) {
      const n = new Headers(init?.headers).get('Authorization')!.replace('Bearer op-', '')
      return ok({ accessToken: { token: `session-${n}`, validUntil: '' }, refreshToken: KSEF_TOKEN })
    }
    const n = url.match(/\/auth\/ref-(\d)/)![1]
    const rejected = n === '1' && olderOutcome === 'rejected'
    return ok({ status: rejected ? { code: 460, description: 'Certyfikat odwołany' } : { code: 200, description: 'OK' } })
  })
  return () => release()
}

describe('overlapping KSeF auth calls', () => {
  const NEWER = { ...CREDENTIALS, keyPem: 'KEY-PEM-NEWER' }

  beforeEach(() => {
    session.user = GOOGLE_USER
    session.ksefCredentials = CREDENTIALS
    drive.seed(CREDENTIALS_FILE, JSON.stringify(CREDENTIALS))
  })

  it.each(['rejected', 'accepted'] as const)(
    'an older auth call answered %s after newer credentials were saved leaves those credentials in place',
    async (olderOutcome) => {
      const release = overlappingAuth(olderOutcome)
      const older = session.authenticateKsef(CREDENTIALS)
      await pause()

      await session.saveKsefCredentials(NEWER)
      release()
      await older

      expect(session.ksefCredentials).toEqual(NEWER)
      expect(JSON.parse(drive.textAt(CREDENTIALS_FILE))).toEqual(NEWER)
      expect(session.ksefError).toBeNull()
      expect(session.ksefSessionToken).toBe('session-2')
    }
  )
})

describe('discarding KSeF credentials', () => {
  beforeEach(() => {
    session.user = GOOGLE_USER
    session.ksefCredentials = CREDENTIALS
  })

  it('a save made while the discard deletes the credentials leaves the new credentials on Drive', async () => {
    const credentialsId = drive.seed(CREDENTIALS_FILE, JSON.stringify(CREDENTIALS))
    const real = drive.fetch
    let release!: () => void
    const trashHeld = new Promise<void>((resolve) => (release = resolve))
    let polls = 0
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/challenge')) return ok({ challenge: 'c', timestamp: '', timestampMs: 0 })
      if (url.endsWith('/auth/xades-signature')) return ok({ referenceNumber: 'r', authenticationToken: KSEF_TOKEN })
      if (url.endsWith('/auth/token/redeem')) return ok({ accessToken: KSEF_TOKEN, refreshToken: KSEF_TOKEN })
      if (url.includes('/auth/')) {
        return ok({ status: polls++ === 0 ? { code: 460, description: 'Certyfikat odwołany' } : { code: 200, description: 'OK' } })
      }
      if (init?.method === 'PATCH' && url.endsWith(`/files/${credentialsId}`)) await trashHeld
      return real(input, init)
    })

    const discard = session.authenticateKsef(CREDENTIALS)
    await pause()
    const save = session.saveKsefCredentials(NEWER_CREDENTIALS)
    await pause()
    release()
    await Promise.all([discard, save])

    expect(drive.paths()).toContain(CREDENTIALS_FILE)
    expect(JSON.parse(drive.textAt(CREDENTIALS_FILE))).toEqual(NEWER_CREDENTIALS)
    expect(session.ksefCredentials).toEqual(NEWER_CREDENTIALS)
  })

  it('an older auth call failing 460 while a save is writing leaves the saved credentials on Drive', async () => {
    drive.seed(CREDENTIALS_FILE, JSON.stringify(CREDENTIALS))
    const real = drive.fetch
    let releaseOlder!: () => void
    const olderHeld = new Promise<void>((resolve) => (releaseOlder = resolve))
    let releaseWrite!: () => void
    const writeHeld = new Promise<void>((resolve) => (releaseWrite = resolve))
    let challenges = 0
    let polls = 0
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/challenge')) {
        if (++challenges === 1) await olderHeld
        return ok({ challenge: 'c', timestamp: '', timestampMs: 0 })
      }
      if (url.endsWith('/auth/xades-signature')) return ok({ referenceNumber: 'r', authenticationToken: KSEF_TOKEN })
      if (url.endsWith('/auth/token/redeem')) return ok({ accessToken: KSEF_TOKEN, refreshToken: KSEF_TOKEN })
      if (url.includes('/auth/')) {
        return ok({ status: polls++ === 0 ? { code: 460, description: 'Certyfikat odwołany' } : { code: 200, description: 'OK' } })
      }
      if (init?.method === 'PATCH' && url.includes('/upload/')) {
        const response = await real(input, init)
        await writeHeld
        return response
      }
      return real(input, init)
    })

    const older = session.authenticateKsef(CREDENTIALS)
    await pause()
    const save = session.saveKsefCredentials(NEWER_CREDENTIALS)
    await pause()
    releaseOlder()
    await older
    await pause()
    releaseWrite()
    await save

    expect(drive.paths()).toContain(CREDENTIALS_FILE)
    expect(JSON.parse(drive.textAt(CREDENTIALS_FILE))).toEqual(NEWER_CREDENTIALS)
    expect(session.ksefCredentials).toEqual(NEWER_CREDENTIALS)
    expect(session.ksefError).toBeNull()
  })
})

describe('stored session', () => {
  beforeEach(() => {
    session.user = GOOGLE_USER
  })

  it('writes the session to sessionStorage without the KSeF credentials, never to localStorage', async () => {
    const localWrites: string[] = []
    vi.stubGlobal('localStorage', { ...englishStorage, setItem: (key: string) => void localWrites.push(key) })
    stubNetwork()

    await session.saveKsefCredentials(CREDENTIALS)

    expect(localWrites).not.toContain('gdrive_session')
    const stored = sessionStorage.getItem('gdrive_session') ?? ''
    expect(JSON.parse(stored)).toEqual({ accessToken: TOKEN, user: GOOGLE_USER })
    expect(stored).not.toMatch(/PEM-MARK|PW-MARK/)
  })

  it('removes a stored session an earlier version left in localStorage', async () => {
    const removed: string[] = []
    const legacy = JSON.stringify({ accessToken: TOKEN, user: GOOGLE_USER, configFolderId: session.configFolderId, ksefCredentials: CREDENTIALS })
    vi.stubGlobal('localStorage', {
      ...englishStorage,
      getItem: (key: string) => (key === 'gdrive_session' ? legacy : englishStorage.getItem(key)),
      removeItem: (key: string) => void removed.push(key),
    })
    stubNetwork()

    await session.restore()

    expect(removed).toContain('gdrive_session')
  })

  it('restores from sessionStorage, reading the KSeF credentials from Drive', async () => {
    drive.seed(CREDENTIALS_FILE, JSON.stringify(CREDENTIALS))
    sessionStorage.setItem('gdrive_session', JSON.stringify({ accessToken: TOKEN, user: GOOGLE_USER, configFolderId: session.configFolderId }))
    stubNetwork()

    await session.restore()
    await vi.waitFor(() => expect(session.ksefSessionToken).toBe(KSEF_TOKEN.token))
    await vi.waitFor(() => expect(session.driveSyncing).toBe(false))

    expect(session.user).toEqual(GOOGLE_USER)
    expect(session.ksefCredentials).toEqual(CREDENTIALS)
  })
})
