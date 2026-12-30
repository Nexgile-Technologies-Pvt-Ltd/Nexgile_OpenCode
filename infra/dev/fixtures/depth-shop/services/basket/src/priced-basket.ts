import type { Clock } from '../../../packages/common/src/clock.ts'
import { sum, type Cents } from '../../../packages/common/src/money.ts'
import type { Basket, ProductInBasket } from './basket.ts'
import { deliveryPrice } from './delivery-price.ts'
import { whyNot, worthOf, type Voucher } from './vouchers.ts'

export interface PricedBasket {
  id: string
  lines: Array<{ productId: string; name: string; category: string; quantity: number; price: Cents; total: Cents; inStock: number }>
  goods: Cents
  voucher: { code: string; worth: Cents; whyNot: string | null } | null
  delivery: Cents
  total: Cents
}

/** Everything is counted anew each time, with the prices of today. */
export function priced(basket: Basket, products: readonly ProductInBasket[], voucher: Voucher | null, clock: Clock): PricedBasket {
  const lines = basket.lines.flatMap(line => {
    const product = products.find(p => p.id === line.productId)
    return product ? [{ productId: product.id, name: product.name, category: product.category, quantity: line.quantity, price: product.today, total: product.today * line.quantity, inStock: product.inStock }] : []
  })
  const goods = sum(lines.map(l => l.total))
  const reason = basket.voucher ? whyNot(voucher, goods, basket.id, clock) : null
  const worth = basket.voucher && voucher && !reason ? worthOf(voucher, goods) : 0
  const hasBulky = products.some(p => p.bulky && lines.some(l => l.productId === p.id))
  const delivery = lines.length === 0 ? 0 : deliveryPrice(goods - worth, hasBulky)
  return { id: basket.id, lines, goods, voucher: basket.voucher ? { code: basket.voucher, worth, whyNot: reason } : null, delivery, total: goods - worth + delivery }
}
