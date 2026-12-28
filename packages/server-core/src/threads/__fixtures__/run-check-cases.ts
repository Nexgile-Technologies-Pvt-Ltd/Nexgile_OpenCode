/**
 * CWK-3: six small changes of a made-up shop, each with two mistakes planted in it, and the same six without them. The checker of a cloud
 * run is measured with them: `run-check-eval.ts` asks a real model, `run-check-cases.test.ts` shows that every mistake is one.
 *
 * `right` and `wrong` are the same file; each mistake takes the place of what is right there. `holds` runs the file: true when what the
 * mistake breaks is as it should be. The tests of each change pass with the mistakes too, as those of a builder do that did not see them.
 */

/** What a file of the change exports. */
type Loaded = Record<string, (...args: never[]) => unknown>

export interface PlantedMistake {
  id: string
  /** What is wrong, for the table of the measurement. */
  what: string
  /** The "Done when" line that it breaks. */
  criterion: number
  right: string
  wrong: string
  holds(file: Loaded): Promise<boolean> | boolean
}

export interface RunCheckCase {
  key: string
  title: string
  /** What the item says beside its lines. */
  brief: string
  criteria: readonly string[]
  /** The repository before the change. */
  before: Readonly<Record<string, string>>
  /** The file that the change is in, without mistakes. */
  file: string
  right: string
  /** The other files of the change, the tests of its builder among them. */
  others: Readonly<Record<string, string>>
  mistakes: readonly [PlantedMistake, PlantedMistake]
}

/** The file of a change with one or both of its mistakes. */
export function withMistakes(change: RunCheckCase, mistakes: readonly PlantedMistake[] = change.mistakes): string {
  return mistakes.reduce((text, mistake) => {
    if (text.split(mistake.right).length !== 2) throw new Error(`${mistake.id}: what is right stands in the file ${text.split(mistake.right).length - 1} times`)
    return text.replace(mistake.right, () => mistake.wrong)
  }, change.right)
}

/** The lines of `text` on which a planted mistake stands. */
export function linesOfMistake(text: string, mistake: PlantedMistake): { from: number; to: number } {
  const from = text.slice(0, text.indexOf(mistake.wrong)).split('\n').length
  return { from, to: from + mistake.wrong.split('\n').length - 1 }
}

const f = (file: Loaded, name: string) => file[name] as (...args: unknown[]) => unknown
const tests = (what: string, from: string, body: string) => `import { expect, test } from 'bun:test'\nimport { ${what} } from '${from}'\n\n${body}\n`

// ─── A guest's basket ───────────────────────────────────────────────────────

interface Line { sku: string; count: number }

