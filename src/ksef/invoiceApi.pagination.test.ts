import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// KSeF's pageOffset is a page index (open-api.json: "Indeks pierwszej strony wyników (0 = pierwsza strona)").

const BASE = 'https://ksef.example.test/v2'
const DATE_RANGE = { dateType: 'Issue' as const, from: '2026-01-01', to: '2026-03-31' }

let fetchMock: ReturnType<typeof vi.fn>
let api: typeof import('./invoiceApi')

beforeEach(async () => {
  vi.stubEnv('DEV', false)
  vi.stubEnv('VITE_KSEF_API_BASE', BASE)
  vi.resetModules()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  api = await import('./invoiceApi')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('queryAllInvoicesMetadata pagination', () => {
  it('follows hasMore with page-index offsets 0, 1, 2', async () => {
    // Subject1 has three pages; page index n is the nth page. Any other index is empty,
    // as the real API answers an offset past the last page.
    const pages: Record<number, { hasMore: boolean; invoices: { ksefNumber: string }[] }> = {
      0: { hasMore: true, invoices: [{ ksefNumber: 'P0' }] },
      1: { hasMore: true, invoices: [{ ksefNumber: 'P1' }] },
      2: { hasMore: false, invoices: [{ ksefNumber: 'P2' }] },
    }
    fetchMock.mockImplementation(async (url: string, req: RequestInit) => {
      const { subjectType } = JSON.parse(String(req.body))
      const pageOffset = Number(new URL(url).searchParams.get('pageOffset'))
      const page = subjectType === 'Subject1' && pages[pageOffset] ? pages[pageOffset] : { hasMore: false, invoices: [] }
      return new Response(JSON.stringify({ isTruncated: false, permanentStorageHwmDate: null, ...page }), {
        status: 200,
      })
    })

    const result = await api.queryAllInvoicesMetadata('sess', DATE_RANGE)

    const subject1Offsets = fetchMock.mock.calls
      .filter(([, req]) => JSON.parse(String(req.body)).subjectType === 'Subject1')
      .map(([url]) => new URL(url).searchParams.get('pageOffset'))
    expect(subject1Offsets).toEqual(['0', '1', '2'])
    expect(result.map((inv) => inv.ksefNumber).sort()).toEqual(['P0', 'P1', 'P2'])
  })
})
