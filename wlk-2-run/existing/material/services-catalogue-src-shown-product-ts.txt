import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Cents } from '../../../packages/common/src/money.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { plantingWords } from './planting-time.ts'
import { priceToday } from './price.ts'
import type { Product } from './product.ts'
import { stockWords, type Stock } from './stock.ts'

/** A product as the pages show it. */
export interface ShownProduct extends Product {
  today: Cents
  inStock: number
  stockWords: string
  plantingWords: string
}

export async function shownProducts(products: Table<Product>, stock: Table<Stock>, clock: Clock): Promise<ShownProduct[]> {
  const pieces = new Map((await stock.all()).map(s => [s.id, s.pieces]))
  return (await products.all()).map(p => shownProduct(p, pieces.get(p.id) ?? 0, clock))
}

export const shownProduct = (p: Product, inStock: number, clock: Clock): ShownProduct =>
  ({ ...p, today: priceToday(p, clock), inStock, stockWords: stockWords(inStock), plantingWords: plantingWords(p) })
