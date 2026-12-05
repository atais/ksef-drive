import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceMetadata } from '../ksef/invoiceApi'
import { createFakeDrive, type FakeDrive } from '../test/fakeDrive'
import type { InvoiceDbEntry } from './invoicesDb'

// The XAdES signer is not under test here: KSeF's answers are.
vi.mock('../ksef/xadesSigning', () => ({ signXmlWithCertificate: async (xml: string) => xml }))

// i18n.svelte.ts and session.svelte.ts read localStorage when they load, and
// Node has none. Only the language key is read here; the rest is absent.
const storage = {
  getItem: (key: string) => (key === 'ksef-drive-lang' ? 'en' : null),
  setItem: () => {},
  removeItem: () => {},
}

// The stored session lives in sessionStorage: an empty, real key-value store per test.
function memoryStorage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

const TOKEN = 'test-token'
const YEAR_2026 = 'ksef-drive/.config/invoices_db_2026.json'
const pause = () => new Promise((resolve) => setTimeout(resolve, 10))

let session: typeof import('./session.svelte').session
let invoicesDb: typeof import('./invoicesDbStore.svelte').invoicesDb
let drive: FakeDrive
let reloads: number

beforeEach(async () => {
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.resetModules()
  ;({ session } = await import('./session.svelte'))
  ;({ invoicesDb } = await import('./invoicesDbStore.svelte'))
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
  reloads = 0
  vi.stubGlobal('location', { reload: () => reloads++ })
  session.accessToken = TOKEN
  session.rootFolderId = drive.seed('ksef-drive')
  session.configFolderId = drive.seed('ksef-drive/.config')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function entry(ksefNumber: string): InvoiceDbEntry {
  return { metadata: { ksefNumber } as InvoiceMetadata, accepted: true, ignored: false, monthKey: '03.2026', category: '_Koszty' }
}

// Holds the first year-file upload until release(). With `fail`, the held upload then gets Drive's 500.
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
        fail ? new Response('{"error":{"code":500,"message":"injected"}}', { status: 500 }) : real(input, init)
      )
    }
    return real(input, init)
  })
  return release
}

describe('logout (F9)', () => {
  // The reload is what keeps account A out of account B: a fresh page holds
  // no store state and no in-flight promise from the account that left.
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

  // Before the fix: logout reloaded at once, aborting the held upload, so A never reached Drive.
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

  // A failed write is still settled, so it must not keep the user from logging out.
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
})

const CREDENTIALS = { method: 'certificate' as const, nip: '1234567890', certPem: 'CERT-PEM-MARK', keyPem: 'KEY-PEM-MARK', keyPassword: 'PW-MARK' }
const CREDENTIALS_FILE = 'ksef-drive/.config/ksef_credentials.json'
const KSEF_TOKEN = { token: 'op-token', validUntil: '2030-01-01T00:00:00Z' }
const GOOGLE_USER = { email: 'a@example.test', name: 'A' }
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

// Routes Google's userinfo and the KSeF auth calls (anything under /auth/); the Drive calls go to the fake.
// `challenge` or `poll` replace that step's answer; the other steps succeed.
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

describe('KSeF auth failure (F2, F3)', () => {
  beforeEach(() => {
    session.user = { email: 'a@example.test', name: 'A' }
    session.ksefCredentials = CREDENTIALS
    drive.seed(CREDENTIALS_FILE, '{}')
  })

  // Only KSeF's certificate verdict (460) discards. A 401 is the short-lived operation token
  // failing, not the stored credentials, so it keeps them.
  it.each([
    ['a certificate error (status 460)', { poll: ok({ status: { code: 460, description: 'Certyfikat odwołany' } }) }, true],
    ['a 401 on the challenge', { challenge: new Response('unauthorized', { status: 401 }) }, false],
    ['a 401 on the poll (operation token)', { poll: new Response('unauthorized', { status: 401 }) }, false],
    ['a 503 whose body contains 401', { challenge: new Response('{"serviceCode":"A401B"}', { status: 503 }) }, false],
    ['a permission error (status 415)', { poll: ok({ status: { code: 415, description: 'Brak przypisanych uprawnień' } }) }, false],
  ])('after %s the stored credentials are discarded: %s', async (_, answers, discarded) => {
    stubNetwork(answers)

    await session.authenticateKsef(CREDENTIALS)

    expect(session.ksefCredentials === null).toBe(discarded)
    expect(drive.paths().includes(CREDENTIALS_FILE)).toBe(!discarded)
  })

  // Before the fix: no error was recorded, so the connecting view and the form had nothing to show.
  it('records a kept KSeF failure in ksefError and lets saveKsefCredentials resolve', async () => {
    stubNetwork({ challenge: new Response('{"serviceCode":"A401B"}', { status: 503 }) })

    await expect(session.saveKsefCredentials(CREDENTIALS)).resolves.toBeUndefined()

    expect(session.ksefError).toBe('KSEF 503 - {"serviceCode":"A401B"}')
    expect(session.ksefCredentials).toEqual(CREDENTIALS)
  })

  // Before the fix: saveKsefCredentials resolved although the credentials were just deleted,
  // so the form navigated on as if they had been saved.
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

// Two KSeF auth calls overlap: the first (saved before) is held at its challenge until
// release(); the second runs straight through. Each call answers under its own number
// (challenge c1/c2, reference ref-1/ref-2, operation token op-1/op-2), so the test can
// tell which call a request belongs to. The first call's poll answers `olderOutcome`.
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

describe('overlapping KSeF auth calls (F3)', () => {
  const NEWER = { ...CREDENTIALS, keyPem: 'KEY-PEM-NEWER' }

  beforeEach(() => {
    session.user = GOOGLE_USER
    session.ksefCredentials = CREDENTIALS
    drive.seed(CREDENTIALS_FILE, JSON.stringify(CREDENTIALS))
  })

  // Before the fix: the older call's answer landed last. A 460 deleted the newer credentials
  // from Drive and state; an accepted answer replaced the newer session token and cleared nothing.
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

describe('stored session (F10)', () => {
  beforeEach(() => {
    session.user = GOOGLE_USER
  })

  // Before the fix: persist() wrote the KSeF key, certificate, password and the Google token to localStorage.
  it('writes the session to sessionStorage without the KSeF credentials, never to localStorage', async () => {
    const localWrites: string[] = []
    vi.stubGlobal('localStorage', { ...storage, setItem: (key: string) => void localWrites.push(key) })
    stubNetwork()

    await session.saveKsefCredentials(CREDENTIALS)

    expect(localWrites).not.toContain('gdrive_session')
    const stored = sessionStorage.getItem('gdrive_session') ?? ''
    expect(JSON.parse(stored)).toEqual({ accessToken: TOKEN, user: GOOGLE_USER, configFolderId: session.configFolderId })
    expect(stored).not.toMatch(/PEM-MARK|PW-MARK/)
  })

  // Before the fix: restore() read only localStorage, so this copy was the stored session.
  it('removes a stored session an earlier version left in localStorage', async () => {
    const removed: string[] = []
    const legacy = JSON.stringify({ accessToken: TOKEN, user: GOOGLE_USER, configFolderId: session.configFolderId, ksefCredentials: CREDENTIALS })
    vi.stubGlobal('localStorage', {
      ...storage,
      getItem: (key: string) => (key === 'gdrive_session' ? legacy : storage.getItem(key)),
      removeItem: (key: string) => void removed.push(key),
    })
    stubNetwork()

    await session.restore()

    expect(removed).toContain('gdrive_session')
  })

  // Before the fix: restore() found nothing in sessionStorage and never reached Drive.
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
