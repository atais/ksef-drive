# Project: ksef-drive

A Svelte app integrating KSeF (Polish e-invoicing system) with Google Drive.

## Stack
- **Vite** + **Svelte 5** + **TypeScript**
- **Tailwind CSS v4** (via PostCSS)
- **svelte-hero-icons** for icons — use `<Icon src={IconName} class="..." />`, don't hand-write `<svg>` paths
- No routing library — single-page app with sidebar navigation

## Project structure
Three layers. `gdrive` and `ksef` are peers that must not import each other —
`app` is the only place that knows about both.

- `src/ksef/` — KSeF only: auth, XAdES signing, invoice queries and XML download, PDF rendering
- `src/gdrive/` — Google Drive only: OAuth (`googleAuth.ts`) + Drive API
- `src/app/` — all app logic: session, navigation, filing rules, page stores.
  `.svelte.ts` files hold runes-based state classes, plain `.ts` holds pure logic.
- `src/*.svelte` — markup and wiring only, no business logic
- `scripts/screenshots/`: landing screenshots from mocked Drive and KSeF (`npm run screenshots`). May import `tests/support/`; `src/` never imports `scripts/` or `tests/`. Generator inputs are tracked files only: never make it read a gitignored or untracked file, so a clean clone regenerates everything.

Components read shared state from the `app/` singletons (`session`,
`navigation`, `categoriesStore`, `invoicesDb`, `filesStore`, `folderTree`)
rather than threading props. `invoicesDb` is the single in-memory copy of the
invoice DB — no store loads or writes that JSON itself. Actions run through
`TaskState.run()` (busy key + error message); errors are formatted with
`errorMessage()`.
Per-page state (`InvoicesStore`, `PdfPreview`, `CredentialsForm`, `CustomCategoriesPage`) is
instantiated by the component that owns it.

## Dev commands
```
npm run dev       # start dev server (Vite)
npm run build     # production build
npm run lint      # ESLint
npm run check     # svelte-check over src/ (tsconfig.app.json)
npm test          # offline Vitest suite
npm run test:ksef # live KSeF test-environment check (needs network)
npm run preview   # preview production build
```

## Tests
Tests live in `tests/`, mirroring `src/` (`tests/app`, `tests/ksef`, `tests/gdrive`) and `scripts/` (`tests/scripts`); `*.live.test.ts` is the live KSeF TE check, run only by `npm run test:ksef`. Shared test code (fake Drive `tests/support/fakeDrive.ts`, helpers, live setup) lives in `tests/support/`; `src/` never imports `tests/`.

## Code style
No comments that describe what code does or how it works. A comment stays only if, without it, a careful editor reading the code could reintroduce a bug or break an external contract: an API or spec quirk, a race or ordering rule, a test-setup trap, a security reason, a known limit. `ponytail:` markers and tool directives are fine. Keep only the sentence that carries the constraint.

## Environment
See `.env.example` for required environment variables.

## Notes
Talk like smart caveman. Same brain, fewer tokens.
Compress every model response to caveman-style prose. Drops articles, filler, pleasantries, and hedging. Keeps every technical detail, code block, error string, and symbol exact. Cuts 65% of output tokens (measured) with full accuracy preserved. Mode persists for the whole session until changed or stopped.
Default. Drop articles, fragments OK, short synonyms.
