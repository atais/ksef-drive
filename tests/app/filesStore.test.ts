import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DriveFile } from '../../src/gdrive/driveApi'
import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { driveError500, englishStorage } from '../support/helpers'
import type { InvoiceDbEntry } from '../../src/app/invoicesDb'

const TOKEN = 'test-token'
const YEAR_2026 = 'ksef-drive/.config/invoices_db_2026.json'
const PDF = 'ksef-drive/2026/03.2026/_Koszty/A.pdf'

let drive: FakeDrive
// Fresh module instances per test: the stores are singletons.
let invoicesDb: typeof import('../../src/app/invoicesDbStore.svelte').invoicesDb
let session: typeof import('../../src/app/session.svelte').session
let filesStore: typeof import('../../src/app/filesStore.svelte').filesStore

beforeEach(async () => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.resetModules()
  ;({ invoicesDb } = await import('../../src/app/invoicesDbStore.svelte'))
  ;({ session } = await import('../../src/app/session.svelte'))
  ;({ filesStore } = await import('../../src/app/filesStore.svelte'))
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

describe('files page: removing a file needs the invoice DB first (P1, F11)', () => {
  // Before the fix: the PDF was deleted from Drive, then the filed entry's unfile hit the failed reload.
  // The PDF was gone and the entry still read as accepted.
  it('removing a filed PDF while the DB reload fails keeps the PDF and shows the error', async () => {
    const pdfId = drive.seed(PDF, 'pdf')
    const entry = {
      metadata: { ksefNumber: 'A' } as InvoiceMetadata,
      accepted: true,
      ignored: false,
      monthKey: '03.2026',
      category: '_Koszty',
    } as InvoiceDbEntry
    drive.seed(YEAR_2026, JSON.stringify({ A: entry }))
    await invoicesDb.load()
    const yearId = drive.entriesAt(YEAR_2026)[0].id
    const real = drive.fetch
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const get = (init?.method ?? 'GET').toUpperCase() === 'GET'
      if (get && url.includes(yearId)) {
        return Promise.resolve(driveError500())
      }
      return real(input, init)
    })
    await expect(invoicesDb.load()).rejects.toThrow()
    expect(invoicesDb.loaded).toBe(false)

    await filesStore.remove({ id: pdfId, name: 'A.pdf' } as DriveFile)

    expect(drive.paths()).toContain(PDF)
    expect(filesStore.error).toMatch(/500/)
  })
})
