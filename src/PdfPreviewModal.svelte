<script lang="ts">
  import { Icon, XMark } from 'svelte-hero-icons'
  import type { PdfPreview } from './app/invoicePreview.svelte'
  import { i18n } from './app/i18n.svelte'

  let { preview }: { preview: PdfPreview } = $props()
</script>

<svelte:window onkeydown={(e) => preview.isOpen && e.key === 'Escape' && preview.close()} />

{#if preview.isOpen}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    onclick={(e) => e.target === e.currentTarget && preview.close()}
    role="presentation"
  >
    <div class="relative bg-white rounded-xl shadow-xl w-full max-w-4xl h-[90vh] overflow-hidden">
      <button
        type="button"
        onclick={() => preview.close()}
        aria-label={i18n.t('preview.close')}
        class="btn btn-icon btn-ghost absolute top-2 right-2 bg-white"
      >
        <Icon src={XMark} class="w-5 h-5" />
      </button>
      {#if preview.loading}
        <p class="text-gray-600 text-sm text-center py-8">{i18n.t('preview.loading')}</p>
      {:else if preview.error}
        <p class="text-red-700 text-sm text-center py-8">{preview.error}</p>
      {:else if preview.url}
        <iframe src={preview.url} title="PDF" class="w-full h-full"></iframe>
      {/if}
    </div>
  </div>
{/if}
