import { listProducts, type Product } from './products.ts'

/** Products whose name holds every word of the query, at most 20. An empty query finds nothing. */
export function searchProducts(query: string): Product[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return listProducts()
    .filter((p) => words.every((w) => p.name.toLowerCase().includes(w)))
    .slice(0, 20)
}
