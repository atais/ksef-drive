import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteFileByName, uploadFile } from '../../src/gdrive/driveApi'
import { createFakeDrive, type FakeDrive } from '../support/fakeDrive'
import { failNext, settle } from '../support/helpers'
import {
  countCategoryFiles,
  createCategoryFolders,
  ensureArchiveRoot,
  ensureCategoryFolder,
  ensureConfigFolder,
  ensureYearFolders,
  listMonthCategories,
  listYearMonthTree,
  removeCategoryFolders,
  type MonthFolder,
} from '../../src/app/archive'

const TOKEN = 'test-token'
let drive: FakeDrive

beforeEach(() => {
  drive = createFakeDrive(TOKEN)
  vi.stubGlobal('fetch', drive.fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  expect(drive.unsupported).toEqual([])
})

const sorted = (paths: string[]) => [...paths].sort()

const unfile = async (names: string[]) => names.length

function yearPaths(year: string, categories: string[]): string[] {
  const out = [`ksef-drive/${year}/`]
  for (let m = 1; m <= 12; m++) {
    const month = `${String(m).padStart(2, '0')}.${year}`
    out.push(`ksef-drive/${year}/${month}/`)
    for (const category of categories) out.push(`ksef-drive/${year}/${month}/${category}/`)
  }
  return out
}

describe('ensureArchiveRoot', () => {
  it('creates ksef-drive in My Drive when there is none', async () => {
    const root = await ensureArchiveRoot(TOKEN)
    expect(drive.paths()).toEqual(['ksef-drive/'])
    expect(root.id).toBe(drive.seed('ksef-drive'))
  })

  it('returns the one existing ksef-drive without creating another', async () => {
    const existing = drive.seed('ksef-drive')
    const root = await ensureArchiveRoot(TOKEN)
    expect(root.id).toBe(existing)
    expect(drive.paths()).toEqual(['ksef-drive/'])
  })

  it('with two ksef-drive folders that hold equally many files, picks the oldest', async () => {
    const newer = drive.seed('ksef-drive')
    drive.setCreatedTime(newer, '2026-02-01T00:00:00Z')
    const older = drive.seed('Shared/ksef-drive')
    drive.setCreatedTime(older, '2026-01-01T00:00:00Z')
    const root = await ensureArchiveRoot(TOKEN)
    expect(root.id).toBe(older)
  })

  it('with two ksef-drive folders, picks the one whose .config holds more files', async () => {
    // The stray copy is listed first (created first) and has one config file; the real archive has two.
    drive.seed('Shared/ksef-drive/.config/invoices_db_2026.json', '{}')
    drive.seed('ksef-drive/.config/categories.json', '[]')
    drive.seed('ksef-drive/.config/invoices_db_2026.json', '{}')
    const root = await ensureArchiveRoot(TOKEN)
    expect(root.id).toBe(drive.seed('ksef-drive'))
  })
})

describe('ensureConfigFolder', () => {
  it('creates .config under the root and returns its id; a second call reuses it', async () => {
    const root = drive.seed('ksef-drive')
    const config = await ensureConfigFolder(TOKEN, root)
    expect(drive.paths()).toEqual(['ksef-drive/', 'ksef-drive/.config/'])
    expect(config).toBe(drive.seed('ksef-drive/.config'))
    expect(await ensureConfigFolder(TOKEN, root)).toBe(config)
    expect(drive.paths()).toEqual(['ksef-drive/', 'ksef-drive/.config/'])
  })
})

describe('ensureYearFolders', () => {
  const CATEGORIES = ['_Koszty', 'Wyciągi']

  it('creates the year, its twelve months and each category in every month', async () => {
    const root = drive.seed('ksef-drive')
    await ensureYearFolders(TOKEN, root, CATEGORIES, new Date(2026, 2, 5))
    expect(drive.paths()).toEqual(sorted(['ksef-drive/', ...yearPaths('2026', CATEGORIES)]))
  })

  it('is idempotent: a second run adds nothing', async () => {
    const root = drive.seed('ksef-drive')
    await ensureYearFolders(TOKEN, root, CATEGORIES, new Date(2026, 2, 5))
    const first = drive.paths()
    await ensureYearFolders(TOKEN, root, CATEGORIES, new Date(2026, 2, 5))
    expect(drive.paths()).toEqual(first)
  })

  it('uses the year of the date it is given', async () => {
    const root = drive.seed('ksef-drive')
    await ensureYearFolders(TOKEN, root, [], new Date(Date.UTC(2027, 0, 1, 12)))
    expect(drive.paths()).toEqual(sorted(['ksef-drive/', ...yearPaths('2027', [])]))
  })

  describe('with no date given (today, in UTC)', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
    afterEach(() => vi.useRealTimers())

    // The year is the UTC year in every time zone: 23:30 UTC on 31 Dec is still 2026 in UTC
    // (already 2027 east of UTC), 00:30 UTC on 1 Jan is 2027 (still 2026 west of UTC).
    it('stays on the old year just before UTC New Year', async () => {
      vi.setSystemTime(new Date('2026-12-31T23:30:00Z'))
      const root = drive.seed('ksef-drive')
      await ensureYearFolders(TOKEN, root, [])
      expect(drive.paths()).toEqual(sorted(['ksef-drive/', ...yearPaths('2026', [])]))
    })

    it('moves to the new year just after UTC New Year', async () => {
      vi.setSystemTime(new Date('2027-01-01T00:30:00Z'))
      const root = drive.seed('ksef-drive')
      await ensureYearFolders(TOKEN, root, [])
      expect(drive.paths()).toEqual(sorted(['ksef-drive/', ...yearPaths('2027', [])]))
    })
  })

  it('leaves files already in a category folder untouched', async () => {
    const root = drive.seed('ksef-drive')
    drive.seed('ksef-drive/2026/03.2026/_Koszty/faktura.xml', 'x')
    await ensureYearFolders(TOKEN, root, CATEGORIES, new Date(2026, 2, 5))
    expect(drive.textAt('ksef-drive/2026/03.2026/_Koszty/faktura.xml')).toBe('x')
  })
})

