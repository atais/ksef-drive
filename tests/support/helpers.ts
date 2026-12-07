import { vi } from 'vitest'
import type { InvoiceDbEntry } from '../../src/app/invoicesDb'
import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'
import type { FakeDrive } from './fakeDrive'

// i18n.svelte.ts and session.svelte.ts read localStorage when they load, and
// Node has none. Only the language key is read here; the rest is absent.
export const englishStorage = {
  getItem: (key: string) => (key === 'ksef-drive-lang' ? 'en' : null),
  setItem: () => {},
  removeItem: () => {},
}

export function memoryStorage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

export const driveError500 = () => new Response('{"error":{"code":500,"message":"injected"}}', { status: 500 })

export function entry(ksefNumber: string, monthKey: string, patch: Partial<InvoiceDbEntry> = {}): InvoiceDbEntry {
  const metadata = { ksefNumber } as InvoiceMetadata
  return { metadata, accepted: true, ignored: false, monthKey, category: '_Koszty', ...patch }
}

export function failNext(drive: FakeDrive, match: (method: string, url: URL) => boolean): void {
  const real = drive.fetch
  let armed = true
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (armed && match((init?.method ?? 'GET').toUpperCase(), url)) {
      armed = false
      return Promise.resolve(driveError500())
    }
    return real(input, init)
  })
}

// Promise.all rejects on the first failure while the other requests are still in flight. Let them finish.
export const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

export function fakeWebLocks() {
  const tails = new Map<string, Promise<unknown>>()
  const names: string[] = []
  return {
    names,
    request<T>(name: string, callback: () => Promise<T>): Promise<T> {
      names.push(name)
      const run = (tails.get(name) ?? Promise.resolve()).then(callback)
      tails.set(name, run.catch(() => undefined))
      return run
    },
  }
}
