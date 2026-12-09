import type { CategoryKind } from './categories'

const PALETTE: Record<CategoryKind, { badge: string; border: string }> = {
  sold: { badge: 'bg-green-50 text-green-700', border: 'border-green-200' },
  bought: { badge: 'bg-amber-50 text-amber-700', border: 'border-amber-200' },
  other: { badge: 'bg-gray-100 text-gray-700', border: 'border-gray-200' },
}

export const kindBadge = (kind: CategoryKind): string => PALETTE[kind].badge

export const kindSelect = (kind: CategoryKind): string => `${PALETTE[kind].border} ${PALETTE[kind].badge}`
