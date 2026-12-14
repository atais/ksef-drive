import { mkdir } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { createServer } from 'vite'
import { driveTemplateAvailable, renderDriveListing } from './driveListing.ts'
import { installMocks, seedSession, type MockBackend } from './mockBackend.ts'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// Tailwind v4 (@tailwindcss/postcss) scans class sources from process.cwd(); from another folder the app renders unstyled.
process.chdir(REPO_ROOT)

const OUT_DIR = path.join(REPO_ROOT, 'public', 'screens')
const LANGS = ['en', 'pl'] as const
const LANG_KEY = 'ksef-drive-lang'
// Matches the mock invoice dates in mockData.ts (Sep-Dec 2026) and the 3-month default range.
const FIXED_NOW = new Date('2026-12-10T12:00:00Z')
const VIEWPORT = { width: 1440, height: 900 }
const INVOICE_ROWS = 10
const SYNC_BUTTON = 'xpath=//input[@id="to"]/ancestor::div[1]/following-sibling::button[1]'
const SYNC_BUTTON_IDLE = () => {
  const button = document.getElementById('to')?.parentElement?.nextElementSibling
  return button instanceof HTMLButtonElement && !button.disabled
}
const SEEDED_MONTH = '12.2026'
const NAV = { invoices: 0, files: 1, settings: 2 } as const
const ACCEPTED_DATES = ['2026-11-28', '2026-11-20', '2026-11-25', '2026-11-11']
const MONTH = '11.2026'
const ARCHIVE = 'KSEFdrive'
const SOLD_FOLDER = '_Sprzedaż'
const LISTING_PATH = [ARCHIVE, '2026', MONTH, SOLD_FOLDER]
const LISTING_MIN_FILES = 4

type Lang = (typeof LANGS)[number]

interface Shot {
  name: string
  drive(page: Page): Promise<void>
  listing?: boolean
}

async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector('.animate-spin'))
}

async function syncInvoices(page: Page): Promise<void> {
  await page.locator(SYNC_BUTTON).click()
  await page.locator('tbody tr').nth(INVOICE_ROWS - 1).waitFor()
  await page.waitForFunction(SYNC_BUTTON_IDLE)
  await settle(page)
}

// Chrome's PDF viewer draws in a plugin with no DOM signal; wait until three frame screenshots match in a row.
// ponytail: pixel-stability poll (250 ms apart, max 40 tries), not a fixed sleep.
async function settlePdf(page: Page): Promise<void> {
  const frame = page.locator('iframe[title="PDF"]')
  let previous: Buffer | null = null
  let same = 0
  for (let attempt = 0; attempt < 40; attempt++) {
    const current = await frame.screenshot()
    same = previous?.equals(current) ? same + 1 : 0
    if (same >= 2) return
    previous = current
    await page.waitForTimeout(250)
  }
  throw new Error('PDF viewer did not settle within 10 s')
}

function rowWithDate(page: Page, date: string) {
  return page.locator('tbody tr').filter({ has: page.getByText(date, { exact: true }) })
}

async function acceptInvoices(page: Page): Promise<void> {
  for (const date of ACCEPTED_DATES) {
    await rowWithDate(page, date).locator('button.btn-success').click()
    await rowWithDate(page, date).waitFor({ state: 'detached' })
    await settle(page)
  }
}

async function openPage(page: Page, view: keyof typeof NAV): Promise<void> {
  await page.locator('header nav button').nth(NAV[view]).click()
  await settle(page)
}

async function openMonth(page: Page, month: string): Promise<void> {
  await page.locator('aside button', { hasText: month }).click()
  await page.locator('tbody tr').first().waitFor()
  await page.locator('#uploadCategory').selectOption({ index: 0 })
  await settle(page)
}

function listedFiles(mocks: MockBackend): { name: string }[] {
  const prefix = `${LISTING_PATH.join('/')}/`
  return mocks.drive
    .paths()
    .filter((entry) => entry.startsWith(prefix) && !entry.endsWith('/') && !entry.slice(prefix.length).includes('/'))
    .map((entry) => ({ name: entry.slice(prefix.length) }))
}

async function listingPage(context: BrowserContext, mocks: MockBackend, lang: Lang): Promise<Page> {
  const files = listedFiles(mocks)
  if (files.length < LISTING_MIN_FILES) {
    throw new Error(`expected at least ${LISTING_MIN_FILES} files in ${LISTING_PATH.join('/')}, found ${files.length}`)
  }
  const page = await context.newPage()
  await page.route('**/*', (route) => route.abort())
  await page.setContent(renderDriveListing(lang, LISTING_PATH, files))
  return page
}

const SHOTS: Shot[] = [
  { name: 'sync', drive: syncInvoices },
  {
    name: 'period',
    drive: async (page) => {
      await syncInvoices(page)
      await acceptInvoices(page)
      await openPage(page, 'files')
      await openMonth(page, MONTH)
    },
  },
  {
    name: 'settings',
    drive: async (page) => {
      await openPage(page, 'settings')
    },
  },
  {
    name: 'drive',
    listing: true,
    drive: async (page) => {
      await syncInvoices(page)
      await acceptInvoices(page)
    },
  },
  {
    name: 'preview',
    drive: async (page) => {
      await syncInvoices(page)
      await acceptInvoices(page)
      await openPage(page, 'files')
      await openMonth(page, MONTH)
      await page.locator('tbody tr').nth(1).locator('button.btn-ghost').click()
      await page.locator('iframe[title="PDF"]').waitFor()
      await settlePdf(page)
      await settle(page)
    },
  },
]

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
}

async function capture(browser: Browser, baseUrl: string, shot: Shot, lang: Lang): Promise<string> {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, colorScheme: 'light', locale: 'en-US' })
  try {
    await context.addInitScript(
      ([key, value]) => {
        if (window.top === window) localStorage.setItem(key, value)
      },
      [LANG_KEY, lang] as const,
    )
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await page.clock.setFixedTime(FIXED_NOW)
    await seedSession(page)
    const mocks = await installMocks(page)
    await page.goto(baseUrl)
    await page.locator('aside button', { hasText: SEEDED_MONTH }).waitFor()
    await shot.drive(page)
    mocks.assertNoMisses()
    if (pageErrors.length > 0) throw new Error(`page errors in ${shot.name}-${lang}:\n${pageErrors.join('\n')}`)
    const target = shot.listing ? await listingPage(context, mocks, lang) : page
    const file = path.join(OUT_DIR, `${shot.name}-${lang}.png`)
    await target.screenshot({ path: file })
    return file
  } finally {
    await context.close()
  }
}

async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true })
  const port = await freePort()
  const vite = await createServer({
    configFile: path.join(REPO_ROOT, 'vite.config.ts'),
    root: REPO_ROOT,
    logLevel: 'warn',
    server: { host: '127.0.0.1', port, strictPort: true },
  })
  let browser: Browser | undefined
  try {
    await vite.listen()
    const baseUrl = `http://127.0.0.1:${port}/ksef-drive/`
    browser = await chromium.launch({
      channel: process.env.CHROME_PATH ? undefined : 'chrome',
      executablePath: process.env.CHROME_PATH || undefined,
    })
    for (const lang of LANGS) {
      for (const shot of SHOTS) {
        if (shot.listing && !driveTemplateAvailable()) {
          console.log(`skipped ${shot.name}-${lang}: no local Drive template, the committed PNG stays`)
          continue
        }
        console.log(await capture(browser, baseUrl, shot, lang))
      }
    }
  } finally {
    await browser?.close()
    await vite.close()
  }
}

await main()
