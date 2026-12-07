// The shape of our Drive archive:
//
//   ksef-drive/
//     .config/                  credentials + invoice DB + categories
//     <yyyy>/
//       <MM.yyyy>/
//         _Sprzedaz/            sales invoices     \
//         _Koszty/              cost invoices       > one folder per category
//         Wyciagi/              bank statements    /
import {
  deleteFile,
  ensureFolder,
  findFolders,
  listFilesOnly,
  listSubfolders,
  oldestFirst,
  type DriveFile,
} from '../gdrive/driveApi'
import type { Category } from './categories'
import { MONTH_KEY_PATTERN, monthKey } from './dates'

const ROOT_FOLDER_NAME = 'ksef-drive'
const CONFIG_FOLDER_NAME = '.config'
const YEAR_PATTERN = /^\d{4}$/

// The app can see every folder it created or was handed through the Picker, so
// more than one may be named `ksef-drive`. The real archive is the one whose
// .config has files in it (credentials, invoice DB), not whichever Drive lists
// first.
export async function ensureArchiveRoot(accessToken: string): Promise<DriveFile> {
  const candidates = (await findFolders(accessToken, ROOT_FOLDER_NAME)).sort(oldestFirst)
  if (candidates.length < 2) return candidates[0] ?? ensureFolder(accessToken, ROOT_FOLDER_NAME)

  const sizes = await Promise.all(
    candidates.map(async (root) => {
      const [config] = await findFolders(accessToken, CONFIG_FOLDER_NAME, root.id)
      return config ? (await listFilesOnly(accessToken, config.id)).length : 0
    })
  )
  return candidates[sizes.indexOf(Math.max(...sizes))]
}

export async function ensureConfigFolder(accessToken: string, rootFolderId: string): Promise<string> {
  const folder = await ensureFolder(accessToken, CONFIG_FOLDER_NAME, rootFolderId)
  return folder.id
}

export async function ensureYearFolders(
  accessToken: string,
  rootFolderId: string,
  categoryNames: string[],
  date: Date = new Date()
): Promise<void> {
  const year = String(date.getUTCFullYear())
  const yearFolder = await ensureFolder(accessToken, year, rootFolderId)

  const monthFolders = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      ensureFolder(accessToken, monthKey(i + 1, year), yearFolder.id)
    )
  )

  await Promise.all(
    monthFolders.flatMap((monthFolder) =>
      categoryNames.map((name) => ensureFolder(accessToken, name, monthFolder.id))
    )
  )
}

export async function ensureCategoryFolder(
  accessToken: string,
  rootFolderId: string,
  year: string,
  month: string,
  category: string
): Promise<string> {
  const yearFolder = await ensureFolder(accessToken, year, rootFolderId)
  const monthFolder = await ensureFolder(accessToken, monthKey(month, year), yearFolder.id)
  const categoryFolder = await ensureFolder(accessToken, category, monthFolder.id)
  return categoryFolder.id
}

export interface MonthFolder {
  id: string
  name: string
}

export interface YearFolder {
  id: string
  name: string
  months: MonthFolder[]
}

export async function listYearMonthTree(accessToken: string, rootFolderId: string): Promise<YearFolder[]> {
  const topFolders = await listSubfolders(accessToken, rootFolderId)
  const yearFolders = topFolders.filter((folder) => YEAR_PATTERN.test(folder.name))

  const years = await Promise.all(
    yearFolders.map(async (yearFolder) => {
      const monthFolders = await listSubfolders(accessToken, yearFolder.id)
      return {
        id: yearFolder.id,
        name: yearFolder.name,
        months: monthFolders
          .filter((folder) => MONTH_KEY_PATTERN.test(folder.name))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }
    })
  )

  return years.sort((a, b) => b.name.localeCompare(a.name))
}

async function listAllMonthFolders(accessToken: string, rootFolderId: string): Promise<MonthFolder[]> {
  const years = await listYearMonthTree(accessToken, rootFolderId)
  return years.flatMap((year) => year.months)
}

export async function createCategoryFolders(
  accessToken: string,
  rootFolderId: string,
  categoryName: string
): Promise<void> {
  const months = await listAllMonthFolders(accessToken, rootFolderId)
  await Promise.all(months.map((month) => ensureFolder(accessToken, categoryName, month.id)))
}

// A month can hold several same-named folders (two tabs racing); all count as one category.
async function findCategoryFolders(
  accessToken: string,
  rootFolderId: string,
  categoryName: string
): Promise<DriveFile[]> {
  const months = await listAllMonthFolders(accessToken, rootFolderId)
  const found = await Promise.all(
    months.map(async (month) => {
      const subfolders = await listSubfolders(accessToken, month.id)
      return subfolders.filter((candidate) => candidate.name === categoryName)
    })
  )
  return found.flat()
}

export async function countCategoryFiles(
  accessToken: string,
  rootFolderId: string,
  categoryName: string
): Promise<number> {
  const folders = await findCategoryFolders(accessToken, rootFolderId, categoryName)
  const counts = await Promise.all(
    folders.map(async (folder) => (await listFilesOnly(accessToken, folder.id)).length)
  )
  return counts.reduce((total, count) => total + count, 0)
}

export interface CategoryRemoval {
  folders: number
  // Names of the files that went with the folders. Filed invoices are keyed by
  // filename, so this is what tells the invoice DB which entries to unfile.
  files: string[]
  unfiled: number
}

// `unfile` runs with every file name before any folder is trashed. A trash that
// fails part way then leaves no invoice filed against a folder in the trash, and
// a retry finds the folders still there. Drive removes a folder's descendants with it.
export async function removeCategoryFolders(
  accessToken: string,
  rootFolderId: string,
  categoryName: string,
  unfile: (filenames: string[]) => Promise<number>
): Promise<CategoryRemoval> {
  const folders = await findCategoryFolders(accessToken, rootFolderId, categoryName)
  const listed = await Promise.all(folders.map((folder) => listFilesOnly(accessToken, folder.id)))
  const files = listed.flat().map((file) => file.name)

  const unfiled = await unfile(files)
  await Promise.all(folders.map((folder) => deleteFile(accessToken, folder.id)))

  return { folders: folders.length, files, unfiled }
}

export interface CategorySection {
  category: Category
  files: DriveFile[]
}

// A missing subfolder still gives an empty section (stable page). Folders that aren't configured
// categories (older layout) follow as "other" sections, so nothing in a month is hidden.
export function listMonthCategories(
  accessToken: string,
  monthFolderId: string,
  categories: Category[]
): Promise<CategorySection[]> {
  return listSubfolders(accessToken, monthFolderId).then((subfolders) => {
    const filesNamed = async (name: string): Promise<DriveFile[]> =>
      (
        await Promise.all(
          subfolders.filter((folder) => folder.name === name).map((folder) => listFilesOnly(accessToken, folder.id))
        )
      ).flat()
    const known = new Set(categories.map((category) => category.key))
    const extraNames = [...new Set(subfolders.map((folder) => folder.name))]
      .filter((name) => !known.has(name) && !name.startsWith('.'))
      .sort((a, b) => a.localeCompare(b))
    const extras: Category[] = extraNames.map((name) => ({ key: name, kind: 'other' }))

    return Promise.all(
      [...categories, ...extras].map(async (category) => ({
        category,
        files: await filesNamed(category.key),
      }))
    )
  })
}
