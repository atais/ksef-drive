// KSeF's API sends no CORS headers.
export const DEFAULT_KSEF_API = import.meta.env.DEV ? '/api/ksef' : import.meta.env.VITE_KSEF_API_BASE
let ksefApi = DEFAULT_KSEF_API

// A user's own relay replaces the default; undefined restores it.
export function setKsefApiBase(url?: string) {
  ksefApi = url || DEFAULT_KSEF_API
}

export interface KsefRequest extends RequestInit {
  token?: string
}

export class KsefHttpError extends Error {
  readonly status: number

  constructor(status: number, body: string) {
    super(`KSEF ${status}${body ? ` - ${body}` : ''}`)
    this.status = status
  }
}

const KSEF_TIMEOUT_MS = 30_000

// KSeF puts the useful part of a failure in the response body (exception codes, Polish-language detail).
export async function ksefFetch(path: string, { token, headers, ...init }: KsefRequest = {}): Promise<Response> {
  const timeout = AbortSignal.timeout(KSEF_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(`${ksefApi}${path}`, {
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
