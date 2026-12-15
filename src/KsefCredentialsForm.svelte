<script lang="ts">
  import { untrack } from 'svelte'
  import { Icon, CheckCircle, DocumentText, Identification, Key, LockClosed, type IconSource } from 'svelte-hero-icons'
  import { CredentialsForm, type PemField } from './app/credentialsForm.svelte'
  import { navigation } from './app/navigation.svelte'
  import { session } from './app/session.svelte'
  import { i18n } from './app/i18n.svelte'
  import ErrorBanner from './ErrorBanner.svelte'
  import Spinner from './Spinner.svelte'
  import { RELAY_DEPLOY_URL, RELAY_REPO_URL, SHARED_RELAY_URL } from './app/relay'
  import type { KsefCredentials } from './ksef/ksefAuth'

  interface Props {
    currentCredentials?: KsefCredentials | null
  }

  let { currentCredentials = null }: Props = $props()

  // Seeded once from the initial prop value on mount — not meant to track later prop changes.
  const form = untrack(() => new CredentialsForm(currentCredentials))

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault()
    await form.submit(async (credentials) => {
      await session.saveKsefCredentials(credentials)
      navigation.go('invoices')
    })
  }

  function pickPem(field: PemField) {
    return (e: Event) => form.loadPem(field, (e.target as HTMLInputElement).files?.[0])
  }
</script>