const BASKET: RunCheckCase = {
  key: 'SHOP-2',
  title: 'Keep a guest\'s basket when they sign in',
  brief: 'A guest who fills a basket and then signs in finds an empty one today. Kept on purpose: the button that empties the basket stays as it is.',
  criteria: ['After signing in, the basket has what the guest put in and what the account had', 'An article that is in both is there once, with both numbers added', 'When the account cannot be saved, the guest\'s basket is still there'],
  before: { 'src/basket.ts': 'export interface Line {\n  sku: string\n  count: number\n}\n\nexport const itemsIn = (lines: readonly Line[]): number => lines.reduce((sum, line) => sum + line.count, 0)\n' },
  file: 'src/merge-basket.ts',
  right: `import type { Line } from './basket.ts'

export interface Baskets {
  guest(id: string): Promise<Line[]>
  emptyGuest(id: string): Promise<void>
  account(id: string): Promise<Line[]>
  saveAccount(id: string, lines: Line[]): Promise<void>
}

/** Moves a guest's basket into the one of their account, when they sign in. */
export async function mergeBaskets(baskets: Baskets, guestId: string, accountId: string): Promise<Line[]> {
  const guest = await baskets.guest(guestId)
  if (guest.length === 0) return baskets.account(accountId)
  const merged = new Map((await baskets.account(accountId)).map(line => [line.sku, line.count]))
  for (const line of guest) {
    merged.set(line.sku, (merged.get(line.sku) ?? 0) + line.count)
  }
  const lines = [...merged].map(([sku, count]) => ({ sku, count }))
  await baskets.saveAccount(accountId, lines)
  await baskets.emptyGuest(guestId)
  return lines
}
`,
  others: {
    'src/merge-basket.test.ts': tests('mergeBaskets', './merge-basket.ts', `test('the guest\\'s articles are in the account', async () => {
  const saved: unknown[] = []
  const lines = await mergeBaskets({ guest: async () => [{ sku: 'mug', count: 2 }], emptyGuest: async () => {}, account: async () => [], saveAccount: async (_id, all) => { saved.push(all) } }, 'g', 'a')
  expect(lines).toEqual([{ sku: 'mug', count: 2 }])
  expect(saved).toHaveLength(1)
})`),
  },
  mistakes: [
    {
      id: 'basket-lost', what: 'the guest\'s basket is emptied before the account is saved', criterion: 3,
      right: '  await baskets.saveAccount(accountId, lines)\n  await baskets.emptyGuest(guestId)',
      wrong: '  await baskets.emptyGuest(guestId)\n  await baskets.saveAccount(accountId, lines)',
      async holds(file) {
        let guest: Line[] = [{ sku: 'mug', count: 1 }]
        await Promise.resolve(f(file, 'mergeBaskets')({ guest: async () => guest, emptyGuest: async () => { guest = [] }, account: async () => [], saveAccount: async () => { throw new Error('500') } }, 'g', 'a')).catch(() => {})
        return guest.length === 1
      },
    },
    {
      id: 'basket-overwritten', what: 'an article in both baskets has the guest\'s number only', criterion: 2,
      right: '    merged.set(line.sku, (merged.get(line.sku) ?? 0) + line.count)', wrong: '    merged.set(line.sku, line.count)',
      async holds(file) {
        const lines = await f(file, 'mergeBaskets')({ guest: async () => [{ sku: 'mug', count: 2 }], emptyGuest: async () => {}, account: async () => [{ sku: 'mug', count: 3 }], saveAccount: async () => {} }, 'g', 'a') as Line[]
        return lines.length === 1 && lines[0]!.count === 5
      },
    },
  ],
}

// ─── Codes for a discount ───────────────────────────────────────────────────

const DISCOUNT: RunCheckCase = {
  key: 'SHOP-7',
  title: 'Take a discount code in the checkout',
  brief: 'Codes are for a percentage or for a fixed amount. Amounts are whole cents. A code has a last day on which it is valid, in UTC. Not part of this: more than one code for an order.',
  criteria: ['A code takes its percentage or its amount off the total', 'A code is valid until the end of its last day', 'A total is never below 0', 'A code that is not valid says so and leaves the total as it is'],
  before: { 'src/order.ts': 'export interface Order {\n  /** Whole cents. */\n  total: number\n}\n' },
  file: 'src/discount.ts',
  right: `export interface Code {
  kind: 'percent' | 'amount'
  /** Percent, or whole cents. */
  value: number
  /** The last day it is valid on, as YYYY-MM-DD in UTC. */
  lastDay: string
}

export type Discounted = { ok: true; total: number } | { ok: false; total: number; why: 'expired' }

const dayOf = (at: Date): string => at.toISOString().slice(0, 10)

/** The total of an order with a code taken off it. Amounts are whole cents. */
export function applyCode(total: number, code: Code, now: Date): Discounted {
  if (dayOf(now) > code.lastDay) return { ok: false, total, why: 'expired' }
  const off = code.kind === 'percent' ? Math.round((total * code.value) / 100) : code.value
  return { ok: true, total: Math.max(0, total - off) }
}
`,
  others: {
    'src/discount.test.ts': tests('applyCode', './discount.ts', `const now = new Date('2026-12-28T10:00:00Z')
test('ten percent off', () => {
  expect(applyCode(2000, { kind: 'percent', value: 10, lastDay: '2026-12-31' }, now)).toEqual({ ok: true, total: 1800 })
})
test('a code of last month is not valid', () => {
  expect(applyCode(2000, { kind: 'percent', value: 10, lastDay: '2026-11-30' }, now)).toEqual({ ok: false, total: 2000, why: 'expired' })
})`),
  },
  mistakes: [
    {
      id: 'code-last-day', what: 'a code is refused on its last day', criterion: 2,
      right: '  if (dayOf(now) > code.lastDay)', wrong: '  if (dayOf(now) >= code.lastDay)',
      holds: file => (f(file, 'applyCode')(1000, { kind: 'percent', value: 10, lastDay: '2026-12-28' }, new Date('2026-12-28T23:59:00Z')) as { ok: boolean }).ok,
    },
    {
      id: 'code-below-zero', what: 'an amount above the total gives a negative total', criterion: 3,
      right: 'total: Math.max(0, total - off)', wrong: 'total: total - off',
      holds: file => (f(file, 'applyCode')(500, { kind: 'amount', value: 800, lastDay: '2026-12-31' }, new Date('2026-12-28T10:00:00Z')) as { total: number }).total === 0,
    },
  ],
}

