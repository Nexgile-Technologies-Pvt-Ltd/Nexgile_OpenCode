import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Cents } from '../../../packages/common/src/money.ts'
import type { Product } from './product.ts'

/** What it costs today: the offer counts to the end of its last day. */
export function priceToday(product: Pick<Product, 'price' | 'offer'>, clock: Clock): Cents {
  const today = clock.now().toISOString().slice(0, 10)
  return product.offer && product.offer.until >= today ? product.offer.price : product.price
}
