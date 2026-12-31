import { shown } from '../../../../packages/common/src/money.ts'
import { goTo, typed } from '../../../../packages/pages/src/forms.ts'
import { html, type Html } from '../../../../packages/pages/src/html.ts'
import type { Order, Status } from '../../../../services/orders/src/order.ts'
import type { Return } from '../../../../services/orders/src/returns.ts'
import type { PageOf } from '../pages.ts'
import { show } from '../show.ts'
import { asCustomer, toSignIn } from '../visitor.ts'
import { sums } from './basket.ts'
import { addressFields, cardFields } from './checkout.ts'

export const STATUS_WORDS: Record<Status, string> = {
  submitted: 'We have your order', checking: 'We look whether everything is there', confirmed: 'Your card is being charged', refused: 'Your card was refused',
  paid: 'Paid, we pack your parcel', shipped: 'On its way', cancelled: 'Cancelled',
}
const RETURN_WORDS: Record<Return['status'], string> = { announced: 'we wait for your parcel', arrived: 'your parcel is here', refunded: 'your money is on its way' }

const shownTime = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)}`

function whatCanBeDone(order: Order, address: Html): Html {
  const at = `/orders/${order.id}`
  const cancel = html`<form method="post" action="${at}/cancel"><button class="quiet">Cancel the order</button></form>`
  switch (order.status) {
    case 'submitted': return html`${cancel}<h2>Another address</h2><form method="post" action="${at}/address">${address}<button class="quiet">Change the address</button></form>`
    case 'checking': return cancel
    case 'refused': return html`<h2>Pay again</h2><form method="post" action="${at}/pay">${cardFields}<button>Pay again</button></form>${cancel}`
    case 'shipped': return html`<h2>Send something back</h2><form method="post" action="${at}/return" enctype="multipart/form-data">
      ${order.lines.map(l => html`<label>${l.name} <input name="line-${l.productId}" type="number" min="0" max="${l.quantity}" value="0"></label>`)}
      <label><input type="checkbox" name="damaged" value="yes"> It arrived damaged</label><label>Picture of the damage <input name="picture" type="file" accept="image/*"></label><button>Send back</button></form>`
    default: return html``
  }
}

export const orderPage: PageOf = async ({ url, params }, visitor, { orders }) => {
  if (!visitor.customer) return toSignIn(url.pathname)
  const order = await orders.ask<Order & { returns: Return[] }>('GET', `/orders/${params.id}`, undefined, asCustomer(visitor.customer))
  const { name, street, postcode, town } = order.address
  return show(url, visitor, `Order ${order.id}`, html`
    <p><b>${STATUS_WORDS[order.status]}</b></p>
    <table>${order.lines.map(l => html`<tr><td>${l.quantity} × ${l.name}</td><td>${shown(l.price * l.quantity)}</td></tr>`)}</table>
    ${sums({ ...order, voucher: order.voucher && { ...order.voucher, whyNot: null } })}
    <p>To: ${name}, ${street}, ${postcode} ${town}</p>
    <h2>What happened</h2><ul>${order.history.map(h => html`<li>${shownTime(h.at)}: ${STATUS_WORDS[h.status]}${h.why ? ` (${h.why})` : ''}</li>`)}</ul>
    ${order.returns.map(r => html`<p>Return ${r.id}, ${shown(r.amount)}: ${RETURN_WORDS[r.status]}</p>`)}
    ${whatCanBeDone(order, addressFields(order.address, name))}`)
}

export const orderList: PageOf = async ({ url }, visitor, { orders }) => {
  if (!visitor.customer) return toSignIn(url.pathname)
  const result = await orders.ask<{ orders: Order[]; page: number; pages: number }>('GET', `/orders?page=${Number(url.searchParams.get('page')) || 1}`, undefined, asCustomer(visitor.customer))
  if (result.orders.length === 0) return show(url, visitor, 'My orders', html`<p>You have not ordered anything yet.</p>`)
  return show(url, visitor, 'My orders', html`
    <table><tr><th>Order</th><th>Day</th><th>Total</th><th>State</th></tr>${result.orders.map(o => html`<tr><td><a href="/orders/${o.id}">${o.id}</a></td><td>${o.placedAt.slice(0, 10)}</td><td>${shown(o.total)}</td><td>${STATUS_WORDS[o.status]}</td></tr>`)}</table>
    <p>${result.page > 1 ? html`<a href="/orders?page=${result.page - 1}">Newer</a> ` : null}${result.page < result.pages ? html`<a href="/orders?page=${result.page + 1}">Older</a>` : null}</p>`)
}

export const cancel: PageOf = async ({ params }, visitor, { orders }) => {
  if (!visitor.customer) return toSignIn(`/orders/${params.id}`)
  await orders.ask('POST', `/orders/${params.id}/cancel`, {}, asCustomer(visitor.customer))
  return goTo(`/orders/${params.id}`, 'Your order is cancelled.')
}

export const newAddress: PageOf = async ({ request, params }, visitor, { orders }) => {
  if (!visitor.customer) return toSignIn(`/orders/${params.id}`)
  await orders.ask('PUT', `/orders/${params.id}/address`, await typed(request), asCustomer(visitor.customer))
  return goTo(`/orders/${params.id}`, 'We send it to the new address.')
}

export const payAgain: PageOf = async ({ request, params }, visitor, { payments }) => {
  if (!visitor.customer) return toSignIn(`/orders/${params.id}`)
  const { number, expires, code } = await typed(request)
  const card = await payments.ask<{ id: string }>('POST', '/cards', { number, expires, code }, asCustomer(visitor.customer))
  const answer = await payments.ask<{ status: string; reason: string | null; triesLeft: number }>('POST', `/payments/${params.id}/again`, { cardId: card.id }, asCustomer(visitor.customer))
  return goTo(`/orders/${params.id}`, answer.status === 'refused' ? `Your card was refused: ${answer.reason}. ${answer.triesLeft > 0 ? `Tries left: ${answer.triesLeft}.` : 'The order is cancelled.'}` : 'Thank you! The payment is on its way.')
}

export const sendBack: PageOf = async ({ request, params }, visitor, { orders }) => {
  if (!visitor.customer) return toSignIn(`/orders/${params.id}`)
  const form = await typed(request)
  const lines = Object.entries(form).filter(([name]) => name.startsWith('line-')).map(([name, quantity]) => ({ productId: name.slice('line-'.length), quantity: Number(quantity) }))
  const made = await orders.ask<Return>('POST', `/orders/${params.id}/returns`, { lines, isDamaged: form.damaged === 'yes', picture: form.picture }, asCustomer(visitor.customer))
  return goTo(`/orders/${params.id}`, `Please write ${made.id} on your parcel.`)
}
