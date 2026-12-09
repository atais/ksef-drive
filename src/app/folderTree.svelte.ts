import { findFilesNamed } from '../gdrive/driveApi'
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

  toggle(yearId: string) {
    const next = new Set(this.expanded)
    if (!next.delete(yearId)) next.add(yearId)
    this.expanded = next
  }

  load(): () => void {
    const { accessToken, rootFolderId } = session
    if (!accessToken || !rootFolderId) return () => {}

    let cancelled = false
    findFilesNamed(accessToken, archiveSettings.completionName)
      .then((files) => {
        if (!cancelled) this.completeIds = new Set(files.flatMap((file) => file.parents ?? []))
      })
      .catch((error) => console.error('Failed to load komplet markers:', error))

    listYearMonthTree(accessToken, rootFolderId)
      .then((tree) => {
        if (cancelled) return
        this.years = tree
        if (this.expanded.size === 0 && tree.length > 0) this.expanded = new Set([tree[0].id])
      })
      .catch((error) => console.error('Failed to load folder tree:', error))
      .finally(() => {
        if (!cancelled) this.loading = false
      })

    return () => (cancelled = true)
  }
}

export const folderTree = new FolderTree()
