import { deleteFile, ensureFolder, uploadFile, type DriveFile } from '../gdrive/driveApi'
import { listMonthCategories, type CategorySection } from './archive'
import { archiveSettings } from './archiveSettings.svelte'
import { categoriesStore } from './categoriesStore.svelte'
import { errorMessage } from './errors'
import { folderTree } from './folderTree.svelte'
import { i18n } from './i18n.svelte'
import { counterpartyName, formatAmount } from './invoiceDisplay'
import { invoiceFilename, invoiceRole, ksefNumberFromFilename } from './invoiceFiling'
import { invoicesDb } from './invoicesDbStore.svelte'
import { session } from './session.svelte'
import { TaskState } from './task.svelte'
import type { Category, CategoryKind } from './categories'

export interface FileRow {
  file: DriveFile
  category: string
  kind: CategoryKind
  issueDate: string
  counterparty: string
  gross: string
  vat: string
  previewable: boolean
  xmlId: string | null
  openUrl: string
  removing: boolean
}

const NONE = '-'

function newestFirst(a: FileRow, b: FileRow): number {
  return (
    Number(a.issueDate === NONE) - Number(b.issueDate === NONE) ||
    b.issueDate.localeCompare(a.issueDate) ||
    a.file.name.localeCompare(b.file.name)
  )
}
const UPLOADING = 'upload:'
const MARKING = 'mark-complete'

export class FilesStore {
  loading = $state(false)
  private folders = $state<CategorySection[]>([])
  private monthFolderId: string | null = null
  private task = new TaskState()

  readonly error = $derived(this.task.error)

  // Every category with a folder in the month, empty ones included: they're
  // still valid upload targets.
  readonly categories: Category[] = $derived(this.folders.map((section) => section.category))

  readonly rows: FileRow[] = $derived(
    this.folders.flatMap((section) => {
      const ids = new Map(section.files.map((f) => [f.name, f.id]))
      // Dot-files are the app's own copies (the invoice XML), not rows.
      return section.files
        .filter((file) => !file.name.startsWith('.'))
        .map((file) => ({
          ...this.toRow(file, section.category),
          xmlId: ids.get(invoiceFilename(ksefNumberFromFilename(file.name))) ?? null,
        }))
        .sort(newestFirst)
    })
  )

  private toRow(file: DriveFile, category: Category): FileRow {
    const entry = invoicesDb.entryForFilename(file.name)
    const invoice = entry?.metadata
    const role = invoice ? invoiceRole(invoice, session.ksefCredentials?.nip ?? '') : null
    return {
      file,
      category: category.key,
      kind: category.kind,
      issueDate: invoice?.issueDate ?? NONE,
      counterparty: (invoice && role ? counterpartyName(invoice, role) : undefined) ?? file.name,
      gross: invoice ? formatAmount(invoice.grossAmount, invoice.currency) : NONE,
      vat: invoice ? formatAmount(invoice.vatAmount, invoice.currency) : NONE,
      previewable: /\.pdf$/i.test(file.name),
      xmlId: null,
      openUrl: `https://drive.google.com/file/d/${file.id}/view`,
      removing: this.task.isBusy(file.id),
    }
  }

  load(folderId: string): () => void {
    const { accessToken } = session
    if (!accessToken) return () => {}

    this.loading = true
    this.task.clearError()
    this.folders = []
    this.monthFolderId = folderId

    let cancelled = false
    Promise.all([
      listMonthCategories(accessToken, folderId, categoriesStore.categories),
      invoicesDb.ensureLoaded(),
      folderTree.refreshMonth(folderId),
    ])
      .then(([sections]) => {
        if (!cancelled) this.folders = sections
      })
      .catch((error) => {
        if (!cancelled) this.task.error = errorMessage(error, i18n.t('files.failedLoadFiles'))
      })
      .finally(() => {
        if (!cancelled) this.loading = false
      })

    return () => (cancelled = true)
  }

  async remove(file: DriveFile) {
    await this.task.run(
      i18n.t('files.failedRemoveFile'),
      async () => {
        const { accessToken } = session.requireDrive()
        // The DB is loaded before anything is deleted: whether the file is filed is only known from it.
        // If it can't load, the file stays.
        await invoicesDb.ensureLoaded()
        const filed = invoicesDb.entryForFilename(file.name)
        await deleteFile(accessToken, file.id)
        const xmlId = this.rows.find((row) => row.file.id === file.id)?.xmlId
        if (xmlId) await deleteFile(accessToken, xmlId)
        this.folders = this.folders.map((section) => ({
          ...section,
          files: section.files.filter((candidate) => candidate.id !== file.id && candidate.id !== xmlId),
        }))
        if (filed) await invoicesDb.unfile([ksefNumberFromFilename(file.name)])
      },
      file.id
    )
  }

  async upload(category: Category, files: File[]) {
    const monthFolderId = this.monthFolderId
    if (!monthFolderId || files.length === 0) return
    await this.task.run(
      i18n.t('files.failedUpload'),
      async () => {
        const { accessToken } = session.requireDrive()
        const folder = await ensureFolder(accessToken, category.key, monthFolderId)
        const uploaded: DriveFile[] = []
        try {
          for (const file of files) uploaded.push(await uploadFile(accessToken, folder.id, file))
        } finally {
          this.folders = this.folders.map((section) =>
            section.category.key === category.key ? { ...section, files: [...section.files, ...uploaded] } : section
          )
        }
      },
      UPLOADING + category.key
    )
  }

  async markComplete() {
    const monthFolderId = this.monthFolderId
    if (!monthFolderId) return
    await this.task.run(
      i18n.t('files.failedMarkComplete'),
      async () => {
        const { accessToken } = session.requireDrive()
        const marker = new File([], archiveSettings.completionName, { type: 'text/plain' })
        await uploadFile(accessToken, monthFolderId, marker)
        folderTree.mark(monthFolderId, true)
      },
      MARKING
    )
  }

  readonly marking = $derived(this.task.isBusy(MARKING))

  isUploading(category: Category): boolean {
    return this.task.isBusy(UPLOADING + category.key)
  }
}

export const filesStore = new FilesStore()
