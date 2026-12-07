import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InvoiceMetadata, InvoiceQueryDateRange } from '../../src/ksef/invoiceApi'

const BASE = 'https://ksef.example.test/v2'
const ALL_SUBJECTS = ['Subject1', 'Subject2', 'Subject3', 'SubjectAuthorized']
const DATE_RANGE: InvoiceQueryDateRange = { dateType: 'Issue', from: '2026-01-01', to: '2026-03-31' }

type Page = { hasMore: boolean; isTruncated?: boolean; invoices: Partial<InvoiceMetadata>[] }

let fetchMock: ReturnType<typeof vi.fn>
let api: typeof import('../../src/ksef/invoiceApi')

const invoice = (ksefNumber: string): Partial<InvoiceMetadata> => ({ ksefNumber })

// Answers every metadata query with the page the test picks for (subjectType, pageOffset).
function metadataPages(pick: (subjectType: string, pageOffset: number) => Page) {
  fetchMock.mockImplementation(async (url: string, req: RequestInit) => {
    const pageOffset = Number(new URL(url).searchParams.get('pageOffset'))
    const { subjectType } = JSON.parse(String(req.body))
    const page = pick(subjectType, pageOffset)
    return new Response(JSON.stringify({ isTruncated: false, permanentStorageHwmDate: null, ...page }), {
      status: 200,
    })
  })
}

const empty: Page = { hasMore: false, invoices: [] }

beforeEach(async () => {
  vi.stubEnv('DEV', false)
  vi.stubEnv('VITE_KSEF_API_BASE', BASE)
  vi.resetModules()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  api = await import('../../src/ksef/invoiceApi')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('queryAllInvoicesMetadata', () => {
  it('queries every subject role with the date range, page 0 and page size 250', async () => {
    metadataPages(() => empty)

    await api.queryAllInvoicesMetadata('sess', DATE_RANGE)

    expect(fetchMock).toHaveBeenCalledTimes(4)
    const subjects: string[] = []
    for (const [url, req] of fetchMock.mock.calls as [string, RequestInit][]) {
      const parsed = new URL(url)
      expect(parsed.pathname).toBe('/v2/invoices/query/metadata')
      expect(parsed.searchParams.get('pageOffset')).toBe('0')
      expect(parsed.searchParams.get('pageSize')).toBe('250')
      expect(req.method).toBe('POST')
      expect(req.headers).toEqual({ Authorization: 'Bearer sess', 'Content-Type': 'application/json' })
      const body = JSON.parse(String(req.body))
      expect(Object.keys(body).sort()).toEqual(['dateRange', 'subjectType'])
      expect(body.dateRange).toEqual(DATE_RANGE)
      subjects.push(body.subjectType)
    }
    expect(subjects.sort()).toEqual([...ALL_SUBJECTS].sort())
  })

  it('merges an invoice seen under several roles into one entry by ksefNumber', async () => {
    metadataPages((subjectType) => {
      if (subjectType === 'Subject1') return { hasMore: false, invoices: [invoice('A'), invoice('B')] }
      if (subjectType === 'SubjectAuthorized') return { hasMore: false, invoices: [invoice('A')] }
      return empty
    })

    const result = await api.queryAllInvoicesMetadata('sess', DATE_RANGE)

    expect(result.map((inv) => inv.ksefNumber).sort()).toEqual(['A', 'B'])
  })

  it('returns one page and asks for no second page when hasMore is false', async () => {
    metadataPages((subjectType) => (subjectType === 'Subject2' ? { hasMore: false, invoices: [invoice('C')] } : empty))

    const result = await api.queryAllInvoicesMetadata('sess', DATE_RANGE)

    expect(result.map((inv) => inv.ksefNumber)).toEqual(['C'])
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  // KSeF stops answering at 10 000 records per filter set (open-api.json:6191); the
  // rest of the range is then missing, so the sync must fail instead of looking complete.
  // Only offset 0 is truncated and hasMore, so a missing throw ends the test instead of looping.
  it('throws when KSeF truncates the result at its record limit', async () => {
    metadataPages((subjectType, pageOffset) =>
      subjectType === 'Subject1' && pageOffset === 0
        ? { hasMore: true, isTruncated: true, invoices: [invoice('A')] }
        : empty
    )

    await expect(api.queryAllInvoicesMetadata('sess', DATE_RANGE)).rejects.toThrow(
      'The date range hit the KSeF 10 000 record limit; narrow it and sync again.'
    )
  })

  it('stops paging on an empty page even when hasMore is still true', async () => {
    metadataPages((subjectType) => (subjectType === 'Subject1' ? { hasMore: true, invoices: [] } : empty))

    const result = await api.queryAllInvoicesMetadata('sess', DATE_RANGE)

    expect(result).toEqual([])
    const subject1Calls = fetchMock.mock.calls.filter(([, req]) => JSON.parse(String(req.body)).subjectType === 'Subject1')
    expect(subject1Calls).toHaveLength(1)
  })

  // KSeF's pageOffset is a page index (open-api.json: "Indeks pierwszej strony wynikow (0 = pierwsza strona)").
  it('follows hasMore with page-index offsets 0, 1, 2', async () => {
    // Subject1 has three pages; page index n is the nth page. Any other index is empty,
    // as the real API answers an offset past the last page.
    const pages: Record<number, Page> = {
      0: { hasMore: true, invoices: [invoice('P0')] },
      1: { hasMore: true, invoices: [invoice('P1')] },
      2: { hasMore: false, invoices: [invoice('P2')] },
    }
    metadataPages((subjectType, pageOffset) => (subjectType === 'Subject1' && pages[pageOffset] ? pages[pageOffset] : empty))

    const result = await api.queryAllInvoicesMetadata('sess', DATE_RANGE)

    const subject1Offsets = fetchMock.mock.calls
      .filter(([, req]) => JSON.parse(String(req.body)).subjectType === 'Subject1')
      .map(([url]) => new URL(url).searchParams.get('pageOffset'))
    expect(subject1Offsets).toEqual(['0', '1', '2'])
    expect(result.map((inv) => inv.ksefNumber).sort()).toEqual(['P0', 'P1', 'P2'])
  })
})

describe('downloadInvoiceXml', () => {
  it('fetches the XML with the session token from a URL-encoded KSeF number', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<Faktura/>', { status: 200 }))

    const xml = await api.downloadInvoiceXml('sess', 'A/B 1')

    expect(xml).toBe('<Faktura/>')
    const [url, req] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${BASE}/invoices/ksef/A%2FB%201`)
    expect(req.headers).toEqual({ Authorization: 'Bearer sess' })
  })
})
