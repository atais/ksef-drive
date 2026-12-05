import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceMetadata } from '../ksef/invoiceApi'
import { createFakeDrive, type FakeDrive } from '../test/fakeDrive'
import type { InvoiceDbEntry } from './invoicesDb'
import type { InvoiceRow } from './invoicesStore.svelte'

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
// Fresh module instances per test: the stores are singletons.
let invoicesDb: typeof import('./invoicesDbStore.svelte').invoicesDb
let session: typeof import('./session.svelte').session
let InvoicesStore: typeof import('./invoicesStore.svelte').InvoicesStore
let i18n: typeof import('./i18n.svelte').i18n
let confirmDialog: typeof import('./confirm.svelte').confirmDialog

beforeEach(async () => {
  vi.stubGlobal('localStorage', storage)
  vi.resetModules()
  ;({ invoicesDb } = await import('./invoicesDbStore.svelte'))
  ;({ session } = await import('./session.svelte'))
  ;({ InvoicesStore } = await import('./invoicesStore.svelte'))
  ;({ i18n } = await import('./i18n.svelte'))
  ;({ confirmDialog } = await import('./confirm.svelte'))
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
  const root = drive.seed('ksef-drive')
  const config = drive.seed('ksef-drive/.config')
  session.accessToken = TOKEN
  session.rootFolderId = root
  session.configFolderId = config
})

afterEach(() => {
  vi.unstubAllGlobals()
  expect(drive.unsupported).toEqual([])
})

describe('invoices page: filing needs a loaded DB (F1)', () => {
  // Before the fix: accept went on to the KSeF step and the Drive upload while the DB was reloading.
  // Here the KSeF session is absent, so the failure text is the KSeF one, not the DB one.
  it('accepting while the DB reloads files nothing and says why', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    const store = new InvoicesStore()
    const reloading = invoicesDb.load()
    const before = drive.paths()
    const entry = { metadata: { ksefNumber: 'A' } as InvoiceMetadata, accepted: false, ignored: false, monthKey: '03.2026', category: null } as InvoiceDbEntry
    await store.accept({ entry, category: '_Koszty' } as unknown as InvoiceRow)
    await reloading
    expect(drive.paths()).toEqual(before)
    expect(store.error).toBe(i18n.t('invoices.dbNotLoaded'))
  })
})

// Holds every Drive request until the returned release() runs, so a DB reload stays in progress.
function holdAll(): () => void {
  const real = drive.fetch
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => gate.then(() => real(input, init)))
  return release
}

describe('invoices page: "from" date (F4)', () => {
  it('clearing "from" empties it and keeps "to": no range, so nothing to cap (M2)', () => {
    const store = new InvoicesStore()
    store.to = '2026-03-01'
    expect(() => store.setFrom('')).not.toThrow()
    expect(store.from).toBe('')
    expect(store.to).toBe('2026-03-01')
    expect(store.maxTo).toBe('')
  })

  it('a valid "from" caps a "to" that runs past its 100-day range', () => {
    const store = new InvoicesStore()
    store.to = '2026-12-31'
    store.setFrom('2026-01-01')
    expect(store.from).toBe('2026-01-01')
    expect(store.to).toBe('2026-04-10')
    expect(store.maxTo).toBe('2026-04-10')
  })
})

describe('invoices page: unaccept, ignore and move need a loaded DB (F1)', () => {
  // A filed invoice, so each action would otherwise reach Drive. The guard must refuse before any Drive call.
  const filed = {
    metadata: { ksefNumber: 'A' } as InvoiceMetadata,
    accepted: true,
    ignored: false,
    monthKey: '03.2026',
    category: '_Koszty',
  } as InvoiceDbEntry

  it('unaccepting while the DB reloads deletes no XML and says why', async () => {
    drive.seed(YEAR_2026, JSON.stringify({ A: filed }))
    await invoicesDb.load()
    const store = new InvoicesStore()
    const before = drive.paths()
    const release = holdAll()
    const reloading = invoicesDb.load()
    const unaccepting = store.unaccept(filed)
    confirmDialog.answer(true)
    await unaccepting
    release()
    await reloading
    expect(drive.paths()).toEqual(before)
    expect(store.error).toBe(i18n.t('invoices.dbNotLoaded'))
  })

  it('ignoring while the DB reloads deletes no XML and says why', async () => {
    drive.seed(YEAR_2026, JSON.stringify({ A: filed }))
    await invoicesDb.load()
    const store = new InvoicesStore()
    const before = drive.paths()
    const release = holdAll()
    const reloading = invoicesDb.load()
    const ignoring = store.ignore(filed)
    confirmDialog.answer(true)
    await ignoring
    release()
    await reloading
    expect(drive.paths()).toEqual(before)
    expect(store.error).toBe(i18n.t('invoices.dbNotLoaded'))
  })

  it('moving to another month while the DB reloads moves no XML and says why', async () => {
    drive.seed(YEAR_2026, JSON.stringify({ A: filed }))
    await invoicesDb.load()
    const store = new InvoicesStore()
    const before = drive.paths()
    const release = holdAll()
    const reloading = invoicesDb.load()
    const moving = store.setMonth(filed, '04.2026')
    await moving
    release()
    await reloading
    expect(drive.paths()).toEqual(before)
    expect(store.error).toBe(i18n.t('invoices.dbNotLoaded'))
  })
})