describe('ensureCategoryFolder', () => {
  it('creates the year, month and category chain and returns the category folder id', async () => {
    const root = drive.seed('ksef-drive')
    const id = await ensureCategoryFolder(TOKEN, root, '2026', '03', '_Koszty')
    expect(drive.paths()).toEqual(
      sorted(['ksef-drive/', 'ksef-drive/2026/', 'ksef-drive/2026/03.2026/', 'ksef-drive/2026/03.2026/_Koszty/'])
    )
    expect(id).toBe(drive.seed('ksef-drive/2026/03.2026/_Koszty'))
  })

  it('a second call for the same month returns the same folder and creates nothing', async () => {
    const root = drive.seed('ksef-drive')
    const first = await ensureCategoryFolder(TOKEN, root, '2026', '03', '_Koszty')
    const before = drive.paths()
    expect(await ensureCategoryFolder(TOKEN, root, '2026', '03', '_Koszty')).toBe(first)
    expect(drive.paths()).toEqual(before)
  })
})

describe('listYearMonthTree', () => {
  it('lists years newest first and months oldest first, skipping non-year and non-month folders', async () => {
    drive.seed('ksef-drive/2026/12.2026')
    drive.seed('ksef-drive/2026/01.2026')
    drive.seed('ksef-drive/2025/02.2025')
    drive.seed('ksef-drive/2026/notes')
    drive.seed('ksef-drive/2026/00.2026')
    drive.seed('ksef-drive/2026/13.2026')
    drive.seed('ksef-drive/2026/stray.xml', '')
    drive.seed('ksef-drive/Backup/01.2020')
    drive.seed('ksef-drive/.config')
    const root = drive.seed('ksef-drive')
    const before = drive.paths()

    const tree = await listYearMonthTree(TOKEN, root)

    expect(tree.map((year) => ({ year: year.name, months: year.months.map((m) => m.name) }))).toEqual([
      { year: '2026', months: ['01.2026', '12.2026'] },
      { year: '2025', months: ['02.2025'] },
    ])
    expect(tree[0].id).toBe(drive.seed('ksef-drive/2026'))
    expect(drive.paths()).toEqual(before)
  })

  it('returns the month folders with their ids', async () => {
    const january = drive.seed('ksef-drive/2026/01.2026')
    const root = drive.seed('ksef-drive')
    const [year] = await listYearMonthTree(TOKEN, root)
    const months: MonthFolder[] = year.months
    expect(months).toEqual([{ id: january, name: '01.2026' }])
  })
})

