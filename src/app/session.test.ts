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
const pause = () => new Promise((resolve) => setTimeout(resolve, 10))

let session: typeof import('./session.svelte').session
let invoicesDb: typeof import('./invoicesDbStore.svelte').invoicesDb
let drive: FakeDrive
let reloads: number

beforeEach(async () => {
  vi.stubGlobal('localStorage', storage)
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
    vi.stubGlobal('localStorage', {
      ...storage,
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
