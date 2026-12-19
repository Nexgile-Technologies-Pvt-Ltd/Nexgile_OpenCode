/** A product of the shop, with how many are in stock. */
export interface Product {
  id: string
  name: string
  category: 'tea' | 'coffee' | 'cups'
  priceCents: number
  stock: number
}

const products = new Map<string, Product>()

/** Adds or replaces a product. A price must be positive and stock is never negative. */
export function saveProduct(product: Product): void {
  if (product.priceCents <= 0) throw new Error('price_must_be_positive')
  if (product.stock < 0) throw new Error('stock_cannot_be_negative')
  products.set(product.id, product)
}

/** The products, cheapest first, optionally of one category. Products out of stock are listed too. */
export function listProducts(category?: Product['category']): Product[] {
  return [...products.values()].filter((p) => !category || p.category === category).sort((a, b) => a.priceCents - b.priceCents)
}

export function findProduct(id: string): Product | undefined {
  return products.get(id)
}

/** Takes `quantity` out of stock; refuses when there are not enough. */
export function takeStock(id: string, quantity: number): void {
  const product = products.get(id)
  if (!product) throw new Error('unknown_product')
  if (quantity > product.stock) throw new Error('out_of_stock')
  product.stock -= quantity
}
