import { describe, expect, it, vi } from 'vitest'

// i18n.svelte.ts reads localStorage when it loads, and Node has none. Stub it
// to the English dictionary before the import below is evaluated.
vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => 'en', setItem: () => {} }))

import {
  DEFAULT_CATEGORIES,
  categoriesOfKind,
  defaultCategories,
  kindForRole,
  newCategory,
  removalProblem,
  resolveCategory,
  validateCategoryName,
  type Category,
} from '../../src/app/categories'

const custom: Category[] = [
  { key: 'B', kind: 'bought' },
  { key: 'A', kind: 'bought' },
  { key: 'S', kind: 'sold' },
]

describe('defaultCategories', () => {
  it('seeds the five default categories with their kinds', () => {
    expect(defaultCategories()).toEqual([
      { key: '_Sprzedaż', kind: 'sold' },
      { key: '_Koszty', kind: 'bought' },
      { key: '_Koszty_ipbox', kind: 'bought' },
      { key: '_Koszty_pozostale', kind: 'bought' },
      { key: 'Wyciągi', kind: 'other' },
    ])
  })

  it('returns copies, so editing the result leaves the seed alone', () => {
    const copy = defaultCategories()
    copy[0].key = 'changed'
    expect(DEFAULT_CATEGORIES[0].key).toBe('_Sprzedaż')
  })
})

describe('kindForRole', () => {
  it('maps a seller to sold and a buyer to bought', () => {
    expect(kindForRole('seller')).toBe('sold')
    expect(kindForRole('buyer')).toBe('bought')
  })
})

describe('categoriesOfKind', () => {
  it('keeps only categories of the given kind, in order', () => {
    expect(categoriesOfKind(custom, 'bought')).toEqual([
      { key: 'B', kind: 'bought' },
      { key: 'A', kind: 'bought' },
    ])
  })

  it('returns an empty list when no category has the kind', () => {
    expect(categoriesOfKind(custom, 'other')).toEqual([])
  })
})

describe('resolveCategory', () => {
  it('keeps the preferred category when it exists with the right kind', () => {
    expect(resolveCategory(custom, 'bought', 'A')).toBe('A')
  })

  it('falls back to the first of the kind when the preferred one is gone', () => {
    expect(resolveCategory(custom, 'bought', 'renamed-away')).toBe('B')
  })

  it('falls back when the preferred one now has another kind', () => {
    expect(resolveCategory(custom, 'sold', 'A')).toBe('S')
  })

  it('picks the first of the kind when no preference is given', () => {
    expect(resolveCategory(custom, 'bought')).toBe('B')
  })

  it('returns null when no category of the kind exists', () => {
    expect(resolveCategory(custom, 'other')).toBeNull()
    expect(resolveCategory([], 'sold', 'S')).toBeNull()
  })
})

describe('validateCategoryName', () => {
  it('accepts a new name', () => {
    expect(validateCategoryName('Nowa', defaultCategories())).toBeNull()
  })

  it('accepts a name with a dot in the middle', () => {
    expect(validateCategoryName('Koszty.2026', defaultCategories())).toBeNull()
  })

  it('rejects a blank name, including whitespace only', () => {
    expect(validateCategoryName('', [])).toBe('Name cannot be empty')
    expect(validateCategoryName('   ', [])).toBe('Name cannot be empty')
  })

  it('rejects a slash or a backslash', () => {
    expect(validateCategoryName('a/b', [])).toBe('Name cannot contain / or \\')
    expect(validateCategoryName('a\\b', [])).toBe('Name cannot contain / or \\')
  })

  it('rejects a leading dot', () => {
    expect(validateCategoryName('.hidden', [])).toBe('Name cannot start with a dot')
    expect(validateCategoryName('  .hidden', [])).toBe('Name cannot start with a dot')
  })

  it('rejects a name that exists in any letter case, ignoring surrounding spaces', () => {
    expect(validateCategoryName(' wyciągi ', defaultCategories())).toBe(
      'A category with that name already exists'
    )
    expect(validateCategoryName('_SPRZEDAŻ', defaultCategories())).toBe(
      'A category with that name already exists'
    )
  })
})

describe('newCategory', () => {
  it('trims the name and keeps the kind', () => {
    expect(newCategory('  Koszty  ', 'bought')).toEqual({ key: 'Koszty', kind: 'bought' })
  })
})

describe('removalProblem', () => {
  const pair: Category[] = [
    { key: 'S', kind: 'sold' },
    { key: 'B', kind: 'bought' },
    { key: 'B2', kind: 'bought' },
    { key: 'O', kind: 'other' },
  ]

  it('refuses the last sold or last bought category, and names its kind', () => {
    expect(removalProblem(pair, 'S')).toBe('At least one "Sold" category must stay. Add another one before removing this one')
    expect(removalProblem([pair[0], pair[1], pair[3]], 'B')).toBe(
      'At least one "Bought" category must stay. Add another one before removing this one'
    )
  })

  it('allows removing a category of a kind that still has another, or any other category', () => {
    expect(removalProblem(pair, 'B')).toBeNull()
    expect(removalProblem(pair, 'O')).toBeNull()
  })
})
