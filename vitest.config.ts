import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// `npm test` runs the offline tests. `npm run test:ksef` (vitest --mode ksef)
// runs only the live KSeF test-environment tests, with the Node signing setup.
const LIVE = 'src/**/*.live.test.ts'
const OFFLINE = 'src/**/*.test.ts'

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
        setupFiles: live ? ['src/test/setupKsefLive.ts'] : [],
      },
    }),
  )
})
