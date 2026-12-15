import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// http.ts picks its base URL at import time (dev proxy vs VITE_KSEF_API_BASE),
// so each test stubs the env and re-imports the module.
const BASE = 'https://ksef.example.test/v2'

async function loadHttp(dev: boolean) {
  vi.stubEnv('DEV', dev)
  vi.stubEnv('VITE_KSEF_API_BASE', BASE)
  vi.resetModules()
  return import('../../src/ksef/http')
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('ksefFetch base URL', () => {
  it('uses the configured API base outside dev', async () => {
    const { ksefFetch } = await loadHttp(false)
    await ksefFetch('/auth/challenge', { method: 'POST' })
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/auth/challenge`)
  })

  it('uses the Vite proxy path in dev', async () => {
    const { ksefFetch } = await loadHttp(true)
    await ksefFetch('/auth/challenge', { method: 'POST' })
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ksef/auth/challenge')
  })
})

describe('setKsefApiBase', () => {
  const RELAY = 'https://relay.example.test'

  it('sends later requests to the given relay', async () => {
    const { ksefFetch, setKsefApiBase } = await loadHttp(false)
    setKsefApiBase(RELAY)
    await ksefFetch('/auth/challenge')
    expect(fetchMock.mock.calls[0][0]).toBe(`${RELAY}/auth/challenge`)
  })

  it('overrides the dev proxy', async () => {
    const { ksefFetch, setKsefApiBase } = await loadHttp(true)
    setKsefApiBase(RELAY)
    await ksefFetch('/a')
    expect(fetchMock.mock.calls[0][0]).toBe(`${RELAY}/a`)
  })

  it.each([undefined, ''])('restores the default for %j', async (value) => {
    const { ksefFetch, setKsefApiBase } = await loadHttp(false)
    setKsefApiBase(RELAY)
    setKsefApiBase(value)
    await ksefFetch('/a')
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/a`)
  })
})

describe('ksefFetch', () => {
  it('sends the Bearer header only when a token is given', async () => {
    const { ksefFetch } = await loadHttp(false)

    await ksefFetch('/a')
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('Authorization')

    await ksefFetch('/a', { token: 'tok-1' })
    expect(fetchMock.mock.calls[1][1].headers).toEqual({ Authorization: 'Bearer tok-1' })
  })

  it('merges caller headers with the Bearer header', async () => {
    const { ksefFetch } = await loadHttp(false)
    await ksefFetch('/a', { token: 'tok-1', headers: { 'Content-Type': 'application/xml' } })
    expect(fetchMock.mock.calls[0][1].headers).toEqual({
      Authorization: 'Bearer tok-1',
      'Content-Type': 'application/xml',
    })
  })

  it('throws KSEF <status> - <body> on a failure', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"exception":"bad"}', { status: 415 }))
    const { ksefFetch } = await loadHttp(false)
    await expect(ksefFetch('/a')).rejects.toThrow('KSEF 415 - {"exception":"bad"}')
  })

  it('throws only the status when the failure body is empty', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }))
    const { ksefFetch } = await loadHttp(false)
    await expect(ksefFetch('/a')).rejects.toThrow(/^KSEF 500$/)
  })

  it('still reports the status when reading the failure body throws', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 503,
      text: () => Promise.reject(new Error('stream closed')),
    } as unknown as Response)
    const { ksefFetch } = await loadHttp(false)
    await expect(ksefFetch('/a')).rejects.toThrow(/^KSEF 503$/)
  })
})

describe('ksefFetchJson', () => {
  it('parses the JSON body of a successful response', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"challenge":"abc"}', { status: 200 }))
    const { ksefFetchJson } = await loadHttp(false)
    await expect(ksefFetchJson<{ challenge: string }>('/auth/challenge', { method: 'POST' })).resolves.toEqual({
      challenge: 'abc',
    })
  })
})

describe('ksefFetch errors', () => {
  it('carries the HTTP status and the body text, with no field parsed out of a KSeF JSON body', async () => {
    const body = '{"exception":{"exceptionDetailList":[{"exceptionCode":9105,"exceptionDescription":"x"}]}}'
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 400 }))
    const { ksefFetch } = await loadHttp(false)
    const error = await ksefFetch('/a').catch((caught: unknown) => caught)
    expect(error).toMatchObject({ status: 400, message: `KSEF 400 - ${body}` })
    expect(error).not.toHaveProperty('exceptionCode')
  })

  it('keeps the status and the body text when the body has no KSeF exception', async () => {
    fetchMock.mockResolvedValueOnce(new Response('gateway down', { status: 502 }))
    const { ksefFetch } = await loadHttp(false)
    await expect(ksefFetch('/a')).rejects.toMatchObject({ status: 502, message: 'KSEF 502 - gateway down' })
  })
})

describe('ksefFetch timeout', () => {
  afterEach(() => vi.restoreAllMocks())

  const hang = (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      signal?.addEventListener('abort', () => reject(signal.reason))
    })

  // AbortSignal.timeout is stood in for by a controller (fake timers do not drive it).
  it('gives up on a KSeF request that never answers, after 30 s, with a clear error', async () => {
    const timeout = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    fetchMock.mockImplementation(hang)
    const { ksefFetch } = await loadHttp(false)
    const failed = expect(ksefFetch('/a')).rejects.toThrow('KSEF request timed out after 30 s')
    timeout.abort(new DOMException('timed out', 'TimeoutError'))
    await failed
    expect(AbortSignal.timeout).toHaveBeenCalledWith(30_000)
  })
})
