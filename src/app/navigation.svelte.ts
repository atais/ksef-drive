import { session } from './session.svelte'
import { i18n } from './i18n.svelte'
import { folderTree } from './folderTree.svelte'
import { monthIdByName, parseRoute, routeHash } from './route'

export type View = 'settings' | 'invoices' | 'files'

export function navItems(): { id: View; label: string }[] {
  return [
    { id: 'invoices', label: i18n.t('nav.ksef') },
    { id: 'files', label: i18n.t('nav.drive') },
    { id: 'settings', label: i18n.t('nav.settings') },
  ]
}

export type ActiveView = View | 'connecting'

export class Navigation {
  view = $state<View>('invoices')
  sidebarOpen = $state(false)
  selectedMonthName = $state<string | null>(null)

  // Months are kept by name so a URL still means the same month in the next session.
  readonly selectedFolderId: string | null = $derived(monthIdByName(folderTree.years, this.selectedMonthName))

  readonly currentView: View = $derived(session.ksefCredentials ? this.view : 'settings')

  readonly activeView: ActiveView = $derived.by(() => {
    if (this.currentView !== 'invoices') return this.currentView
    return session.ksefSessionToken ? 'invoices' : 'connecting'
  })

  readonly highlightedFolderId = $derived(this.currentView === 'files' ? this.selectedFolderId : null)

  constructor() {
    if (typeof window === 'undefined') return
    this.readHash()
    window.addEventListener('hashchange', () => this.readHash())
  }

  private readHash() {
    const route = parseRoute(window.location.hash)
    if (!route) return
    this.view = route.view
    if (route.month) this.selectedMonthName = route.month
  }

  private writeHash() {
    if (typeof window === 'undefined') return
    const next = routeHash(this.view, this.selectedMonthName)
    if (window.location.hash !== next) window.location.hash = next
  }

  // Puts the current view in the address bar on sign-in without adding a history entry.
  syncUrl() {
    if (typeof window === 'undefined' || parseRoute(window.location.hash)) return
    window.history.replaceState(null, '', routeHash(this.view, this.selectedMonthName))
  }

  go(view: View) {
    this.view = view
    this.writeHash()
  }

  toggleSidebar() {
    this.sidebarOpen = !this.sidebarOpen
  }

  closeSidebar() {
    this.sidebarOpen = false
  }

  selectMonth(name: string) {
    this.selectedMonthName = name
    this.view = 'files'
    this.sidebarOpen = false
    this.writeHash()
  }
}

export const navigation = new Navigation()
