const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

export interface DriveFile {
  id: string
  name: string
  parents?: string[]
  createdTime?: string
}

const DRIVE_TIMEOUT_MS = 60_000
const DRIVE_UPLOAD_TIMEOUT_MS = 10 * 60_000

async function driveFetch(
  accessToken: string,
  url: string,
  init: RequestInit = {},
  timeoutMs = DRIVE_TIMEOUT_MS
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs)
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      signal: timeout,
      headers: { Authorization: `Bearer ${accessToken}`, ...init.headers },
    })
  } catch (error) {
    if (timeout.aborted) throw new Error(`Drive request timed out after ${timeoutMs / 1000} s`, { cause: error })
    throw error
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Drive API error: ${response.status}${body ? ` - ${body}` : ''}`)
  }

  return response
}

// Drive's query language delimits string literals with single quotes and
// escapes them with a backslash. Names come from user data (and from KSeF
// numbers), so they can't be interpolated raw.
function quote(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

const NOT_TRASHED = 'trashed=false'

const inParent = (parentId: string) => `${quote(parentId)} in parents`
const named = (name: string) => `name=${quote(name)}`
const isFolder = `mimeType=${quote(FOLDER_MIME)}`
const isNotFolder = `mimeType!=${quote(FOLDER_MIME)}`

export async function queryFiles(accessToken: string, clauses: string[], fields = 'id,name'): Promise<DriveFile[]> {
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    spaces: 'drive',
    fields: `files(${fields})`,
    pageSize: '1000',
  })

  const response = await driveFetch(accessToken, `${DRIVE_API}/files?${params}`)
  const data = await response.json()
  return data.files ?? []
}

export function listSubfolders(accessToken: string, parentId: string): Promise<DriveFile[]> {
  return queryFiles(accessToken, [inParent(parentId), isFolder, NOT_TRASHED])
}

export function listFilesOnly(accessToken: string, parentId: string): Promise<DriveFile[]> {
  return queryFiles(accessToken, [inParent(parentId), isNotFolder, NOT_TRASHED])
}

export function findFolders(accessToken: string, name: string, parentId: string): Promise<DriveFile[]> {
  return queryFiles(accessToken, [named(name), isFolder, NOT_TRASHED, inParent(parentId)], 'id,name,createdTime')
}

export function findFilesNamed(accessToken: string, name: string, parentId: string): Promise<DriveFile[]> {
  return queryFiles(accessToken, [named(name), isNotFolder, NOT_TRASHED, inParent(parentId)], 'id,name,parents')
}

// ponytail: 40 parents per query keeps q short; Drive's q length limit was not measured.
const PARENTS_PER_QUERY = 40

export async function findFilesNamedIn(accessToken: string, name: string, parentIds: string[]): Promise<DriveFile[]> {
  const chunks: string[][] = []
  for (let i = 0; i < parentIds.length; i += PARENTS_PER_QUERY) chunks.push(parentIds.slice(i, i + PARENTS_PER_QUERY))
  const found = await Promise.all(
    chunks.map((chunk) =>
      queryFiles(
        accessToken,
        [`(${chunk.map(inParent).join(' or ')})`, named(name), isNotFolder, NOT_TRASHED],
        'id,name,parents'
      )
    )
  )
  return found.flat()
}

// Drive allows same-named siblings. Folders are excluded: trashing one would take its contents.
function findFiles(accessToken: string, folderId: string, filename: string): Promise<DriveFile[]> {
  return queryFiles(accessToken, [named(filename), inParent(folderId), isNotFolder, NOT_TRASHED])
}

export async function findFile(accessToken: string, folderId: string, filename: string): Promise<DriveFile | null> {
  const files = await queryFiles(accessToken, [named(filename), inParent(folderId), NOT_TRASHED])
  return files[0] ?? null
}

async function createFolder(accessToken: string, name: string, parentId: string): Promise<DriveFile> {
  const response = await driveFetch(accessToken, `${DRIVE_API}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
  })
  const data = await response.json()
  return { id: data.id, name: data.name }
}

