// Null for anything but a plain https URL; a trailing slash is stripped because request paths start with one.
export function normalizeRelayUrl(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
  return url.href.replace(/\/+$/, '')
}
