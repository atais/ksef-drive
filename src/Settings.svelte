<script lang="ts">
  import ArchiveLocation from './ArchiveLocation.svelte'
  import CompletionSetting from './CompletionSetting.svelte'
  import CustomCategories from './CustomCategories.svelte'
  import KsefCredentialsForm from './KsefCredentialsForm.svelte'
  import { session } from './app/session.svelte'
</script>

<div class="grid grid-cols-1 xl:grid-cols-2 gap-10 items-start">
  <div class="max-w-2xl space-y-10">
    <ArchiveLocation />
    <KsefCredentialsForm currentCredentials={session.ksefCredentials} />
  </div>

  {#if session.ksefCredentials}
    <div class="max-w-2xl space-y-10 border-t border-gray-200 pt-10 xl:border-t-0 xl:pt-0">
      <CompletionSetting />
      <CustomCategories />
    </div>
  {/if}
</div>
