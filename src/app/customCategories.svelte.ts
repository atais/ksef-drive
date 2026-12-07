import { categoriesStore } from './categoriesStore.svelte'
import { confirmAction } from './confirm.svelte'
import { i18n } from './i18n.svelte'
import type { CategoryKind } from './categories'

export class CustomCategoriesPage {
  name = $state('')
  kind = $state<CategoryKind>('sold')

  constructor() {
    categoriesStore.dismissRemoval()
  }

  async add() {
    const trimmed = this.name.trim()
    if (!trimmed) return
    await categoriesStore.add(trimmed, this.kind)
    if (!categoriesStore.error) this.name = ''
  }

  async remove(key: string) {
    if (categoriesStore.removalProblemFor(key)) return
    const files = await categoriesStore.countFiles(key)
    const confirmed = await confirmAction({
      title: i18n.t('customCategories.removeTitle', { key }),
      details: [
        files === null
          ? i18n.t('customCategories.couldNotCountFiles')
          : files > 0
            ? i18n.t('customCategories.filesWillBeDeleted', { n: files })
            : '',
        i18n.t('customCategories.pendingAgain'),
      ],
      confirmLabel: i18n.t('files.remove'),
      danger: true,
    })
    if (!confirmed) return
    await categoriesStore.remove(key)
  }
}
