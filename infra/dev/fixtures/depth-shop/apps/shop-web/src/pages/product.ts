import { shown } from '../../../../packages/common/src/money.ts'
import { goTo, typed } from '../../../../packages/pages/src/forms.ts'
import { html } from '../../../../packages/pages/src/html.ts'
import type { ShownProduct } from '../../../../services/catalogue/src/shown-product.ts'
import type { PageOf } from '../pages.ts'
import { show } from '../show.ts'

const LIGHT = { sun: 'Likes the sun', 'half-shade': 'Likes half shade', shade: 'Likes shade' }

export const product: PageOf = async ({ url, params }, visitor, { catalogue }) => {
  const p = await catalogue.ask<ShownProduct>('GET', `/products/${encodeURIComponent(params.id!)}`)
  return show(url, visitor, p.name, html`
    ${p.latinName ? html`<p><i>${p.latinName}</i></p>` : null}
    <p>${p.text}</p>
    <p>${p.light ? html`${LIGHT[p.light]}. ` : null}${p.plantingWords ? html`Time to plant or sow: ${p.plantingWords}.` : null}</p>
    <p><b>${shown(p.today)}</b>${p.today < p.price ? html` instead of ${shown(p.price)}, until ${p.offer!.until}` : null}. ${p.stockWords}.</p>
    ${p.bulky ? html`<p>Comes on a truck. The delivery takes about 3 weeks.</p>` : null}
    ${p.inStock === 0 ? null : html`<form method="post" action="/products/${p.id}"><label>Pieces <input name="quantity" type="number" min="1" value="1"></label><button>Add to basket</button></form>`}`)
}

export const addToBasket: PageOf = async ({ request, params }, visitor, { basket }) => {
  const { quantity } = await typed(request)
  await basket.ask('POST', `/baskets/${visitor.basketId}/lines`, { productId: params.id, quantity: Number(quantity) })
  return goTo('/basket', 'It is in your basket.', visitor.newCookie ?? undefined)
}
