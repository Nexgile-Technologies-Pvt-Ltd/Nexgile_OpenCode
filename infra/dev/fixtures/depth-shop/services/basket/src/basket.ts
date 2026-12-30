import type { Cents } from '../../../packages/common/src/money.ts'
import type { Table } from '../../../packages/common/src/table.ts'

export interface BasketLine {
  productId: string
  quantity: number
}

/** A basket has the id of its customer, or of a visitor who did not sign in yet. */
export interface Basket {
  id: string
  lines: BasketLine[]
  voucher: string | null
}

/** What the basket has to know about a product. The catalogue says it. */
export interface ProductInBasket {
  id: string
  name: string
  category: string
  bulky: boolean
  /** Today's price. */
  today: Cents
  inStock: number
}

export async function basketOf(baskets: Table<Basket>, id: string): Promise<Basket> {
  return await baskets.get(id) ?? { id, lines: [], voucher: null }
}
