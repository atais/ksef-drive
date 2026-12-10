import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { englishStorage, memoryStorage } from '../support/helpers'

const TOKEN = 'test-token'
let drive: FakeDrive
let folderTree: typeof import('../../src/app/folderTree.svelte').folderTree
let session: typeof import('../../src/app/session.svelte').session

beforeEach(async () => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.resetModules()
  ;({ session } = await import('../../src/app/session.svelte'))
  ;({ folderTree } = await import('../../src/app/folderTree.svelte'))
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
  session.accessToken = TOKEN
  session.rootFolderId = drive.seed('ksef-drive')
})

afterEach(() => {
  vi.unstubAllGlobals()
  expect(drive.unsupported).toEqual([])
})

// The marker query runs after the tree is set; a short wait lets its response land.
async function loadSidebar(): Promise<void> {
  folderTree.load()
  await vi.waitFor(() => expect(folderTree.loading).toBe(false))
  await new Promise((resolve) => setTimeout(resolve, 20))
}

describe('komplet markers in the sidebar', () => {
  it('marks a month complete when its marker sits in that month', async () => {
    const march = drive.seed('ksef-drive/2026/03.2026')
    drive.seed('ksef-drive/2026/03.2026/komplet', '')
    drive.seed('ksef-drive/2026/02.2026')

    await loadSidebar()

    expect([...folderTree.completeIds]).toEqual([march])
    expect(folderTree.isComplete(march)).toBe(true)
  })

  it('ignores a same-named marker outside the archive and one not inside a month', async () => {
    drive.seed('ksef-drive/2026/03.2026')
    drive.seed('other/2026/03.2026/komplet', '')
    drive.seed('ksef-drive/komplet', '')

    await loadSidebar()

    expect(folderTree.completeIds.size).toBe(0)
  })

  it('finds a marker in a month beyond the first 40 month folders', async () => {
    const years = [2010, 2011, 2012, 2013, 2014]
    const months = years.flatMap((year) =>
      Array.from({ length: 12 }, (_, i) => drive.seed(`ksef-drive/${year}/${String(i + 1).padStart(2, '0')}.${year}`))
    )
    drive.seed('ksef-drive/2010/12.2010/komplet', '')

    await loadSidebar()

    expect(folderTree.completeIds.size).toBe(1)
    expect(folderTree.years).toHaveLength(5)
    expect(months).toHaveLength(60)
    expect(drive.requests.filter((label) => label.includes('komplet')).length).toBe(2)
  })

  it('without an archive, loads nothing and stops the loading state', () => {
    session.rootFolderId = null

    folderTree.load()

    expect(folderTree.loading).toBe(false)
    expect(drive.requests).toEqual([])
  })
})
