import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDrive, type FakeDrive } from '../test/fakeDrive'
import type { FilingTarget } from './invoiceFiling'

// Mocked with a factory so the vendored PDF converter (ksef/invoicePdf.ts, 3 MB) never loads.
vi.mock('../ksef/invoicePdf', () => ({ renderInvoicePdf: vi.fn() }))

type Filing = typeof import('./invoiceFiling')
type DriveApi = typeof import('../gdrive/driveApi')
type Pdf = typeof import('../ksef/invoicePdf')

const TOKEN = 'test-token'
const SESSION = 'sess'
const KSEF = 'https://ksef.example.test/v2'
const ROOT = 'ksef-drive'
const MONTH = '03.2026'
const NEXT_MONTH = '04.2026'
const KOSZTY = '_Koszty'
const SPRZEDAZ = '_Sprzedaż'
const XML = '<Faktura>K1</Faktura>'

const sorted = (paths: string[]) => [...paths].sort()
const categoryPath = (month: string, category: string) => `${ROOT}/2026/${month}/${category}`
const KOS = categoryPath(MONTH, KOSZTY)
const SPR = categoryPath(MONTH, SPRZEDAZ)
const NEXT_KOS = categoryPath(NEXT_MONTH, KOSZTY)

// Folders that exist once anything is filed under the 2026 / 03.2026 layout.
const ancestors = [`${ROOT}/`, `${ROOT}/2026/`, `${ROOT}/2026/${MONTH}/`]

let drive: FakeDrive
let root: string
let filing: Filing
let api: DriveApi
let pdf: Pdf
let xmlByNumber: Map<string, string>
let ksefRequests: Array<{ method: string; url: string; authorization: string | null }>
// The next Drive request this is true for answers 500 once, before it reaches the fake.
let failNext: ((method: string, url: URL, body: string) => boolean) | null = null

async function bodyText(body: RequestInit['body']): Promise<string> {
  if (typeof body === 'string') return body
  if (body instanceof Blob) return body.text()
  return ''
}

// Drive calls go to the fake; KSeF calls answer from xmlByNumber (404 when absent, 401 without the session token).
async function route(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  const method = (init?.method ?? 'GET').toUpperCase()
  if (!url.href.startsWith(`${KSEF}/`)) {
    if (failNext && failNext(method, url, await bodyText(init?.body))) {
      failNext = null
      return new Response('{"error":"injected"}', { status: 500 })
    }
    return drive.fetch(input, init)
  }
  const authorization = new Headers(init?.headers).get('Authorization')
  ksefRequests.push({ method, url: url.href, authorization })
  if (authorization !== `Bearer ${SESSION}`) return new Response('{"exception":"no session"}', { status: 401 })
  const number = decodeURIComponent(url.pathname.replace(/^\/v2\/invoices\/ksef\//, ''))
  const xml = xmlByNumber.get(number)
  return xml === undefined
    ? new Response('{"exception":"no such invoice"}', { status: 404 })
    : new Response(xml, { status: 200 })
}

beforeEach(async () => {
  vi.stubEnv('DEV', false)
  vi.stubEnv('VITE_KSEF_API_BASE', KSEF)
  vi.resetModules()
  drive = createFakeDrive(TOKEN)
  root = drive.seed(ROOT)
  xmlByNumber = new Map([['K1', XML]])
  ksefRequests = []
  failNext = null
  vi.stubGlobal('fetch', route)
  // Dynamic imports after resetModules, so the modules and the mock share one instance.
  filing = await import('./invoiceFiling')
  api = await import('../gdrive/driveApi')
  pdf = await import('../ksef/invoicePdf')
  vi.mocked(pdf.renderInvoicePdf).mockImplementation(
    async (xml, ksefNumber) => new Blob([`PDF ${ksefNumber} ${xml}`], { type: 'application/pdf' })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  expect(drive.unsupported).toEqual([])
})

const target = (monthKey: string, category: string): FilingTarget => ({ rootFolderId: root, monthKey, category })

// Live file paths under one folder (not the folders themselves).
const filesIn = (folderPath: string) => drive.paths().filter(p => !p.endsWith('/') && p.startsWith(`${folderPath}/`))

// The same invoice filed under both categories, as a second accept leaves it when the first accept's
// invoicesDb.save failed (invoicesStore.svelte.ts:200-206): the pending entry has no record of the first copy.
async function filedInKosztyAndSprzedaz(): Promise<void> {
  await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))
  await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, SPRZEDAZ))
}

