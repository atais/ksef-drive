const KSEF_API = import.meta.env.DEV ? '/api/ksef' : import.meta.env.VITE_KSEF_API_BASE

export interface KsefRequest extends RequestInit {
  token?: string
}

export class KsefHttpError extends Error {
  readonly status: number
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

const KSEF_TIMEOUT_MS = 30_000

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
