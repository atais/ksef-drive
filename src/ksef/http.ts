// Shared transport for the KSeF v2 API. In dev the requests go through the
// Vite proxy to dodge CORS; in production KSeF's API sends no CORS headers,
// so requests go through a Cloudflare Worker proxy instead (see worker/).

const KSEF_API = import.meta.env.DEV ? '/api/ksef' : import.meta.env.VITE_KSEF_API_BASE

export interface KsefRequest extends RequestInit {
  // Bearer token, when the endpoint needs one. Some endpoints take the
  // session token, others a short-lived operation token.
  token?: string
}

// A failed KSeF call. Callers decide on `status`, never on the message text.
export class KsefHttpError extends Error {
  readonly status: number
  // KSeF's own error code (e.g. 9105), when the body carries one.
  readonly exceptionCode: number | undefined

  constructor(status: number, body: string) {
    super(`KSEF ${status}${body ? ` - ${body}` : ''}`)
    this.status = status
    this.exceptionCode = exceptionCodeOf(body)
  }
}

function exceptionCodeOf(body: string): number | undefined {
  try {
    return JSON.parse(body).exception?.exceptionDetailList?.[0]?.exceptionCode
  } catch {
    return undefined
  }
}

// Generous for signing and polling calls. A request that hits it fails instead of hanging the login or a
// logout that waits on it.
const KSEF_TIMEOUT_MS = 30_000

// KSeF puts the useful part of a failure in the response body (exception
// codes, Polish-language detail), so it always gets folded into the error.
export async function ksefFetch(path: string, { token, headers, ...init }: KsefRequest = {}): Promise<Response> {
  const timeout = AbortSignal.timeout(KSEF_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(`${KSEF_API}${path}`, {
      ...init,
      signal: timeout,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    })
  } catch (error) {
    if (timeout.aborted) throw new Error(`KSEF request timed out after ${KSEF_TIMEOUT_MS / 1000} s`, { cause: error })
    throw error
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new KsefHttpError(response.status, body)
  }

  return response
}

export async function ksefFetchJson<T>(path: string, init?: KsefRequest): Promise<T> {
  const response = await ksefFetch(path, init)
  return response.json()
}
