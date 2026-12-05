import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { execSync } from 'node:child_process'

// The footer shows the latest git tag (a GitHub release creates it), nothing is
// stored in package.json. 'dev' when there are no tags (e.g. a shallow clone).
let version = 'dev'
try {
  version = execSync('git describe --tags --abbrev=0', { stdio: ['ignore', 'pipe', 'ignore'] })
    .toString()
    .trim()
    .replace(/^v/, '')
} catch {
  // no tags
}

// https://vite.dev/config/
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
        target: 'https://api.ksef.mf.gov.pl/v2',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ksef/, ''),
        secure: false,
      },
    },
  },
})
