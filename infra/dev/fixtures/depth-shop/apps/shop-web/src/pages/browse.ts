import { shown } from '../../../../packages/common/src/money.ts'
import { Refused } from '../../../../packages/common/src/refused.ts'
import { html, type Html } from '../../../../packages/pages/src/html.ts'
import type { Page } from '../../../../services/catalogue/src/browse.ts'
import { CATEGORIES, LIGHTS } from '../../../../services/catalogue/src/product.ts'
import type { ShownProduct } from '../../../../services/catalogue/src/shown-product.ts'
import type { PageOf } from '../pages.ts'
import { show } from '../show.ts'

const WORDS: Record<string, string> = { plants: 'Plants', seeds: 'Seeds', bulbs: 'Bulbs', tools: 'Tools', 'raised-beds': 'Raised beds', sun: 'Sun', 'half-shade': 'Half shade', shade: 'Shade' }

const choice = (name: string, words: string, options: readonly string[], chosen: string | null): Html => html`<label>${words} <select name="${name}"><option value="">All</option>${options.map(o => html`<option value="${o}" ${o === chosen ? 'selected' : ''}>${WORDS[o]}</option>`)}</select></label>`

const card = (p: ShownProduct): Html => html`<li><a href="/products/${p.id}"><b>${p.name}</b></a><br>${p.latinName ? html`<i>${p.latinName}</i><br>` : null}${shown(p.today)}${p.today < p.price ? html` instead of ${shown(p.price)}` : null}<br>${p.stockWords}</li>`

/** Everything there is, with filters, twelve on a page. The search has its own words. */
export const browse: PageOf = async ({ url }, visitor, { catalogue }) => {
  const query = new URLSearchParams([...url.searchParams].filter(([name, value]) => value && name !== 'message'))
  let message = url.searchParams.get('message')
  const result = await catalogue.ask<Page<ShownProduct>>('GET', `/products?${query}`).catch((error: unknown) => {
    if (!(error instanceof Refused) || error.code !== 'wrong_input') throw error
    message = error.message
    return { items: [], page: 1, pages: 1, all: 0 }
  })
  const to = (page: number): string => {
    const next = new URLSearchParams(query)
    next.set('page', String(page))
    return `/?${next}`
  }
  return show(url, visitor, 'Plants and tools', html`
    <form action="/"><label>Search <input name="search" value="${query.get('search') ?? ''}"></label>
      ${choice('category', 'What', CATEGORIES, query.get('category'))}${choice('light', 'Light', LIGHTS, query.get('light'))}
      <label><input type="checkbox" name="stock" value="yes" ${query.get('stock') === 'yes' ? 'checked' : ''}> Only what is in stock</label>
      <label>Planted or sown in month <input name="month" type="number" min="1" max="12" value="${query.get('month') ?? ''}"></label><button>Show</button></form>
    <p>${result.all === 0 ? 'Nothing fits. Try fewer filters or another word.' : `${result.all} found, page ${result.page} of ${result.pages}`}</p>
    <ul class="cards">${result.items.map(card)}</ul>
    <p>${result.page > 1 ? html`<a href="${to(result.page - 1)}">Back</a> ` : null}${result.page < result.pages ? html`<a href="${to(result.page + 1)}">More</a>` : null}</p>`, message)
}
