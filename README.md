# KSeF + Google Drive Integration

Svelte app integrating [KSeF](https://www.podatki.gov.pl/ksef/) (Polish e-invoicing system) with Google Drive.

**Live:** https://ksef-drive.github.io/

## Tech Stack

- **Vite** + **Svelte 5** + **TypeScript**
- **Tailwind CSS v4** (via PostCSS) — shared control styles as `@utility` classes in `src/index.css`
- **Google Identity Services** for OAuth
- **svelte-hero-icons** for UI icons

## Setup

### Local Development

1. **Clone & install**
   ```bash
   git clone https://github.com/ksef-drive/ksef-drive.github.io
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
   Serves at http://localhost:5173/ (the browser is not opened automatically)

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

Tests live in `tests/`, mirroring `src/` (`tests/app`, `tests/ksef`, `tests/gdrive`) and `scripts/` (`tests/scripts`). Shared test code (fake Drive, helpers, live setup) is in `tests/support/`. Nothing under `src/` imports `tests/`. The screenshot script (`scripts/screenshots/`) imports `tests/support/fakeDrive.ts` and `tests/support/ksefSeal.ts`. `tests/support/ksefSeal.ts` uses a default `node-forge` import so plain Node can load it. `npm run build` type-checks tests and scripts through `tsconfig.test.json`. `tests/support/setupEvents.ts` gives every offline test global `addEventListener`, `removeEventListener` and `dispatchEvent` on one `EventTarget`: the invoice DB store listens for `beforeunload` through them. It defines no `window` or `self`.

**Offline suite (`npm test`)**
- Pure logic (NIP, dates, categories, invoice filing and naming); the KSeF client (auth and polling, invoice query paging, errors) with `fetch` stubbed; Drive-touching app code and the `.svelte.ts` stores against the fake Drive. No offline test calls the network.
- Drive scope audit (`tests/app/driveScope.test.ts`): sign-in, archive open and sidebar load against the fake Drive. See [Drive access](#drive-access).
- Path display (`folderPath` in `tests/gdrive/driveApi.test.ts`, `archivePath` in `tests/app/session.test.ts`): the chain from My Drive, a localized My Drive name with no ellipsis, a shared top folder with `…`, the loop guard, and a path read that fails while the archive still opens.
- Sidebar marker search (`tests/app/folderTree.test.ts`): a marker under a month is found, a same-named marker elsewhere is not, and 60 months are queried in chunks of 40 parents.
- Not covered: `.svelte` markup and rendering. There is no DOM environment (`package.json` has no jsdom or happy-dom).

**Fake Drive (`tests/support/fakeDrive.ts`)**
- Models the Drive v3 calls that `src/gdrive/driveApi.ts` makes, installed as a `fetch` stub.
- Any other endpoint, method or `q` clause throws, naming it, so a test cannot pass on an unmodelled call.
- Refused: `pageToken`, `orderBy`, permissions, export, resumable upload, multi-parent moves.
- Not checked against live Drive: listing order (creation order here), exact-case name matching, trashed folders hiding their children, listings showing writes at once.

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

**CI (`.github/workflows`)**
- `Lint` (`lint.yml`, every PR and push to `master`): `npm run lint`, then `npm run check`.
- `Test` (`test.yml`, every PR and push to `master`): job `unit` runs `npm test`; job `ksef-te` runs `npm run test:ksef` with a 10-minute limit. It is a separate job, so its failure does not hide the `unit` result.
- Required checks on `master`: `lint`, `unit` and `ksef-te`. `ksef-te` can fail in the TE maintenance window, 16:00-18:00 (`srodowiska.md`); re-run it after the window.

## Landing screenshots

`npm run screenshots` writes the five feature screenshots on the landing page to `public/screens/`: `sync`, `period`, `settings`, `drive` and `preview`, each as `<name>-<lang>.png` for `en` and `pl`. That is 10 files at 2880×1800 px (1440×900 viewport at 2×). It needs a Node with TypeScript type stripping (22.18 or newer; CI uses 24). The ten files total about 3 MB.

The `drive` shot is not a page of the app. It is a Google Drive listing of the month's `_Sprzedaż` folder, rendered by `renderDriveListing` in `scripts/screenshots/driveListing.ts` from the sanitized template in `scripts/screenshots/drive/` (`listing.html`, `panel.html` for the details panel, `row-pdf.html` and `row-xml.html`). The template keeps the saved page's markup, CSS and icons; only names, emails, photos, dates and numbers are replaced by placeholders, and every UI string comes from `LABELS` in `driveListing.ts` (PL and EN). The rows come from the files the app filed into the fake Drive during the run, read from `KSEFdrive/2026/11.2026/_Sprzedaż`; the run fails when that folder holds fewer than 4 files (`LISTING_MIN_FILES` in `run.ts`). The template page is opened with all network blocked.

The template is a sanitized copy of a saved Drive page: it is tracked in git, the raw source page is not. Before a template change, check that no real name, email address or NIP from that page appears in the template or the output. `tests/scripts/driveListing.test.ts` fails on scripts, links, comments, URLs, Google hosts, email addresses other than `@example.com` (also `&#64;` or `%40` forms), 12+ digit numbers, data: URIs that are not png, gif or svg images or are over 6 KB, text outside `<style>` that is not a `{{placeholder}}`, and `id`, `name`, `alt`, `title`, `aria-label` or `data-*id` values that are neither a placeholder nor one of Google's fixed page ids (`ALLOWED_ATTR_VALUES`).

Prerequisites:
- `npm ci`.
- Google Chrome installed. If it lives elsewhere, set `CHROME_PATH` to its binary.
- No network. Google Drive and KSeF calls are answered by the mocks in `scripts/screenshots/mockBackend.ts`.

The script starts Vite on a free port and closes Vite and the browser when it finishes. It sets the working directory to the repo root first: Tailwind v4 reads class sources from the working directory, so a Vite started elsewhere renders unstyled. Any new script that starts Vite does the same.

All data is mocked:
- Owner, companies, NIPs, invoices and the XML for each invoice live in `scripts/screenshots/mockData.ts`. The owner is `Jan Testowy` with an `@example.com` address (`OWNER`, lines 13-18). Every NIP has a valid checksum; `npm test -- mockData` checks it.
- The fake Drive is `tests/support/fakeDrive.ts`. KSeF credentials are sealed with `tests/support/ksefSeal.ts`.
- The browser clock is fixed (`FIXED_NOW` in `scripts/screenshots/run.ts`), so the mock invoices fall in the default three-month range.

PNG bytes differ between runs, so compare images by eye, not by hash.

To add a shot:
1. Add an entry to `SHOTS` in `scripts/screenshots/run.ts`. Its `drive` function clicks through the app to the state and waits for visible elements. Set `listing: true` only for a Drive-style shot like `drive`: the screenshot is then the rendered Drive listing (`listingPage` in `run.ts`), not the app page.
2. Run `npm run screenshots`.
3. Set `screenshot` on the matching feature in `FEATURES` in `src/Landing.svelte` to the new name.

## Deployment to GitHub Pages

`.github/workflows/deploy.yml` builds the app and publishes `./dist` with `peaceiris/actions-gh-pages@v4`, which writes to the `gh-pages` branch by default. It runs when a GitHub release is published, or by hand (`workflow_dispatch`). The release tag is the footer version.

### 1. Add Google OAuth Redirect URI

Go to [Google Cloud Console](https://console.cloud.google.com/):
1. Select your project
2. APIs & Services → Credentials
3. Click your OAuth 2.0 Client ID
4. Add Authorized redirect URIs:
   ```
   https://ksef-drive.github.io/
   ```

### 2. Add GitHub Secrets

Repo Settings → Secrets and variables → Actions. The build reads these four:
- `VITE_GOOGLE_CLIENT_ID`: the OAuth Client ID (same as `.env.local`)
- `VITE_KSEF_API_BASE`: the Cloudflare Worker proxy URL for production builds (see `.env.example`); a user's own relay overrides it at runtime
- `VITE_GOOGLE_API_KEY`: API key for the Google Picker (see `.env.example`)
- `VITE_GOOGLE_APP_ID`: Google Cloud project number (see `.env.example`)

### 3. Pages source

Owner to confirm: Repo Settings → Pages → Source. The repo does not show this setting.

### 4. Privacy policy

`public/privacy.html` is copied to `dist/` by Vite and published with the app at `https://ksef-drive.github.io/privacy.html`. The footer links to it on the landing page and in the app. The Branding step in the Google OAuth setup points to this URL.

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
   - Google Picker API (archive folder chooser)
   - (Optional) Google Identity Services (auto-enabled)
4. Create OAuth 2.0 Client ID:
   - Application type: **Web application**
   - Authorized JavaScript origins: `http://localhost:5173`, `https://ksef-drive.github.io`
   - Authorized redirect URIs: `https://ksef-drive.github.io/`
5. Download JSON credentials → rename to `.env.local`, extract `VITE_GOOGLE_CLIENT_ID`
6. Google Auth Platform → Data Access: add the three scopes the app requests (`DRIVE_SCOPE` in `src/app/session.svelte.ts`):
   - `https://www.googleapis.com/auth/drive`
   - `https://www.googleapis.com/auth/userinfo.profile`
   - `https://www.googleapis.com/auth/userinfo.email`
7. Google Auth Platform → Audience: user type **External**, publishing status **In production**.
8. Google Auth Platform → Branding:
   - Application home page: `https://ksef-drive.github.io/`
   - Privacy policy link: `https://ksef-drive.github.io/privacy.html` (served from `public/privacy.html`)
   - Authorized domains: `ksef-drive.github.io`

   Google says these links "are required for all external production apps" ([support](https://support.google.com/cloud/answer/15549049)). The same page says the homepage "must be hosted on a verified domain you own". Whether `github.io` meets that rule is not verified.
9. Credentials → API key for `VITE_GOOGLE_API_KEY`: restrict it to the Google Picker API and to the HTTP referrers `http://localhost:5173/*` and `https://ksef-drive.github.io/*`. `VITE_GOOGLE_APP_ID` is the Picker app ID (`src/gdrive/folderPicker.ts`). Which Google value it takes (project number or other) is not verified. Whether the Picker also needs `https://docs.google.com/*` as a referrer is not verified: Google's Picker guide names it, and the Picker loaded with the list above.

The `drive` scope is restricted ([Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)). Google's [unverified apps](https://support.google.com/cloud/answer/7454865) page says the app "might display an 'unverified app' screen before it displays the consent screen", and its quota table says "100 new users in total, after the app presents the unverified app screen". Whether users who only see that screen count toward the cap is not verified. The [user cap](https://support.google.com/cloud/answer/15549945) "applies over the entire lifetime of the project, and it cannot be reset or changed."

## Drive access

The app requests the full `drive` scope (`DRIVE_SCOPE`, `src/app/session.svelte.ts:18`). Google's Drive scope list has no permission that covers all files in a folder of your choice ([Google's Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)). The narrower `drive.file` scope covers files the app creates or the user opens with it. Google's text for it does not mention folders or their children. Design note (project intent, not a Google fact): the archive's `.config` files are meant to be editable by hand in Drive.

The app reads and writes only inside the archive folder, except for the path read described below:

- The archive is the picked folder, or by default the folder `KSEFdrive` that sits directly in My Drive root. The app never searches for any other folder (`src/app/archive.ts:9-10`).
- The default lookup lists only the root's direct children named `KSEFdrive`, and creates the folder in root when it is missing (`src/gdrive/driveApi.ts:77-79`, `:156-173`).
- Every Drive list query names a parent with `in parents`, so no query runs over the whole Drive (`src/gdrive/driveApi.ts:51-111`).
- `tests/app/driveScope.test.ts` enforces this in the offline suite. It runs sign-in, archive open and sidebar load against the fake Drive. It fails on a list query without `in parents` or whose parent is outside the archive, on a file ID or parent outside the archive, and on a create outside the archive other than `KSEFdrive` under root. It also checks that a picked folder that cannot be opened takes no credentials write into the previous session's folder. Filing and the Files page are covered by their own unit tests, not by this one.
- The one read outside the archive is the path shown in Settings. `folderPath` (`src/gdrive/driveApi.ts:240`) reads the name and parents of each folder above the archive, up to the top folder, and then My Drive's ID with `GET files/root?fields=id`. The audit allows only those reads: the archive's ancestors (`ancestorsOf` in `tests/support/fakeDrive.ts`) and that one ID request.

## Behaviour

### Archive folder

- The archive is the picked folder, or by default the folder `KSEFdrive` directly in My Drive root. Choosing a folder opens Google's folder picker (`src/gdrive/folderPicker.ts:43-65`). The picker returns only the folder's ID and name (`folderPicker.ts:57`).
- Opening the archive creates `.config` inside it, and the folders for the current year (UTC): twelve month folders, each with a folder per category (`src/app/archive.ts:13-38`, `src/app/session.svelte.ts:102-106`). Adding a category creates its folder in every existing month (`src/app/categoriesStore.svelte.ts:98-101`, `src/app/archive.ts:89-96`).
- An unusable picked folder sets `archiveError` and keeps the pick. The app does not switch to another folder (`src/app/session.svelte.ts:100-102`, `:146-152`). Use default clears the pick and reloads (`src/ArchiveLocation.svelte:27-31`, `src/app/session.svelte.ts:119-123`).
- Settings shows the archive's full path, such as `My Drive / Firma / Faktury`. The path comes from `folderPath` (`src/gdrive/driveApi.ts:240`) and is set in the background (`src/app/session.svelte.ts:106`). Until it loads, or if it cannot be read, Settings shows the picked folder's name, or `Default (KSEFdrive)` (`src/ArchiveLocation.svelte:25`).
- Sidebar completion markers are searched only in the archive's month folders, by parent ID, 40 parents per query (`src/app/folderTree.svelte.ts:44-47`, `src/gdrive/driveApi.ts:86-101`).
- Deleting moves files and folders to the Drive trash (`src/gdrive/driveApi.ts:123-130`).

### KSeF credentials

Stored credentials (`ksef_credentials.json` in the config folder) are deleted only on KSeF auth status 460 (certificate invalid, untrusted, revoked or suspended), because that certificate cannot authenticate again. Other statuses keep them and show the error:

- 415 (no permission on the subject): granting the permission fixes the same certificate.
- 425 (authorization revoked by the user): the certificate is still valid.
- 450 (bad token or challenge): the request is at fault, and the app uses no KSeF token.
- 470 and 480 (methods of a deceased person; subject blocked, contact the Ministry): they concern the subject, not the certificate.
- 500 (unknown error) and 550 (operation cancelled by the system): retry later.
- 401 and network failures: the short-lived operation token failed, or no answer came; no verdict on the certificate.

Status meanings: the status table in `open-api.json` (`AuthenticationOperationStatusResponse`).

### KSeF relay

KSeF sends no CORS headers, so every KSeF request goes through a Cloudflare Worker ([ksef-drive/relay](https://github.com/ksef-drive/relay)) that sees tokens and invoice XML in plain text. The default is the shared relay baked into the build (`VITE_KSEF_API_BASE`). Each user can run their own: the Deploy to Cloudflare button in that repo's README and in KSeF Settings copies it into their GitHub account and deploys it. Its `*.workers.dev` URL goes into **Use your own relay** in KSeF Settings and is saved as `proxyUrl` in `ksef_credentials.json`.

- `normalizeRelayUrl` (`src/ksef/relayUrl.ts`) accepts only `https://` URLs without credentials, query or fragment, and strips trailing slashes. `setKsefApiBase` (`src/ksef/http.ts`) switches the base URL; `undefined` restores the default.
- The relay is applied when credentials load or save (`useRelay`, `src/app/session.svelte.ts`). The last relay used is kept in `localStorage` (`ksef-drive-relay-seen`). When the stored `proxyUrl` differs from it, `vetRelay` skips KSeF auth, shows a warning in KSeF Settings and waits for "Trust this relay and connect": whoever can write `.config` could otherwise redirect tokens to their own server. Only the default relay (no `proxyUrl`) is trusted on a browser with nothing recorded; any custom relay not yet seen there needs the click. A stored `proxyUrl` is re-run through `normalizeRelayUrl` on load, and one it rejects is never contacted. On a custom relay, status 460 does not delete the stored credentials.
- A deployed copy is a fork and does not update itself. `.config` holds the certificate, the private key and the relay URL, so it must never be shared; share only the archive folders.
- The Deploy button URL format is from Cloudflare's deploy-button docs (`url=<public repo URL>`). Not run end to end.

### Sign-out

Sign-out clears the Google token kept in `sessionStorage`, forgets the picked archive folder, so the next sign-in opens `KSEFdrive` again, and reloads the page. It does not call `google.accounts.oauth2.revoke`. Revoking removes consent for every scope the user granted, so the next sign-in would ask for consent again ([Google guide](https://developers.google.com/identity/oauth2/web/guides/use-token-model)).

### Sign-out and tab close during saves

Sign-out waits for queued invoice DB writes, including writes queued while it waits, because the reload would abort them. While a write is pending, the page asks the browser to confirm before the tab closes. The handler is removed once the writes settle. The browser words the prompt itself.

### Date range

The Invoices page keeps the query range within KSeF's 100-day limit (UTC, both ends included). "To" is clamped to a value from "from" up to 99 days after it. An empty "to" means today, and is clamped the same way: when today is past the cap, "to" is set to the cap, and when "from" is later than today, "to" is set to "from". The "to" field is clamped when it loses focus, not on each keystroke; a sync clamps again before it queries, so a value typed but not yet left never sends a range over 100 days. The store enforces this in `setFrom`, `setTo` and `sync` (`src/app/invoicesStore.svelte.ts`); the date input's `max` only hints at it.

### Refiling

Moving an invoice to another folder (`moveFileByName`, `src/gdrive/driveApi.ts`) trashes a same-named file already in the target folder. The moved copy is kept.

### Drive timeouts

Drive listings, metadata and downloads give up after 60 s. Uploads give up after 10 min (`DRIVE_TIMEOUT_MS` and `DRIVE_UPLOAD_TIMEOUT_MS` in `src/gdrive/driveApi.ts`).

## Known Limitations

- Single-page app, no routing library (sidebar navigation)
- Client-side OAuth only. The Cloudflare Worker in [ksef-drive/relay](https://github.com/ksef-drive/relay) is a CORS proxy for the KSeF API in production builds, not a backend. Users can run their own copy (see [KSeF relay](#ksef-relay)).
- KSeF requires Polish tax ID + credentials
- Drive folder listings return at most 1000 entries: `queryFiles` (`src/gdrive/driveApi.ts`) reads one page and does not follow `nextPageToken`. The expected-to-fail test in `driveApi.test.ts` records it.
- Earlier versions searched all of My Drive for a folder named `ksef-drive`. The default is now `KSEFdrive` directly in My Drive root (`src/app/archive.ts:7`, `:10`), so an earlier archive is not found. Pick that folder with Choose folder in Settings.
- When Drive holds two same-named folders in the archive, or two `KSEFdrive` folders in My Drive root, the app uses the oldest (`ensureFolder`, `src/gdrive/driveApi.ts:156-178`). Folder listings and marker searches cover every copy.
- The picked archive folder is kept in the browser's `localStorage` (`src/app/session.svelte.ts:21`), not per Google account. Sign-out clears it.
- Two tabs or devices saving the invoice DB at the same time: each save rewrites whole year files from its own copy without re-reading Drive, so the later save overwrites the other's changes (accepted, ignored, category) for that year.
- An invoice filed on the Invoices page while its category is being removed can be trashed with the folder while its entry stays accepted. Filing and category removal share no lock.
- Sign-out and tab close do not cover a filing whose XML is still copying to Drive. Its DB write is queued only after the copy, so a reload in between can leave the XML on Drive with the invoice not marked accepted.
- The NIP check is shape-only: `isValidNip` (`src/ksef/nip.ts`) accepts any ten digits, including a wrong checksum.
- The path in Settings starts with `…` when its top folder is not My Drive and its parent is not visible, as for a shared folder (`folderPath`, `src/gdrive/driveApi.ts:240`). The path is only as complete as the parents the token can read.
