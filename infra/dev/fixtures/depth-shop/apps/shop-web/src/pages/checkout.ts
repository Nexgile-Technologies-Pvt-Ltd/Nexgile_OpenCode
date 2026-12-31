import { newId } from '../../../../packages/common/src/ids.ts'
import { goTo, typed } from '../../../../packages/pages/src/forms.ts'
import { html, type Html } from '../../../../packages/pages/src/html.ts'
import type { PricedBasket } from '../../../../services/basket/src/priced-basket.ts'
import type { PageOf } from '../pages.ts'
import { show } from '../show.ts'
import { asCustomer, toSignIn, type Customer } from '../visitor.ts'
import { sums } from './basket.ts'

export const addressFields = (a: Customer['address'], name: string): Html => html`
  <label>Name <input name="name" value="${a?.name ?? name}" required></label><label>Street and number <input name="street" value="${a?.street ?? ''}" required></label>
  <label>Postcode <input name="postcode" value="${a?.postcode ?? ''}" inputmode="numeric" required></label><label>Town <input name="town" value="${a?.town ?? ''}" required></label>`

export const cardFields: Html = html`
  <label>Number of the card <input name="number" inputmode="numeric" autocomplete="cc-number" required></label>
  <label>Ends in (MM/YY) <input name="expires" autocomplete="cc-exp" required></label><label>Code on the card <input name="code" inputmode="numeric" autocomplete="cc-csc" required></label>`

export const checkout: PageOf = async ({ url }, visitor, { basket }) => {
  if (!visitor.customer) return toSignIn('/checkout')
  const b = await basket.ask<PricedBasket>('GET', `/baskets/${visitor.basketId}`)
  if (b.lines.length === 0) return goTo('/basket')
  return show(url, visitor, 'Checkout', html`
    <form method="post" action="/checkout"><input type="hidden" name="request" value="${newId()}"><input type="hidden" name="total" value="${b.total}">
      <h2>Where to</h2>${addressFields(visitor.customer.address, visitor.customer.name)}<h2>Card</h2>${cardFields}<h2>Your order</h2>${sums(b)}<button>Order and pay</button></form>`)
}

export const orderNow: PageOf = async ({ request, url }, visitor, { orders, payments, accounts }) => {
  const { customer, session } = visitor
  if (!customer) return toSignIn('/checkout')
  const { name, street, postcode, town, number, expires, code, total, request: requestId } = await typed(request)
  const address = { name, street, postcode, town }
  const card = await payments.ask<{ id: string }>('POST', '/cards', { number, expires, code }, asCustomer(customer))
  const order = await orders.ask<{ id: string }>('POST', '/orders', { email: customer.email, address, cardId: card.id, total: Number(total) }, { ...asCustomer(customer), 'x-request-id': requestId ?? '' })
  await accounts.ask('PUT', '/me/address', address, { 'x-session': session! })
  return goTo(`/orders/${order.id}`, 'Thank you! We have your order.')
}
