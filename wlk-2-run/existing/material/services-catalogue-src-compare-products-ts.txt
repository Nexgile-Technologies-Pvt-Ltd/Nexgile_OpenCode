import { need, wrongInput } from '../../../packages/common/src/refused.ts'
import type { Table } from '../../../packages/common/src/table.ts'
import type { Product } from './product.ts'

export interface Comparison {
  names: [string, string]
  rows: Array<{ what: string; values: [string, string]; same: boolean }>
}

/** Two products side by side. */
export async function compareProducts(products: Table<Product>, one: string, other: string): Promise<Comparison> {
  if (one === other) throw wrongInput('Please choose two different products.')
  const [a, b] = [need(await products.get(one), 'product'), need(await products.get(other), 'product')]
  const row = (what: string, of: (p: Product) => string): Comparison['rows'][number] => ({ what, values: [of(a), of(b)], same: of(a) === of(b) })
  return {
    names: [a.name, b.name],
    rows: [row('Category', p => p.category), row('Light', p => p.light ?? 'any'), row('Planted in', p => p.plantingMonths.join(', ')), row('Price', p => String(p.price))],
  }
}
