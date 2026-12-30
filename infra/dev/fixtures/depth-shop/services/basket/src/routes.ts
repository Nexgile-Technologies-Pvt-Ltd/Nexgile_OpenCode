import type { Clock } from '../../../packages/common/src/clock.ts'
import type { Neighbour } from '../../../packages/common/src/neighbour.ts'
import { Refused } from '../../../packages/common/src/refused.ts'
import { bodyOf, Router } from '../../../packages/common/src/router.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { basketOf, type Basket, type ProductInBasket } from './basket.ts'
import { added, withQuantity } from './change-basket.ts'
import { mergedBaskets } from './merge-baskets.ts'
import { priced, type PricedBasket } from './priced-basket.ts'
import { codeOf, markUsed, whyNot, type Voucher } from './vouchers.ts'

export function basketRoutes(baskets: Table<Basket>, vouchers: Table<Voucher>, catalogue: Neighbour, clock: Clock): Router {
  const show = async (basket: Basket): Promise<PricedBasket> => {
    const products = await Promise.all(basket.lines.map(l => catalogue.ask<ProductInBasket>('GET', `/products/${encodeURIComponent(l.productId)}`)))
    return priced(basket, products, basket.voucher ? await vouchers.get(basket.voucher) : null, clock)
  }
  const save = async (basket: Basket): Promise<PricedBasket> => {
    await baskets.put(basket)
    return show(basket)
  }
  return new Router()
    .on('GET', '/baskets/:id', async ({ params }) => show(await basketOf(baskets, params.id!)))
    .on('POST', '/baskets/:id/lines', async ({ request, params }) => {
      const { productId, quantity } = await bodyOf<{ productId: string; quantity: number }>(request)
      await catalogue.ask('GET', `/products/${encodeURIComponent(productId)}`)
      return save(added(await basketOf(baskets, params.id!), productId, quantity))
    })
    .on('PUT', '/baskets/:id/lines/:productId', async ({ request, params }) => {
      const { quantity } = await bodyOf<{ quantity: number }>(request)
      return save(withQuantity(await basketOf(baskets, params.id!), params.productId!, quantity))
    })
    .on('POST', '/baskets/:id/voucher', async ({ request, params }) => {
      const code = codeOf((await bodyOf<{ code: string }>(request)).code)
      const basket = await basketOf(baskets, params.id!)
      const { goods } = await show(basket)
      const reason = whyNot(await vouchers.get(code), goods, basket.id, clock)
      if (reason) throw new Refused('voucher_refused', reason)
      return save({ ...basket, voucher: code })
    })
    .on('DELETE', '/baskets/:id/voucher', async ({ params }) => save({ ...await basketOf(baskets, params.id!), voucher: null }))
    .on('POST', '/baskets/:id/merge', async ({ request, params }) => {
      const { visitorId } = await bodyOf<{ visitorId: string }>(request)
      const merged = await save(mergedBaskets(await basketOf(baskets, params.id!), await basketOf(baskets, visitorId)))
      await baskets.remove(visitorId)
      return merged
    })
    .on('POST', '/baskets/:id/ordered', async ({ params }) => {
      // Of two requests at the same time one gets the basket, and the other an empty one
      const basket = await baskets.remove(params.id!) ?? await basketOf(baskets, params.id!)
      try {
        const shown = await show(basket)
        if (shown.voucher && !shown.voucher.whyNot) await markUsed(vouchers, shown.voucher.code, basket.id)
        return shown
      } catch (error) {
        await baskets.put(basket)
        throw error
      }
    })
}