describe('createCategoryFolders', () => {
  it('adds the category to every existing month of every year, and to no other folder', async () => {
    drive.seed('ksef-drive/2024')
    drive.seed('ksef-drive/2025/02.2025')
    drive.seed('ksef-drive/2026/01.2026')
    drive.seed('ksef-drive/2026/notes')
    const root = drive.seed('ksef-drive')
    const before = drive.paths()

    await createCategoryFolders(TOKEN, root, 'Nowa')

    expect(drive.paths()).toEqual(
      sorted([...before, 'ksef-drive/2025/02.2025/Nowa/', 'ksef-drive/2026/01.2026/Nowa/'])
    )
  })

  it('reuses a month that already has the folder instead of duplicating it', async () => {
    drive.seed('ksef-drive/2025/02.2025/_Koszty')
    drive.seed('ksef-drive/2026/01.2026')
    const root = drive.seed('ksef-drive')
    const before = drive.paths()

    await createCategoryFolders(TOKEN, root, '_Koszty')

    expect(drive.paths()).toEqual(sorted([...before, 'ksef-drive/2026/01.2026/_Koszty/']))
  })
})

describe('countCategoryFiles', () => {
  it('sums the files in that category across all months and years, ignoring other categories and trashed files', async () => {
    drive.seed('ksef-drive/2025/12.2025/_Koszty/c.xml', 'c')
    drive.seed('ksef-drive/2026/01.2026/_Koszty/a.xml', 'a')
    drive.seed('ksef-drive/2026/02.2026/_Koszty/b.xml', 'b')
    drive.seed('ksef-drive/2026/02.2026/_Koszty/old.xml', 'old')
    await deleteFileByName(TOKEN, drive.seed('ksef-drive/2026/02.2026/_Koszty'), 'old.xml')
    drive.seed('ksef-drive/2026/01.2026/_Sprzedaż/s.xml', 's')
    const root = drive.seed('ksef-drive')
    const before = drive.paths()

    expect(await countCategoryFiles(TOKEN, root, '_Koszty')).toBe(3)
    expect(drive.paths()).toEqual(before)
  })

  it('returns 0 when no month has that category', async () => {
    drive.seed('ksef-drive/2026/01.2026/_Sprzedaż/s.xml', 's')
    const root = drive.seed('ksef-drive')
    expect(await countCategoryFiles(TOKEN, root, '_Koszty')).toBe(0)
  })
})

