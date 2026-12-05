import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDrive, type FakeDrive } from '../test/fakeDrive'

// i18n.svelte.ts and session.svelte.ts read localStorage when they load, and
// Node has none. Only the language key is read here; the rest is absent.
const storage = {
  getItem: (key: string) => (key === 'ksef-drive-lang' ? 'en' : null),
  setItem: () => {},
  removeItem: () => {},
}

const TOKEN = 'test-token'
const CATEGORIES = 'ksef-drive/.config/categories.json'
const NIP = '5260250274'

let drive: FakeDrive
let config: string
// Fresh module instances per test: the stores are singletons.
let categoriesStore: typeof import('./categoriesStore.svelte').categoriesStore
let session: typeof import('./session.svelte').session
let i18n: typeof import('./i18n.svelte').i18n

beforeEach(async () => {
  vi.stubGlobal('localStorage', storage)
  vi.resetModules()
  ;({ categoriesStore } = await import('./categoriesStore.svelte'))
  ;({ session } = await import('./session.svelte'))
  ;({ i18n } = await import('./i18n.svelte'))
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
  const root = drive.seed('ksef-drive')
  config = drive.seed('ksef-drive/.config')
  session.accessToken = TOKEN
  session.rootFolderId = root
  session.configFolderId = config
  session.ksefCredentials = { nip: NIP } as typeof session.ksefCredentials
})

afterEach(() => {
  vi.unstubAllGlobals()
  expect(drive.unsupported).toEqual([])
})

describe('categories store: edits need a loaded list (F1)', () => {
  it('loads the saved list and saves an edit back', async () => {
    drive.seed(CATEGORIES, JSON.stringify([{ key: 'Nowa', kind: 'sold' }]))
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.add('Dodatkowa', 'bought')
    expect(JSON.parse(drive.textAt(CATEGORIES))).toEqual([
      { key: 'Nowa', kind: 'sold' },
      { key: 'Dodatkowa', kind: 'bought' },
    ])
  })

  // The malformed file stands for a failed load. Before the fix the edit saved the defaults plus the new category over it.
  it('an edit after a failed load writes nothing, and the page shows why', async () => {
    drive.seed(CATEGORIES, '{nie json')
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.add('Nowa', 'sold')
    expect(drive.textAt(CATEGORIES)).toBe('{nie json')
    expect(categoriesStore.error).toBe(i18n.t('categoriesStore.notLoaded'))
  })

  it('edits work again once a reload succeeds', async () => {
    // Drive answers 500 to the categories lookup until the test lets it through.
    let broken = true
    const real = drive.fetch
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      broken && String(input).includes('categories.json')
        ? Promise.resolve(new Response('{"error":{"code":500,"message":"injected"}}', { status: 500 }))
        : real(input, init)
    )
    await categoriesStore.load(TOKEN, config)
    broken = false
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.add('Nowa', 'sold')
    expect(JSON.parse(drive.textAt(CATEGORIES))).toContainEqual({ key: 'Nowa', kind: 'sold' })
  })
})

describe('categories store: removing a category (F11)', () => {
  const CAT = 'ksef-drive/2026/03.2026/_Koszty'

  it('removes the folders and unfiles their invoices when the invoice DB reads', async () => {
    drive.seed(`${CAT}/.K1.xml`, '<xml/>')
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{}')
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.remove('_Koszty')
    expect(drive.paths()).not.toContain(`${CAT}/`)
    expect(categoriesStore.categories.map((category) => category.key)).not.toContain('_Koszty')
  })

  // Before the fix: the folders were trashed first, then the DB load failed, leaving filed invoices pointing at
  // nothing while the list still showed the category.
  it('trashes nothing when the invoice DB cannot be read, and keeps the category', async () => {
    drive.seed(`${CAT}/.K1.xml`, '<xml/>')
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{nie json')
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.remove('_Koszty')
    expect(drive.paths()).toContain(`${CAT}/.K1.xml`)
    expect(categoriesStore.categories.map((category) => category.key)).toContain('_Koszty')
    expect(categoriesStore.error).toBeTruthy()
  })
})

describe('categories store: removal report counts invoices (F6)', () => {
  const CAT = 'ksef-drive/2026/03.2026/_Koszty'

  // One filed invoice = one XML and one PDF in the folder; both map to K1.
  it('reports one unfiled invoice, not two, for an invoice with an XML and a PDF in the folder', async () => {
    drive.seed(`${CAT}/.K1.xml`, '<xml/>')
    drive.seed(`${CAT}/K1.pdf`, '%PDF')
    const entry = { metadata: { ksefNumber: 'K1' }, accepted: true, ignored: false, monthKey: '03.2026', category: '_Koszty' }
    drive.seed('ksef-drive/.config/invoices_db_2026.json', JSON.stringify({ K1: entry }))
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.remove('_Koszty')
    expect(categoriesStore.lastRemoval).toMatchObject({ files: 2, unfiled: 1 })
  })
})
