/** 店の商品と在庫数。 */
export interface Product {
  id: string
  name: string
  category: 'tea' | 'coffee' | 'cups'
  priceCents: number
  stock: number
}

const products = new Map<string, Product>()

/** 商品を登録または置き換える。価格は正の数で、在庫がマイナスになることはない。 */
export function saveProduct(product: Product): void {
  if (product.priceCents <= 0) throw new Error('price_must_be_positive')
  if (product.stock < 0) throw new Error('stock_cannot_be_negative')
  products.set(product.id, product)
}

/** 商品の一覧。安い順に並べ、分類で絞り込める。在庫切れの商品も表示する。 */
export function listProducts(category?: Product['category']): Product[] {
  return [...products.values()].filter((p) => !category || p.category === category).sort((a, b) => a.priceCents - b.priceCents)
}

export function findProduct(id: string): Product | undefined {
  return products.get(id)
}

/** 在庫から `quantity` 個を引き当てる。足りないときは拒否する。 */
export function takeStock(id: string, quantity: number): void {
  const product = products.get(id)
  if (!product) throw new Error('unknown_product')
  if (quantity > product.stock) throw new Error('out_of_stock')
  product.stock -= quantity
}
