// In-memory fake of the Drive v3 subset that src/gdrive/driveApi.ts calls.
// Install per test: vi.stubGlobal('fetch', fake.fetch). Bearer token must match (else 401).
// A request outside the modelled shapes throws, naming method, path and reason (a q
// clause: the clause). The same message goes to `unsupported`, so a caller that swallows
// the throw cannot hide it; tests assert that list is empty.
// Modelled: list with q (clauses 'ID' in parents, name|mimeType =|!=, trashed=; q strings
// honour only \\ and \' escapes; nextPageToken returned, pageToken refused), metadata and
// media GET, create (JSON, multipart), media update, PATCH trashed, PATCH move. Fields: id, name,
// mimeType, parents, kind, createdTime (RFC 3339; creation order unless setCreatedTime changes it).
// Refused with Drive's JSON error: missing id (404), file as parent (400), moving from a
// non-parent (403). Drive behaviour here is from its docs and inference, not checked live.

const API_ORIGIN = 'https://www.googleapis.com'
const ROOT = 'root'
const FOLDER = 'application/vnd.google-apps.folder'
const DEFAULT_FIELDS = ['kind', 'id', 'name', 'mimeType']
const FIELD_NAMES = new Set(['kind', 'id', 'name', 'mimeType', 'parents', 'createdTime'])
// Each new node is one second younger than the last.
const CLOCK_START = Date.UTC(2026, 0, 1)
const CR = 13
const LF = 10
const DASH = 45
const CRLF_CRLF = [CR, LF, CR, LF]
const STRING = String.raw`'((?:[^'\\]|\\[\\'])*)'`
const IN_PARENTS = new RegExp(`^${STRING} in parents$`)
const COMPARE = new RegExp(`^(name|mimeType)\\s*(!?=)\\s*${STRING}$`)
const TRASHED = /^trashed\s*=\s*(true|false)$/
const encoder = new TextEncoder()
const decoder = new TextDecoder()

type Bytes = Uint8Array<ArrayBuffer>

interface Node {
  id: string
  name: string
  mimeType: string
  parents: string[]
  trashed: boolean
  createdTime: string
  bytes: Bytes
}

interface Part {
  headers: Record<string, string>
  body: Bytes
}

export interface FakeDrive {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  /** "METHOD path?query" for every request seen. */
  requests: string[]
  /** Refused requests, naming method, path and reason. */
  unsupported: string[]
  /** Creates the folders on the path. With text, also a new file at its end. Returns the last id. */
  seed(path: string, text?: string): string
  /** GET metadata of this id answers 404 while it stays listed: a folder whose parent is unreadable. */
  hideMetadata(id: string): void
  /** GET metadata of this id omits `parents`: a shared folder whose ancestors are not visible. */
  hideParents(id: string): void
  /** Sets the createdTime of one id (RFC 3339), e.g. to make a copy older than one listed before it. */
  setCreatedTime(id: string, createdTime: string): void
  /** Live entries as "a/b/c", folders with a trailing "/", sorted. */
  paths(): string[]
  entriesAt(path: string): Array<{ id: string; mimeType: string }>
  textAt(path: string): string
  bytesAt(path: string): Bytes
}

const ROOT_NODE: Node = {
  id: ROOT,
  name: 'My Drive',
  mimeType: FOLDER,
  parents: [],
  trashed: false,
  createdTime: new Date(CLOCK_START - 1000).toISOString(),
  bytes: new Uint8Array(0),
}

// Thrown for a Drive error response (not for an unmodelled request).
class HttpError extends Error {
  status: number
  reason: string
  constructor(status: number, reason: string, message: string) {
    super(message)
    this.status = status
    this.reason = reason
  }
}

function refuse(reason: string): never {
  throw new Error(reason)
}

function notFound(id: string): never {
  throw new HttpError(404, 'notFound', `File not found: ${id}.`)
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=UTF-8' } })
}

