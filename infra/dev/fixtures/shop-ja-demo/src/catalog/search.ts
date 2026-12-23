import { listProducts, type Product } from './products.ts'

/** 検索語をすべて名前に含む商品を最大20件返す。空の検索では何も見つからない。 */
export function searchProducts(query: string): Product[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return listProducts()
    .filter((p) => words.every((w) => p.name.toLowerCase().includes(w)))
    .slice(0, 20)
}
