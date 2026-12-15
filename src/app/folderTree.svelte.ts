import { findFilesNamed, findFilesNamedIn } from '../gdrive/driveApi'
import { listYearMonthTree, type YearFolder } from './archive'
import { archiveSettings } from './archiveSettings.svelte'
import { session } from './session.svelte'

export class FolderTree {
  years = $state<YearFolder[]>([])
  loading = $state(true)
  private expanded = $state<Set<string>>(new Set())
  completeIds = $state<Set<string>>(new Set())

  isComplete(monthId: string): boolean {
    return this.completeIds.has(monthId)
  }

  mark(monthId: string, complete: boolean) {
    const next = new Set(this.completeIds)
    if (complete) next.add(monthId)
    else next.delete(monthId)
    this.completeIds = next
  }

  async refreshMonth(monthId: string) {
    const { accessToken } = session
    if (!accessToken) return
    try {
      const found = await findFilesNamed(accessToken, archiveSettings.completionName, monthId)
      this.mark(monthId, found.length > 0)
    } catch (error) {
      console.error('Failed to check komplet marker:', error)
    }
  }

  isExpanded(yearId: string): boolean {
    return this.expanded.has(yearId)
  }

  reveal(monthId: string) {
    const year = this.years.find((candidate) => candidate.months.some((month) => month.id === monthId))
    if (year && !this.expanded.has(year.id)) this.toggle(year.id)
  }

  toggle(yearId: string) {
    const next = new Set(this.expanded)
    if (!next.delete(yearId)) next.add(yearId)
    this.expanded = next
  }

  private async loadCompleteMonths(accessToken: string, monthIds: string[], isCancelled: () => boolean) {
    try {
      const markers = await findFilesNamedIn(accessToken, archiveSettings.completionName, monthIds)
      if (!isCancelled()) this.completeIds = new Set(markers.flatMap((file) => file.parents ?? []))
    } catch (error) {
      console.error('Failed to load komplet markers:', error)
    }
  }

  load(): () => void {
    const { accessToken, rootFolderId } = session
    if (!accessToken || !rootFolderId) {
      this.loading = false
      return () => {}
    }

    let cancelled = false
    listYearMonthTree(accessToken, rootFolderId)
      .then((tree) => {
        if (cancelled) return
        this.years = tree
        if (this.expanded.size === 0 && tree.length > 0) this.expanded = new Set([tree[0].id])
        const monthIds = tree.flatMap((year) => year.months.map((month) => month.id))
        void this.loadCompleteMonths(accessToken, monthIds, () => cancelled)
      })
      .catch((error) => console.error('Failed to load folder tree:', error))
      .finally(() => {
        if (!cancelled) this.loading = false
      })

    return () => (cancelled = true)
  }
}

export const folderTree = new FolderTree()