describe('removeCategoryFolders', () => {
  it('trashes the category folder in every month, with its contents, and reports the file names', async () => {
    drive.seed('ksef-drive/2025/12.2025/_Koszty/c.xml', 'c')
    drive.seed('ksef-drive/2026/01.2026/_Koszty/a.xml', 'a')
    drive.seed('ksef-drive/2026/01.2026/_Koszty/sub/deep.xml', 'd')
    drive.seed('ksef-drive/2026/01.2026/_Sprzedaż/s.xml', 's')
    drive.seed('ksef-drive/2026/02.2026')
    const root = drive.seed('ksef-drive')

    const result = await removeCategoryFolders(TOKEN, root, '_Koszty', unfile)

    expect(result.folders).toBe(2)
    expect(result.files.sort()).toEqual(['a.xml', 'c.xml'])
    expect(drive.paths()).toEqual(
      sorted([
        'ksef-drive/',
        'ksef-drive/2025/',
        'ksef-drive/2025/12.2025/',
        'ksef-drive/2026/',
        'ksef-drive/2026/01.2026/',
        'ksef-drive/2026/01.2026/_Sprzedaż/',
        'ksef-drive/2026/01.2026/_Sprzedaż/s.xml',
        'ksef-drive/2026/02.2026/',
      ])
    )
  })

  it('leaves nothing for countCategoryFiles to count afterwards', async () => {
    drive.seed('ksef-drive/2026/01.2026/_Koszty/a.xml', 'a')
    const root = drive.seed('ksef-drive')
    await removeCategoryFolders(TOKEN, root, '_Koszty', unfile)
    expect(await countCategoryFiles(TOKEN, root, '_Koszty')).toBe(0)
  })

  it('does nothing when no month has that category', async () => {
    drive.seed('ksef-drive/2026/01.2026')
    const root = drive.seed('ksef-drive')
    const before = drive.paths()
    expect(await removeCategoryFolders(TOKEN, root, '_Koszty', unfile)).toEqual({ folders: 0, files: [], unfiled: 0 })
    expect(drive.paths()).toEqual(before)
  })

  it('one trash failing: every invoice is unfiled before any folder is trashed, and the caller gets the rejection', async () => {
    drive.seed('ksef-drive/2026/01.2026/_Koszty/a.xml', 'a')
    drive.seed('ksef-drive/2026/02.2026/_Koszty/b.xml', 'b')
    const root = drive.seed('ksef-drive')
    const failing = drive.seed('ksef-drive/2026/02.2026/_Koszty')
    failNext(drive, (method, url) => method === 'PATCH' && url.pathname === `/drive/v3/files/${failing}` && url.search === '')
    const before = drive.paths()
    let treeAtUnfile: string[] = []
    const unfiled = vi.fn(async (names: string[]) => {
      treeAtUnfile = drive.paths()
      return names.length
    })

    await expect(removeCategoryFolders(TOKEN, root, '_Koszty', unfiled)).rejects.toThrow('Drive API error: 500')
    await settle()

    expect(unfiled.mock.calls[0][0].sort()).toEqual(['a.xml', 'b.xml'])
    expect(treeAtUnfile).toEqual(before)

    expect(drive.paths()).toEqual(
      sorted([
        'ksef-drive/',
        'ksef-drive/2026/',
        'ksef-drive/2026/01.2026/',
        'ksef-drive/2026/02.2026/',
        'ksef-drive/2026/02.2026/_Koszty/',
        'ksef-drive/2026/02.2026/_Koszty/b.xml',
      ])
    )
  })
})

describe('listMonthCategories', () => {
  it('returns sections in category order, empty where a folder is missing, and extra folders as "other" after them', async () => {
    drive.seed('ksef-drive/2026/03.2026/_Koszty/a.xml', 'a')
    drive.seed('ksef-drive/2026/03.2026/_Sprzedaż')
    drive.seed('ksef-drive/2026/03.2026/Zeta/z.xml', 'z')
    drive.seed('ksef-drive/2026/03.2026/Alfa')
    drive.seed('ksef-drive/2026/03.2026/.hidden/h.xml', 'h')
    drive.seed('ksef-drive/2026/03.2026/loose.xml', 'l')
    const month = drive.seed('ksef-drive/2026/03.2026')

    const sections = await listMonthCategories(TOKEN, month, [
      { key: '_Sprzedaż', kind: 'sold' },
      { key: '_Koszty', kind: 'bought' },
      { key: 'Wyciągi', kind: 'other' },
    ])

    expect(sections.map((s) => [s.category.key, s.category.kind, s.files.map((f) => f.name)])).toEqual([
      ['_Sprzedaż', 'sold', []],
      ['_Koszty', 'bought', ['a.xml']],
      ['Wyciągi', 'other', []],
      ['Alfa', 'other', []],
      ['Zeta', 'other', ['z.xml']],
    ])
  })

  it('does not change the tree', async () => {
    drive.seed('ksef-drive/2026/03.2026/_Koszty/a.xml', 'a')
    const month = drive.seed('ksef-drive/2026/03.2026')
    const before = drive.paths()
    await listMonthCategories(TOKEN, month, [{ key: '_Koszty', kind: 'bought' }])
    expect(drive.paths()).toEqual(before)
  })
})

