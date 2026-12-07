import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Google Identity Services is a browser script. The test stands in for the one
// `window.google` call requestGoogleAccessToken makes, and drives its callbacks.
type TokenConfig = {
  callback: (response: { access_token: string; error?: string }) => void
  error_callback?: (error: { type: string }) => void
}

let requestGoogleAccessToken: typeof import('../../src/gdrive/googleAuth').requestGoogleAccessToken
let config: TokenConfig | undefined

beforeEach(async () => {
  config = undefined
  vi.stubGlobal('window', {
    google: {
      accounts: {
        oauth2: {
          initTokenClient: (received: TokenConfig) => {
            config = received
            return { requestAccessToken: () => {} }
          },
        },
      },
    },
  })
  vi.resetModules()
  ;({ requestGoogleAccessToken } = await import('../../src/gdrive/googleAuth'))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// Resolves to the login outcome, or to 'still pending' after 50 ms.
async function outcomeOf(login: Promise<string>): Promise<string> {
  const settled = login.then(
    (token) => `resolved ${token}`,
    (error: Error) => error.message
  )
  return Promise.race([settled, new Promise<string>((resolve) => setTimeout(() => resolve('still pending'), 50))])
}

describe('requestGoogleAccessToken', () => {
  // Before the fix: no error_callback was registered, so a closed popup never settled and the
  // login spinner ran forever.
  it('rejects when the Google popup is closed, instead of never settling', async () => {
    const login = requestGoogleAccessToken('client-id', 'scope')
    await vi.waitFor(() => expect(config).toBeDefined())
    config!.error_callback?.({ type: 'popup_closed' })

    expect(await outcomeOf(login)).toBe('Google login failed: popup_closed')
  })

  it('resolves with the access token on success', async () => {
    const login = requestGoogleAccessToken('client-id', 'scope')
    await vi.waitFor(() => expect(config).toBeDefined())
    config!.callback({ access_token: 'tok' })

    await expect(login).resolves.toBe('tok')
  })
})
