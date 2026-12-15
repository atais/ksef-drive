import type { YearFolder } from './archive'
import type { View } from './navigation.svelte'

const PATHS: Record<View, string> = { invoices: 'ksef', files: 'drive', settings: 'settings' }

export interface Route {
  view: View
  month: string | null
}

function decode(segment: string | undefined): string | null {
  if (!segment) return null
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

// Null for any hash that is not one of the app's routes, so a stray anchor never changes the view.
export function parseRoute(hash: string): Route | null {
  const [path, month] = hash.replace(/^#\/?/, '').split('/')
  const view = (Object.keys(PATHS) as View[]).find((candidate) => PATHS[candidate] === path)
  if (!view) return null
  return { view, month: view === 'files' ? decode(month) : null }
}

export function routeHash(view: View, month: string | null): string {
  return `#/${PATHS[view]}${view === 'files' && month ? `/${encodeURIComponent(month)}` : ''}`
}

export function monthIdByName(years: YearFolder[], name: string | null): string | null {
  if (!name) return null
  for (const year of years) {
    const month = year.months.find((candidate) => candidate.name === name)
    if (month) return month.id
  }
  return null
}
