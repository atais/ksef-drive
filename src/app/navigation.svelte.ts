import { session } from './session.svelte'
import { i18n } from './i18n.svelte'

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
  selectedFolderId = $state<string | null>(null)

  readonly currentView: View = $derived(session.ksefCredentials ? this.view : 'settings')

  readonly activeView: ActiveView = $derived.by(() => {
    if (this.currentView !== 'invoices') return this.currentView
    return session.ksefSessionToken ? 'invoices' : 'connecting'
  })

  readonly highlightedFolderId = $derived(this.currentView === 'files' ? this.selectedFolderId : null)

  go(view: View) {
    this.view = view
  }

  toggleSidebar() {
    this.sidebarOpen = !this.sidebarOpen
  }

  closeSidebar() {
    this.sidebarOpen = false
  }

  selectFolder(folderId: string) {
    this.selectedFolderId = folderId
    this.view = 'files'
    this.sidebarOpen = false
  }
}

export const navigation = new Navigation()
