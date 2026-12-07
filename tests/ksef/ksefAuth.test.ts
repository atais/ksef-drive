import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The XAdES signer is mocked: these tests cover the KSeF auth protocol, not the crypto.
// Signing is faked to append a marker so the body sent to KSeF is checkable.
vi.mock('../../src/ksef/xadesSigning', () => ({
  signXmlWithCertificate: vi.fn(async (xml: string) => `${xml}<signed/>`),
}))

const BASE = 'https://ksef.example.test/v2'
const CREDENTIALS = {
  method: 'certificate' as const,
  nip: '1234567890',
  certPem: 'CERT',
  keyPem: 'KEY',
  keyPassword: 'pw',
}
const TOKEN = { token: 'tok', validUntil: '2030-01-01T00:00:00Z' }

type Reply = { status?: number; body: unknown }

let fetchMock: ReturnType<typeof vi.fn>
let authenticateWithKsef: typeof import('../../src/ksef/ksefAuth').authenticateWithKsef
let signer: typeof import('../../src/ksef/xadesSigning')

// Answers each fetch in order with the next reply.
function replies(...list: Reply[]) {
  fetchMock.mockImplementation(async () => {
    const next = list.shift()
    if (!next) throw new Error('unexpected extra fetch')
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 })
  })
}

beforeEach(async () => {
  vi.stubEnv('DEV', false)
  vi.stubEnv('VITE_KSEF_API_BASE', BASE)
  vi.resetModules()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  ;({ authenticateWithKsef } = await import('../../src/ksef/ksefAuth'))
  signer = await import('../../src/ksef/xadesSigning')
  vi.mocked(signer.signXmlWithCertificate).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const challenge: Reply = { body: { challenge: 'chal-1', timestamp: '', timestampMs: 0 } }
const init: Reply = { body: { referenceNumber: 'ref-1', authenticationToken: TOKEN } }
const success: Reply = { body: { status: { code: 200, description: 'OK' } } }
const redeemed: Reply = { body: { accessToken: TOKEN, refreshToken: TOKEN } }

describe('authenticateWithKsef', () => {
  it('runs challenge, signed init, status poll, then redeem in order', async () => {
    replies(challenge, init, success, redeemed)

    const result = await authenticateWithKsef(CREDENTIALS)

    expect(result).toEqual({ accessToken: TOKEN, refreshToken: TOKEN })
    // fetch without a method is a GET.
    const calls = fetchMock.mock.calls.map(([url, req]) => `${req?.method ?? 'GET'} ${url}`)
    expect(calls).toEqual([
      `POST ${BASE}/auth/challenge`,
      `POST ${BASE}/auth/xades-signature`,
      `GET ${BASE}/auth/ref-1`,
      `POST ${BASE}/auth/token/redeem`,
    ])
  })

  it('signs an AuthTokenRequest carrying the challenge, NIP and certificateSubject', async () => {
    replies(challenge, init, success, redeemed)

    await authenticateWithKsef(CREDENTIALS)

    const [xml, credentials] = vi.mocked(signer.signXmlWithCertificate).mock.calls[0]
    expect(xml).toContain('<Challenge>chal-1</Challenge>')
    expect(xml).toContain('<Nip>1234567890</Nip>')
    expect(xml).toContain('<SubjectIdentifierType>certificateSubject</SubjectIdentifierType>')
    expect(xml).toContain('xmlns="http://ksef.mf.gov.pl/auth/token/2.0"')
    expect(credentials).toEqual(CREDENTIALS)
  })

  it('posts the signed XML as application/xml', async () => {
    replies(challenge, init, success, redeemed)

    await authenticateWithKsef(CREDENTIALS)

    const [, initRequest] = fetchMock.mock.calls[1]
    expect(initRequest.headers).toEqual({ 'Content-Type': 'application/xml' })
    expect(initRequest.body).toMatch(/<signed\/>$/)
  })

  it('authorises the status poll and the redeem with the operation token', async () => {
    replies(challenge, init, success, redeemed)

    await authenticateWithKsef(CREDENTIALS)

    expect(fetchMock.mock.calls[2][1].headers).toEqual({ Authorization: 'Bearer tok' })
    expect(fetchMock.mock.calls[3][1].headers).toEqual({ Authorization: 'Bearer tok' })
  })

  it('keeps polling while the status is 100 (in progress)', async () => {
    vi.useFakeTimers()
    replies(
      challenge,
      init,
      { body: { status: { code: 100, description: 'in progress' } } },
      { body: { status: { code: 100, description: 'in progress' } } },
      success,
      redeemed
    )

    const pending = authenticateWithKsef(CREDENTIALS)
    await vi.runAllTimersAsync()
    await expect(pending).resolves.toEqual({ accessToken: TOKEN, refreshToken: TOKEN })

    const statusPolls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/ref-1'))
    expect(statusPolls).toHaveLength(3)
  })

  it('fails with the status description and details joined by "; "', async () => {
    replies(challenge, init, {
      body: { status: { code: 415, description: 'Auth failed', details: ['No permissions', 'Check context'] } },
    })

    await expect(authenticateWithKsef(CREDENTIALS)).rejects.toThrow(
      'KSEF auth failed: Auth failed - No permissions; Check context'
    )
  })

  it('fails without a details suffix when the status has none', async () => {
    replies(challenge, init, { body: { status: { code: 450, description: 'Bad token' } } })

    await expect(authenticateWithKsef(CREDENTIALS)).rejects.toThrow(/^KSEF auth failed: Bad token$/)
  })

  it('times out when the status stays in progress', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/auth/challenge')) return new Response(JSON.stringify(challenge.body))
      if (url.endsWith('/auth/xades-signature')) return new Response(JSON.stringify(init.body))
      return new Response(JSON.stringify({ status: { code: 100, description: 'in progress' } }))
    })

    const pending = authenticateWithKsef(CREDENTIALS)
    const assertion = expect(pending).rejects.toThrow('KSEF authentication timed out')
    await vi.runAllTimersAsync()
    await assertion
  })
})

describe('authenticateWithKsef failure status', () => {
  // Before the fix: a plain Error without the status code, so callers matched on the message text.
  it('carries the KSeF status code of the failed auth operation', async () => {
    replies(challenge, init, { body: { status: { code: 460, description: 'Certyfikat odwołany' } } })

    const error = await authenticateWithKsef(CREDENTIALS).catch((e: unknown) => e)

    expect(error).toMatchObject({ code: 460, message: 'KSEF auth failed: Certyfikat odwołany' })
  })
})
