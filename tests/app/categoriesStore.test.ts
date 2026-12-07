import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { driveError500, englishStorage, failNext, settle } from '../support/helpers'

const TOKEN = 'test-token'
const CATEGORIES = 'ksef-drive/.config/categories.json'
const NIP = '5260250274'

let drive: FakeDrive
let config: string
// Fresh module instances per test: the stores are singletons.
let categoriesStore: typeof import('../../src/app/categoriesStore.svelte').categoriesStore
let session: typeof import('../../src/app/session.svelte').session
let i18n: typeof import('../../src/app/i18n.svelte').i18n

beforeEach(async () => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.resetModules()
  ;({ categoriesStore } = await import('../../src/app/categoriesStore.svelte'))
  ;({ session } = await import('../../src/app/session.svelte'))
  ;({ i18n } = await import('../../src/app/i18n.svelte'))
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

describe('categories store: edits need a loaded list', () => {
  it('loads the saved list and saves an edit back', async () => {
    drive.seed(CATEGORIES, JSON.stringify([{ key: 'Nowa', kind: 'sold' }]))
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.add('Dodatkowa', 'bought')
    expect(JSON.parse(drive.textAt(CATEGORIES))).toEqual([
      { key: 'Nowa', kind: 'sold' },
      { key: 'Dodatkowa', kind: 'bought' },
    ])
  })

  // The malformed file stands for a failed load; the edit must not save the defaults plus the new category over it.
  it('an edit after a failed load writes nothing, and the page shows why', async () => {
    drive.seed(CATEGORIES, '{nie json')
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.add('Nowa', 'sold')
    expect(drive.textAt(CATEGORIES)).toBe('{nie json')
    expect(categoriesStore.error).toBe(i18n.t('categoriesStore.notLoaded'))
  })

  it('edits work again once a reload succeeds', async () => {
    let broken = true
    const real = drive.fetch
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
      broken && String(input).includes('categories.json')
        ? Promise.resolve(driveError500())
        : real(input, init)
    )
    await categoriesStore.load(TOKEN, config)
    broken = false
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.add('Nowa', 'sold')
    expect(JSON.parse(drive.textAt(CATEGORIES))).toContainEqual({ key: 'Nowa', kind: 'sold' })
  })
})

describe('categories store: removing a category', () => {
  const CAT = 'ksef-drive/2026/03.2026/_Koszty'

  it('removes the folders and unfiles their invoices when the invoice DB reads', async () => {
    drive.seed(`${CAT}/.K1.xml`, '<xml/>')
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{}')
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.remove('_Koszty')
    expect(drive.paths()).not.toContain(`${CAT}/`)
    expect(categoriesStore.categories.map((category) => category.key)).not.toContain('_Koszty')
  })

  // The DB must load before the folders are trashed; otherwise a failed load leaves filed invoices pointing at
  // nothing while the list still shows the category.
  it('trashes nothing when the invoice DB cannot be read, and keeps the category', async () => {
    drive.seed(`${CAT}/.K1.xml`, '<xml/>')
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{nie json')
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.remove('_Koszty')
    expect(drive.paths()).toContain(`${CAT}/.K1.xml`)
    expect(categoriesStore.categories.map((category) => category.key)).toContain('_Koszty')
    expect(categoriesStore.error).toBeTruthy()
  })

  it('a failed trash leaves no invoice filed against a trashed folder, and a retry finishes the removal', async () => {
    const jan = 'ksef-drive/2026/01.2026/_Koszty'
    const feb = 'ksef-drive/2026/02.2026/_Koszty'
    drive.seed(`${jan}/.K1.xml`, '<xml/>')
    drive.seed(`${feb}/.K2.xml`, '<xml/>')
    const febFolder = drive.seed(feb)
    const filed = (ksefNumber: string, monthKey: string) => ({ metadata: { ksefNumber }, accepted: true, ignored: false, monthKey, category: '_Koszty' })
    drive.seed('ksef-drive/.config/invoices_db_2026.json', JSON.stringify({ K1: filed('K1', '01.2026'), K2: filed('K2', '02.2026') }))
    await categoriesStore.load(TOKEN, config)
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === `/drive/v3/files/${febFolder}` && url.search === '')

    await categoriesStore.remove('_Koszty')
    await settle()

    expect(categoriesStore.error).toBeTruthy()
    const db = JSON.parse(drive.textAt('ksef-drive/.config/invoices_db_2026.json'))
    expect(db.K1.accepted).toBe(false)
    expect(db.K2.accepted).toBe(false)
    expect(categoriesStore.categories.map((category) => category.key)).toContain('_Koszty')

    await categoriesStore.remove('_Koszty')

    expect(categoriesStore.error).toBeNull()
    expect(categoriesStore.categories.map((category) => category.key)).not.toContain('_Koszty')
    expect(drive.paths().filter((path) => path.includes('/_Koszty'))).toEqual([])
  })
})

