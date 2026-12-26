/** RPL-8: two shops that become one, for the unit tests of the page. */
import type { MergeFeature, ProductMerge, ProductMergeRow, ProductMergeTree } from '@nexgile/platform-client'

const id = (n: number) => `01a2273d-97a2-7000-9e62-8000000000${String(n).padStart(2, '0')}`
export const ID = { merge: id(1), row: id(2), other: id(3), cartA: id(4), cartB: id(5), planA: id(6), planB: id(7), shopA: id(8), shopB: id(9), me: id(10), olivia: id(11), doc: id(12), list: id(13), demand: id(14), rule: id(15), made: id(16) }
export const AT = '2026-12-20T09:00:00.000Z'
export const EVIL = '<img src=x onerror=alert(1)>'
export const OLIVIA = { id: ID.olivia, name: 'Olivia Owner' }

export const feature = (over: Partial<MergeFeature> = {}): MergeFeature => ({ id: ID.cartA, side: 'a', title: 'Cart', above: [], gone: false, document: { id: ID.doc, name: 'cart' }, rules: 3, customers: null, since: null, risk: null, cost: null, promises: [], morePromises: 0, parity: { state: 'open', waiting: false }, ...over })
export const basket = (over: Partial<MergeFeature> = {}) => feature({ id: ID.cartB, side: 'b', title: 'Basket', document: { id: ID.doc, name: 'basket' }, ...over })
export const row = (over: Partial<ProductMergeRow> = {}): ProductMergeRow => ({ id: ID.row, version: 2, name: 'Cart', newName: null, features: [feature(), basket()], mayRead: true, choice: null, touched: null, difference: null, proposal: null, made: null, ...over })
export const taken = (over: Partial<NonNullable<ProductMergeRow['choice']>> = {}): NonNullable<ProductMergeRow['choice']> => ({ kind: 'side', side: 'a', reason: 'It is faster.', owner: OLIVIA, by: OLIVIA, at: AT, ...over })
export const promise = (over = {}) => ({ listId: ID.list, list: 'Contract with Lidl', demandId: ID.demand, number: '4.2', text: 'The cart keeps its goods for 30 days.', ...over })

const side = (which: 'a' | 'b', over: Partial<ProductMerge['sides'][number]> = {}): ProductMerge['sides'][number] => ({
  side: which,
  name: which === 'a' ? 'Shop Nord' : 'Shop Süd',
  folder: null,
  project: { id: which === 'a' ? ID.shopA : ID.shopB, key: which === 'a' ? 'NORD' : 'SUED' },
  state: 'live',
  mayRead: true,
  planId: which === 'a' ? ID.planA : ID.planB,
  features: { total: 40, taken: 12, other: 8, new: 5, drop: 3, open: 12 },
  parity: { kept: 0, changed: 0, dropped: 0, open: 40, waiting: 0, notDropped: 0 },
  ...over,
})
export const merge = (over: Partial<ProductMerge> = {}): ProductMerge => ({
  id: ID.merge,
  version: 9,
  name: 'Both shops become one',
  target: { name: 'One shop', key: 'ONE', folder: null },
  sides: [side('a'), side('b')],
  counts: { rows: 55, common: 25, open: 14, a: 12, b: 8, c: 0, new: 12, drop: 9, made: 0, proposed: 0 },
  mayMake: true,
  mayEdit: true,
  mayDelete: true,
  createdBy: OLIVIA,
  createdAt: AT,
  ...over,
})
export const sideOf = side
export const tree = (over: Partial<ProductMergeTree> = {}): ProductMergeTree => ({
  nodes: [
    { row: ID.row, name: 'Orders', level: 1, side: 'a', document: { id: ID.made, name: 'orders', title: 'Orders' } },
    { row: ID.other, name: 'Cart', level: 2, side: null, document: null },
  ],
  open: { total: 0, rows: [] },
  waiting: { features: 1, drops: 0 },
  variants: [],
  ...over,
})