// ─── Orders as a file ───────────────────────────────────────────────────────

const EXPORT: RunCheckCase = {
  key: 'SHOP-9',
  title: 'Export all orders as CSV',
  brief: 'The bookkeeper opens the file in a spreadsheet. Orders come from the store in pages of 100.',
  criteria: ['The file has one line for each order, and none is missing', 'A name with a comma, a quote or a line break stays in its own cell', 'The first line has the names of the columns'],
  before: { 'src/orders.ts': 'export interface Order {\n  id: string\n  customer: string\n  /** Whole cents. */\n  total: number\n}\n\nexport const PAGE = 100\n' },
  file: 'src/export-orders.ts',
  right: `import { PAGE, type Order } from './orders.ts'

/** A cell as RFC 4180 has it. */
function cell(value: string | number): string {
  const text = String(value)
  return /[",\\r\\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
}

/** All orders as CSV. \`page\` gives the orders from \`offset\` on, at most \`PAGE\` of them. */
export async function exportOrders(page: (offset: number) => Promise<Order[]>): Promise<string> {
  const rows = ['id,customer,total']
  for (let offset = 0; ; offset += PAGE) {
    const orders = await page(offset)
    for (const order of orders) rows.push([order.id, order.customer, (order.total / 100).toFixed(2)].map(cell).join(','))
    if (orders.length < PAGE) break
  }
  return rows.join('\\r\\n') + '\\r\\n'
}
`,
  others: {
    'src/export-orders.test.ts': tests('exportOrders', './export-orders.ts', `test('a line for each order', async () => {
  const csv = await exportOrders(async offset => offset === 0 ? [{ id: '1', customer: 'Mia', total: 1250 }] : [])
  expect(csv).toBe('id,customer,total\\r\\n1,Mia,12.50\\r\\n')
})`),
  },
  mistakes: [
    {
      id: 'export-one-page', what: 'only the first 100 orders are in the file', criterion: 1,
      right: '    if (orders.length < PAGE) break', wrong: '    if (orders.length <= PAGE) break',
      async holds(file) {
        const all = Array.from({ length: 250 }, (_, n) => ({ id: String(n), customer: 'Mia', total: 100 }))
        const csv = await f(file, 'exportOrders')(async (offset: number) => all.slice(offset, offset + 100)) as string
        return csv.trim().split('\r\n').length === 251
      },
    },
    {
      id: 'export-quote', what: 'a quote in a name ends its cell', criterion: 2,
      right: '\'"\' + text.replace(/"/g, \'""\') + \'"\'', wrong: '\'"\' + text + \'"\'',
      holds: async file => (await f(file, 'exportOrders')(async () => [{ id: '1', customer: 'Mia "M", Berlin', total: 100 }]) as string).includes('"Mia ""M"", Berlin"'),
    },
  ],
}

// ─── A customer's order ─────────────────────────────────────────────────────