describe('categories store: removal report counts invoices', () => {
  const CAT = 'ksef-drive/2026/03.2026/_Koszty'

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

describe('categories store: keeps one sold and one bought category', () => {
  const ONE_EACH = [
    { key: '_Sprzedaż', kind: 'sold' },
    { key: '_Koszty', kind: 'bought' },
    { key: 'Wyciągi', kind: 'other' },
  ]

  it('refuses to remove the last sold category, and touches Drive for nothing', async () => {
    drive.seed(CATEGORIES, JSON.stringify(ONE_EACH))
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{}')
    await categoriesStore.load(TOKEN, config)
    const before = drive.paths()
    await categoriesStore.remove('_Sprzedaż')
    expect(categoriesStore.error).toBe(i18n.t('category.lastOfKind', { kind: i18n.t('category.sold') }))
    expect(categoriesStore.categories).toEqual(ONE_EACH)
    expect(drive.paths()).toEqual(before)
    expect(drive.textAt(CATEGORIES)).toBe(JSON.stringify(ONE_EACH))
  })

  it('refuses to remove the last bought category', async () => {
    drive.seed(CATEGORIES, JSON.stringify(ONE_EACH))
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.remove('_Koszty')
    expect(categoriesStore.error).toBe(i18n.t('category.lastOfKind', { kind: i18n.t('category.bought') }))
    expect(categoriesStore.categories).toEqual(ONE_EACH)
  })

  it('removes a sold category while another sold one remains', async () => {
    drive.seed(CATEGORIES, JSON.stringify([{ key: 'Pierwsza', kind: 'sold' }, { key: 'Druga', kind: 'sold' }, { key: '_Koszty', kind: 'bought' }]))
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{}')
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.remove('Pierwsza')
    expect(categoriesStore.error).toBeNull()
    expect(categoriesStore.categories.map((category) => category.key)).toEqual(['Druga', '_Koszty'])
  })

  it('removes an other category, which has no minimum', async () => {
    drive.seed(CATEGORIES, JSON.stringify(ONE_EACH))
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{}')
    await categoriesStore.load(TOKEN, config)
    await categoriesStore.remove('Wyciągi')
    expect(categoriesStore.error).toBeNull()
    expect(categoriesStore.categories).toEqual(ONE_EACH.slice(0, 2))
  })

  // Both calls read the same list. Without the busy check each passes the minimum, and both sold folders are trashed.
  it('lets only one of two removals of the last two sold categories run at once', async () => {
    const FILES: Record<string, string> = {
      Pierwsza: 'ksef-drive/2026/03.2026/Pierwsza/.K1.xml',
      Druga: 'ksef-drive/2026/03.2026/Druga/.K2.xml',
    }
    drive.seed(FILES.Pierwsza, '<xml/>')
    drive.seed(FILES.Druga, '<xml/>')
    drive.seed(CATEGORIES, JSON.stringify([{ key: 'Pierwsza', kind: 'sold' }, { key: 'Druga', kind: 'sold' }, { key: '_Koszty', kind: 'bought' }]))
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{}')
    await categoriesStore.load(TOKEN, config)
    await Promise.all([categoriesStore.remove('Pierwsza'), categoriesStore.remove('Druga')])
    expect(categoriesStore.error).toBe(i18n.t('categoriesStore.busy'))
    const [kept] = categoriesStore.ofKind('sold').map((category) => category.key)
    expect(kept).toBeDefined()
    expect(drive.paths()).toContain(FILES[kept])
    expect(JSON.parse(drive.textAt(CATEGORIES)).filter((category: { kind: string }) => category.kind === 'sold')).toHaveLength(1)
  })
})
