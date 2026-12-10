import type { Page } from 'playwright-core'
import { createFakeDrive, type FakeDrive } from '../../tests/support/fakeDrive.ts'
import { sealCredentials } from '../../tests/support/ksefSeal.ts'
import { MOCK_INVOICES, OWNER, buildInvoiceXml } from './mockData.ts'

const ACCESS_TOKEN = 'mock-token'
const SESSION_KEY = 'gdrive_session'
const ARCHIVE = 'KSEFdrive'
const AUTH_REFERENCE = 'mock-auth-reference'
const OPERATION_TOKEN = 'mock-operation-token'
const SESSION_TOKEN = 'mock-ksef-session-token'
const VALID_UNTIL = '2030-01-01T00:00:00Z'
const CATEGORIES = [
  { key: '_Sprzedaż', kind: 'sold' },
  { key: '_Koszty', kind: 'bought' },
  { key: '_Koszty_ipbox', kind: 'bought' },
  { key: '_Koszty_pozostale', kind: 'bought' },
  { key: 'Wyciągi', kind: 'other' },
]
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
}

export interface MockBackend {
  drive: FakeDrive
  ksefCalls: string[]
  misses: string[]
  assertNoMisses(): void
}

interface Reply {
  contentType: string
  body: string
}

const json = (value: unknown): Reply => ({ contentType: 'application/json', body: JSON.stringify(value) })

function answerKsef(method: string, path: string): Reply | null {
  if (method === 'POST' && path === '/auth/challenge') {
    return json({ challenge: 'mock-challenge', timestamp: '2026-12-10T12:00:00Z', timestampMs: 1796904000000 })
  }
  if (method === 'POST' && path === '/auth/xades-signature') {
    return json({ referenceNumber: AUTH_REFERENCE, authenticationToken: { token: OPERATION_TOKEN, validUntil: VALID_UNTIL } })
  }
  if (method === 'GET' && path === `/auth/${AUTH_REFERENCE}`) {
    return json({ status: { code: 200, description: 'OK' } })
  }
  if (method === 'POST' && path === '/auth/token/redeem') {
    return json({
      accessToken: { token: SESSION_TOKEN, validUntil: VALID_UNTIL },
      refreshToken: { token: 'mock-refresh-token', validUntil: VALID_UNTIL },
    })
  }
  if (method === 'POST' && path === '/invoices/query/metadata') {
    return json({ hasMore: false, isTruncated: false, permanentStorageHwmDate: null, invoices: MOCK_INVOICES })
  }
  const xml = /^\/invoices\/ksef\/(.+)$/.exec(path)
  if (method === 'GET' && xml) {
    const row = MOCK_INVOICES.find((invoice) => invoice.ksefNumber === decodeURIComponent(xml[1]))
    if (row) return { contentType: 'application/xml', body: buildInvoiceXml(row) }
  }
  return null
}

function createDrive(): FakeDrive {
  const drive = createFakeDrive(ACCESS_TOKEN)
  drive.seed(`${ARCHIVE}/.config/ksef_credentials.json`, JSON.stringify(sealCredentials(OWNER.nip)))
  drive.seed(`${ARCHIVE}/.config/categories.json`, JSON.stringify(CATEGORIES))
  for (const month of ['09.2026', '10.2026', '11.2026', '12.2026']) drive.seed(`${ARCHIVE}/2026/${month}`)
  return drive
}

// Real Drive answers alt=media with the file's mimeType; the preview iframe shows a PDF only with that type.
async function mimeTypeOf(drive: FakeDrive, url: URL, init: RequestInit): Promise<string> {
  const metadata = new URL(url)
  metadata.search = '?fields=mimeType'
  const response = await drive.fetch(metadata.toString(), init)
  const { mimeType } = (await response.json()) as { mimeType: string }
  return mimeType
}

export async function installMocks(page: Page): Promise<MockBackend> {
  const drive = createDrive()
  const ksefCalls: string[] = []
  const misses: string[] = []

  await page.route('https://www.googleapis.com/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    if (url.pathname === '/oauth2/v2/userinfo') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ id: 'mock-user-id', email: OWNER.email, name: OWNER.name }),
      })
    }
    const contentType = request.headers()['content-type'] ?? ''
    const rawBody = request.postDataBuffer()
    // fakeDrive reads headers from the init argument and JSON bodies as strings only.
    const init: RequestInit = {
      method: request.method(),
      headers: request.headers(),
      body: contentType.includes('application/json') ? (request.postData() ?? undefined) : rawBody ? new Blob([new Uint8Array(rawBody)]) : undefined,
    }
    try {
      const response = await drive.fetch(request.url(), init)
      const headers: Record<string, string> = Object.fromEntries(response.headers)
      delete headers['content-length']
      if (url.searchParams.get('alt') === 'media') headers['content-type'] = await mimeTypeOf(drive, url, init)
      return route.fulfill({
        status: response.status,
        headers: { ...headers, ...CORS },
        body: Buffer.from(await response.arrayBuffer()),
      })
    } catch (error) {
      misses.push(`${request.method()} ${request.url()}: ${String(error)}`)
      return route.abort('failed')
    }
  })

  await page.route('**/api/ksef/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/ksef', '')
    ksefCalls.push(`${request.method()} ${path}`)
    const reply = answerKsef(request.method(), path)
    if (!reply) {
      misses.push(`${request.method()} ${path}`)
      return route.abort('failed')
    }
    return route.fulfill({ status: 200, contentType: reply.contentType, body: reply.body })
  })

  return {
    drive,
    ksefCalls,
    misses,
    assertNoMisses() {
      if (misses.length > 0) throw new Error(`mock misses (${misses.length}):\n${misses.join('\n')}`)
    },
  }
}

export async function seedSession(page: Page): Promise<void> {
  const stored = JSON.stringify({ accessToken: ACCESS_TOKEN, user: { email: OWNER.email, name: OWNER.name } })
  await page.addInitScript(
    ([key, value]) => {
      // The Chrome PDF viewer frame has no storage; only the app frame is seeded.
      if (window.top === window) sessionStorage.setItem(key, value)
    },
    [SESSION_KEY, stored] as const
  )
}
