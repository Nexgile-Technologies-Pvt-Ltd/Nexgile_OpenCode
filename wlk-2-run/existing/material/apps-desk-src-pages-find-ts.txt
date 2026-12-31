import { shown } from '../../../../packages/common/src/money.ts'
import { goTo } from '../../../../packages/pages/src/forms.ts'
import { html } from '../../../../packages/pages/src/html.ts'
import type { Order } from '../../../../services/orders/src/order.ts'
import type { DeskPage } from '../pages.ts'

/** One field for both: an order number leads to the order, an address to the orders of this customer. */
export const find: DeskPage = async ({ url }, { orders, show, asColleague }) => {
  const words = (url.searchParams.get('find') ?? '').trim()
  if (/^QF-\d{4}-\d{6}$/i.test(words)) return goTo(`/orders/${words.toUpperCase()}`)
  const { orders: list, page, pages } = words
    ? await orders.ask<{ orders: Order[]; page: number; pages: number }>('GET', `/orders?email=${encodeURIComponent(words.toLowerCase())}&page=${Number(url.searchParams.get('page')) || 1}`, undefined, asColleague)
    : { orders: [], page: 1, pages: 1 }
  const other = (to: number, name: string) => html`<a href="/?find=${encodeURIComponent(words)}&page=${to}">${name}</a> `
  return show('Find an order', html`
    <form action="/"><label>Order number or email <input name="find" value="${words}"></label><button>Find</button></form>
    ${words && list.length === 0 ? html`<p>Nothing found for "${words}".</p>` : null}
    ${list.length > 0 ? html`<table>${list.map(o => html`<tr><td><a href="/orders/${o.id}">${o.id}</a></td><td>${o.placedAt.slice(0, 10)}</td><td>${o.status}</td><td>${shown(o.total)}</td></tr>`)}</table><p>${page > 1 ? other(page - 1, 'Newer') : null}${page < pages ? other(page + 1, 'Older') : null}<a href="/messages?to=${encodeURIComponent(words)}">Messages to this customer</a></p>` : null}`)
}