// Two `_Koszty` folders in one month: a.xml in the first, b.xml in the second. Drive allows same-named
// siblings; the app's ensureFolder would not make the second one, so it is created by hand here.
// Two tabs can each create one (in-tab lock only, or two devices): ensureFolder never merges, so the reads must cover both.
async function twoKosztyFolders(): Promise<{ root: string; month: string }> {
  const root = drive.seed('ksef-drive')
  const month = drive.seed('ksef-drive/2026/03.2026')
  drive.seed('ksef-drive/2026/03.2026/_Koszty/a.xml', 'a')
  const second = await createFolder(month, '_Koszty')
  await uploadFile(TOKEN, second, new File(['b'], 'b.xml'))
  return { root, month }
}

function expectTwoKosztyFolders(): void {
  expect(drive.entriesAt('ksef-drive/2026/03.2026/_Koszty')).toHaveLength(2)
  expect(drive.textAt('ksef-drive/2026/03.2026/_Koszty/a.xml')).toBe('a')
  expect(drive.textAt('ksef-drive/2026/03.2026/_Koszty/b.xml')).toBe('b')
}

describe('two same-named category folders in one month', () => {
  it('setup: both _Koszty folders exist and hold their file', async () => {
    await twoKosztyFolders()
    expectTwoKosztyFolders()
  })

  it('listMonthCategories lists the files of both folders', async () => {
    const { month } = await twoKosztyFolders()
    expectTwoKosztyFolders()
    const [section] = await listMonthCategories(TOKEN, month, [{ key: '_Koszty', kind: 'bought' }])
    expect(section.files.map((f) => f.name).sort()).toEqual(['a.xml', 'b.xml'])
  })

  it('countCategoryFiles counts the files of both folders', async () => {
    const { root } = await twoKosztyFolders()
    expectTwoKosztyFolders()
    expect(await countCategoryFiles(TOKEN, root, '_Koszty')).toBe(2)
  })

  it('removeCategoryFolders trashes both folders and reports both files', async () => {
    const { root } = await twoKosztyFolders()
    expectTwoKosztyFolders()
    const result = await removeCategoryFolders(TOKEN, root, '_Koszty', unfile)
    expect(result.files.sort()).toEqual(['a.xml', 'b.xml'])
    expect(drive.paths()).toEqual(sorted(['ksef-drive/', 'ksef-drive/2026/', 'ksef-drive/2026/03.2026/']))
  })

  it('an extra folder with two copies is one "other" section with the files of both', async () => {
    drive.seed('ksef-drive')
    const month = drive.seed('ksef-drive/2026/03.2026')
    drive.seed('ksef-drive/2026/03.2026/Zeta/z1.xml', 'z1')
    const second = await createFolder(month, 'Zeta')
    await uploadFile(TOKEN, second, new File(['z2'], 'z2.xml'))

    const sections = await listMonthCategories(TOKEN, month, [{ key: '_Koszty', kind: 'bought' }])

    expect(sections.map((s) => [s.category.key, s.files.map((f) => f.name).sort()])).toEqual([
      ['_Koszty', []],
      ['Zeta', ['z1.xml', 'z2.xml']],
    ])
  })
})

// A second folder with the same name: drive.seed would reuse the first one.
async function createFolder(parent: string, name: string): Promise<string> {
  const response = await drive.fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] }),
  })
  return ((await response.json()) as { id: string }).id
}
