import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { execSync } from 'node:child_process'

// Short commit hash for now; switch to a tag (`git describe --tags`) once releases drive the footer.
const version = execSync('git rev-parse --short HEAD').toString().trim()

// https://vite.dev/config/
export default defineConfig({
  base: '/ksef-drive/',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [svelte()],
  server: {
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