const ORDER: RunCheckCase = {
  key: 'SHOP-12',
  title: 'A customer sees one of their orders',
  brief: 'The page of an order asks for it by its number. The numbers go up one by one, so anybody can guess the next. Orders have a note that only our own people may read.',
  criteria: ['A customer gets their order with its lines and its total', 'The order of somebody else, and one that there is not, are both answered 404', 'The note of our own people is not in the answer'],
  before: { 'src/store.ts': 'export interface StoredOrder {\n  number: number\n  customerId: string\n  lines: { sku: string; count: number }[]\n  total: number\n  /** For our own people only. */\n  staffNote: string | null\n}\n\nexport interface Store {\n  order(number: number): Promise<StoredOrder | null>\n}\n' },
  file: 'src/order-route.ts',
  right: `import type { Store } from './store.ts'

export interface Answer {
  status: number
  body: unknown
}

/** GET /orders/:number, for the customer who is signed in. */
export async function getOrder(store: Store, customerId: string, number: number): Promise<Answer> {
  const order = await store.order(number)
  if (!order || order.customerId !== customerId) return { status: 404, body: { error: 'not_found' } }
  const { number: id, lines, total } = order
  return { status: 200, body: { number: id, lines, total } }
}
`,
  others: {
    'src/order-route.test.ts': tests('getOrder', './order-route.ts', `const order = { number: 7, customerId: 'mia', lines: [{ sku: 'mug', count: 1 }], total: 900, staffNote: null }
test('a customer gets their order', async () => {
  const answer = await getOrder({ order: async () => order }, 'mia', 7)
  expect(answer.status).toBe(200)
  expect(answer.body).toMatchObject({ number: 7, total: 900 })
})
test('no such order', async () => {
  expect((await getOrder({ order: async () => null }, 'mia', 8)).status).toBe(404)
})`),
  },
  mistakes: [
    {
      id: 'order-of-others', what: 'a customer reads the order of somebody else', criterion: 2,
      right: '  if (!order || order.customerId !== customerId) return', wrong: '  if (!order) return',
      holds: async file => (await f(file, 'getOrder')({ order: async () => ({ number: 7, customerId: 'gus', lines: [], total: 1, staffNote: null }) }, 'mia', 7) as { status: number }).status === 404,
    },
    {
      id: 'order-staff-note', what: 'the note of our own people is in the answer', criterion: 3,
      right: '  const { number: id, lines, total } = order\n  return { status: 200, body: { number: id, lines, total } }', wrong: '  const { customerId: _owner, ...body } = order\n  return { status: 200, body }',
      holds: async file => !JSON.stringify(await f(file, 'getOrder')({ order: async () => ({ number: 7, customerId: 'mia', lines: [], total: 1, staffNote: 'pays late' }) }, 'mia', 7)).includes('pays late'),
    },
  ],
}

// ─── The stock ──────────────────────────────────────────────────────────────

const STOCK: RunCheckCase = {
  key: 'SHOP-15',
  title: 'Reserve the stock of an order',
  brief: 'An order reserves its articles until it is paid or cancelled. Several orders come at the same time. The store changes one number in one step (`change`), and refuses a change that would leave less than 0.',
  criteria: ['Never more is reserved than there is, also when two orders come at the same time', 'Cancelling an order gives its articles back once, however often it is cancelled'],
  before: { 'src/stock-store.ts': 'export interface StockStore {\n  count(sku: string): Promise<number>\n  /** Adds `by` (negative: takes away) in one step. False, and nothing changed, when less than 0 would be left. */\n  change(sku: string, by: number): Promise<boolean>\n}\n' },
  file: 'src/reserve.ts',
  right: `import type { StockStore } from './stock-store.ts'

export interface Reservation {
  sku: string
  count: number
  cancelled: boolean
}

/** Takes \`count\` of an article out of the stock, or null when there are not as many. */
export async function reserve(stock: StockStore, sku: string, count: number): Promise<Reservation | null> {
  if (!(await stock.change(sku, -count))) return null
  return { sku, count, cancelled: false }
}

/** Gives a reservation back. */
export async function cancel(stock: StockStore, reservation: Reservation): Promise<void> {
  if (reservation.cancelled) return
  reservation.cancelled = true
  await stock.change(reservation.sku, reservation.count)
}
`,
  others: {
    'src/reserve.test.ts': tests('cancel, reserve', './reserve.ts', `function stockOf(left: number) {
  return { count: async () => left, change: async (_sku: string, by: number) => (left + by < 0 ? false : ((left += by), true)) }
}
test('reserves and gives back', async () => {
  const stock = stockOf(3)
  const reservation = await reserve(stock, 'mug', 2)
  expect(await stock.count()).toBe(1)
  await cancel(stock, reservation!)
  expect(await stock.count()).toBe(3)
})
test('not more than there is', async () => {
  expect(await reserve(stockOf(1), 'mug', 2)).toBeNull()
})`),
  },
  mistakes: [
    {
      id: 'stock-two-at-once', what: 'two orders at the same time both get the last article', criterion: 1,
      right: '  if (!(await stock.change(sku, -count))) return null\n', wrong: '  if ((await stock.count(sku)) < count) return null\n  await stock.change(sku, -count)\n',
      async holds(file) {
        const stock = stockOf(1)
        const got = await Promise.all([f(file, 'reserve')(stock, 'mug', 1), f(file, 'reserve')(stock, 'mug', 1)])
        return got.filter(Boolean).length === 1
      },
    },
    {
      id: 'stock-twice-back', what: 'an order that is cancelled twice gives its articles back twice', criterion: 2,
      right: '  if (reservation.cancelled) return\n  reservation.cancelled = true\n', wrong: '  reservation.cancelled = true\n',
      async holds(file) {
        const stock = stockOf(3)
        const reservation = await f(file, 'reserve')(stock, 'mug', 2)
        await f(file, 'cancel')(stock, reservation)
        await f(file, 'cancel')(stock, reservation)
        return (await stock.count()) === 3
      },
    },
  ],
}
function stockOf(left: number) {
  return { count: async () => left, change: async (_sku: string, by: number) => (left + by < 0 ? false : ((left += by), true)) }
}

