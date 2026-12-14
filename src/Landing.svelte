<script lang="ts">
  import { Icon, ArrowPath, Eye, AdjustmentsHorizontal, CloudArrowUp, ShieldCheck } from 'svelte-hero-icons'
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

  <section class="bg-white px-4 sm:px-6 pt-4 pb-4 sm:pt-6 text-center">
    <h2 class="text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">{i18n.t('landing.howItWorks')}</h2>
  </section>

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

  <Footer />
</div>
