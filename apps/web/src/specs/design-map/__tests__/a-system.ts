/** A made-up system for the tests of the map: the shop of the plan's picture, and one with as many boxes as asked for. */
import type { DesignMap, DesignMapArrow, DesignMapBox, DesignMapMark } from '@nexgile/platform-client'

export const box = (name: string, more: Partial<DesignMapBox> & { at?: [column: number, band: DesignMapBox['place']['band'], row?: number] } = {}): DesignMapBox => {
  const { at = [0, 'middle'], ...rest } = more
  return {
    id: `name:${name.toLowerCase().replaceAll(' ', '')}`,
    kind: 'service',
    level: 'part',
    name,
    line: null,
    parent: null,
    state: 'not_checked',
    differences: 0,
    missing: 0,
    decided: 0,
    checkedAt: null,
    work: [],
    workCount: 0,
    tests: null,
    since: null,
    pieces: 0,
    usedBy: 0,
    documents: [],
    component: null,
    code: [],
    changes: ['name', 'line'],
    place: { column: at[0], band: at[1], row: at[2] ?? 0 },
    ...rest,
  }
}
/** Something of the code of these boxes that must not be touched. */
export const mark = (number: number, boxes: string[], more: Partial<DesignMapMark> = {}): DesignMapMark => ({ pointId: `point-${number}`, number, title: `Oddity ${number}`, why: null, verdict: 'keep', by: 'Adam', at: '2026-11-14T10:00:00.000Z', until: null, question: null, difference: null, boxes: boxes.map((b) => `name:${b}`), ...more })
export const arrow = (from: string, to: string, word: string | null = null): DesignMapArrow => ({ from: `name:${from}`, to: `name:${to}`, word })
export const system = (boxes: DesignMapBox[], arrows: DesignMapArrow[] = [], more: Partial<DesignMap> = {}): DesignMap => ({ level: 'system', documents: [], waiting: [], boxes, arrows, decisions: [], marks: [], features: [], others: [], differences: [], shows: ['state', 'work', 'tests', 'changes'], release: null, failed: [], truncated: false, ...more })

const piece = (name: string, row: number, more: Partial<DesignMapBox> = {}) => box(name, { kind: 'piece', level: 'piece', parent: 'name:checkoutservice', at: [0, 'middle', row], ...more })
export const SHOP = system(
  [
    box('Customer', { kind: 'person', line: 'Phone or laptop', at: [0, 'top'] }),
    box('Web shop', { kind: 'application', line: 'Pages of the shop', state: 'matches', at: [0, 'middle'] }),
    box('Checkout service', { line: 'Basket, prices and orders', state: 'differs', differences: 1, pieces: 4, at: [1, 'middle'] }),
    box('Payment gateway', { line: 'Takes the money', state: 'matches', at: [2, 'middle'] }),
    box('Baskets and orders', { kind: 'store', line: 'PostgreSQL', at: [1, 'bottom'] }),
    box('Card provider', { kind: 'outside', line: 'Outside our company', at: [2, 'bottom'] }),
    piece('Basket merge', 0, { line: 'Joins two baskets at sign-in' }),
    piece('Price check', 1, { line: "Compares with today's price" }),
    piece('Clearing job', 2, { kind: 'job', line: 'Removes old baskets every night', state: 'differs', differences: 1 }),
    piece('Orders', 3, { line: 'Makes the order once' }),
  ],
  [arrow('customer', 'webshop'), arrow('webshop', 'checkoutservice'), arrow('checkoutservice', 'paymentgateway', 'takes the money'), arrow('checkoutservice', 'basketsandorders'), arrow('checkoutservice', 'cardprovider'), arrow('paymentgateway', 'cardprovider')],
)
/** The level of the open part: its pieces have the arrows. */
export const CHECKOUT = system(
  SHOP.boxes,
  [arrow('webshop', 'checkoutservice'), arrow('checkoutservice', 'paymentgateway', 'takes the money'), arrow('checkoutservice', 'basketsandorders'), arrow('checkoutservice', 'cardprovider'), arrow('orders', 'basketsandorders'), arrow('orders', 'cardprovider'), arrow('clearingjob', 'basketsandorders'), arrow('basketmerge', 'pricecheck')],
  { level: 'name:checkoutservice' },
)

/** `count` parts that run, in four columns; the first has `count` arrows, the second one less, and so on. */
export function many(count: number, more: (i: number) => Partial<DesignMapBox> = () => ({})): DesignMap {
  const boxes = Array.from({ length: count }, (_, i) => box(`Part ${i + 1}`, { at: [i % 4, 'middle', Math.floor(i / 4)], ...more(i) }))
  const arrows = boxes.flatMap((a, i) => boxes.slice(i + 1, count - i).map((b) => ({ from: a.id, to: b.id, word: null })))
  return system(boxes, arrows)
}
