// Live KSeF test-environment (TE) check: `npm run test:ksef` only, needs the network.
// Each run uses a fresh random NIP and a self-signed seal certificate generated in memory,
// so nothing is registered on the TE beforehand. No mocks: the real auth and query code runs.

import * as forge from 'node-forge'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { KsefAccessTokenResponse, KsefCredentials } from '../../src/ksef/ksefAuth'
import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'
import { isValidNip } from '../../src/ksef/nip'

const TE_API_BASE = 'https://api-test.ksef.mf.gov.pl/v2'
const NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7]
const DAY_MS = 86_400_000

// KSeF open-api.json TNIP pattern: first digit 1-9, digits 2-3 not both 0.
const TNIP_PATTERN = /^[1-9]((\d[1-9])|([1-9]\d))\d{7}$/

// Random NIP with a valid checksum (mod 11; a remainder of 10 has no NIP) that also matches
// TNIP_PATTERN. The app has no checksum helper (isValidNip only checks the shape), so this is the one copy.
function randomNip(): string {
  for (;;) {
    const digits = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10))
    const check = digits.reduce((sum, digit, i) => sum + digit * NIP_WEIGHTS[i], 0) % 11
    if (check === 10) continue
    const nip = [...digits, check].join('')
    if (TNIP_PATTERN.test(nip)) return nip
  }
}

// Self-signed RSA-2048 seal whose subject carries VATPL-<nip> (organizationIdentifier, OID 2.5.4.97).
// Key is PKCS#8 encrypted with a random password, as the app's PEM import expects.
function sealCredentials(nip: string): KsefCredentials {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 })
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = `01${forge.util.bytesToHex(forge.random.getBytesSync(8))}`
  cert.validity.notBefore = new Date(Date.now() - DAY_MS)
  cert.validity.notAfter = new Date(Date.now() + 365 * DAY_MS)
  const subject = [
    { name: 'commonName', value: 'KSeF test seal' },
    { name: 'organizationName', value: 'KSeF test' },
    { type: '2.5.4.97', value: `VATPL-${nip}` },
    { name: 'countryName', value: 'PL' },
  ]
  cert.setSubject(subject)
  cert.setIssuer(subject)
  cert.sign(keys.privateKey, forge.md.sha256.create())

  const keyPassword = forge.util.bytesToHex(forge.random.getBytesSync(12))
  const privateKeyInfo = forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(keys.privateKey))
  return {
    method: 'certificate',
    nip,
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.encryptedPrivateKeyToPem(forge.pki.encryptPrivateKeyInfo(privateKeyInfo, keyPassword, { algorithm: 'aes256' })),
    keyPassword,
  }
}

// Sync-shaped range (as invoicesStore.sync sends it): from = start of the day 30 days ago,
// to = end of today in UTC, which is still in the future for most of the day.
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
    // A fresh NIP has no invoices, so this loop normally never runs: the test proves the
    // request is accepted (to in the future), not the row shape.
    for (const invoice of invoices) {
      expect(typeof invoice.ksefNumber).toBe('string')
    }
  }, 120_000)

  it('rejects a context NIP that the seal does not hold', async () => {
    const other = { ...credentials, nip: randomNip() }
    // Catch the outcome here: a resolved token response becomes the constant 'resolved',
    // so no token can reach vitest's "resolved <value> instead of rejecting" message.
    // Message is TE's status 415 description and detail, as seen in a real run.
    const outcome = await ksefAuth.authenticateWithKsef(other).then(() => 'resolved', (e: unknown) => e)
    expect(outcome).toBeInstanceOf(Error)
    expect((outcome as Error).message).toBe(
      'KSEF auth failed: Uwierzytelnianie zakończone niepowodzeniem - Brak przypisanych uprawnień.',
    )
  }, 120_000)
})
