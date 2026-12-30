import type { Clock } from '../../../packages/common/src/clock.ts'
import { need, wrongInput } from '../../../packages/common/src/refused.ts'
import { bodyOf, Router } from '../../../packages/common/src/router.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import { byName, filtered, pageOf, type Filter } from './browse.ts'
import { compareProducts } from './compare-products.ts'
import { CATEGORIES, LIGHTS, type Product } from './product.ts'
import { found } from './search.ts'
import { shownProduct, shownProducts } from './shown-product.ts'
import { piecesOf, setPieces, type Stock } from './stock.ts'

const oneOf = <T extends string>(all: readonly T[], value: string | null): T | undefined => all.find(one => one === value)

function filterOf(query: URLSearchParams): Filter {
  return {
    category: oneOf(CATEGORIES, query.get('category')),
    light: oneOf(LIGHTS, query.get('light')),
    month: Number(query.get('month')) || undefined,
    onlyInStock: query.get('stock') === 'yes',
  }
}

export function catalogueRoutes(products: Table<Product>, stock: Table<Stock>, clock: Clock): Router {
  return new Router()
    .on('GET', '/products', async ({ url }) => {
      const all = await shownProducts(products, stock, clock)
      const words = url.searchParams.get('search')
      const list = words === null ? all.toSorted(byName) : found(all, words)
      return pageOf(filtered(list, filterOf(url.searchParams)), Number(url.searchParams.get('page')))
    })
    .on('GET', '/products/compare', ({ url }) => compareProducts(products, url.searchParams.get('a') ?? '', url.searchParams.get('b') ?? ''))
    .on('GET', '/products/:id', async ({ params }) => shownProduct(need(await products.get(params.id!), 'product'), await piecesOf(stock, params.id!), clock))
    .on('PUT', '/stock/:id', async ({ request, params }) => {
      const { pieces } = await bodyOf<{ pieces: number }>(request)
      if (!Number.isInteger(pieces) || pieces < 0) throw wrongInput('Please enter a whole number of pieces.')
      need(await products.get(params.id!), 'product')
      await setPieces(stock, params.id!, pieces)
      return { pieces }
    })
}
