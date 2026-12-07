# KSeF + Google Drive Integration

Svelte app integrating [KSeF](https://www.podatki.gov.pl/ksef/) (Polish e-invoicing system) with Google Drive.

**Live:** https://atais.github.io/ksef-drive/

## Tech Stack

- **Vite** + **Svelte 5** + **TypeScript**
- **Tailwind CSS v4** (via PostCSS) — shared control styles as `@utility` classes in `src/index.css`
- **Google Identity Services** for OAuth
- **svelte-hero-icons** for UI icons

## Setup

### Local Development

1. **Clone & install**
   ```bash
   git clone https://github.com/atais/ksef-drive
   cd ksef-drive
   npm install
   ```

2. **Create `.env.local`** (copy from `.env.example`)
   ```bash
   cp .env.example .env.local
   ```
   Add your Google OAuth Client ID:
   ```
   VITE_GOOGLE_CLIENT_ID=your-client-id-here.apps.googleusercontent.com
   ```

3. **Run dev server**
   ```bash
   npm run dev
   ```
   Serves at http://localhost:5173/ksef-drive/ (the browser is not opened automatically)

4. **Develop against the KSeF test environment** (optional)
   ```bash
   KSEF_ENV=test npm run dev
   ```
   `/api/ksef` then proxies to the KSeF test environment (TE) instead of production. Set the variable on the command line: `vite.config.ts` reads it from the process environment.

### Build & Preview

```bash
npm run build       # Produces /dist folder
npm run preview     # Preview production build locally
npm run lint        # Run ESLint
```

## Testing

| Command | Runs | Network |
| --- | --- | --- |
| `npm test` | Offline suite: `tests/**/*.test.ts`, except `*.live.test.ts` | no |
| `npm run test:ksef` | Live KSeF test-environment check: `tests/ksef/ksefTe.live.test.ts` | yes |
| `npm run check` | `svelte-check` over `src/` (`tsconfig.app.json`): `.svelte` and `.ts` files | no |
| `npm run lint` | ESLint | no |

Tests live in `tests/`, mirroring `src/` (`tests/app`, `tests/ksef`, `tests/gdrive`). Shared test code (fake Drive, helpers, live setup) is in `tests/support/`. Nothing under `src/` imports `tests/`. `npm run build` type-checks tests through `tsconfig.test.json`.

**Offline suite (`npm test`)**
- Pure logic (NIP, dates, categories, invoice filing and naming); the KSeF client (auth and polling, invoice query paging, errors) with `fetch` stubbed; Drive-touching app code and the `.svelte.ts` stores against the fake Drive. No offline test calls the network.
- Not covered: `.svelte` markup and rendering. There is no DOM environment (`package.json` has no jsdom or happy-dom).

**Fake Drive (`tests/support/fakeDrive.ts`)**
- Models the Drive v3 calls that `src/gdrive/driveApi.ts` makes, installed as a `fetch` stub.
- Any other endpoint, method or `q` clause throws, naming it, so a test cannot pass on an unmodelled call.
- Refused: `pageToken`, `orderBy`, permissions, export, resumable upload, multi-parent moves.
- Not checked against live Drive: listing order (creation order here), exact-case name matching, trashed folders hiding their children, listings showing writes at once.
- Known gap: `queryFiles` (`src/gdrive/driveApi.ts`) asks for one page of up to 1000 entries and does not read `nextPageToken`. The one test for it is marked expected to fail.

**Live TE check (`npm run test:ksef`)**
- Runs with `--mode ksef`, which also loads `tests/support/setupKsefLive.ts` (registers the xadesjs Node engine). Offline, only `tests/ksef/xadesSigning.test.ts` imports it, to sign with a generated seal (`tests/support/ksefSeal.ts`).
- Each run generates an in-memory self-signed RSA-2048 seal with subject `VATPL-<NIP>` and a random NIP. Nothing is registered on TE beforehand. No secret is read or stored.
- Runs the real `authenticateWithKsef` and `queryAllInvoicesMetadata`, with no mocks. A negative case checks that a NIP the seal does not hold fails auth with `Brak przypisanych uprawnień.`
- Each run makes real TE calls: two `authenticateWithKsef` calls (one positive, one negative case) and one metadata query. Do not run it in a loop.

**KSeF TE facts** (official docs: https://github.com/CIRFMF/ksef-docs, main branch, not pinned. The spec is `open-api.json` at https://github.com/CIRFMF/ksef-docs/blob/main/open-api.json. Guide paths below are relative to that repo.)
- Base URL `https://api-test.ksef.mf.gov.pl/v2`. Self-signed certificates are accepted only on TE (`auth/testowe-certyfikaty-i-podpisy-xades.md`, `srodowiska.md`).
- Seal: RSA of at least 2048 bits, RSA-SHA256, SHA-256 digest, enveloped XAdES (`auth/podpis-xades.md`). Subject `organizationIdentifier` is `VATPL-<NIP>` (`auth/podpis-xades.md`). TE answers `400`, `exceptionCode` 9105 "Nieprawidłowy podpis." to a signature without `SigningCertificate` (details: "The signature does not correspond to the expected format(s)!") and to an enveloped reference without `URI=""` (details: "Element wskazywany przez referencję 'null' nie został odnaleziony."). `tests/ksef/xadesSigning.test.ts` pins both in `signXmlWithCertificate`.
- NIP: first digit 1-9, and digits 2 and 3 not both 0 (`Nip` pattern in `open-api.json`). TE rejects `4009341087`.
- A subject needs an active permission in the context, or no token is issued: poll status 415, "Brak przypisanych uprawnień." (`uwierzytelnianie.md`, status table in `open-api.json`).
- Metadata query: date range at most 100 days, in UTC (`InvoiceQueryDateRange` in `open-api.json`).
- Rate limits count per context NIP and IP; `429` carries `Retry-After` (`limity/limity-api.md`). The spec lists metadata limits of 8/s, 16/min and 20/h. The real TE values are not verified.
- TE has a maintenance window, 16:00–18:00 (`srodowiska.md`). `ksef-te` can fail in that window.

**CI (`.github/workflows`)**
- `Lint` (`lint.yml`, every PR and push to `master`): `npm run lint`, then `npm run check`.
- `Test` (`test.yml`, every PR and push to `master`): job `unit` runs `npm test`; job `ksef-te` runs `npm run test:ksef` with a 10-minute limit. It is a separate job, so its failure does not hide the `unit` result.

## Deployment to GitHub Pages

`.github/workflows/deploy.yml` builds the app and publishes `./dist` with `peaceiris/actions-gh-pages@v4`, which writes to the `gh-pages` branch by default. It runs when a GitHub release is published, or by hand (`workflow_dispatch`). The release tag is the footer version.

### 1. Add Google OAuth Redirect URI

Go to [Google Cloud Console](https://console.cloud.google.com/):
1. Select your project
2. APIs & Services → Credentials
3. Click your OAuth 2.0 Client ID
4. Add Authorized redirect URIs:
   ```
   https://atais.github.io/ksef-drive/
   ```

### 2. Add GitHub Secrets

Repo Settings → Secrets and variables → Actions. The build reads these four:
- `VITE_GOOGLE_CLIENT_ID`: the OAuth Client ID (same as `.env.local`)
- `VITE_KSEF_API_BASE`: the Cloudflare Worker proxy URL for production builds (see `.env.example`)
- `VITE_GOOGLE_API_KEY`: API key for the Google Picker (see `.env.example`)
- `VITE_GOOGLE_APP_ID`: Google Cloud project number (see `.env.example`)

### 3. Pages source

Owner to confirm: Repo Settings → Pages → Source. The repo does not show this setting.

## Architecture

Three isolated layers (peers don't import each other):

- **`src/ksef/`** — KSeF auth, XAdES signing, invoice queries and XML download, PDF rendering
- **`src/gdrive/`** — Google Drive OAuth, Drive API
- **`src/app/`** — Session, navigation, filing rules, shared state stores
- **`src/*.svelte`** — UI markup only, no business logic

Components read state from `app/` singletons (`session`, `navigation`, `categoriesStore`,
`invoicesDb`, `filesStore`, `folderTree`). Page stores expose ready-to-render rows
(`InvoicesStore.rows`, `FilesStore.rows`) so markup places values rather than deriving them.

## Google OAuth Setup (First-Time)

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create new project
3. Enable APIs:
   - Google Drive API
   - (Optional) Google Identity Services (auto-enabled)
4. Create OAuth 2.0 Client ID:
   - Application type: **Web application**
   - Authorized JavaScript origins: `http://localhost:5173`, `https://atais.github.io`
   - Authorized redirect URIs: `https://atais.github.io/ksef-drive/`
5. Download JSON credentials → rename to `.env.local`, extract `VITE_GOOGLE_CLIENT_ID`

## Known Limitations

- Single-page app, no routing library (sidebar navigation)
- Client-side OAuth only. The Cloudflare Worker in `worker/` is a CORS proxy for the KSeF API in production builds, not a backend.
- KSeF requires Polish tax ID + credentials
- Drive folder listings return at most 1000 entries: `queryFiles` (`src/gdrive/driveApi.ts`) reads one page and does not follow `nextPageToken`. The expected-to-fail test in `driveApi.test.ts` records it.
- When Drive already holds two same-named `.config`, year or month folders, writes go to the oldest one (`ensureFolder`) and reads cover every copy. With two `ksef-drive` roots, the one whose `.config` holds more files is used; the oldest wins a tie (`ensureArchiveRoot`).
- Two tabs or devices saving the invoice DB at the same time: each save rewrites whole year files from its own copy without re-reading Drive, so the later save overwrites the other's changes (accepted, ignored, category) for that year.
- An invoice filed on the Invoices page while its category is being removed can be trashed with the folder while its entry stays accepted. Filing and category removal share no lock.
