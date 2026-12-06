// Generic Google Drive v3 access. This module knows nothing about invoices,
// years, months or category folders — it deals only in files, folders and
// their contents. Anything that encodes *our* archive layout belongs in
// app/archive.ts instead.

const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3'
const FOLDER_MIME = 'application/vnd.google-apps.folder'

export interface DriveFile {
  id: string
  name: string
  // Only present for queries that ask for it (see findFilesNamed, findFolders).
  parents?: string[]
  createdTime?: string
}

// A request that hits its limit fails instead of holding the caller (and every write queued behind it)
// forever. Listings and JSON calls get 60 s; uploads of user files and PDFs (any size) get 10 min.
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

// The single entry point for "find files matching this query". Every listing
// helper below is just a different set of clauses.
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

// Every folder with this name that the app can see, optionally under a parent.
export function findFolders(accessToken: string, name: string, parentId?: string): Promise<DriveFile[]> {
  const clauses = [named(name), isFolder, NOT_TRASHED]
  if (parentId) clauses.push(inParent(parentId))
  return queryFiles(accessToken, clauses, 'id,name,createdTime')
}

// Every non-folder file with this name, wherever it sits (or just in one
// folder), with its parents: one request answers "which folders contain it".
export function findFilesNamed(accessToken: string, name: string, parentId?: string): Promise<DriveFile[]> {
  const clauses = [named(name), isNotFolder, NOT_TRASHED]
  if (parentId) clauses.push(inParent(parentId))
  return queryFiles(accessToken, clauses, 'id,name,parents')
}

// Every file (not folder) with this name in one folder. Drive keeps same-named
// siblings, so there can be more than one. Folders are skipped: the write and
// delete paths act on all matches, and trashing a folder takes its contents.
function findFiles(accessToken: string, folderId: string, filename: string): Promise<DriveFile[]> {
  return queryFiles(accessToken, [named(filename), inParent(folderId), isNotFolder, NOT_TRASHED])
}

export async function findFile(accessToken: string, folderId: string, filename: string): Promise<DriveFile | null> {
  const files = await queryFiles(accessToken, [named(filename), inParent(folderId), NOT_TRASHED])
  return files[0] ?? null
}

async function createFolder(accessToken: string, name: string, parentId?: string): Promise<DriveFile> {
  const response = await driveFetch(accessToken, `${DRIVE_API}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: FOLDER_MIME,
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  })
  const data = await response.json()
  return { id: data.id, name: data.name }
}

// Moves to Drive's trash rather than deleting for good (the API's DELETE skips
// the trash), so a mistaken removal can be restored for ~30 days. A trashed
// folder takes its contents with it.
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

// In-flight lock keyed by parent+name so concurrent callers in this tab await the same
// lookup/create. Tabs of one browser also take a Web Lock on that key (withCrossTabLock).
const ensureFolderLocks = new Map<string, Promise<DriveFile>>()

// Runs `work` holding the Web Lock `key`, which every tab of this browser profile shares. Without
// navigator.locks (old browsers, tests) it just runs `work`, so only the in-tab lock above applies.
function withCrossTabLock<T>(key: string, work: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(key, work) : work()
}

// Returns the oldest same-named folder under `parentId`, or creates one and returns that created folder.
// Never trashes or moves anything. Prevented: two tabs of one browser creating the same folder at the same
// time (lookup and create run under one Web Lock). Not prevented: two devices at the same moment, a browser
// without Web Locks, or a Drive listing that lags a create (inferred, not checked live). Such duplicates stay
// until someone removes them; reads (archive.ts) cover every same-named copy.
export async function ensureFolder(accessToken: string, name: string, parentId?: string): Promise<DriveFile> {
  const key = `${parentId ?? 'root'}:${name}`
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

// Oldest first; id breaks a tie, so every caller that sees the same copies returns the same one.
function oldestFirst(a: DriveFile, b: DriveFile): number {
  return (a.createdTime ?? '').localeCompare(b.createdTime ?? '') || a.id.localeCompare(b.id)
}

// Writes a file (text or binary) into a folder, replacing any existing file of
// the same name. Drive happily keeps same-named siblings, so an explicit lookup is the
// only way to get overwrite semantics.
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

// Uploads a browser File (any type, binary-safe) into a folder. Always creates:
// same-named siblings are kept, unlike putTextFile.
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

// Human-readable path of a folder, e.g. "My Drive / Work / ksef-drive", full depth. A request error
// throws to the caller. "…" marks a folder whose parents Drive does not return (a shared folder the
// user cannot see above), unless it is My Drive. A folder already seen ends the walk (cycle guard).
export async function folderPath(accessToken: string, folderId: string): Promise<string> {
  const names: string[] = []
  const visited = new Set<string>()
  let id: string | undefined = folderId
  while (id && !visited.has(id)) {
    visited.add(id)
    const response = await driveFetch(accessToken, `${DRIVE_API}/files/${id}?fields=name,parents`)
    const data: { name: string; parents?: string[] } = await response.json()
    names.unshift(data.name)
    id = data.parents?.[0]
    // Without metadata access a missing parent means the rest of the path is
    // hidden from us; only My Drive itself is really the top.
    if (!id && data.name !== 'My Drive') names.unshift('…')
  }
  return names.join(' / ')
}

// Deletes every file with this name from a folder, if any.
export async function deleteFileByName(accessToken: string, folderId: string, filename: string): Promise<void> {
  const copies = await findFiles(accessToken, folderId, filename)
  await Promise.all(copies.map((copy) => deleteFile(accessToken, copy.id)))
}

// Moves a named file between folders. No-op if it isn't in the source folder
// (e.g. it was never filed there).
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

// Returns null when the file doesn't exist. Network and parse failures throw,
// so callers can tell "nothing saved yet" apart from "couldn't reach Drive".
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
