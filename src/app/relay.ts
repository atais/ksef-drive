import { DEFAULT_KSEF_API } from '../ksef/http'

export const SHARED_RELAY_URL: string = DEFAULT_KSEF_API ?? ''

export const RELAY_DEPLOY_URL =
  'https://deploy.workers.cloudflare.com/?url=https://github.com/ksef-drive/relay'

export const RELAY_REPO_URL = 'https://github.com/ksef-drive/relay'

export const RELAY_SEEN_KEY = 'ksef-drive-relay-seen'

// Only the default relay (no proxyUrl) is trusted without a prompt on a browser that never recorded one;
// any custom relay not seen here, even the first, needs an explicit click.
export function relayChanged(lastSeen: string | null, current: string): boolean {
  if (current === '') return lastSeen !== null && lastSeen !== ''
  return lastSeen !== current
}
