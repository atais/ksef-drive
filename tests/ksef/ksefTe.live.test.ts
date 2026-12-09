import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { KsefAccessTokenResponse, KsefCredentials } from '../../src/ksef/ksefAuth'
import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'
import { isValidNip } from '../../src/ksef/nip'
import { TNIP_PATTERN, randomNip, sealCredentials } from '../support/ksefSeal'

const TE_API_BASE = 'https://api-test.ksef.mf.gov.pl/v2'
const DAY_MS = 86_400_000

function syncShapedRange(now = new Date()) {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  return {
    dateType: 'Invoicing' as const,
    from: new Date(`${day(now.getTime() - 30 * DAY_MS)}T00:00:00.000Z`).toISOString(),
    to: `${day(now.getTime())}T23:59:59.999Z`,
  }
}

describe('KSeF test environment', () => {
  let ksefAuth: typeof import('../../src/ksef/ksefAuth')
  let invoiceApi: typeof import('../../src/ksef/invoiceApi')
  let credentials: KsefCredentials
  let tokens: KsefAccessTokenResponse

  beforeAll(async () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('VITE_KSEF_API_BASE', TE_API_BASE)
    // Engine is set by setupKsefLive.ts; it survives resetModules only because xadesjs is externalized.
    vi.resetModules()
    ksefAuth = await import('../../src/ksef/ksefAuth')
    invoiceApi = await import('../../src/ksef/invoiceApi')

    credentials = sealCredentials(randomNip())
    tokens = await ksefAuth.authenticateWithKsef(credentials)
  }, 120_000)

  afterAll(() => {
    vi.unstubAllEnvs()
  })

  it('authenticates a fresh NIP with a self-signed seal and gets tokens', () => {
    expect(isValidNip(credentials.nip)).toBe(true)
    expect(credentials.nip).toMatch(TNIP_PATTERN)
    expect(tokens.accessToken.token.length).toBeGreaterThan(0)
    expect(tokens.refreshToken.token.length).toBeGreaterThan(0)
    expect(Date.parse(tokens.accessToken.validUntil)).toBeGreaterThan(Date.now())
    expect(Date.parse(tokens.refreshToken.validUntil)).toBeGreaterThan(Date.now())
  })

  it('queries invoice metadata over a sync-shaped range (to in the future)', async () => {
    const invoices: InvoiceMetadata[] = await invoiceApi.queryAllInvoicesMetadata(
      tokens.accessToken.token,
      syncShapedRange(),
    )
    expect(Array.isArray(invoices)).toBe(true)
    // A fresh NIP has no invoices: this proves the request is accepted, not the row shape.
    for (const invoice of invoices) {
      expect(typeof invoice.ksefNumber).toBe('string')
    }
  }, 120_000)

  it('rejects a context NIP that the seal does not hold', async () => {
    const other = { ...credentials, nip: randomNip() }
    // A resolved token response becomes the constant 'resolved', so no token can reach vitest's "resolved <value> instead of rejecting" message.
    const outcome = await ksefAuth.authenticateWithKsef(other).then(() => 'resolved', (e: unknown) => e)
    expect(outcome).toBeInstanceOf(Error)
    expect((outcome as Error).message).toBe(
      'KSEF auth failed: Uwierzytelnianie zakończone niepowodzeniem - Brak przypisanych uprawnień.',
    )
  }, 120_000)
})
