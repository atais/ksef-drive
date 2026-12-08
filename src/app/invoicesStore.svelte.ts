import { queryAllInvoicesMetadata, type InvoiceMetadata, type InvoiceQueryDateType } from '../ksef/invoiceApi'
import { categoriesStore } from './categoriesStore.svelte'
import { kindForRole, resolveCategory, type Category } from './categories'
import { confirmAction } from './confirm.svelte'
import { endOfDayUtc, isoDate, isoMonthsAgo, maxToDate, monthOptionsForDate } from './dates'
import { counterpartyName, formatAmount } from './invoiceDisplay'
import { i18n } from './i18n.svelte'
import {
  fileInvoice,
  invoiceMonthKey,
  invoiceRole,
  refileInvoice,
  unfileInvoice,
  type FilingTarget,
  type InvoiceRole,
} from './invoiceFiling'
import { unfiledEntry, type InvoiceDbEntry, type InvoicesDb } from './invoicesDb'
import { invoicesDb } from './invoicesDbStore.svelte'
import { session } from './session.svelte'
import { TaskState } from './task.svelte'

export type StatusFilter = 'pending' | 'added' | 'ignored' | 'all'

export function statusFilters(): { value: StatusFilter; label: string }[] {
  return [
    { value: 'pending', label: i18n.t('status.pending') },
    { value: 'added', label: i18n.t('status.added') },
    { value: 'ignored', label: i18n.t('status.ignored') },
    { value: 'all', label: i18n.t('status.all') },
  ]
}

export interface InvoiceRow {
  invoice: InvoiceMetadata
  entry: InvoiceDbEntry
  role: InvoiceRole
  counterparty: string | undefined
  gross: string
  vat: string
  categoryOptions: Category[]
  category: string
  monthOptions: string[]
  saving: boolean
}

function matchesFilter(entry: InvoiceDbEntry, filter: StatusFilter): boolean {
  if (filter === 'pending') return !entry.accepted && !entry.ignored
  if (filter === 'added') return entry.accepted
  if (filter === 'ignored') return entry.ignored
  return true
}

export class InvoicesStore {
  dateType = $state<InvoiceQueryDateType>('Invoicing')
  from = $state(isoMonthsAgo(3))
  to = $state('')
  readonly maxTo = $derived(maxToDate(this.from))
  statusFilter = $state<StatusFilter>('pending')

  syncing = $state(false)
  // Picks live here: an entry's `category` stays empty until its XML is on Drive.
  private drafts = $state<Record<string, string>>({})
  private task = new TaskState()

  readonly loadingDb = $derived(invoicesDb.loading)
  readonly dbLoaded = $derived(invoicesDb.loaded)
  readonly error = $derived(this.task.error)

  readonly rows = $derived(
    Object.values(invoicesDb.entries)
      .filter((entry) => matchesFilter(entry, this.statusFilter))
      .sort((a, b) => (a.metadata.issueDate < b.metadata.issueDate ? 1 : -1))
      .map((entry) => this.toRow(entry))
  )

  readonly acceptColumnLabel = $derived(
    this.statusFilter === 'added' ? i18n.t('invoices.acceptColumn.added') : i18n.t('invoices.acceptColumn.default')
  )
  readonly ignoreColumnLabel = $derived(
    this.statusFilter === 'ignored' ? i18n.t('invoices.ignoreColumn.ignored') : i18n.t('invoices.ignoreColumn.default')
  )

  private toRow(entry: InvoiceDbEntry): InvoiceRow {
    const invoice = entry.metadata
    const role = invoiceRole(invoice, session.ksefCredentials?.nip ?? '')
    return {
      invoice,
      entry,
      role,
      counterparty: counterpartyName(invoice, role),
      gross: formatAmount(invoice.grossAmount, invoice.currency),
      vat: formatAmount(invoice.vatAmount, invoice.currency),
      categoryOptions: categoriesStore.ofKind(kindForRole(role)),
      category: this.categoryFor(entry, role),
      monthOptions: monthOptionsForDate(invoice.issueDate),
      saving: this.task.isBusy(invoice.ksefNumber),
    }
  }

  private categoryFor(entry: InvoiceDbEntry, role: InvoiceRole): string {
    const preferred = entry.category ?? this.drafts[entry.metadata.ksefNumber]
    return resolveCategory(categoriesStore.categories, kindForRole(role), preferred) ?? preferred ?? ''
  }

  private draftCategory(ksefNumber: string, category: string | null) {
    if (!category) return
    this.drafts = { ...this.drafts, [ksefNumber]: category }
  }

  private filingTarget(
    entry: InvoiceDbEntry,
    rootFolderId: string,
    { monthKey = entry.monthKey, category }: { monthKey?: string; category?: string } = {}
  ): FilingTarget {
    const folder = category ?? entry.category
    if (!folder) throw new Error(i18n.t('invoices.notFiled'))
    return { rootFolderId, monthKey, category: folder }
  }

  setFrom(value: string) {
    this.from = value
    this.to = this.clampTo(this.to)
  }

  setTo(value: string) {
    this.to = this.clampTo(value)
  }

