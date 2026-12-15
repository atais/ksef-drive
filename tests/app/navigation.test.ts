import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { englishStorage, memoryStorage } from '../support/helpers'

// The real session pulls in the signing libraries, which misbehave once `window` is stubbed.
vi.mock('../../src/app/session.svelte', () => ({ session: {} }))

let navigation: typeof import('../../src/app/navigation.svelte').navigation
let folderTree: typeof import('../../src/app/folderTree.svelte').folderTree
let fireHashChange: () => void
let location: { hash: string }
let replaceState: ReturnType<typeof vi.fn>

async function load(initialHash: string) {
  location = { hash: initialHash }
  replaceState = vi.fn((_state: unknown, _title: string, url: string) => void (location.hash = url))
  const listeners: (() => void)[] = []
  fireHashChange = () => listeners.forEach((listener) => listener())
  vi.stubGlobal('window', {
    location,
    history: { replaceState },
    addEventListener: (_type: string, listener: () => void) => void listeners.push(listener),
  })
  vi.resetModules()
  ;({ navigation } = await import('../../src/app/navigation.svelte'))
  ;({ folderTree } = await import('../../src/app/folderTree.svelte'))
  folderTree.years = [{ id: 'y26', name: '2026', months: [{ id: 'm11', name: '11.2026' }] }]
}

beforeEach(() => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.stubGlobal('sessionStorage', memoryStorage())
})

afterEach(() => vi.unstubAllGlobals())

describe('navigation and the address bar', () => {
  it('opens the view and month named in the URL', async () => {
    await load('#/drive/11.2026')
    expect(navigation.view).toBe('files')
    expect(navigation.selectedFolderId).toBe('m11')
  })

  it('keeps the default view when the URL is not a route', async () => {
    await load('#pl')
    expect(navigation.view).toBe('invoices')
    expect(navigation.selectedFolderId).toBeNull()
  })

  it('writes the view and month when navigating', async () => {
    await load('')
    navigation.go('settings')
    expect(location.hash).toBe('#/settings')
    navigation.selectMonth('11.2026')
    expect(location.hash).toBe('#/drive/11.2026')
    expect(navigation.selectedFolderId).toBe('m11')
    navigation.go('files')
    expect(location.hash).toBe('#/drive/11.2026')
  })

  it('follows back and forward through hashchange', async () => {
    await load('#/ksef')
    location.hash = '#/drive/11.2026'
    fireHashChange()
    expect(navigation.view).toBe('files')
    expect(navigation.selectedFolderId).toBe('m11')
    location.hash = '#/settings'
    fireHashChange()
    expect(navigation.view).toBe('settings')
  })

  it('treats a month missing from the tree as no selection', async () => {
    await load('#/drive/01.2030')
    expect(navigation.selectedMonthName).toBe('01.2030')
    expect(navigation.selectedFolderId).toBeNull()
  })

  it('fills an empty address bar on sign-in without a history entry, and leaves a route alone', async () => {
    await load('')
    navigation.syncUrl()
    expect(replaceState).toHaveBeenCalledWith(null, '', '#/ksef')
    replaceState.mockClear()
    navigation.syncUrl()
    expect(replaceState).not.toHaveBeenCalled()
  })
})
