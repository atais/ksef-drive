<script lang="ts">
  import { Icon, Trash, ArrowPath, Check, Eye, EyeSlash, DocumentMagnifyingGlass } from 'svelte-hero-icons'
  import { kindForRole } from './app/categories'
  import { kindBadge, kindSelect } from './app/categoryStyle'
  import { PdfPreview, ksefPdf } from './app/invoicePreview.svelte'
  import { InvoicesStore, statusFilters, type InvoiceRow, type StatusFilter } from './app/invoicesStore.svelte'
  import { i18n } from './app/i18n.svelte'
  import ErrorBanner from './ErrorBanner.svelte'
  import PdfPreviewModal from './PdfPreviewModal.svelte'
  import Spinner from './Spinner.svelte'

  const store = new InvoicesStore()
  const preview = new PdfPreview()
  const STATUS_FILTERS = $derived(statusFilters())

  void store.load()
</script>

{#snippet removeButton(row: InvoiceRow)}
  <button
    type="button"
    onclick={() => store.unaccept(row.entry)}
    disabled={row.saving}
    title={i18n.t('invoices.removeFromDrive')}
    aria-label={i18n.t('invoices.removeFromDrive')}
    class="btn btn-icon btn-danger"
  >
    <Icon src={Trash} class="w-4 h-4" />
  </button>
{/snippet}

{#snippet restoreButton(row: InvoiceRow)}
  <button
    type="button"
    onclick={() => store.restore(row.entry)}
    disabled={row.saving}
    title={i18n.t('invoices.restore')}
    aria-label={i18n.t('invoices.restore')}
    class="btn btn-icon btn-primary"
  >
    <Icon src={Eye} class="w-4 h-4" />
  </button>
{/snippet}

<div class="bg-white rounded-xl">
  <div class="flex flex-wrap gap-4 mb-6 items-end">
    <div>
      <label for="from" class="block text-xs font-semibold text-gray-600 mb-1">{i18n.t('invoices.from')}</label>
      <input
        id="from"
        type="date"
        value={store.from}
        oninput={(e) => (store.from = (e.target as HTMLInputElement).value)}
        onblur={(e) => store.setFrom((e.target as HTMLInputElement).value)}
        class="px-3 py-2 text-sm rounded-lg border border-gray-300 bg-white text-gray-900"
      />
    </div>
    <div>
      <label for="to" class="block text-xs font-semibold text-gray-600 mb-1">{i18n.t('invoices.to')}</label>
      <input
        id="to"
        type="date"
        min={store.from}
        max={store.maxTo}
        value={store.to}
        oninput={(e) => (store.to = (e.target as HTMLInputElement).value)}
        onblur={(e) => {
          const input = e.target as HTMLInputElement
          // Clamp on blur: an input event fires for every intermediate date while a year is typed.
          store.setTo(input.value)
          // Svelte skips the DOM update when the state string is unchanged, so a clamped value is written back here.
          input.value = store.to
        }}
        class="px-3 py-2 text-sm rounded-lg border border-gray-300 bg-white text-gray-900"
      />
    </div>
    <button
      type="button"
      onclick={() => store.sync()}
      disabled={store.syncing || !store.dbLoaded || !store.from}
      class="btn btn-sm btn-primary"
    >
      {store.syncing ? i18n.t('invoices.syncing') : i18n.t('invoices.sync')}
    </button>
    <div class="inline-flex rounded-lg border border-gray-300 overflow-hidden ml-auto">
      {#each STATUS_FILTERS as option (option.value)}
        <button
          type="button"
          onclick={() => (store.statusFilter = option.value as StatusFilter)}
          class="px-4 py-2 text-sm font-semibold transition-colors {store.statusFilter === option.value
            ? 'bg-blue-600 text-white'
            : 'bg-white text-gray-600 hover:bg-gray-50'}"
        >
          {option.label}
        </button>
      {/each}
    </div>
  </div>

  <div class="mb-4">
    <ErrorBanner message={store.error} />
  </div>

  {#if store.loadingDb}
    <Spinner label={i18n.t('invoices.loading')} />
  {:else if store.rows.length === 0}
    <div class="text-center py-12">
      <p class="text-gray-600 font-medium">{i18n.t('invoices.noInvoices')}</p>
      <p class="text-gray-500 text-sm">{i18n.t('invoices.noInvoicesHint')}</p>
    </div>
  {:else}
    <div class="overflow-x-auto">
      <table class="w-full">
        <thead>
          <tr class="border-b border-gray-200">
            <th class="th">{i18n.t('invoices.issueDate')}</th>
            <th class="th">{i18n.t('invoices.entity')}</th>
            <th class="th text-right">{i18n.t('invoices.gross')}</th>
            <th class="th text-right">{i18n.t('invoices.vat')}</th>
            <th class="th text-center">{i18n.t('invoices.preview')}</th>
            {#if store.columns.includes('category') || store.columns.includes('allCategory')}
            <th class="th">{i18n.t('invoices.category')}</th>
            {/if}
            {#if store.columns.includes('accept')}
            <th class="th text-center">{store.acceptColumnLabel}</th>
            {/if}
            {#if store.columns.includes('ignore')}
            <th class="th text-center">{store.ignoreColumnLabel}</th>
            {/if}
            {#if store.columns.includes('action')}
            <th class="th text-center">{store.actionColumnLabel}</th>
            {/if}
          </tr>
        </thead>
        <tbody>
          {#each store.rows as row (row.invoice.ksefNumber)}
            <tr class="border-b border-gray-100 hover:bg-gray-50 transition-colors">
              <td class="td text-gray-600">{row.invoice.issueDate}</td>
              <td class="td">{row.counterparty}</td>
              <td class="td text-right">{row.gross}</td>
              <td class="td text-right">{row.vat}</td>
              <td class="py-4 px-4">
                <div class="flex items-center justify-center">
                  <button
                    type="button"
                    onclick={() => preview.open(row.invoice.ksefNumber, ksefPdf(row.invoice.ksefNumber))}
                    title={i18n.t('invoices.previewInvoice')}
                    aria-label={i18n.t('invoices.previewInvoice')}
                    class="btn btn-icon btn-ghost"
                  >
                    <Icon src={DocumentMagnifyingGlass} class="w-4 h-4" />
                  </button>
                </div>
              </td>
              {#if store.columns.includes('allCategory')}
              <td class="py-4 px-4">
                {#if row.allCell?.ignored}
                  <span class="px-2 py-0.5 text-xs font-semibold rounded-full bg-gray-100 text-gray-600">{row.allCell.text}</span>
                {:else if row.allCell}
                  <div class="flex items-center gap-2">
                    <span
                      class="px-2 py-0.5 text-xs font-semibold rounded-full {kindBadge(kindForRole(row.role))}"
                      title={i18n.t('invoices.filedTo', { category: row.allCell.text })}
                    >
                      {row.allCell.text}
                    </span>
                    <span class="text-xs text-gray-500">{row.allCell.month}</span>
                  </div>
                {:else}
                  <span class="text-xs text-gray-400">-</span>
                {/if}
              </td>
              {:else if store.columns.includes('category')}
              <td class="py-4 px-4">
                <div class="flex items-center gap-2">
                  {#if row.categoryOptions.length > 1}
                    <select
                      value={row.category}
                      onchange={(e) => store.setCategory(row.entry, (e.target as HTMLSelectElement).value)}
                      title={i18n.t('invoices.filingCategory')}
                      class="px-2 py-1 text-xs font-semibold rounded-lg border {kindSelect(kindForRole(row.role))}"
                    >
                      {#each row.categoryOptions as option (option.key)}
                        <option value={option.key}>{option.key}</option>
                      {/each}
                    </select>
                  {:else}
                    <span
                      class="px-2 py-0.5 text-xs font-semibold rounded-full {kindBadge(kindForRole(row.role))}"
                      title={i18n.t('invoices.filedTo', { category: row.category })}
                    >
                      {row.category}
                    </span>
                  {/if}
                  <select
                    value={row.entry.monthKey}
                    onchange={(e) => store.setMonth(row.entry, (e.target as HTMLSelectElement).value)}
                    class="px-2 py-1 text-xs rounded-lg border border-gray-300 bg-white text-gray-900"
                  >
                    {#each row.monthOptions as option (option)}
                      <option value={option}>{option}</option>
                    {/each}
                  </select>
                </div>
              </td>
              {/if}
              {#if store.columns.includes('accept')}
              <td class="py-4 px-4">
                <div class="flex items-center justify-center">
                  {#if row.allAction === 'restore'}
                    <span class="text-xs text-gray-400">-</span>
                  {:else if row.allAction === 'remove'}
                    {@render removeButton(row)}
                  {:else if row.allAction === null}
                    <button
                      type="button"
                      onclick={() => store.accept(row)}
                      disabled={row.saving}
                      title={i18n.t('invoices.add')}
                      aria-label={i18n.t('invoices.add')}
                      class="btn btn-icon btn-success"
                    >
                      <Icon src={row.saving ? ArrowPath : Check} class="w-4 h-4 {row.saving ? 'animate-spin' : ''}" />
                    </button>
                  {/if}
                </div>
              </td>
              {/if}
              {#if store.columns.includes('ignore')}
              <td class="py-4 px-4">
                <div class="flex items-center justify-center">
                  {#if row.allAction === 'restore'}
                    {@render restoreButton(row)}
                  {:else if row.allAction === null}
                    <button
                      type="button"
                      onclick={() => store.ignore(row.entry)}
                      disabled={row.saving}
                      title={i18n.t('invoices.ignore')}
                      aria-label={i18n.t('invoices.ignore')}
                      class="btn btn-icon btn-neutral"
                    >
                      <Icon src={EyeSlash} class="w-4 h-4" />
                    </button>
                  {/if}
                </div>
              </td>
              {/if}
              {#if store.columns.includes('action')}
              <td class="py-4 px-4">
                <div class="flex items-center justify-center">
                  {#if row.allAction === 'remove'}
                    {@render removeButton(row)}
                  {:else if row.allAction === 'restore'}
                    {@render restoreButton(row)}
                  {/if}
                </div>
              </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<PdfPreviewModal {preview} />