{#snippet fieldLabel(id: string, label: string, icon: IconSource, done: boolean)}
  <label for={id} class="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-900">
    <Icon src={done ? CheckCircle : icon} class="h-5 w-5 {done ? 'text-green-600' : 'text-gray-400'}" />
    {label}
  </label>
{/snippet}

{#snippet fileField(id: string, label: string, accept: string, field: PemField, icon: IconSource, loaded: string, loadedText: string, savedHint: string)}
  <div>
    {@render fieldLabel(id, label, icon, !!loaded || form.isEdit)}
    <input
      {id}
      type="file"
      {accept}
      onchange={pickPem(field)}
      class="w-full text-sm text-gray-900 file:mr-4 file:rounded-lg file:border-0 file:bg-blue-600 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-blue-700"
      disabled={session.savingCredentials}
    />
    {#if loaded}
      <p class="mt-1 text-sm text-gray-500">{loadedText}</p>
    {:else if form.isEdit}
      <p class="mt-1 text-sm text-gray-500">{savedHint}</p>
    {/if}
  </div>
{/snippet}

<form onsubmit={handleSubmit} class="bg-white rounded-xl space-y-6">
  <fieldset class="space-y-3" disabled={session.savingCredentials}>
    <legend class="section-title">{i18n.t('credentials.relayTitle')}</legend>
    <p class="text-sm text-gray-500">{i18n.t('credentials.relayHelp')}</p>

    <div class="rounded-xl border p-4 {form.ownRelay ? 'border-gray-200' : 'border-blue-600 bg-blue-50'}">
      <label class="flex cursor-pointer items-start gap-3">
        <input type="radio" name="relay" class="mt-1" checked={!form.ownRelay} onchange={() => (form.ownRelay = false)} />
        <span>
          <span class="block font-semibold text-gray-900">{i18n.t('credentials.relayOptionShared')}</span>
          <span class="block text-sm text-gray-600">{i18n.t('credentials.relaySharedHelp')}</span>
          <code class="mt-1 block break-all text-xs text-gray-500">{SHARED_RELAY_URL}</code>
        </span>
      </label>
    </div>

    <div class="rounded-xl border p-4 {form.ownRelay ? 'border-blue-600 bg-blue-50' : 'border-gray-200'}">
      <label class="flex cursor-pointer items-start gap-3">
        <input type="radio" name="relay" class="mt-1" checked={form.ownRelay} onchange={() => (form.ownRelay = true)} />
        <span>
          <span class="block font-semibold text-gray-900">{i18n.t('credentials.relayOptionOwn')}</span>
          <span class="block text-sm text-gray-600">{i18n.t('credentials.relayOwnHelp')}</span>
        </span>
      </label>
      {#if form.ownRelay}
        <div class="mt-3 pl-7">
          <label for="relay" class="block text-sm font-medium text-gray-900">{i18n.t('credentials.relay')}</label>
          <input
            id="relay"
            type="url"
            bind:value={form.relay}
            placeholder={i18n.t('credentials.relayPlaceholder')}
            class="field mt-1 w-full"
          />
          <p class="mt-4 text-sm text-gray-600">{i18n.t('credentials.relayNoneYet')}</p>
          <div class="mt-2 flex flex-wrap items-center gap-4">
            <a href={RELAY_DEPLOY_URL} target="_blank" rel="noopener" class="inline-block">
              <img
                src="{import.meta.env.BASE_URL}deploy-to-cloudflare.svg"
                alt={i18n.t('credentials.relayDeploy')}
                width="184"
                height="39"
              />
            </a>
            <a href={RELAY_REPO_URL} target="_blank" rel="noopener" class="inline-flex h-[39px] items-center gap-2 rounded-md bg-[#24292f] px-4 text-sm font-semibold text-white hover:bg-[#32383f]">
              <svg viewBox="0 0 16 16" class="h-5 w-5 fill-current" aria-hidden="true">
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
              </svg>
              {i18n.t('credentials.relayCode')}
            </a>
          </div>
        </div>
      {/if}
    </div>

    {#if session.pendingRelay !== null}
      <button type="button" class="btn btn-primary" onclick={() => session.trustPendingRelay()}>
        {i18n.t('credentials.relayTrust')}
      </button>
    {/if}
  </fieldset>

  <h2 class="section-title">{i18n.t('credentials.title')}</h2>

  <div class="space-y-5 rounded-xl border border-gray-200 p-5">
    <div>
      {@render fieldLabel('nip', i18n.t('credentials.nip'), Identification, form.nip !== '')}
      <input
        id="nip"
        type="text"
        value={form.nip}
        oninput={(e) => form.setNip((e.target as HTMLInputElement).value)}
        placeholder="1234567890"
        class="field w-full"
        disabled={session.savingCredentials}
      />
    </div>

    {@render fileField('cert', i18n.t('credentials.certificate'), '.crt,.pem,.cer', 'certPem', DocumentText, form.certPem, i18n.t(form.isEdit ? 'credentials.newCertLoaded' : 'credentials.certLoaded'), i18n.t('credentials.certSavedHint'))}
    {@render fileField('key', i18n.t('credentials.privateKey'), '.key,.pem', 'keyPem', Key, form.keyPem, i18n.t(form.isEdit ? 'credentials.newKeyLoaded' : 'credentials.keyLoaded'), i18n.t('credentials.keySavedHint'))}

    <div>
      {@render fieldLabel('keyPassword', i18n.t('credentials.keyPassword'), LockClosed, form.keyPassword !== '' || form.isEdit)}
      <input
        id="keyPassword"
        type="password"
        value={form.keyPassword}
        oninput={(e) => (form.keyPassword = (e.target as HTMLInputElement).value)}
        placeholder={form.isEdit ? i18n.t('credentials.keyPasswordPlaceholderEdit') : i18n.t('credentials.keyPasswordPlaceholderNew')}
        class="field w-full"
        disabled={session.savingCredentials}
      />
    </div>
  </div>

  <ErrorBanner message={form.error || session.ksefError} />

  <button
    type="submit"
    disabled={session.savingCredentials || !form.dirty}
    class="btn btn-primary w-full hover:shadow-lg hover:shadow-blue-600/30"
  >
    {#if session.savingCredentials}
      <Spinner variant="inline" />
      {i18n.t('credentials.saving')}
    {:else if form.isEdit}
      {i18n.t('credentials.saveChanges')}
    {:else}
      {i18n.t('credentials.saveConfiguration')}
    {/if}
  </button>
</form>

{#if !form.isEdit}
  <div class="mt-4 p-4 bg-amber-50 border border-amber-200 rounded-lg">
    <p class="text-sm text-amber-800">
      <strong>{i18n.t('credentials.requirementsTitle')}</strong> {i18n.t('credentials.requirementsText')}
    </p>
  </div>
{/if}
