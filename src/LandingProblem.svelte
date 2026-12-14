<script lang="ts">
  import { Icon, UserCircle, Calculator, LockClosed, Eye, CloudArrowUp, Clock, ExclamationTriangle } from 'svelte-hero-icons'
  import { i18n } from './app/i18n.svelte'

  const BENEFITS = $derived([
    {
      icon: LockClosed,
      title: i18n.t('landing.problem.benefit.private.title'),
      description: i18n.t('landing.problem.benefit.private.description'),
    },
    {
      icon: Eye,
      title: i18n.t('landing.problem.benefit.view.title'),
      description: i18n.t('landing.problem.benefit.view.description'),
    },
    {
      icon: CloudArrowUp,
      title: i18n.t('landing.problem.benefit.backup.title'),
      description: i18n.t('landing.problem.benefit.backup.description'),
    },
    {
      icon: Clock,
      title: i18n.t('landing.problem.benefit.access.title'),
      description: i18n.t('landing.problem.benefit.access.description'),
    },
  ])
</script>

<section class="bg-white px-4 sm:px-6 py-16 sm:py-20">
  <div class="mx-auto max-w-5xl">
    <div class="text-center">
      <h2 class="mx-auto max-w-3xl text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">
        {i18n.t('landing.problem.title')}
      </h2>
      <p class="mx-auto mt-4 max-w-2xl text-lg text-gray-600">{i18n.t('landing.problem.text')}</p>
    </div>

    <div class="relative mx-auto mt-12 w-full max-w-md aspect-[4/3]">
      <svg viewBox="0 0 400 300" class="absolute inset-0 h-full w-full" aria-hidden="true">
        <g stroke="#9CA3AF" stroke-width="3" stroke-linecap="round">
          <line x1="200" y1="160" x2="200" y2="40" />
          <line x1="200" y1="160" x2="80" y2="240" />
          <line x1="200" y1="160" x2="320" y2="240" />
        </g>
      </svg>

      <div class="absolute left-1/2 top-[13.333%] -translate-x-1/2 -translate-y-1/2 flex h-14 w-14 items-center justify-center rounded-full bg-white shadow-md ring-2 ring-gray-200">
        <img src="{import.meta.env.BASE_URL}ksef.jpg" alt="" class="h-9 w-9 rounded-lg" />
        <span class="absolute left-full top-1/2 ml-3 -translate-y-1/2 whitespace-nowrap text-sm font-semibold text-gray-800">
          {i18n.t('landing.problem.node.ksef')}
        </span>
      </div>

      <div class="absolute left-1/2 top-[53.333%] -translate-x-1/2 -translate-y-1/2 flex h-16 w-16 items-center justify-center rounded-full bg-white shadow-lg ring-2 ring-gray-200">
        <img src="{import.meta.env.BASE_URL}drive.png" alt="" class="h-9 w-9" />
        <span class="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap rounded bg-white px-1 text-sm font-semibold text-gray-800">
          {i18n.t('landing.problem.node.drive')}
        </span>
      </div>

      <div class="absolute left-[20%] top-[80%] -translate-x-1/2 -translate-y-1/2 flex h-14 w-14 items-center justify-center rounded-full bg-white shadow-md ring-2 ring-gray-200">
        <Icon src={UserCircle} class="h-7 w-7 text-gray-700" />
        <span class="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap text-sm font-semibold text-gray-800">
          {i18n.t('landing.problem.node.user')}
        </span>
      </div>

      <div class="absolute left-[80%] top-[80%] -translate-x-1/2 -translate-y-1/2 flex h-14 w-14 items-center justify-center rounded-full bg-white shadow-md ring-2 ring-gray-200">
        <Icon src={Calculator} class="h-7 w-7 text-gray-700" />
        <span class="absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap text-sm font-semibold text-gray-800">
          {i18n.t('landing.problem.node.accountant')}
        </span>
      </div>
    </div>

    <p class="mx-auto mt-10 max-w-2xl text-center text-lg font-medium text-gray-800">
      {i18n.t('landing.problem.solution')}
    </p>

    <div class="mt-12 grid gap-4 sm:grid-cols-2">
      {#each BENEFITS as benefit (benefit.title)}
        <div class="rounded-xl bg-white p-6 shadow-sm ring-1 ring-gray-200">
          <div class="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-[#2684FC]/10">
            <Icon src={benefit.icon} class="h-6 w-6 text-[#2684FC]" />
          </div>
          <h3 class="text-lg font-bold text-gray-900">{benefit.title}</h3>
          <p class="mt-2 text-gray-600">{benefit.description}</p>
        </div>
      {/each}
    </div>

    <div class="mt-4 flex items-start gap-4 rounded-xl bg-[#FFBA00]/15 p-6 ring-1 ring-[#FFBA00]/60">
      <div class="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-[#FFBA00]/30">
        <Icon src={ExclamationTriangle} class="h-6 w-6 text-gray-900" />
      </div>
      <div>
        <h3 class="text-lg font-bold text-gray-900">{i18n.t('landing.problem.downside.title')}</h3>
        <p class="mt-2 text-gray-700">{i18n.t('landing.problem.downside.description')}</p>
      </div>
    </div>
  </div>
</section>
