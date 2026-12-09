import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

const LIVE = 'tests/**/*.live.test.ts'
const OFFLINE = 'tests/**/*.test.ts'

export default defineConfig(({ mode }) => {
  const live = mode === 'ksef'
  return mergeConfig(
    viteConfig,
    defineConfig({
      test: {
        environment: 'node',
        pool: 'forks', // TZ stubs (vi.stubEnv('TZ')) only apply in forks; threads ignore runtime TZ changes
        include: [live ? LIVE : OFFLINE],
        exclude: [...configDefaults.exclude, ...(live ? [] : [LIVE])],
        setupFiles: ['tests/support/setupEvents.ts', ...(live ? ['tests/support/setupKsefLive.ts'] : [])],
      },
    }),
  )
})
