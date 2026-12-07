import { readJsonFile, writeJsonFile } from '../gdrive/driveApi'
import { i18n } from './i18n.svelte'

const CATEGORIES_FILENAME = 'categories.json'

export type CategoryKind = 'sold' | 'bought' | 'other'

export interface Category {
  // Its identity: an invoice DB entry references a category by this key.
  key: string
  kind: CategoryKind
}

export function categoryKinds(): { value: CategoryKind; label: string }[] {
  return [
    { value: 'sold', label: i18n.t('category.sold') },
    { value: 'bought', label: i18n.t('category.bought') },
    { value: 'other', label: i18n.t('category.other') },
  ]
}

export const DEFAULT_CATEGORIES: Category[] = [
  { key: '_Sprzedaż', kind: 'sold' },
  { key: '_Koszty', kind: 'bought' },
  { key: '_Koszty_ipbox', kind: 'bought' },
  { key: '_Koszty_pozostale', kind: 'bought' },
  { key: 'Wyciągi', kind: 'other' },
]

export function defaultCategories(): Category[] {
  return DEFAULT_CATEGORIES.map((category) => ({ ...category }))
}

export function kindLabel(kind: CategoryKind): string {
  return categoryKinds().find((option) => option.value === kind)?.label ?? kind
}

export function categoriesOfKind(categories: Category[], kind: CategoryKind): Category[] {
  return categories.filter((category) => category.kind === kind)
}

export function kindForRole(role: 'seller' | 'buyer'): CategoryKind {
  return role === 'seller' ? 'sold' : 'bought'
}

export function resolveCategory(categories: Category[], kind: CategoryKind, preferred?: string): string | null {
  const options = categoriesOfKind(categories, kind)
  if (preferred && options.some((category) => category.key === preferred)) return preferred
  return options[0]?.key ?? null
}

export function validateCategoryName(name: string, existing: Category[]): string | null {
  const trimmed = name.trim()
  if (!trimmed) return i18n.t('category.nameEmpty')
  if (/[\\/]/.test(trimmed)) return i18n.t('category.nameSlash')
  if (trimmed.startsWith('.')) return i18n.t('category.nameDot')
  if (existing.some((category) => category.key.toLowerCase() === trimmed.toLowerCase())) {
    return i18n.t('category.nameExists')
  }
  return null
}

export function newCategory(name: string, kind: CategoryKind): Category {
  return { key: name.trim(), kind }
}

export function removalProblem(categories: Category[], key: string): string | null {
  const category = categories.find((item) => item.key === key)
  if (!category || category.kind === 'other') return null
  if (categoriesOfKind(categories, category.kind).length > 1) return null
  return i18n.t('category.lastOfKind', { kind: kindLabel(category.kind) })
}

function sanitize(loaded: unknown): Category[] | null {
  if (!Array.isArray(loaded)) return null
  const categories = loaded
    .filter(
      (item): item is Category =>
        !!item && typeof item.key === 'string' && ['sold', 'bought', 'other'].includes(item.kind)
    )
    .map(({ key, kind }) => ({ key, kind }))
  return categories.length > 0 ? categories : null
}

export async function loadCategories(accessToken: string, configFolderId: string): Promise<Category[]> {
  const loaded = await readJsonFile<Category[]>(accessToken, configFolderId, CATEGORIES_FILENAME)
  return sanitize(loaded) ?? defaultCategories()
}

export function saveCategories(accessToken: string, configFolderId: string, categories: Category[]): Promise<void> {
  return writeJsonFile(accessToken, configFolderId, CATEGORIES_FILENAME, categories)
}
