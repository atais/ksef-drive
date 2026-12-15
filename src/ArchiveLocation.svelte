<script lang="ts">
  import { errorMessage } from './app/errors'
  import { i18n } from './app/i18n.svelte'
  import { session } from './app/session.svelte'
  import ErrorBanner from './ErrorBanner.svelte'

  let error = $state<string | null>(null)

  async function choose() {
    error = null
    try {
      await session.chooseArchiveFolder()
    } catch (e) {
      error = errorMessage(e, i18n.t('settings.archiveFailedLoad'))
    }
  }
</script>

<h2 class="section-title">{i18n.t('settings.archiveTitle')}</h2>
<p class="text-sm text-gray-600 mb-4">{i18n.t('settings.archiveHint')}</p>
<ErrorBanner message={error} />

<div class="flex items-center gap-3">
  <input
    type="text"
    readonly
    class="field min-w-0 flex-1 truncate"
    value={session.archivePath || session.archiveFolder?.name || i18n.t('settings.archiveDefault')}
    title={session.archivePath}
    aria-label={i18n.t('settings.archiveTitle')}
  />
  {#if session.archiveFolder}
    <button type="button" class="btn btn-ghost border border-gray-300" onclick={() => session.setArchiveFolder(null)}>
      {i18n.t('settings.archiveUseDefault')}
    </button>
  {/if}
  <button type="button" class="btn btn-primary" onclick={choose}>{i18n.t('settings.archiveChoose')}</button>
</div>
