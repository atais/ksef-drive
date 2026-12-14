<script lang="ts">
  import { Icon, Bars3, ArrowPath } from 'svelte-hero-icons'
  import { navigation, navItems } from './app/navigation.svelte'
  import { session } from './app/session.svelte'
  import { i18n } from './app/i18n.svelte'

  const NAV_ITEMS = $derived(navItems())
</script>

<header class="w-full border-b border-gray-200 bg-white sticky top-0 z-50">
  <div class="flex h-16">
    <div class="flex items-center gap-3 px-4 sm:px-6 md:w-64 flex-shrink-0 border-r border-gray-200" class:w-full={!!session.user}>
      <button onclick={() => navigation.toggleSidebar()} class="p-2 md:hidden text-gray-600 hover:bg-gray-100 rounded-lg" aria-label={i18n.t('header.toggleSidebar')}>
        <Icon src={Bars3} class="w-6 h-6" />
      </button>
      <div class="flex items-center gap-2">
        <img src="{import.meta.env.BASE_URL}ksef.jpg" alt="KSEF" class="w-8 h-8" />
        <img src="{import.meta.env.BASE_URL}drive.png" alt="Google Drive" class="w-8 h-8" />
        <span class="font-bold text-lg text-gray-900 hidden sm:inline">KSEF drive</span>
      </div>
    </div>

    {#if session.user}
      <nav class="hidden md:flex items-center gap-0 flex-1">
        {#each NAV_ITEMS as { id, label } (id)}
          <button
            onclick={() => navigation.go(id)}
            class="flex items-center justify-center gap-2 px-4 h-full transition-colors text-sm font-medium {navigation.currentView === id ? 'bg-blue-50 text-blue-700' : 'text-gray-600 hover:bg-gray-50'}"
          >
            <span>{label}</span>
          </button>
        {/each}
      </nav>

      <div class="flex items-center gap-4 px-4 sm:px-6 flex-shrink-0">
        <div class="hidden sm:flex items-center gap-1.5 text-xs text-gray-500" title={session.driveSyncing ? i18n.t('header.syncingTooltip') : i18n.t('header.driveSyncedTooltip')}>
          <Icon src={ArrowPath} class="w-3.5 h-3.5 {session.driveSyncing ? 'animate-spin' : ''}" />
          <span>{session.driveSyncing ? i18n.t('header.syncing') : i18n.t('header.driveSynced')}</span>
        </div>
        <div class="hidden sm:flex items-center gap-3">
          <div class="flex items-center gap-1.5 text-xs text-gray-500" title={session.isConnected ? i18n.t('header.ksefConnectedTooltip') : i18n.t('header.ksefIssuesTooltip')}>
            <span class="w-2.5 h-2.5 rounded-full {session.isConnected ? 'bg-green-500' : 'bg-red-500'}"></span>
            <span>{i18n.t('nav.ksef')}</span>
          </div>
          <div class="flex flex-col items-end">
            <p class="text-sm font-semibold text-gray-900">{session.user.name}</p>
            <p class="text-xs text-gray-500">{session.user.email}</p>
          </div>
        </div>
        <button onclick={() => session.logout()} class="btn btn-sm btn-danger">
          {i18n.t('header.logout')}
        </button>
      </div>
    {:else}
      <div class="flex items-center justify-end flex-1 px-4 sm:px-6">
        <button onclick={() => session.login()} class="btn btn-sm btn-primary inline-flex items-center gap-2 whitespace-nowrap" aria-label={i18n.t('header.login')}>
          <svg viewBox="0 0 48 48" class="w-5 h-5 rounded-full bg-white p-0.5" aria-hidden="true">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 8 3l5.7-5.7C34.6 6.1 29.6 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.7-.4-3.5z" />
            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 15.9 18.9 13 24 13c3.1 0 5.8 1.1 8 3l5.7-5.7C34.6 6.1 29.6 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
            <path fill="#4CAF50" d="M24 44c5.5 0 10.5-2.1 14.3-5.5l-6.6-5.6C29.6 34.7 26.9 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.6 5.1C9.6 39.6 16.3 44 24 44z" />
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.2 4.2-4.1 5.6l6.6 5.6C41.6 36.3 44 30.6 44 24c0-1.3-.1-2.7-.4-3.5z" />
          </svg>
          <span class="hidden sm:inline">{i18n.t('header.login')}</span>
        </button>
      </div>
    {/if}
  </div>
</header>
