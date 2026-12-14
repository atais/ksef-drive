import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OWNER } from './mockData.ts'

export type Lang = 'en' | 'pl'

const ACCOUNTANT_EMAIL = 'ksiegowa@example.com'

// Date strings are the FIXED_NOW day of run.ts (2026-12-10). run.ts starts the run on import, so it cannot be imported here.
const LABELS: Record<Lang, Record<string, string>> = {
  en: {
    driveLabel: 'Drive',
    search: 'Search in Drive',
    newBtn: 'New',
    navHome: 'Home',
    navMyDrive: 'My Drive',
    navComputers: 'Computers',
    navShared: 'Shared with me',
    navRecent: 'Recent',
    navStarred: 'Starred',
    navSpam: 'Spam',
    navTrash: 'Trash',
    navStorage: 'Storage',
    quota: '1.2 GB of 15 GB used',
    quotaBuy: 'Get more storage',
    filterType: 'Type',
    filterPeople: 'People',
    filterModified: 'Modified',
    filterSource: 'Source',
    colName: 'Name',
    colModified: 'Last modified',
    tabInfo: 'Details',
    tabActivity: 'Activity',
    addDesc: 'Add description',
    whoHasAccess: 'Who has access',
    belongsToYou: 'Belongs to you.',
    sharedWith: `Shared with ${ACCOUNTANT_EMAIL}.`,
    manageAccess: 'Manage access',
    securityLimits: 'Security limitations',
    folderDetails: 'Folder details',
    folderType: 'Google Drive Folder',
    location: 'Location',
    owner: 'Owner',
    ownerMe: 'me',
    modifiedByMe: 'Dec 10, 2026 by me',
    openedLabel: 'Opened',
    openedByMe: 'Dec 10, 2026 by me',
    createdLabel: 'Created',
    createdDate: 'Nov 1, 2026',
    modified: 'Dec 10',
  },
  pl: {
    driveLabel: 'Dysk',
    search: 'Szukaj na Dysku',
    newBtn: 'Nowy',
    navHome: 'Strona główna',
    navMyDrive: 'Mój dysk',
    navComputers: 'Komputery',
    navShared: 'Udostępnione mnie',
    navRecent: 'Ostatnie',
    navStarred: 'Oznaczone gwiazdką',
    navSpam: 'Spam',
    navTrash: 'Kosz',
    navStorage: 'Miejsce na dane',
    quota: 'wykorzystano 1,2 GB z 15 GB',
    quotaBuy: 'Zwiększ ilość miejsca',
    filterType: 'Typ elementu',
    filterPeople: 'Osoby',
    filterModified: 'Zmodyfikowano',
    filterSource: 'Źródło',
    colName: 'Nazwa',
    colModified: 'Data modyfikacji',
    tabInfo: 'Informacje',
    tabActivity: 'Aktywność',
    addDesc: 'Dodaj opis',
    whoHasAccess: 'Kto ma dostęp',
    belongsToYou: 'Należy do Ciebie.',
    sharedWith: `Udostępniono użytkownikowi ${ACCOUNTANT_EMAIL}.`,
    manageAccess: 'Zarządzaj dostępem',
    securityLimits: 'Ograniczenia zabezpieczeń',
    folderDetails: 'Szczegóły folderu',
    folderType: 'Folder Dysku Google',
    location: 'Lokalizacja',
    owner: 'Właściciel',
    ownerMe: 'ja',
    modifiedByMe: '10 gru 2026 przeze mnie',
    openedLabel: 'Otwarty',
    openedByMe: '10 gru 2026 przeze mnie',
    createdLabel: 'Utworzono',
    createdDate: '1 lis 2026',
    modified: '10 gru',
  },
}


const DRIVE_DIR = fileURLToPath(new URL('./drive/', import.meta.url))
const ROW_FILES: Record<string, string> = { '.pdf': 'row-pdf.html', '.xml': 'row-xml.html' }
const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export const driveTemplateAvailable = (): boolean => existsSync(join(DRIVE_DIR, 'listing.html'))
const readTemplate = (file: string): string => readFileSync(join(DRIVE_DIR, file), 'utf8')
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch])

function fill(template: string, values: Record<string, string>): string {
  for (const [, key] of template.matchAll(/\{\{(\w+)\}\}/g)) {
    if (!(key in values)) throw new Error(`Drive listing template has an unfilled {{${key}}}`)
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key])
}

export function renderDriveListing(lang: Lang, path: string[], files: { name: string }[]): string {
  if (path.length < 2) throw new Error('Drive listing needs a folder and its parent in the path')
  const labels = Object.fromEntries(Object.entries(LABELS[lang]).map(([key, value]) => [key, escapeHtml(value)]))
  const folders = { parent: escapeHtml(path[path.length - 2]), current: escapeHtml(path[path.length - 1]), ownerInitial: escapeHtml(OWNER.name[0]), sharedInitial: ACCOUNTANT_EMAIL[0].toUpperCase() }
  const rows = [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((file) => {
      const rowFile = ROW_FILES[extname(file.name).toLowerCase()]
      if (!rowFile) throw new Error(`no Drive row for file type of ${file.name}`)
      return fill(readTemplate(rowFile), { ...labels, name: escapeHtml(file.name) })
    })
    .join('')
  const panelDoc = fill(readTemplate('panel.html'), { ...labels, ...folders, lang }).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return fill(readTemplate('listing.html'), { ...labels, ...folders, lang, rows, panelDoc })
}
