import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { englishStorage } from '../support/helpers'
import type { InvoiceDbEntry } from '../../src/app/invoicesDb'
import type { InvoiceRow } from '../../src/app/invoicesStore.svelte'
import { isoDate, isoMonthsAgo } from '../../src/app/dates'

const TOKEN = 'test-token'
const YEAR_2026 = 'ksef-drive/.config/invoices_db_2026.json'

let drive: FakeDrive
let invoicesDb: typeof import('../../src/app/invoicesDbStore.svelte').invoicesDb
let session: typeof import('../../src/app/session.svelte').session
let InvoicesStore: typeof import('../../src/app/invoicesStore.svelte').InvoicesStore
let i18n: typeof import('../../src/app/i18n.svelte').i18n
let confirmDialog: typeof import('../../src/app/confirm.svelte').confirmDialog

beforeEach(async () => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.resetModules()
  ;({ invoicesDb } = await import('../../src/app/invoicesDbStore.svelte'))
  ;({ session } = await import('../../src/app/session.svelte'))
  ;({ InvoicesStore } = await import('../../src/app/invoicesStore.svelte'))
  ;({ i18n } = await import('../../src/app/i18n.svelte'))
  ;({ confirmDialog } = await import('../../src/app/confirm.svelte'))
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

describe('invoices page: filing needs a loaded DB', () => {
  // The KSeF session is absent here, so reaching that step would show the KSeF error, not the DB one.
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

function holdAll(): () => void {
  const real = drive.fetch
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => gate.then(() => real(input, init)))
  return release
}

describe('invoices page: "from" date', () => {
  it('clearing "from" empties it and keeps "to": no range, so nothing to cap', () => {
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

  it('a "from" that puts today past the cap also caps an empty "to"', () => {
    const store = new InvoicesStore()
    store.setFrom('2020-01-01')
    expect(store.to).toBe('2020-04-09')
  })

  it('moving "from" past "to" raises "to" to the new "from"', () => {
    const store = new InvoicesStore()
    store.setFrom('2026-01-01')
    store.to = '2026-02-01'
    store.setFrom('2026-03-01')
    expect(store.to).toBe('2026-03-01')
  })

  it('a typed "to" past the 100-day cap is capped', () => {
    const store = new InvoicesStore()
    store.setFrom('2026-01-01')
    store.setTo('2026-12-31')
    expect(store.to).toBe('2026-04-10')
  })

  it('a typed "to" before "from" is raised to "from"', () => {
    const store = new InvoicesStore()
    store.setFrom('2026-01-01')
    store.setTo('2025-06-01')
    expect(store.to).toBe('2026-01-01')
  })

  it('a typed "to" inside the range is kept, and an empty "to" stays empty while today is in range', () => {
    const store = new InvoicesStore()
    store.setFrom(isoMonthsAgo(1))
    store.setTo(isoDate(new Date()))
    expect(store.to).toBe(isoDate(new Date()))
    store.setTo('')
    expect(store.to).toBe('')
  })
})

describe('invoices page: "to" while typing and syncing', () => {
  it('a "to" assigned directly while typing is kept as typed until it is left', () => {
    const store = new InvoicesStore()
    store.setFrom('2026-01-01')
    store.to = '0020-01-01'
    expect(store.to).toBe('0020-01-01')
  })

  it('a "to" typed past the cap and not yet left is capped in the sync query', async () => {
    drive.seed(YEAR_2026, '{}')
    await invoicesDb.load()
    session.ksefSessionToken = 'ksef-session'
    const queries: string[] = []
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes('/invoices/query/metadata')) return drive.fetch(input, init)
      queries.push(String(init?.body))
      return Promise.resolve(
        new Response(JSON.stringify({ hasMore: false, isTruncated: false, permanentStorageHwmDate: null, invoices: [] }))
      )
    })
    const store = new InvoicesStore()
    store.setFrom('2026-01-01')
    store.to = '2026-12-31'
    await store.sync()
    expect(queries).toHaveLength(4)
    for (const query of queries) {
      expect(JSON.parse(query).dateRange.to).toBe('2026-04-10T23:59:59.999Z')
    }
  })
})

describe('invoices page: unaccept, ignore and move need a loaded DB', () => {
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

describe('invoices page: status columns', () => {
  it.each([
    ['pending', ['category', 'accept', 'ignore']],
    ['added', ['category', 'accept']],
    ['ignored', ['ignore']],
    ['all', ['allCategory', 'action']],
  ] as const)('the "%s" view shows the columns %j', (filter, columns) => {
    const store = new InvoicesStore()
    store.statusFilter = filter
    expect(store.columns).toEqual(columns)
  })
})

describe('invoices page: category cell and action in the all view', () => {
  const invoice = {
    ksefNumber: 'A',
    issueDate: '2026-03-14',
    grossAmount: 123,
    vatAmount: 23,
    currency: 'PLN',
    seller: { nip: '1111111111', name: 'Seller' },
    buyer: { identifier: { type: 'Nip', value: '2222222222' }, name: 'Buyer' },
  } as InvoiceMetadata

  async function allViewRow(state: Partial<InvoiceDbEntry>): Promise<InvoiceRow> {
    const entry = { metadata: invoice, monthKey: '03.2026', accepted: false, ignored: false, category: null, ...state }
    drive.seed(YEAR_2026, JSON.stringify({ A: entry }))
    await invoicesDb.load()
    const store = new InvoicesStore()
    store.statusFilter = 'all'
    return store.rows[0]
  }

  it('a pending row has no category cell and no action', async () => {
    const row = await allViewRow({})
    expect(row.allCell).toBeNull()
    expect(row.allAction).toBeNull()
  })

  it('an added row shows its category with its filing month and the remove action', async () => {
    const row = await allViewRow({ accepted: true, category: '_Koszty' })
    expect(row.allCell).toEqual({ text: '_Koszty', month: '03.2026', ignored: false })
    expect(row.allAction).toBe('remove')
  })

  it('an ignored row shows the Ignored label without a month and the restore action', async () => {
    const row = await allViewRow({ ignored: true })
    expect(row.allCell).toEqual({ text: i18n.t('status.ignored'), month: null, ignored: true })
    expect(row.allAction).toBe('restore')
  })
})

describe('invoices page: status column headers', () => {
  it.each([
    ['pending', 'invoices.acceptColumn.default', 'invoices.ignoreColumn.default'],
    ['added', 'invoices.acceptColumn.added', 'invoices.ignoreColumn.default'],
    ['ignored', 'invoices.acceptColumn.default', 'invoices.ignoreColumn.ignored'],
  ] as const)('the "%s" view labels the accept column %s and the ignore column %s', (filter, accept, ignore) => {
    const store = new InvoicesStore()
    store.statusFilter = filter
    expect(store.acceptColumnLabel).toBe(i18n.t(accept))
    expect(store.ignoreColumnLabel).toBe(i18n.t(ignore))
  })

  it('the all view labels its single action column Action', () => {
    const store = new InvoicesStore()
    store.statusFilter = 'all'
    expect(store.actionColumnLabel).toBe('Action')
  })
})
