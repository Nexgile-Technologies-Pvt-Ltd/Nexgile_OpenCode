import { shown } from '../../../../packages/common/src/money.ts'
import { goTo, typed } from '../../../../packages/pages/src/forms.ts'
import { html } from '../../../../packages/pages/src/html.ts'
import type { PricedBasket } from '../../../../services/basket/src/priced-basket.ts'
import type { PageOf } from '../pages.ts'
import { show } from '../show.ts'

export const sums = (b: Pick<PricedBasket, 'goods' | 'voucher' | 'delivery' | 'total'>) => html`
  <table><tr><td>Goods</td><td>${shown(b.goods)}</td></tr>
  ${b.voucher ? html`<tr><td>Voucher ${b.voucher.code}</td><td>${b.voucher.whyNot ?? `- ${shown(b.voucher.worth)}`}</td></tr>` : null}
  <tr><td>Delivery</td><td>${b.delivery === 0 ? 'free' : shown(b.delivery)}</td></tr><tr><th>Total</th><th>${shown(b.total)}</th></tr></table>`

export const basketPage: PageOf = async ({ url }, visitor, { basket }) => {
  const b = await basket.ask<PricedBasket>('GET', `/baskets/${visitor.basketId}`)
  if (b.lines.length === 0) return show(url, visitor, 'Basket', html`<p>Your basket is empty. <a href="/">Find something for your garden</a></p>`)
  return show(url, visitor, 'Basket', html`
    <table><tr><th>What</th><th>Price</th><th>Pieces</th><th>Together</th></tr>
    ${b.lines.map(l => html`<tr><td><a href="/products/${l.productId}">${l.name}</a>${l.inStock < l.quantity ? html`<br>Only ${l.inStock} left at the moment` : null}</td><td>${shown(l.price)}</td>
      <td><form method="post" action="/basket/${l.productId}"><input name="quantity" type="number" min="0" value="${l.quantity}" aria-label="Pieces of ${l.name}"> <button class="quiet">Change</button></form></td><td>${shown(l.total)}</td></tr>`)}</table>
    ${sums(b)}
    ${b.voucher ? html`<form method="post" action="/basket-voucher"><input type="hidden" name="code" value=""><button class="quiet">Take the voucher out</button></form>` : html`<form method="post" action="/basket-voucher"><label>Voucher <input name="code"></label><button class="quiet">Use</button></form>`}
    <p><a href="/checkout">Go to checkout</a></p>`)
}

export const changeQuantity: PageOf = async ({ request, params }, visitor, { basket }) => {
  await basket.ask('PUT', `/baskets/${visitor.basketId}/lines/${encodeURIComponent(params.id!)}`, { quantity: Number((await typed(request)).quantity) })
  return goTo('/basket')
}

export const changeVoucher: PageOf = async ({ request }, visitor, { basket }) => {
  const { code } = await typed(request)
  await basket.ask(code ? 'POST' : 'DELETE', `/baskets/${visitor.basketId}/voucher`, code ? { code } : undefined)
  return goTo('/basket')
}
