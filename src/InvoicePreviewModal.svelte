<script lang="ts">
  import { Icon, XMark } from 'svelte-hero-icons'
  import type { InvoicePreview } from './app/invoicePreview.svelte'
  import { i18n } from './app/i18n.svelte'
  import { parseInvoiceXml, type ParsedInvoice } from './ksef/invoiceXmlParser'
  import { formatXml } from './ksef/xmlFormat'

  interface Props {
    // The modal owns its own open/closed rendering, so a page can mount it
    // unconditionally and just hand over the preview state.
    preview: InvoicePreview
  }

  let { preview }: Props = $props()

  const invoice = $derived<ParsedInvoice | null>(preview.xml ? parseInvoiceXml(preview.xml) : null)

  let view = $state<'invoice' | 'xml'>('invoice')
  const formattedXml = $derived(preview.xml && view === 'xml' ? formatXml(preview.xml) : '')

  function onClose() {
    view = 'invoice'
    preview.close()
  }

  function handleBackdropClick(e: MouseEvent) {
    if (e.target === e.currentTarget) onClose()
  }

  function handleKeydown(e: KeyboardEvent) {
    if (preview.isOpen && e.key === 'Escape') onClose()
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if preview.isOpen}
<div
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
  onclick={handleBackdropClick}
  role="presentation"
>
  <div class="relative bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[85vh] overflow-y-auto">
    <button
      type="button"
      onclick={onClose}
      aria-label={i18n.t('preview.close')}
      class="btn btn-icon btn-ghost absolute top-2 right-2"
    >
      <Icon src={XMark} class="w-5 h-5" />
    </button>

    <div class="p-6">
      {#if preview.loading}
        <p class="text-gray-600 text-sm text-center py-8">{i18n.t('preview.loading')}</p>
      {:else if preview.error}
        <p class="text-red-700 text-sm text-center py-8">{preview.error}</p>
      {:else if invoice}
        <div class="flex gap-1 mb-4" role="tablist">
          {#each ['invoice', 'xml'] as const as tab (tab)}
            <button
              type="button"
              role="tab"
              aria-selected={view === tab}
              onclick={() => (view = tab)}
              class="btn btn-ghost text-sm {view === tab ? 'font-semibold underline' : ''}"
            >{i18n.t(tab === 'xml' ? 'preview.xml' : 'preview.rendered')}</button>
          {/each}
        </div>

        {#if view === 'xml'}
          <pre class="text-xs text-gray-900 bg-gray-50 rounded p-3 overflow-auto max-h-[65vh] whitespace-pre">{formattedXml}</pre>
        {:else}
        <div class="text-center mb-4">
          <p class="text-xs font-semibold text-gray-500 uppercase tracking-wide">{i18n.t('preview.invoice')} {invoice.formCode ?? ''}</p>
          <p class="text-lg font-bold text-gray-900">{invoice.invoiceNumber}</p>
          <p class="text-xs text-gray-500">
            {i18n.t('preview.issued')} {invoice.issueDate ?? '-'}{invoice.placeOfIssue ? `, ${invoice.placeOfIssue}` : ''}
          </p>
        </div>

        <div class="grid grid-cols-2 gap-6 mb-6">
          <div>
            <p class="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{i18n.t('preview.seller')}</p>
            <p class="text-sm font-medium text-gray-900">{invoice.seller.name}</p>
            <p class="text-sm text-gray-600">{i18n.t('preview.nip')}: {invoice.seller.nip}</p>
            {#if invoice.seller.address}<p class="text-sm text-gray-600">{invoice.seller.address}</p>{/if}
            {#if invoice.seller.email}<p class="text-sm text-gray-600">{invoice.seller.email}</p>{/if}
            {#if invoice.seller.phone}<p class="text-sm text-gray-600">{invoice.seller.phone}</p>{/if}
          </div>
          <div>
            <p class="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{i18n.t('preview.buyer')}</p>
            <p class="text-sm font-medium text-gray-900">{invoice.buyer.name}</p>
            <p class="text-sm text-gray-600">{i18n.t('preview.nip')}: {invoice.buyer.nip}</p>
            {#if invoice.buyer.address}<p class="text-sm text-gray-600">{invoice.buyer.address}</p>{/if}
          </div>
        </div>

        <table class="w-full mb-6 text-sm">
          <thead>
            <tr class="border-b border-gray-200">
              <th class="text-left py-2 font-semibold text-gray-600">#</th>
              <th class="text-left py-2 font-semibold text-gray-600">{i18n.t('preview.item')}</th>
              <th class="text-right py-2 font-semibold text-gray-600">{i18n.t('preview.qty')}</th>
              <th class="text-right py-2 font-semibold text-gray-600">{i18n.t('preview.unitPrice')}</th>
              <th class="text-right py-2 font-semibold text-gray-600">{i18n.t('preview.net')}</th>
              <th class="text-right py-2 font-semibold text-gray-600">{i18n.t('preview.vatPercent')}</th>
            </tr>
          </thead>
          <tbody>
            {#each invoice.lines as line, index (index)}
              <tr class="border-b border-gray-100">
                <td class="py-2 text-gray-600">{line.lp}</td>
                <td class="py-2 text-gray-900">{line.name}</td>
                <td class="py-2 text-right text-gray-900">{line.quantity} {line.unit}</td>
                <td class="py-2 text-right text-gray-900">{line.unitPrice}{line.unitPriceGross ? ` (${i18n.t('preview.gross').toLowerCase()})` : ''}</td>
                <td class="py-2 text-right text-gray-900">{line.netAmount}</td>
                <td class="py-2 text-right text-gray-900">{line.vatRate}</td>
              </tr>
            {/each}
          </tbody>
        </table>

        <div class="flex justify-end mb-6">
          <div class="w-64 space-y-1 text-sm">
            <div class="flex justify-between">
              <span class="text-gray-600">{i18n.t('preview.net')}</span>
              <span class="text-gray-900">{invoice.netTotal} {invoice.currency}</span>
            </div>
            <div class="flex justify-between">
              <span class="text-gray-600">{i18n.t('files.vat')}</span>
              <span class="text-gray-900">{invoice.vatTotal} {invoice.currency}</span>
            </div>
            <div class="flex justify-between font-semibold border-t border-gray-200 pt-1">
              <span class="text-gray-900">{i18n.t('preview.gross')}</span>
              <span class="text-gray-900">{invoice.grossTotal} {invoice.currency}</span>
            </div>
          </div>
        </div>

        {#if invoice.payment.bankAccount || invoice.payment.dueDate}
          <div class="border-t border-gray-200 pt-4">
            <p class="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{i18n.t('preview.payment')}</p>
            {#if invoice.payment.dueDate}<p class="text-sm text-gray-600">{i18n.t('preview.due')}: {invoice.payment.dueDate}</p>{/if}
            {#if invoice.payment.bankAccount}
              <p class="text-sm text-gray-600">
                {invoice.payment.bankAccount} {invoice.payment.bankName ? `(${invoice.payment.bankName})` : ''}
              </p>
            {/if}
          </div>
        {/if}
        {/if}
      {/if}
    </div>
  </div>
</div>
{/if}
