import { shown } from '../../../../packages/common/src/money.ts'
import { goTo } from '../../../../packages/pages/src/forms.ts'
import { html } from '../../../../packages/pages/src/html.ts'
import type { Order } from '../../../../services/orders/src/order.ts'
import type { Return } from '../../../../services/orders/src/returns.ts'
import type { DeskPage } from '../pages.ts'

export const deskOrder: DeskPage = async ({ params }, { orders, show, asColleague }) => {
  const o = await orders.ask<Order & { returns: Return[] }>('GET', `/orders/${params.id}`, undefined, asColleague)
  return show(`Order ${o.id}`, html`
    <p><b>${o.status}</b>, ${o.email}, ${shown(o.total)}</p>
    <p>${o.address.name}, ${o.address.street}, ${o.address.postcode} ${o.address.town}</p>
    <ul>${o.lines.map(l => html`<li>${l.quantity} × ${l.name}, ${shown(l.price)} each</li>`)}</ul>
    <h2>What happened</h2><ul>${o.history.map(h => html`<li>${h.at.slice(0, 16).replace('T', ' ')} ${h.status}${h.why ? ` (${h.why})` : ''}</li>`)}</ul>
    ${o.returns.map(r => html`<h2>Return ${r.id}</h2><p>${r.lines.map(l => `${l.quantity} × ${l.name}`).join(', ')}. ${r.isDamaged ? 'Damaged. ' : ''}${shown(r.amount)}, ${r.status}</p>${r.picture ? html`<img src="${r.picture}" alt="The damage" width="320">` : null}
      ${r.status === 'announced' ? html`<form method="post" action="/returns/${r.id}"><input type="hidden" name="order" value="${o.id}"><button>The parcel is here</button></form>` : null}`)}
    <p><a href="/messages?to=${encodeURIComponent(o.email)}">Messages to this customer</a></p>`)
}

export const parcelIsHere: DeskPage = async ({ params, form }, { orders, asColleague }) => {
  await orders.ask('POST', `/returns/${params.id}/arrived`, {}, asColleague)
  return goTo(`/orders/${form.order}`, 'The money goes back to the customer.')
}
