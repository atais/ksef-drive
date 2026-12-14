<script lang="ts">
  import { Icon, ArrowPath, Eye, AdjustmentsHorizontal, CloudArrowUp, ShieldCheck } from 'svelte-hero-icons'
  import { session } from './app/session.svelte'
  import { i18n } from './app/i18n.svelte'
  import Footer from './Footer.svelte'
  import LandingProblem from './LandingProblem.svelte'

  const FEATURES = $derived([
    {
      icon: ArrowPath,
      title: i18n.t('landing.feature1.title'),
      description: i18n.t('landing.feature1.description'),
      screenshot: 'sync',
      bg: 'blue',
    },
    {
      icon: Eye,
      title: i18n.t('landing.feature2.title'),
      description: i18n.t('landing.feature2.description'),
      screenshot: 'period',
      bg: 'yellow',
    },
    {
      icon: AdjustmentsHorizontal,
      title: i18n.t('landing.feature3.title'),
      description: i18n.t('landing.feature3.description'),
      screenshot: 'settings',
      bg: 'green',
    },
    {
      icon: CloudArrowUp,
      title: i18n.t('landing.feature4.title'),
      description: i18n.t('landing.feature4.description'),
      screenshot: 'drive',
      bg: 'blue',
    },
    {
      icon: ShieldCheck,
      title: i18n.t('landing.feature5.title'),
      description: i18n.t('landing.feature5.description'),
      screenshot: 'preview',
      bg: 'yellow',
    },
  ])

  const SECTION_BG: Record<string, string> = { blue: 'bg-[#2684FC]', yellow: 'bg-[#FFBA00]', green: 'bg-[#00AC47]' }
</script>

<div class="bg-white">
  <LandingProblem />

  {#each FEATURES as feature, i (feature.title)}
    {@const dark = feature.bg === 'yellow'}
    <section class="{SECTION_BG[feature.bg]} py-16 sm:py-20 min-h-[32rem] flex items-stretch">
      <div class="mx-auto max-w-7xl px-4 sm:px-6 grid gap-10 lg:grid-cols-3 lg:items-center w-full {i % 2 === 1 ? 'lg:[&>*:first-child]:order-2' : ''}">
        <div class="lg:col-span-1">
          <div class="flex items-center gap-3 mb-3">
            <div class="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 {dark ? 'bg-black/10' : 'bg-white/15'}">
              <Icon src={feature.icon} class="w-6 h-6 {dark ? 'text-gray-900' : 'text-white'}" />
            </div>
            <h3 class="text-2xl font-bold {dark ? 'text-gray-900' : 'text-white'}">{feature.title}</h3>
          </div>
          <p class="text-lg {dark ? 'text-gray-800' : 'text-white/90'}">{feature.description}</p>
        </div>
        <div class="lg:col-span-2 flex items-center justify-center">
          <img
            src="{import.meta.env.BASE_URL}screens/{feature.screenshot}-{i18n.lang}.png"
            alt={feature.title}
            width="1440"
            height="900"
            loading="lazy"
            decoding="async"
            class="w-full h-auto rounded-xl shadow-xl shadow-gray-900/10"
          />
        </div>
      </div>
    </section>
  {/each}

  <section class="bg-white px-4 sm:px-6 py-16 sm:py-20 text-center">
    <h2 class="text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">{i18n.t('landing.cta.title')}</h2>
    <p class="mx-auto mt-4 max-w-xl text-lg text-gray-600">{i18n.t('landing.cta.text')}</p>
    <button onclick={() => session.login()} class="btn btn-primary mt-8 inline-flex items-center gap-2">
      <svg viewBox="0 0 48 48" class="w-5 h-5 rounded-full bg-white p-0.5" aria-hidden="true">
        <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 8 3l5.7-5.7C34.6 6.1 29.6 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.7-.4-3.5z" />
        <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 15.9 18.9 13 24 13c3.1 0 5.8 1.1 8 3l5.7-5.7C34.6 6.1 29.6 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
        <path fill="#4CAF50" d="M24 44c5.5 0 10.5-2.1 14.3-5.5l-6.6-5.6C29.6 34.7 26.9 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.6 5.1C9.6 39.6 16.3 44 24 44z" />
        <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.2 4.2-4.1 5.6l6.6 5.6C41.6 36.3 44 30.6 44 24c0-1.3-.1-2.7-.4-3.5z" />
      </svg>
      {i18n.t('header.login')}
    </button>
  </section>

  <Footer />
</div>