describe('fileInvoice', () => {
  it('files the XML and the PDF into the year, month and category folder of the target', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`, `${KOS}/.K1.xml`, `${KOS}/K1.pdf`]))
    expect(drive.textAt(`${KOS}/.K1.xml`)).toBe(XML)
    expect(drive.entriesAt(`${KOS}/.K1.xml`)[0].mimeType).toBe('application/xml')
    expect(drive.textAt(`${KOS}/K1.pdf`)).toBe(`PDF K1 ${XML}`)
    expect(drive.entriesAt(`${KOS}/K1.pdf`)[0].mimeType).toBe('application/pdf')
    expect(ksefRequests).toEqual([{ method: 'GET', url: `${KSEF}/invoices/ksef/K1`, authorization: `Bearer ${SESSION}` }])
    expect(pdf.renderInvoicePdf).toHaveBeenCalledWith(XML, 'K1')
  })

  it('a render failure files nothing: no XML and no PDF (the category folder is created before the render)', async () => {
    vi.mocked(pdf.renderInvoicePdf).mockRejectedValueOnce(new Error('render failed'))

    await expect(filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))).rejects.toThrow('render failed')

    expect(filesIn(KOS)).toEqual([])
    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`]))
  })

  it('a retry after a render failure files both files', async () => {
    vi.mocked(pdf.renderInvoicePdf).mockRejectedValueOnce(new Error('render failed'))
    await expect(filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))).rejects.toThrow('render failed')

    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))

    expect(filesIn(KOS)).toEqual([`${KOS}/.K1.xml`, `${KOS}/K1.pdf`])
  })

  // The PDF upload is the second Drive write of a filing: the XML is already in the folder when it fails.
  it('a PDF upload failure leaves the XML filed with no PDF, and a retry files both', async () => {
    failNext = (method, url, body) =>
      method === 'POST' && url.pathname.startsWith('/upload/drive/v3/files') && body.includes('"name":"K1.pdf"')

    await expect(filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))).rejects.toThrow('Drive API error: 500')

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`, `${KOS}/.K1.xml`]))
    expect(drive.textAt(`${KOS}/.K1.xml`)).toBe(XML)

    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`, `${KOS}/.K1.xml`, `${KOS}/K1.pdf`]))
    expect(drive.textAt(`${KOS}/K1.pdf`)).toBe(`PDF K1 ${XML}`)
  })

  it('filing the same invoice again replaces both files and keeps one copy of each', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))
    const v2 = '<Faktura>K1 v2</Faktura>'
    xmlByNumber.set('K1', v2)

    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))

    expect(drive.entriesAt(`${KOS}/.K1.xml`)).toHaveLength(1)
    expect(drive.textAt(`${KOS}/.K1.xml`)).toBe(v2)
    expect(drive.entriesAt(`${KOS}/K1.pdf`)).toHaveLength(1)
    expect(drive.textAt(`${KOS}/K1.pdf`)).toBe(`PDF K1 ${v2}`)
  })

  it('a KSeF download failure files nothing', async () => {
    xmlByNumber.delete('K1')

    await expect(filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))).rejects.toThrow('KSEF 404')

    expect(filesIn(KOS)).toEqual([])
    expect(pdf.renderInvoicePdf).not.toHaveBeenCalled()
  })
})

