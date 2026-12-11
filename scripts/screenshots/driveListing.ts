import { readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Lang = 'en' | 'pl'

interface Labels {
  driveLabel: string
  myDrive: string
  newBtn: string
  nav1: string
  nav2: string
  nav3: string
  nav4: string
  nav5: string
  colName: string
  colOwner: string
  colModified: string
  colSize: string
  owner: string
  modified: string
}

// Keep in step with FIXED_NOW in run.ts; run.ts starts the screenshot run on import, so it cannot be imported.
const LABELS: Record<Lang, Labels> = {
  en: {
    driveLabel: 'Drive',
    myDrive: 'My Drive',
    newBtn: 'New',
    nav1: 'Home',
    nav2: 'Computers',
    nav3: 'Recent',
    nav4: 'Starred',
    nav5: 'Trash',
    colName: 'Name',
    colOwner: 'Owner',
    colModified: 'Last modified',
    colSize: 'File size',
    owner: 'me',
    modified: 'Dec 10, 2026',
  },
  pl: {
    driveLabel: 'Dysk',
    myDrive: 'Mój dysk',
    newBtn: 'Nowy',
    nav1: 'Start',
    nav2: 'Komputery',
    nav3: 'Ostatnie',
    nav4: 'Oznaczone gwiazdką',
    nav5: 'Kosz',
    colName: 'Nazwa',
    colOwner: 'Właściciel',
    colModified: 'Ostatnia modyfikacja',
    colSize: 'Rozmiar pliku',
    owner: 'ja',
    modified: '10 gru 2026',
  },
}

const DRIVE_DIR = fileURLToPath(new URL('./drive/', import.meta.url))
const ICON_FILES: Record<string, string> = { '.pdf': 'icon-pdf.svg', '.xml': 'icon-xml.svg' }
const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function readTemplate(file: string): string {
  return readFileSync(join(DRIVE_DIR, file), 'utf8')
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])
}

function fill(template: string, values: Record<string, string>): string {
  const out = template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => (key in values ? values[key] : match))
  if (out.includes('{{')) throw new Error('Drive listing template has an unfilled {{placeholder}}')
  return out
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function renderDriveListing(lang: Lang, path: string[], files: { name: string; size: number }[]): string {
  const labels = LABELS[lang]
  const escapedLabels = Object.fromEntries(Object.entries(labels).map(([key, value]) => [key, escapeHtml(value)]))
  const rowTemplate = readTemplate('row.html')
  const rows = [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((file) => {
      const iconFile = ICON_FILES[extname(file.name).toLowerCase()]
      if (!iconFile) throw new Error(`no Drive icon for file type of ${file.name}`)
      return fill(rowTemplate, {
        icon: readTemplate(iconFile),
        name: escapeHtml(file.name),
        owner: escapedLabels.owner,
        modified: escapedLabels.modified,
        size: escapeHtml(formatSize(file.size)),
      })
    })
    .join('\n')
  const crumbs = [labels.myDrive, ...path]
    .map((segment) => `<div class="o-Yc-o"><div class="o-Yc-o-T">${escapeHtml(segment)}</div></div>`)
    .join('')
  return fill(readTemplate('listing.html'), { ...escapedLabels, lang, crumbs, rows })
}