function errorResponse(error: HttpError): Response {
  const body = { error: { code: error.status, message: error.message, errors: [{ domain: 'global', reason: error.reason, message: error.message }] } }
  return json(body, error.status)
}

// Drive's q strings: 'x' with \\ and \' escapes.
function unquote(value: string): string {
  return value.replace(/\\(.)/g, '$1')
}

// Splits q on " and " that sits outside quoted strings.
function splitClauses(q: string): string[] {
  const clauses: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < q.length; i++) {
    const ch = q[i]
    if (quoted) {
      if (ch === '\\') {
        current += ch + (q[i + 1] ?? '')
        i++
      } else {
        if (ch === "'") quoted = false
        current += ch
      }
    } else if (ch === "'") {
      quoted = true
      current += ch
    } else if (q.startsWith(' and ', i)) {
      clauses.push(current.trim())
      current = ''
      i += 4
    } else {
      current += ch
    }
  }
  if (quoted) refuse(`unterminated string in q ${q}`)
  clauses.push(current.trim())
  return clauses
}

function matchesAt(hay: Bytes, needle: ArrayLike<number>, at: number): boolean {
  for (let j = 0; j < needle.length; j++) if (hay[at + j] !== needle[j]) return false
  return true
}

function indexOfBytes(hay: Bytes, needle: number[]): number {
  for (let i = 0; i + needle.length <= hay.length; i++) if (matchesAt(hay, needle, i)) return i
  return -1
}

// ponytail: naive splitter on the fixed boundary; content containing "\r\n--<boundary>" would break it (driveApi uses one fixed boundary).
function parseMultipart(bytes: Bytes, boundary: string): Part[] {
  const delimiter = encoder.encode(`--${boundary}`)
  const starts: number[] = []
  for (let i = 0; i + delimiter.length <= bytes.length; i++) {
    const atLineStart = i === 0 || (bytes[i - 2] === CR && bytes[i - 1] === LF)
    if (atLineStart && matchesAt(bytes, delimiter, i)) starts.push(i)
  }
  const parts: Part[] = []
  for (let k = 0; k < starts.length; k++) {
    const after = starts[k] + delimiter.length
    if (bytes[after] === DASH && bytes[after + 1] === DASH) return parts
    const next = starts[k + 1]
    if (next === undefined) break
    // Between the CRLF after this delimiter and the CRLF before the next one.
    const raw = bytes.slice(after + 2, next - 2)
    const split = indexOfBytes(raw, CRLF_CRLF)
    if (split < 0) refuse('multipart part without a header block')
    const headers = Object.fromEntries(
      decoder
        .decode(raw.slice(0, split))
        .split('\r\n')
        .map(line => {
          const colon = line.indexOf(':')
          return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()]
        })
    )
    parts.push({ headers, body: raw.slice(split + 4) })
  }
  return refuse('multipart body without closing delimiter')
}

async function bodyBytes(body: RequestInit['body']): Promise<Bytes> {
  if (typeof body === 'string') return encoder.encode(body)
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer())
  return refuse('body must be a string or a Blob')
}

function checkKeys(obj: Record<string, unknown>, allowed: string[]): void {
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) refuse(`JSON field "${key}" not modelled`)
}

function jsonFields(init: RequestInit, allowed: string[]): Record<string, unknown> {
  if (new Headers(init.headers).get('Content-Type') !== 'application/json') refuse('JSON body needs Content-Type application/json')
  if (typeof init.body !== 'string') refuse('JSON body must be a string')
  const body: Record<string, unknown> = JSON.parse(init.body)
  checkKeys(body, allowed)
  return body
}

function stringField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key]
  if (typeof value !== 'string') refuse(`${key} must be a string`)
  return value
}

function fieldList(list: string): string[] {
  return list.split(',').map(field => {
    if (!FIELD_NAMES.has(field)) refuse(`field "${field}" not modelled`)
    return field
  })
}

function filesFields(value: string): string[] {
  const m = /^files\((.*)\)$/.exec(value)
  if (!m) refuse(`fields=${value} not modelled`)
  return fieldList(m[1])
}