describe('unfileInvoice', () => {
  it('removes the XML and the PDF and keeps the category folder', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))

    await filing.unfileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY))

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`]))
  })

  it('a missing PDF does not stop the XML from being removed', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))
    await api.deleteFileByName(TOKEN, drive.entriesAt(KOS)[0].id, 'K1.pdf')

    await filing.unfileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY))

    expect(filesIn(KOS)).toEqual([])
  })

  it('a missing XML does not stop the PDF from being removed', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))
    await api.deleteFileByName(TOKEN, drive.entriesAt(KOS)[0].id, '.K1.xml')

    await filing.unfileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY))

    expect(filesIn(KOS)).toEqual([])
  })

  it('a failed PDF delete after the XML is removed leaves the PDF, and a retry removes it', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))
    const pdfId = drive.entriesAt(`${KOS}/K1.pdf`)[0].id
    failNext = (method, url) => method === 'PATCH' && url.pathname === `/drive/v3/files/${pdfId}` && url.search === ''

    await expect(filing.unfileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY))).rejects.toThrow('Drive API error: 500')

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`, `${KOS}/K1.pdf`]))

    await filing.unfileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY))

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`]))
  })

  it('unfiling an invoice that was never filed removes nothing else', async () => {
    xmlByNumber.set('K2', '<Faktura>K2</Faktura>')
    await filing.fileInvoice(TOKEN, SESSION, 'K2', target(MONTH, KOSZTY))

    await filing.unfileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY))

    expect(filesIn(KOS)).toEqual([`${KOS}/.K2.xml`, `${KOS}/K2.pdf`])
  })

  // Side effect, pinned: resolveFilingFolder (invoiceFiling.ts:52) runs ensureCategoryFolder (archive.ts:80), which creates the folders.
  it('unfiling into a month with no folder creates the folders and no files', async () => {
    await filing.unfileInvoice(TOKEN, 'K1', target('05.2026', KOSZTY))

    expect(drive.paths()).toEqual([`${ROOT}/`, `${ROOT}/2026/`, `${ROOT}/2026/05.2026/`, `${ROOT}/2026/05.2026/${KOSZTY}/`])
  })
})

describe('refileInvoice', () => {
  it('across months: moves both files and leaves the old category folder empty', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))

    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY), target(NEXT_MONTH, KOSZTY))

    expect(filesIn(KOS)).toEqual([])
    expect(drive.paths()).toEqual(
      sorted([...ancestors, `${KOS}/`, `${ROOT}/2026/${NEXT_MONTH}/`, `${NEXT_KOS}/`, `${NEXT_KOS}/.K1.xml`, `${NEXT_KOS}/K1.pdf`])
    )
    expect(drive.textAt(`${NEXT_KOS}/.K1.xml`)).toBe(XML)
  })

  it('across categories in one month: moves both files to the other category folder', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))

    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY), target(MONTH, SPRZEDAZ))

    expect(filesIn(KOS)).toEqual([])
    expect(filesIn(SPR)).toEqual([`${SPR}/.K1.xml`, `${SPR}/K1.pdf`])
  })

  it('to the same month and category: nothing moves', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))
    const before = drive.paths()
    const requestsBefore = drive.requests.length

    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY), target(MONTH, KOSZTY))

    expect(drive.paths()).toEqual(before)
    expect(drive.requests.slice(requestsBefore).filter(r => r.startsWith('PATCH'))).toEqual([])
  })

  it('an invoice whose PDF is missing: the XML moves and nothing fails', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, KOSZTY))
    await api.deleteFileByName(TOKEN, drive.entriesAt(KOS)[0].id, 'K1.pdf')

    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY), target(NEXT_MONTH, KOSZTY))

    expect(filesIn(KOS)).toEqual([])
    expect(filesIn(NEXT_KOS)).toEqual([`${NEXT_KOS}/.K1.xml`])
  })

  it('an invoice that was never filed: nothing moves, and both category folders are created', async () => {
    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY), target(NEXT_MONTH, KOSZTY))

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`, `${ROOT}/2026/${NEXT_MONTH}/`, `${NEXT_KOS}/`]))
  })

  it('a PDF move failure after the XML moved leaves the pair split; a retry moves only the PDF', async () => {
    await filing.fileInvoice(TOKEN, SESSION, 'K1', target(MONTH, SPRZEDAZ))
    const pdfId = drive.entriesAt(`${SPR}/K1.pdf`)[0].id
    failNext = (method, url) => method === 'PATCH' && url.pathname === `/drive/v3/files/${pdfId}` && url.searchParams.has('addParents')

    await expect(filing.refileInvoice(TOKEN, 'K1', target(MONTH, SPRZEDAZ), target(MONTH, KOSZTY))).rejects.toThrow(
      'Drive API error: 500'
    )

    // Split: the XML is in the target folder, the PDF still in the source.
    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`, `${SPR}/`, `${KOS}/.K1.xml`, `${SPR}/K1.pdf`]))

    const requestsBefore = drive.requests.length
    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, SPRZEDAZ), target(MONTH, KOSZTY))

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`, `${SPR}/`, `${KOS}/.K1.xml`, `${KOS}/K1.pdf`]))
    // The retry's only move is the PDF: the XML is not moved again.
    const kosId = drive.entriesAt(KOS)[0].id
    const spId = drive.entriesAt(SPR)[0].id
    expect(drive.requests.slice(requestsBefore).filter(r => r.includes('addParents'))).toEqual([
      `PATCH /drive/v3/files/${pdfId}?addParents=${kosId}&removeParents=${spId}`,
    ])
  })

  // Setup for the item 5 bug 2 and S10 tests below: K1 filed into both categories, one XML and one PDF each.
  it('setup: K1 has one XML and one PDF in each of the two categories', async () => {
    await filedInKosztyAndSprzedaz()

    expect(drive.paths()).toEqual(
      sorted([...ancestors, `${KOS}/`, `${SPR}/`, `${KOS}/.K1.xml`, `${KOS}/K1.pdf`, `${SPR}/.K1.xml`, `${SPR}/K1.pdf`])
    )
  })

  // Pins item 5 bug 2 as it stands: moveFileByName (driveApi.ts:238-247) has no target lookup, so the refile adds a second copy of each file there.
  it('refile into a category that already holds the copies: current state has two copies of each file there (item 5 bug 2)', async () => {
    await filedInKosztyAndSprzedaz()

    await expect(filing.refileInvoice(TOKEN, 'K1', target(MONTH, SPRZEDAZ), target(MONTH, KOSZTY))).resolves.toBeUndefined()

    expect(drive.paths()).toEqual(
      sorted([...ancestors, `${KOS}/`, `${SPR}/`, `${KOS}/.K1.xml`, `${KOS}/.K1.xml`, `${KOS}/K1.pdf`, `${KOS}/K1.pdf`])
    )
  })

  // Expected behaviour, fails while item 5 bug 2 stands.
  it.fails('refile into a category that already holds the copies leaves one copy of each there, not two (item 5 bug 2)', async () => {
    await filedInKosztyAndSprzedaz()

    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, SPRZEDAZ), target(MONTH, KOSZTY))

    expect(drive.entriesAt(`${KOS}/.K1.xml`)).toHaveLength(1)
    expect(drive.entriesAt(`${KOS}/K1.pdf`)).toHaveLength(1)
  })

  // Pins S10 as it stands: deleteFileByName (driveApi.ts:231-234) trashes only findFile's first hit, so one copy of each file stays.
  it('unfile after that refile: current state leaves one XML and one PDF copy in the category (S10)', async () => {
    await filedInKosztyAndSprzedaz()
    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, SPRZEDAZ), target(MONTH, KOSZTY))

    await expect(filing.unfileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY))).resolves.toBeUndefined()

    expect(drive.paths()).toEqual(sorted([...ancestors, `${KOS}/`, `${SPR}/`, `${KOS}/.K1.xml`, `${KOS}/K1.pdf`]))
  })

  // Expected behaviour, fails while S10 stands.
  it.fails('unfile removes every XML and PDF copy from its folder, not just the first (S10)', async () => {
    await filedInKosztyAndSprzedaz()
    await filing.refileInvoice(TOKEN, 'K1', target(MONTH, SPRZEDAZ), target(MONTH, KOSZTY))

    await filing.unfileInvoice(TOKEN, 'K1', target(MONTH, KOSZTY))

    expect(drive.entriesAt(`${KOS}/.K1.xml`)).toHaveLength(0)
    expect(drive.entriesAt(`${KOS}/K1.pdf`)).toHaveLength(0)
  })
})