  private clampTo(value: string): string {
    if (!this.maxTo) return value
    const effective = value || isoDate(new Date())
    if (effective > this.maxTo) return this.maxTo
    if (effective < this.from) return this.from
    return value
  }

  load() {
    return this.task.run(i18n.t('invoices.failedLoadDb'), () => invoicesDb.load())
  }

  async sync() {
    // The "to" input clamps on blur; a sync can start before that blur, so the range is clamped here too.
    this.to = this.clampTo(this.to)
    this.syncing = true
    await this.task.run(i18n.t('invoices.failedSync'), async () => {
      const sessionToken = session.requireKsefSession()
      const fetched = await queryAllInvoicesMetadata(sessionToken, {
        dateType: this.dateType,
        from: new Date(this.from).toISOString(),
        to: this.to ? endOfDayUtc(this.to) : undefined,
      })

      const next: InvoicesDb = { ...invoicesDb.entries }
      for (const invoice of fetched) {
        const existing = next[invoice.ksefNumber]
        next[invoice.ksefNumber] = existing
          ? { ...existing, metadata: invoice }
          : {
              metadata: invoice,
              accepted: false,
              ignored: false,
              monthKey: invoiceMonthKey(invoice),
              category: null,
            }
      }

      await invoicesDb.replaceAll(next)
    })
    this.syncing = false
  }

  async accept(row: InvoiceRow) {
    const { entry, category } = row
    const ksefNumber = entry.metadata.ksefNumber
    await this.task.run(
      i18n.t('invoices.failedFile'),
      async () => {
        invoicesDb.requireLoaded()
        const { accessToken, rootFolderId } = session.requireDrive()
        const sessionToken = session.requireKsefSession()
        if (!category) throw new Error(i18n.t('invoices.noCategoryToFile'))
        await fileInvoice(
          accessToken,
          sessionToken,
          ksefNumber,
          this.filingTarget(entry, rootFolderId, { category })
        )
        await invoicesDb.save({ ...entry, category, accepted: true })
      },
      ksefNumber
    )
  }

  async unaccept(entry: InvoiceDbEntry) {
    const ksefNumber = entry.metadata.ksefNumber
    const confirmed = await confirmAction({
      title: i18n.t('invoices.removeConfirmTitle'),
      details: [`Its XML in ${entry.category} will be deleted; the invoice goes back to pending.`],
      confirmLabel: i18n.t('invoices.removeConfirmLabel'),
      danger: true,
    })
    if (!confirmed) return

    await this.task.run(
      i18n.t('invoices.failedRemove'),
      async () => {
        invoicesDb.requireLoaded()
        const { accessToken, rootFolderId } = session.requireDrive()
        await unfileInvoice(accessToken, ksefNumber, this.filingTarget(entry, rootFolderId))
        this.draftCategory(ksefNumber, entry.category)
        await invoicesDb.unfileOne(entry)
      },
      ksefNumber
    )
  }

  async ignore(entry: InvoiceDbEntry) {
    const ksefNumber = entry.metadata.ksefNumber
    if (entry.accepted) {
      const confirmed = await confirmAction({
        title: i18n.t('invoices.ignoreConfirmTitle'),
        details: [`It is filed in ${entry.category}; that XML will be deleted from Google Drive.`],
        confirmLabel: i18n.t('invoices.ignoreConfirmLabel'),
        danger: true,
      })
      if (!confirmed) return
    }

    await this.task.run(
      i18n.t('invoices.failedIgnore'),
      async () => {
        invoicesDb.requireLoaded()
        if (entry.accepted) {
          const { accessToken, rootFolderId } = session.requireDrive()
          await unfileInvoice(accessToken, ksefNumber, this.filingTarget(entry, rootFolderId))
          this.draftCategory(ksefNumber, entry.category)
        }
        await invoicesDb.save({ ...unfiledEntry(entry), ignored: true })
      },
      ksefNumber
    )
  }

  async restore(entry: InvoiceDbEntry) {
    await this.task.run(
      i18n.t('invoices.failedRestore'),
      () => invoicesDb.save({ ...entry, ignored: false }),
      entry.metadata.ksefNumber
    )
  }

  private async refile(entry: InvoiceDbEntry, change: { monthKey?: string; category?: string }) {
    const monthKey = change.monthKey ?? entry.monthKey
    const category = change.category ?? entry.category
    if (monthKey === entry.monthKey && category === entry.category) return

    await this.task.run(
      i18n.t('invoices.failedMove'),
      async () => {
        invoicesDb.requireLoaded()
        if (entry.accepted) {
          const { accessToken, rootFolderId } = session.requireDrive()
          await refileInvoice(
            accessToken,
            entry.metadata.ksefNumber,
            this.filingTarget(entry, rootFolderId),
            this.filingTarget(entry, rootFolderId, { monthKey, category: change.category })
          )
        }
        await invoicesDb.save({ ...entry, monthKey, category })
      },
      entry.metadata.ksefNumber
    )
  }

  setMonth(entry: InvoiceDbEntry, monthKey: string) {
    return this.refile(entry, { monthKey })
  }

  async setCategory(entry: InvoiceDbEntry, category: string) {
    if (!entry.accepted) {
      this.draftCategory(entry.metadata.ksefNumber, category)
      return
    }
    await this.refile(entry, { category })
  }
}
