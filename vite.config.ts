import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { execSync } from 'node:child_process'

function latestTag(): string {
  try {
    return execSync('git describe --tags --abbrev=0', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
      .replace(/^v/, '')
  } catch {
    return 'dev'
  }
}

// The footer shows the latest git tag (a GitHub release creates it), nothing is
// stored in package.json. 'dev' when there are no tags (e.g. a shallow clone).
const version = latestTag()

export default defineConfig({
  base: '/ksef-drive/',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [svelte()],
  server: {
    port: 5173,
    strictPort: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
    proxy: {
      '/api/ksef': {
        // KSEF_ENV=test npm run dev: proxy to the KSeF test environment. Node-only
        // env, not VITE_*, so it never reaches the browser bundle.
        target: process.env.KSEF_ENV === 'test' ? 'https://api-test.ksef.mf.gov.pl/v2' : 'https://api.ksef.mf.gov.pl/v2',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ksef/, ''),
        secure: false,
      },
    },
  },
})