// The API's DELETE skips the trash.
export async function deleteFile(accessToken: string, fileId: string): Promise<void> {
  await driveFetch(accessToken, `${DRIVE_API}/files/${fileId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  })
}

export async function moveFile(
  accessToken: string,
  fileId: string,
  fromParentId: string,
  toParentId: string
): Promise<void> {
  const params = new URLSearchParams({ addParents: toParentId, removeParents: fromParentId })
  await driveFetch(accessToken, `${DRIVE_API}/files/${fileId}?${params}`, { method: 'PATCH' })
}

export async function downloadFileBlob(accessToken: string, fileId: string): Promise<Blob> {
  const response = await driveFetch(accessToken, `${DRIVE_API}/files/${fileId}?alt=media`)
  return response.blob()
}

const ensureFolderLocks = new Map<string, Promise<DriveFile>>()

function withCrossTabLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(key, work) : work()
}

// Prevented: two tabs of one browser creating the same folder at the same time (lookup and create run under one Web Lock).
// Not prevented: two devices at the same moment, a browser without Web Locks, or a Drive listing that lags a create (inferred, not checked live).
// Such duplicates stay until someone removes them.
export async function ensureFolder(accessToken: string, name: string, parentId: string): Promise<DriveFile> {
  const key = `${parentId}:${name}`
  const inFlight = ensureFolderLocks.get(key)
  if (inFlight) return inFlight

  const promise = withCrossTabLock(`ensureFolder:${key}`, async () => {
    const matches = await findFolders(accessToken, name, parentId)
    if (matches.length) return [...matches].sort(oldestFirst)[0]
    return createFolder(accessToken, name, parentId)
  })

  ensureFolderLocks.set(key, promise)
  try {
    return await promise
  } finally {
    ensureFolderLocks.delete(key)
  }
}

// Id breaks a tie, so every caller that sees the same copies returns the same one.
export function oldestFirst(a: DriveFile, b: DriveFile): number {
  return (a.createdTime ?? '').localeCompare(b.createdTime ?? '') || a.id.localeCompare(b.id)
}

// Drive keeps same-named siblings, so an explicit lookup is the only way to overwrite.
export async function putTextFile(
  accessToken: string,
  folderId: string,
  filename: string,
  content: string | Blob,
  mimeType = 'application/json'
): Promise<void> {
  const existing = await findFiles(accessToken, folderId, filename)

  if (existing.length) {
    // Every copy gets the bytes, so a legacy duplicate never serves stale ones.
    // Nothing is trashed here: two concurrent writes cannot remove each other's copy.
    await Promise.all(
      existing.map((copy) =>
        driveFetch(accessToken, `${UPLOAD_API}/files/${copy.id}?uploadType=media`, {
          method: 'PATCH',
          headers: { 'Content-Type': mimeType },
          body: content,
        }, DRIVE_UPLOAD_TIMEOUT_MS)
      )
    )
    return
  }

  const boundary = '-------314159265358979323846'
  const body = new Blob([
    `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
    JSON.stringify({ name: filename, parents: [folderId] }),
    `\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    content,
    `\r\n--${boundary}--`,
  ])

  await driveFetch(accessToken, `${UPLOAD_API}/files?uploadType=multipart`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  }, DRIVE_UPLOAD_TIMEOUT_MS)
}

export async function uploadFile(accessToken: string, folderId: string, file: File): Promise<DriveFile> {
  // Drive wants multipart/related, which FormData can't produce.
  const boundary = '-------314159265358979323846'
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
    JSON.stringify({ name: file.name, parents: [folderId] }),
    `\r\n--${boundary}\r\nContent-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`,
    file,
    `\r\n--${boundary}--`,
  ])

  const response = await driveFetch(accessToken, `${UPLOAD_API}/files?uploadType=multipart&fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  }, DRIVE_UPLOAD_TIMEOUT_MS)
  return response.json()
}

export async function folderPath(accessToken: string, folderId: string): Promise<string> {
  const names: string[] = []
  const visited = new Set<string>()
  let current: string | undefined = folderId
  let top: string | undefined
  while (current && !visited.has(current)) {
    visited.add(current)
    const response = await driveFetch(accessToken, `${DRIVE_API}/files/${current}?fields=name,parents`)
    const data: { name: string; parents?: string[] } = await response.json()
    names.unshift(data.name)
    const parent = data.parents?.[0]
    if (!parent) top = current
    current = parent
  }
  // A top folder with no visible parent is My Drive or a folder whose parent this token cannot see (a shared folder).
  // Only My Drive's own id is shown without the ellipsis; its name is localized, so it is never compared.
  const rootId = await myDriveRootId(accessToken)
  if (top !== rootId) names.unshift('…')
  return names.join(' / ')
}

async function myDriveRootId(accessToken: string): Promise<string> {
  const response = await driveFetch(accessToken, `${DRIVE_API}/files/root?fields=id`)
  const data: { id: string } = await response.json()
  return data.id
}

export async function deleteFileByName(accessToken: string, folderId: string, filename: string): Promise<void> {
  const copies = await findFiles(accessToken, folderId, filename)
  await Promise.all(copies.map((copy) => deleteFile(accessToken, copy.id)))
}

export async function moveFileByName(
  accessToken: string,
  fromFolderId: string,
  toFolderId: string,
  filename: string
): Promise<void> {
  if (fromFolderId === toFolderId) return
  const existing = await findFile(accessToken, fromFolderId, filename)
  if (!existing) return
  // Listed before the move, so only copies already there are trashed: a copy a
  // concurrent move lands in the meantime is kept. The last copy to land is
  // never trashed, so at least one survives any interleaving.
  const copiesBefore = await findFiles(accessToken, toFolderId, filename)
  await moveFile(accessToken, existing.id, fromFolderId, toFolderId)
  await Promise.all(copiesBefore.filter((copy) => copy.id !== existing.id).map((copy) => deleteFile(accessToken, copy.id)))
}

export async function readJsonFile<T>(accessToken: string, folderId: string, filename: string): Promise<T | null> {
  const file = await findFile(accessToken, folderId, filename)
  return file ? readJsonById<T>(accessToken, file.id) : null
}

export async function readJsonById<T>(accessToken: string, fileId: string): Promise<T> {
  const response = await driveFetch(accessToken, `${DRIVE_API}/files/${fileId}?alt=media`)
  return response.json()
}

export function writeJsonFile(
  accessToken: string,
  folderId: string,
  filename: string,
  data: unknown
): Promise<void> {
  return putTextFile(accessToken, folderId, filename, JSON.stringify(data, null, 2))
}
