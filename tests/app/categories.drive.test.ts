import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'

// i18n.svelte.ts reads localStorage when it loads, and Node has none. Stub it
// to the English dictionary before the import below is evaluated.
vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => 'en', setItem: () => {} }))

import { defaultCategories, loadCategories, saveCategories, type Category } from '../../src/app/categories'

const TOKEN = 'test-token'
const FILE = 'ksef-drive/.config/categories.json'
const CUSTOM: Category[] = [
  { key: 'Nowa', kind: 'sold' },
  { key: 'Koszty', kind: 'bought' },
]

let drive: FakeDrive
let config: string

beforeEach(() => {
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
  config = drive.seed('ksef-drive/.config')
})

afterEach(() => {
  vi.unstubAllGlobals()
  expect(drive.unsupported).toEqual([])
})

describe('loadCategories', () => {
  it('returns the defaults when there is no categories file, and writes nothing', async () => {
    expect(await loadCategories(TOKEN, config)).toEqual(defaultCategories())
    expect(drive.paths()).toEqual(['ksef-drive/', 'ksef-drive/.config/'])
  })

  it('drops entries that are not categories and strips extra fields from the rest', async () => {
    drive.seed(
      FILE,
      JSON.stringify([
        { key: 'Ok', kind: 'sold', title: 'Stary tytul' },
        { key: 'Zly', kind: 'nope' },
        { key: 7, kind: 'bought' },
        null,
      ])
    )
    expect(await loadCategories(TOKEN, config)).toEqual([{ key: 'Ok', kind: 'sold' }])
  })

  // Pinned, Suspected bug S6: a bad file rejects the load (categories.ts:104-106), no fallback to the defaults.
  it('rejects with a SyntaxError when the file is not JSON (S6: categories.ts:104-106)', async () => {
    drive.seed(FILE, '{nie json')
    await expect(loadCategories(TOKEN, config)).rejects.toThrow(SyntaxError)
  })

  // Suspected bug S1: a list the user saved as empty comes back as the five defaults
  // (categories.ts:101 returns null for an empty array; :106 falls back to defaultCategories()).
  // The setup is asserted first; 'writes an empty list as an empty JSON array' below pins it too.
  it.fails('an empty list the user saved survives a reload (S1: categories.ts:101, :106)', async () => {
    await saveCategories(TOKEN, config, [])
    expect(JSON.parse(drive.textAt(FILE))).toEqual([])
    expect(await loadCategories(TOKEN, config)).toEqual([])
  })
})

describe('saveCategories', () => {
  it('round-trips: what is saved is what loads, and the file holds the list as JSON', async () => {
    await saveCategories(TOKEN, config, CUSTOM)
    expect(await loadCategories(TOKEN, config)).toEqual(CUSTOM)
    expect(JSON.parse(drive.textAt(FILE))).toEqual(CUSTOM)
  })

  it('a second save replaces the file in place: one file, newest content', async () => {
    await saveCategories(TOKEN, config, CUSTOM)
    await saveCategories(TOKEN, config, [{ key: 'Tylko', kind: 'other' }])
    expect(drive.entriesAt(FILE)).toHaveLength(1)
    expect(await loadCategories(TOKEN, config)).toEqual([{ key: 'Tylko', kind: 'other' }])
  })

  it('writes an empty list as an empty JSON array', async () => {
    await saveCategories(TOKEN, config, [])
    expect(JSON.parse(drive.textAt(FILE))).toEqual([])
  })
})