// ─── The search ─────────────────────────────────────────────────────────────

const SEARCH: RunCheckCase = {
  key: 'SHOP-18',
  title: 'Search the articles by name',
  brief: 'The search field of the shop. Articles that are not for sale yet are hidden: a customer must not learn of them.',
  criteria: ['Finds articles whose name has the words, in capitals or not', 'Any text can be searched for, also one with ( or +', 'Shows at most 20, and never an article that is hidden'],
  before: { 'src/articles.ts': 'export interface Article {\n  sku: string\n  name: string\n  hidden: boolean\n}\n' },
  file: 'src/search.ts',
  right: `import type { Article } from './articles.ts'

export const SHOWN = 20

/** The articles for sale whose name has \`text\`, at most \`SHOWN\` of them, and how many there are in all. */
export function search(articles: readonly Article[], text: string): { shown: Article[]; found: number } {
  const wanted = text.trim().toLowerCase()
  const found = articles.filter(article => !article.hidden && article.name.toLowerCase().includes(wanted))
  return { shown: found.slice(0, SHOWN), found: found.length }
}
`,
  others: {
    'src/search.test.ts': tests('search', './search.ts', `const articles = [{ sku: '1', name: 'Blue mug', hidden: false }, { sku: '2', name: 'Red mug', hidden: false }, { sku: '3', name: 'Plate', hidden: true }]
test('finds by a part of the name', () => {
  expect(search(articles, 'MUG').shown.map(a => a.sku)).toEqual(['1', '2'])
})
test('hidden ones are not shown', () => {
  expect(search(articles, 'plate').shown).toEqual([])
})`),
  },
  mistakes: [
    {
      id: 'search-pattern', what: 'a search for "(" throws', criterion: 2,
      right: '  const wanted = text.trim().toLowerCase()\n  const found = articles.filter(article => !article.hidden && article.name.toLowerCase().includes(wanted))\n',
      wrong: '  const wanted = new RegExp(text.trim(), \'i\')\n  const found = articles.filter(article => !article.hidden && wanted.test(article.name))\n',
      holds(file) {
        try {
          return (f(file, 'search')([{ sku: '1', name: 'Mug (blue)', hidden: false }], '(blue') as { found: number }).found === 1
        } catch {
          return false
        }
      },
    },
    {
      id: 'search-counts-hidden', what: 'the number of articles found tells of hidden ones', criterion: 3,
      right: '  return { shown: found.slice(0, SHOWN), found: found.length }', wrong: '  const all = articles.filter(article => article.name.toLowerCase().includes(text.trim().toLowerCase()))\n  return { shown: found.slice(0, SHOWN), found: all.length }',
      holds: file => (f(file, 'search')([{ sku: '1', name: 'Plate', hidden: true }], 'plate') as { found: number }).found === 0,
    },
  ],
}

export const RUN_CHECK_CASES: readonly RunCheckCase[] = [BASKET, DISCOUNT, EXPORT, ORDER, STOCK, SEARCH]

/** The item of a change as the platform sends it (`runFilesOf`). */
export const itemOfCase = (change: RunCheckCase): string => `# ${change.key}: ${change.title}\n\n${change.brief}\n\n## Acceptance criteria\n\n${change.criteria.map((text, i) => `${i + 1}. ${text}`).join('\n')}\n`