function required(url: URL, key: string): string {
  const value = url.searchParams.get(key)
  if (value === null) refuse(`query parameter ${key} missing`)
  return value
}

function allowParams(url: URL, allowed: string[]): void {
  for (const key of url.searchParams.keys()) if (!allowed.includes(key)) refuse(`query parameter ${key} not modelled`)
}

export function createFakeDrive(token = 'test-token'): FakeDrive {
  const nodes = new Map<string, Node>()
  const hidden = new Set<string>()
  const noParents = new Set<string>()
  const requests: string[] = []
  const unsupported: string[] = []
  let nextId = 1

  const addNode = (name: string, mimeType: string, parents: string[], bytes: Bytes = new Uint8Array(0)): Node => {
    const n = nextId++
    const node: Node = {
      id: `fake-${n}`,
      name,
      mimeType,
      parents,
      trashed: false,
      createdTime: new Date(CLOCK_START + n * 1000).toISOString(),
      bytes,
    }
    nodes.set(node.id, node)
    return node
  }

  // Effective trash: the node or any ancestor is trashed.
  const isTrashed = (node: Node, depth = 0): boolean => {
    if (node.trashed) return true
    if (depth > 100) refuse(`parent cycle at ${node.id}`)
    return node.parents.some(pid => {
      const parent = nodes.get(pid)
      return parent !== undefined && isTrashed(parent, depth + 1)
    })
  }

  const pathOf = (node: Node): string => {
    const names: string[] = []
    let current: Node | undefined = node
    while (current && current.id !== ROOT && names.length < 100) {
      names.unshift(current.name)
      current = nodes.get(current.parents[0])
    }
    return names.join('/')
  }

  const findNode = (id: string): Node => {
    if (id === ROOT) return ROOT_NODE
    const node = nodes.get(id)
    if (!node) notFound(id)
    return node
  }

  // Changing My Drive itself is not modelled.
  const mutable = (id: string): Node => {
    if (id === ROOT) refuse('My Drive root cannot be changed')
    return findNode(id)
  }

  // A parent must exist and be a folder; Drive refuses a file as parent.
  const folder = (id: string): Node => {
    const node = findNode(id)
    if (node.mimeType !== FOLDER) throw new HttpError(400, 'badRequest', `Invalid parent ${id}: not a folder.`)
    return node
  }

  const parentsOf = (value: unknown): string[] => {
    if (value === undefined) return [ROOT]
    if (!Array.isArray(value) || value.length !== 1 || typeof value[0] !== 'string') refuse('parents must be a one-item array of ids')
    folder(value[0])
    return [value[0]]
  }

  // Only the requested fields come back, as Drive does.
  const project = (node: Node, fields: string[]): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    for (const field of fields) {
      if (field === 'kind') out.kind = 'drive#file'
      if (field === 'id') out.id = node.id
      if (field === 'name') out.name = node.name
      if (field === 'mimeType') out.mimeType = node.mimeType
      if (field === 'createdTime') out.createdTime = node.createdTime
      if (field === 'parents' && node.parents.length > 0 && !noParents.has(node.id)) out.parents = node.parents
    }
    return out
  }

  const fieldsOf = (url: URL): string[] => {
    const value = url.searchParams.get('fields')
    return value === null ? DEFAULT_FIELDS : fieldList(value)
  }

  const parseQ = (q: string): Array<(node: Node) => boolean> =>
    splitClauses(q).map(clause => {
      const inParent = IN_PARENTS.exec(clause)
      if (inParent) {
        const parentId = unquote(inParent[1])
        return (node: Node) => node.parents.includes(parentId)
      }
      const compare = COMPARE.exec(clause)
      if (compare) {
        const key = compare[1] === 'name' ? 'name' : 'mimeType'
        const value = unquote(compare[3])
        const wantEqual = compare[2] === '='
        return (node: Node) => (node[key] === value) === wantEqual
      }
      const trashed = TRASHED.exec(clause)
      if (trashed) {
        const wantTrashed = trashed[1] === 'true'
        return (node: Node) => isTrashed(node) === wantTrashed
      }
      return refuse(`unsupported q clause "${clause}"`)
    })

  const listFiles = (url: URL): Response => {
    allowParams(url, ['q', 'spaces', 'fields', 'pageSize'])
    if (required(url, 'spaces') !== 'drive') refuse('spaces other than drive not modelled')
    const fields = filesFields(required(url, 'fields'))
    const pageSize = Number(required(url, 'pageSize'))
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) refuse(`pageSize ${pageSize} not modelled`)
    const tests = parseQ(required(url, 'q'))
    const matches = [...nodes.values()].filter(node => tests.every(test => test(node)))
    return json({
      kind: 'drive#fileList',
      incompleteSearch: false,
      files: matches.slice(0, pageSize).map(node => project(node, fields)),
      // ponytail: no pageToken support. driveApi never sends one and drops nextPageToken (driveApi.ts:55-57).
      ...(matches.length > pageSize ? { nextPageToken: 'fake-next-page' } : {}),
    })
  }

  const getOne = (url: URL, id: string): Response => {
    allowParams(url, ['alt', 'fields'])
    if (hidden.has(id)) notFound(id)
    const node = findNode(id)
    const alt = url.searchParams.get('alt')
    if (alt === 'media') {
      if (node.mimeType === FOLDER) refuse('alt=media on a folder not modelled')
      return new Response(node.bytes)
    }
    if (alt !== null) refuse(`alt=${alt} not modelled`)
    return json(project(node, fieldList(required(url, 'fields'))))
  }

  const createJson = (url: URL, init: RequestInit): Response => {
    allowParams(url, ['fields'])
    const body = jsonFields(init, ['name', 'mimeType', 'parents'])
    const node = addNode(stringField(body, 'name'), stringField(body, 'mimeType'), parentsOf(body.parents))
    return json(project(node, fieldsOf(url)))
  }

  const uploadCreate = async (url: URL, init: RequestInit): Promise<Response> => {
    allowParams(url, ['uploadType', 'fields'])
    if (required(url, 'uploadType') !== 'multipart') refuse('uploadType other than multipart not modelled for create')
    const boundary = /^multipart\/related; boundary=(\S+)$/.exec(new Headers(init.headers).get('Content-Type') ?? '')?.[1]
    if (!boundary) refuse('Content-Type must be multipart/related with a boundary')
    const parts = parseMultipart(await bodyBytes(init.body), boundary)
    if (parts.length !== 2) refuse(`multipart with ${parts.length} parts, expected 2`)
    const [meta, content] = parts
    if (!meta.headers['content-type']?.startsWith('application/json')) refuse('part 1 must be JSON metadata')
    const metadata: Record<string, unknown> = JSON.parse(decoder.decode(meta.body))
    checkKeys(metadata, ['name', 'parents'])
    const contentType = content.headers['content-type']
    if (!contentType) refuse('content part without Content-Type')
    const node = addNode(stringField(metadata, 'name'), contentType, parentsOf(metadata.parents), content.body)
    return json(project(node, fieldsOf(url)))
  }

  const uploadMedia = async (url: URL, id: string, init: RequestInit): Promise<Response> => {
    allowParams(url, ['uploadType'])
    if (required(url, 'uploadType') !== 'media') refuse('uploadType other than media not modelled for update')
    const node = mutable(id)
    if (node.mimeType === FOLDER) refuse('media upload to a folder not modelled')
    node.bytes = await bodyBytes(init.body)
    return json(project(node, DEFAULT_FIELDS))
  }

  const trashOne = (id: string, init: RequestInit): Response => {
    const node = mutable(id)
    const body = jsonFields(init, ['trashed'])
    if (typeof body.trashed !== 'boolean') refuse('trashed must be a boolean')
    node.trashed = body.trashed
    return json(project(node, DEFAULT_FIELDS))
  }

  const moveOne = (url: URL, id: string, init: RequestInit): Response => {
    allowParams(url, ['addParents', 'removeParents'])
    if (init.body) refuse('move with a body not modelled')
    const addId = required(url, 'addParents')
    const removeId = required(url, 'removeParents')
    if (`${addId}${removeId}`.includes(',')) refuse('several parents in one move not modelled')
    const node = mutable(id)
    if (!node.parents.includes(removeId)) throw new HttpError(403, 'forbidden', `File ${id} is not in folder ${removeId}.`)
    folder(addId)
    node.parents = [...new Set([...node.parents.filter(pid => pid !== removeId), addId])]
    return json(project(node, DEFAULT_FIELDS))
  }

  const route = async (method: string, url: URL, init: RequestInit): Promise<Response> => {
    if (new Headers(init.headers).get('Authorization') !== `Bearer ${token}`) throw new HttpError(401, 'authError', 'Invalid Credentials')
    if (url.origin !== API_ORIGIN) refuse(`host ${url.origin} not modelled`)
    const m = /^\/(drive|upload\/drive)\/v3\/files(?:\/([^/]+))?$/.exec(url.pathname)
    if (!m) refuse('path not modelled')
    const id = m[2] === undefined ? undefined : decodeURIComponent(m[2])
    if (m[1] === 'upload/drive') {
      if (id === undefined && method === 'POST') return uploadCreate(url, init)
      if (id !== undefined && method === 'PATCH') return uploadMedia(url, id, init)
      return refuse(`${method} not modelled on the upload path`)
    }
    if (id === undefined) {
      if (method === 'GET') return listFiles(url)
      if (method === 'POST') return createJson(url, init)
      return refuse(`${method} not modelled on the collection`)
    }
    if (method === 'GET') return getOne(url, id)
    if (method === 'PATCH') return url.search ? moveOne(url, id, init) : trashOne(id, init)
    return refuse(`${method} not modelled`)
  }

  const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const method = (init.method ?? 'GET').toUpperCase()
    const label = `${method} ${url.pathname}${url.search}`
    requests.push(label)
    try {
      return await route(method, url, init)
    } catch (error) {
      if (error instanceof HttpError) return errorResponse(error)
      const message = `FakeDrive: ${label}: ${error instanceof Error ? error.message : String(error)}`
      unsupported.push(message)
      throw new Error(message, { cause: error })
    }
  }

  const folderUnder = (parent: string, name: string): string => {
    const existing = [...nodes.values()].find(
      node => node.name === name && node.mimeType === FOLDER && node.parents.includes(parent) && !isTrashed(node)
    )
    return existing ? existing.id : addNode(name, FOLDER, [parent]).id
  }

  const seed = (path: string, text?: string): string => {
    const names = path.split('/')
    const fileName = text === undefined ? '' : (names.pop() ?? '')
    let parent = ROOT
    for (const name of names) parent = folderUnder(parent, name)
    return text === undefined ? parent : addNode(fileName, 'text/plain', [parent], encoder.encode(text)).id
  }

  const live = (): Node[] => [...nodes.values()].filter(node => !isTrashed(node))

  const fileAt = (path: string): Node => {
    const files = live().filter(node => node.mimeType !== FOLDER && pathOf(node) === path)
    if (files.length !== 1) throw new Error(`expected one live file at "${path}", found ${files.length}`)
    return files[0]
  }

  return {
    fetch: fetchFn,
    requests,
    unsupported,
    seed,
    hideMetadata: id => {
      hidden.add(id)
    },
    hideParents: id => {
      noParents.add(id)
    },
    setCreatedTime: (id, createdTime) => {
      findNode(id).createdTime = createdTime
    },
    paths: () => live().map(node => pathOf(node) + (node.mimeType === FOLDER ? '/' : '')).sort(),
    entriesAt: path =>
      live()
        .filter(node => pathOf(node) === path)
        .map(node => ({ id: node.id, mimeType: node.mimeType })),
    textAt: path => decoder.decode(fileAt(path).bytes),
    bytesAt: path => fileAt(path).bytes,
  }
}
