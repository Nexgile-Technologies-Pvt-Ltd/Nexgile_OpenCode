import type { Category, Light, Product } from './product.ts'

export const ON_A_PAGE = 12

export interface Filter {
  category?: Category
  light?: Light
  /** Only what can be planted or sown in this month. */
  month?: number
  onlyInStock?: boolean
}

export interface Page<T> {
  items: T[]
  page: number
  pages: number
  all: number
}

export function filtered<T extends Product & { inStock: number }>(products: readonly T[], filter: Filter): T[] {
  return products.filter(p =>
    (!filter.category || p.category === filter.category)
    && (!filter.light || p.light === filter.light)
    && (!filter.month || p.plantingMonths.includes(filter.month))
    && (!filter.onlyInStock || p.inStock > 0))
}

/** A page that does not exist shows the last one. */
export function pageOf<T>(items: readonly T[], wanted: number): Page<T> {
  const pages = Math.max(1, Math.ceil(items.length / ON_A_PAGE))
  const page = Math.min(Math.max(1, Math.trunc(wanted) || 1), pages)
  return { items: items.slice((page - 1) * ON_A_PAGE, page * ON_A_PAGE), page, pages, all: items.length }
}

export const byName = (a: Product, b: Product): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
