import { goTo } from '../../../../packages/pages/src/forms.ts'
import { html } from '../../../../packages/pages/src/html.ts'
import type { Page } from '../../../../services/catalogue/src/browse.ts'
import type { ShownProduct } from '../../../../services/catalogue/src/shown-product.ts'
import type { DeskPage } from '../pages.ts'

export const stockPage: DeskPage = async ({ url }, { catalogue, show }) => {
  const page = Number(url.searchParams.get('page')) || 1
  const list = await catalogue.ask<Page<ShownProduct>>('GET', `/products?page=${page}`)
  return show('Stock', html`
    <p>Page ${list.page} of ${list.pages}</p>
    <table><tr><th>What</th><th>Pieces in the hall</th></tr>${list.items.map(p => html`<tr><td>${p.name}</td><td><form method="post" action="/stock/${p.id}"><input type="hidden" name="page" value="${list.page}"><input name="pieces" type="number" min="0" value="${p.inStock}" aria-label="Pieces of ${p.name}"> <button class="quiet">Save</button></form></td></tr>`)}</table>
    <p>${list.page < list.pages ? html`<a href="/stock?page=${list.page + 1}">More</a>` : null}</p>`)
}

export const saveStock: DeskPage = async ({ params, form }, { catalogue }) => {
  await catalogue.ask('PUT', `/stock/${encodeURIComponent(params.id!)}`, { pieces: Number(form.pieces) })
  return goTo(`/stock?page=${Number(form.page) || 1}`, 'Saved.')
}
