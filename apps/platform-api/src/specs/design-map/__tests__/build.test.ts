/**
 * MAP-1: the map made from what designs say: the shop of the plan's picture, how each scope and block becomes a box, which part a
 * piece is in, names that are one, circles, what is not written yet, states, decisions and marks, and one level of it.
 */
import { describe, expect, test } from 'bun:test'
import { COMPONENT_PART_KINDS, DESIGN_MAP_LIMITS, DESIGN_MAP_SHOWS, DesignMap } from '@nexgile/platform-client'
import { PART_KINDS } from '@nexgile/spec-model/design-blocks'
import { buildMap, kindOfWords, levelOf, marksBeside, nameKey, placeOfText, type MapPoint, type PointPlace } from '../build.ts'
import { documentId, inputOf } from './shop.ts'
import { SHOP, type ShopDocument } from './shop-documents.ts'

const mapOf = (docs: readonly ShopDocument[], more?: Parameters<typeof inputOf>[1]) => buildMap(inputOf(docs, more))
/** A level of the map; the suggestions that wait are read beside it. */
const Level = DesignMap.omit({ waiting: true })
type Level = Omit<DesignMap, 'waiting'>
const system = (docs: readonly ShopDocument[], more?: Parameters<typeof inputOf>[1]) => Level.parse(levelOf(mapOf(docs, more), 'system'))
const doc = (title: string, scope: ShopDocument['scope'], ...text: string[]): ShopDocument => ({ title, name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), scope, text: text.join('\n\n') })
const block = (...lines: string[]) => ['```component', ...lines, '```'].join('\n')
/** Boxes and arrows by name, as one reads the picture. */
const read = (map: Level) => {
  const names = new Map(map.boxes.map((b) => [b.id, b.name]))
  return {
    boxes: map.boxes.map((b) => [b.name, b.kind, b.parent === null ? null : names.get(b.parent), b.line]),
    arrows: map.arrows.map((a) => [names.get(a.from), names.get(a.to), a.word]).sort((a, b) => String(a).localeCompare(String(b))),
  }
}

test('the API knows the kinds that a block can say', () => {
  expect([...COMPONENT_PART_KINDS]).toEqual([...PART_KINDS])
})

test('a piece that the overview names, for several parts, says so; a service it stays where a document says it is one', () => {
  const uses = (name: string) => doc(name, 'service', `${name} works.`, block(`name: ${name}`, 'depends_on: [Money]'))
  const map = system([doc('System', 'overview', block('name: Money', 'kind: piece', 'responsibility: Counts in cents')), uses('Shop'), uses('Pay')])
  expect(map.boxes.find((b) => b.name === 'Money')).toMatchObject({ kind: 'piece', level: 'piece', parent: null, usedBy: 2 })
  expect(system([doc('Letters', 'service', 'Sends.', block('name: Letters', 'kind: piece'))]).boxes).toMatchObject([{ kind: 'service', level: 'part' }])
})

describe('the shop of the picture', () => {
  const shop = system(SHOP)
  test('has its boxes, each with its kind, line and part, and its arrows', () => {
    const { boxes, arrows } = read(shop)
    expect(boxes).toEqual([
      ['Customer', 'person', null, 'Phone or laptop'],
      ['Baskets and orders', 'store', null, 'PostgreSQL'],
      ['CardProvider', 'outside', null, 'Outside our company'],
      ['Web shop', 'application', null, 'Pages of the shop'],
      ['Checkout service', 'service', null, 'Basket, prices and orders'],
      ['Basket merge', 'piece', 'Checkout service', 'Joins two baskets at sign-in'],
      ['Price check', 'piece', 'Checkout service', "Compares with today's price"],
      ['Orders', 'piece', 'Checkout service', 'Makes the order once'],
      ['Clearing job', 'job', 'Checkout service', 'Removes old baskets every night'],
      ['Payment gateway', 'service', null, 'Takes the money'],
    ])
    expect(arrows).toEqual([
      ['Checkout service', 'Baskets and orders', null],
      ['Checkout service', 'CardProvider', null],
      ['Checkout service', 'Payment gateway', 'takes the money'],
      ['Customer', 'Web shop', null],
      ['Payment gateway', 'CardProvider', null],
      ['Web shop', 'Checkout service', null],
    ])
  })
  test('stands as in the picture: the customer over the shop, the store under the checkout, the provider under the gateway', () => {
    const at = Object.fromEntries(shop.boxes.filter((b) => b.parent === null).map((b) => [b.name, `${b.place.column} ${b.place.band} ${b.place.row}`]))
    expect(at).toEqual({ Customer: '0 top 0', 'Web shop': '0 middle 0', 'Checkout service': '1 middle 0', 'Baskets and orders': '1 bottom 0', 'Payment gateway': '2 middle 0', CardProvider: '2 bottom 0' })
  })
  test('every box has a document, and the decision names its part', () => {
    expect(shop.boxes.filter((b) => b.documents.length === 0)).toEqual([])
    expect(shop.documents.map((d) => d.title)).toEqual(['Whole system'])
    expect(shop.decisions).toMatchObject([{ document: { title: 'One basket per customer' }, status: 'Accepted', date: '2026-11-02', boxes: [documentId('checkout-service')] }])
  })
  test('a part shows its pieces with the arrows between them, and the parts it has to do with', () => {
    const map = levelOf(mapOf(SHOP), documentId('checkout-service'))!
    const { boxes, arrows } = read(Level.parse(map))
    expect(boxes.map(([name, , at]) => [name, at])).toEqual([
      ['Baskets and orders', null],
      ['CardProvider', null],
      ['Web shop', null],
      ['Checkout service', null],
      ['Basket merge', 'Checkout service'],
      ['Price check', 'Checkout service'],
      ['Orders', 'Checkout service'],
      ['Clearing job', 'Checkout service'],
      ['Payment gateway', null],
    ])
    expect(arrows).toEqual([
      ['Checkout service', 'Payment gateway', 'takes the money'],
      ['Clearing job', 'Baskets and orders', null],
      ['Orders', 'Baskets and orders', null],
      ['Orders', 'CardProvider', null],
      ['Web shop', 'Checkout service', null],
    ])
    expect(map.documents.map((d) => d.title)).toEqual(['Checkout service'])
  })
  test('a piece, and a name nobody has, are no level', () => {
    expect(levelOf(mapOf(SHOP), documentId('clearing-job'))).toBeNull()
    expect(levelOf(mapOf(SHOP), 'nothing')).toBeNull()
  })
  test('another title in the document is another name on the map, on the same box', () => {
    const renamed = SHOP.map((d) => (d.name === 'payment-gateway' ? { ...d, title: 'Till' } : d))
    const box = system(renamed).boxes.find((b) => b.id === documentId('payment-gateway'))!
    expect(box.name).toBe('Till')
    expect(read(system(renamed)).arrows).toContainEqual(['Checkout service', 'Till', 'takes the money'])
  })
})

describe('what is written becomes a box', () => {
  test('0 designs: nothing', () => {
    expect(system([])).toEqual({ level: 'system', documents: [], boxes: [], arrows: [], decisions: [], marks: [], features: [], others: [], differences: [], release: null, shows: [...DESIGN_MAP_SHOWS], failed: [], truncated: false })
  })
  test('names are compared by their letters: a block in the overview is the document of that name', () => {
    expect(nameKey('Checkout-Service')).toBe(nameKey('CheckoutService'))
    expect(nameKey('—')).toBe('—')
    const map = system([doc('System', 'overview', block('name: CheckoutService', 'kind: service', 'responsibility: What the overview says', 'depends_on: [Ledger]')), doc('Checkout service', 'service', '_A hint._')])
    expect(read(map).boxes).toEqual([
      ['Checkout service', 'service', null, null],
      ['Ledger', 'service', null, null],
    ])
    expect(map.boxes[0]!.documents.map((d) => d.title)).toEqual(['Checkout service', 'System'])
  })
  test('the text of the document is its line, and its own block says it better', () => {
    expect(system([doc('A', 'service', 'The text.')]).boxes[0]!.line).toBe('The text')
    expect(system([doc('A', 'service', 'The text.', block('name: A', 'responsibility: The block'))]).boxes[0]!.line).toBe('The block')
  })
  test('one block with a kind in a part document is the part, whatever its name; a store in it is a part of its own', () => {
    expect(read(system([doc('Nightly clearing', 'service', 'Clears.', block('name: Clearing', 'kind: job'))])).boxes).toEqual([['Nightly clearing', 'job', null, 'Clears']])
    expect(read(system([doc('Checkout', 'service', 'Sells.', block('name: OrdersDb', 'kind: store'))])).boxes).toEqual([
      ['Checkout', 'service', null, 'Sells'],
      ['OrdersDb', 'store', null, null],
    ])
  })
  test('the page of a sheet is the system of others that it is about, once, and nothing that runs here (WLK-2)', () => {
    const sheet = (...lines: string[]) => ['```integration', ...lines, '```'].join('\n')
    // as a long run over a product left them: the overview of the map, and a page that an area wrote about the same system
    const overview = doc('System', 'overview', block('name: Accounts', 'kind: service', 'depends_on: [DellbrookNursery]'), block('name: DellbrookNursery', 'title: Dellbrook Nursery', 'kind: outside', 'responsibility: Grows our plants'))
    for (const title of ['Dellbrook Nursery integration', 'Integration with Dellbrook Nursery', 'Dellbrook-Nursery Integration']) {
      const map = system([overview, doc(title, 'service', 'Tells the nursery what was sold.', sheet('name: dellbrook', 'purpose: Tell a nursery what was sold'))])
      expect(map.boxes.map((b) => [nameKey(b.name), b.kind, b.documents.length])).toEqual([['accounts', 'service', 1], ['dellbrooknursery', 'outside', 2]])
      expect(read(map).arrows).toHaveLength(1)
    }
    // a service of ours that has the sheet of its provider on its page stays one, and so does one that is only called so
    expect(read(system([doc('Payments', 'service', 'Takes the money.', sheet('name: Cardway'))])).boxes).toEqual([['Payments', 'service', null, 'Takes the money'], ['Cardway', 'outside', null, null]])
    expect(read(system([doc('Tax integration', 'service', 'Our own service.', block('name: Reader', 'part_of: Tax integration'), sheet('name: Taxway'))])).boxes[0]).toEqual(['Tax integration', 'service', null, 'Our own service'])
    expect(read(system([doc('Data integration', 'service', 'Our own service.')])).boxes).toEqual([['Data integration', 'service', null, 'Our own service']])
  })
  test("an overview's table names parts that are not written yet; a row with a link is the document", () => {
    const map = system([doc('System', 'overview', '## Services', '| Service | Responsibility | Technology |\n|---|---|---|\n| Web portal | Pages. | React |\n| Billing | Bills. | Go |\n| [Till](design-checkout.md) | Sells. | |'), doc('Checkout', 'service', '')])
    expect(map.boxes.map((b) => [b.name, b.kind, b.state, b.line])).toEqual([
      ['Web portal', 'application', 'not_written', 'Pages'],
      ['Billing', 'service', 'not_written', 'Bills'],
      ['Checkout', 'service', 'not_checked', 'Sells'],
    ])
  })
  test('a name in depends_on that nobody describes is a box that is not written yet; a sentence is none', () => {
    const map = system([doc('A', 'service', block('name: A', 'depends_on:', '  - Ledger: writes it', '  - OrdersDb', `  - ${'a long sentence '.repeat(6)}`))])
    expect(map.boxes.map((b) => [b.name, b.kind, b.state, b.documents.length])).toEqual([
      ['A', 'service', 'not_checked', 1],
      ['Ledger', 'service', 'not_written', 0],
      ['OrdersDb', 'store', 'not_written', 0],
    ])
    expect(read(map).arrows).toEqual([
      ['A', 'Ledger', 'writes it'],
      ['A', 'OrdersDb', null],
    ])
  })
  test('what a part is by its words', () => {
    expect(['Orders database', 'OrdersDb', 'Redis', 'Mail queue', 'Nightly job', 'EmailWorker', 'Web shop', 'Customer portal', 'Checkout', 'Restore service'].map((w) => kindOfWords(w))).toEqual(['store', 'store', 'store', 'store', 'job', 'job', 'application', 'application', 'service', 'service'])
  })
  test('names in Arabic and Chinese, and one of 200 characters', () => {
    const map = system([doc('خدمة الدفع', 'service', 'تأخذ المال.'), { ...doc('結帳', 'service', ''), name: 'b' }, { ...doc('x'.repeat(200), 'service', ''), name: 'c' }].map((d, i) => ({ ...d, name: `d${i}` })))
    expect(map.boxes.map((b) => b.name)).toEqual(['خدمة الدفع', '結帳', 'x'.repeat(200)])
  })
})

describe('the part a piece is in', () => {
  const inPart = (docs: ShopDocument[], name: string) => {
    const map = system(docs)
    const box = map.boxes.find((b) => b.name === name)!
    return box.parent === null ? null : map.boxes.find((b) => b.id === box.parent)!.name
  }
  test('is the one its block names, by its name or title, also through another piece', () => {
    expect(inPart([doc('Till', 'service'), doc('Shop', 'service', block('name: Rounding', 'part_of: till'))], 'Rounding')).toBe('Till')
    expect(inPart([doc('Till', 'service', block('name: Prices')), doc('Rounding', 'module', block('name: Rounding', 'part_of: Prices'))], 'Rounding')).toBe('Till')
    expect(inPart([doc('Rounding', 'module', block('name: Rounding', 'part_of: Nobody'))], 'Rounding')).toBe('Nobody')
  })
  test('naming itself, or two that name each other, leaves them without one', () => {
    expect(inPart([doc('Rounding', 'module', block('name: Rounding', 'part_of: Rounding'))], 'Rounding')).toBeNull()
    expect(inPart([doc('A', 'module', block('name: A', 'part_of: B')), doc('B', 'module', block('name: B', 'part_of: A'))], 'A')).toBeNull()
  })
  test('is the only part that a link ties it to, then the one whose code it is in, then the only one that uses it', () => {
    const module = doc('Rounding', 'module', '[code](services/till/src/rounding.ts)')
    expect(inPart([doc('Till', 'service', 'See [rounding](design-rounding.md).'), module], 'Rounding')).toBe('Till')
    expect(inPart([doc('Till', 'service', '[code](services/till/)'), doc('Web', 'service', '[code](apps/web/)'), module], 'Rounding')).toBe('Till')
    expect(inPart([doc('Till', 'service', block('name: Till', 'depends_on: [Rounding]')), doc('Rounding', 'module')], 'Rounding')).toBe('Till')
  })
  test('is none for a piece that several use: it is shared, and says by how many', () => {
    const parts = Array.from({ length: 12 }, (_, i) => doc(`Part ${i}`, 'service', block(`name: Part${i}`, 'depends_on: [Rounding]')))
    const map = system([...parts, doc('Rounding', 'module')])
    expect(map.boxes.find((b) => b.name === 'Rounding')).toMatchObject({ parent: null, usedBy: 12 })
    expect(map.arrows).toHaveLength(12)
  })
  test('a piece of a piece comes home with it', () => {
    expect(inPart([doc('Till', 'service', block('name: Till', 'depends_on: [Prices]')), doc('Prices', 'module', block('name: Prices', 'depends_on: [Rounding]')), doc('Rounding', 'module')], 'Rounding')).toBe('Till')
  })
})

describe('circles, doubles and states', () => {
  test('parts that call each other have both arrows, and each its place', () => {
    const map = system([doc('A', 'service', block('name: A', 'depends_on: [B]')), doc('B', 'service', block('name: B', 'depends_on: [C]')), doc('C', 'service', block('name: C', 'depends_on: [A, C]'))])
    expect(read(map).arrows).toEqual([
      ['A', 'B', null],
      ['B', 'C', null],
      ['C', 'A', null],
    ])
    expect(new Set(map.boxes.map((b) => JSON.stringify(b.place))).size).toBe(3)
  })
  test('the same arrow twice is one, with the words of whoever wrote some', () => {
    const map = system([doc('A', 'service', block('name: A', 'depends_on: [B]'), '## Depends on', '- [B](design-b.md): sends the bill'), doc('B', 'service')])
    expect(read(map).arrows).toEqual([['A', 'B', 'sends the bill']])
  })
  test('"Used by" is an arrow the other way round', () => {
    expect(read(system([doc('A', 'service', '## Used by', '- [B](design-b.md)'), doc('B', 'service')])).arrows).toEqual([['B', 'A', null]])
  })
  test('the state is what the last look at the code found, and a part has what its pieces have', () => {
    const states = (code: Record<string, 'ok' | 'missing' | 'unchecked'>) => Object.fromEntries(system(SHOP, { code }).boxes.map((b) => [b.name, [b.state, b.differences]]))
    expect(states({})).toMatchObject({ 'Web shop': ['matches', 0], 'Checkout service': ['matches', 0], 'Baskets and orders': ['not_checked', 0] })
    expect(states({ 'services/checkout/src/clearing.ts': 'missing' })).toMatchObject({ 'Clearing job': ['differs', 1], 'Checkout service': ['differs', 1], 'Payment gateway': ['matches', 0] })
    expect(states({ 'services/payments/': 'unchecked' })).toMatchObject({ 'Payment gateway': ['not_checked', 0] })
  })
  test('one place that was not looked at yet: nobody says that the part matches', () => {
    const two = [doc('Letters', 'service', 'Sends letters.', '## Code', '- [send](services/letters/send.ts)\n- [print](services/letters/print.ts)')]
    const state = (code: Record<string, 'ok' | 'missing' | 'unchecked'>) => system(two, { code }).boxes[0]!.state
    expect(state({})).toBe('matches')
    expect(state({ 'services/letters/print.ts': 'unchecked' })).toBe('not_checked')
    expect(state({ 'services/letters/print.ts': 'missing' })).toBe('differs')
  })
  test('what an agent concluded says from which lines, each opened there; a part that a person wrote says nothing (DGN-1)', () => {
    const hosts = new Map([['acme/shop', { provider: 'github', htmlUrl: 'https://git.test/acme/shop', branch: 'main' }]])
    const docs = [doc('System', 'overview', block('name: Night', 'kind: job', 'concluded_from:', '  - acme/shop//db/night.sql:3', '  - acme/bank//run.ts'), block('name: Shop', 'kind: service', 'code: [acme/shop//src]'))]
    const map = Level.parse(levelOf(buildMap({ ...inputOf(docs), hosts }), 'system'))
    const [night, shop] = ['Night', 'Shop'].map((name) => map.boxes.find((b) => b.name === name)!)
    expect(night!.concludedFrom).toEqual([
      { repository: 'acme/shop', path: 'db/night.sql', line: 3, url: 'https://git.test/acme/shop/blob/main/db/night.sql#L3' },
      { repository: 'acme/bank', path: 'run.ts', line: null, url: null },
    ])
    expect(shop).not.toHaveProperty('concludedFrom')
  })
  test('where a place is opened: on its own host and branch, not where it is known to be gone, nor where nobody can say which host it is', () => {
    const docs = [doc('Night', 'service', 'Runs.', block('name: Night', 'code: [jobs/night.jcl, ACME.CNTL/PAY, jobs, ., "acme/api//src/a b.ts", "acme/zip//cobol", "acme/zip//cobol/A.cbl", "acme/zip//ACME.PLI/PAY", "acme/old//x.ts", "acme/odd//x.ts"]'), '[gone](jobs/gone.jcl)')]
    const host = (provider: string, htmlUrl: string | null, branch: string | null = 'main') => ({ provider, htmlUrl, branch })
    const hosts = new Map([
      ['acme/shop', host('github', 'https://git.test/acme/shop')],
      ['acme/api', host('gitlab', 'https://lab.test/acme/api', null)],
      ['acme/zip', host('import', 'https://app.test/o/acme/specs/SHOP/upload/1')],
      ['acme/odd', host('github', 'javascript:alert(1)')],
    ])
    const input = { ...inputOf(docs, { repository: 'Acme/Shop', code: { 'jobs/gone.jcl': 'missing' } }), hosts }
    const { code } = Level.parse(levelOf(buildMap(input), 'system')).boxes[0]!
    expect(code.map((at) => [at.path, at.url ?? null])).toEqual([
      ['jobs/night.jcl', 'https://git.test/acme/shop/blob/main/jobs/night.jcl'],
      ['ACME.CNTL/PAY', 'https://git.test/acme/shop/blob/main/ACME.CNTL/PAY'],
      ['jobs', 'https://git.test/acme/shop/blob/main/jobs'],
      ['', 'https://git.test/acme/shop'],
      ['src/a b.ts', 'https://lab.test/acme/api/-/blob/HEAD/src/a%20b.ts'],
      ['cobol', 'https://app.test/o/acme/specs/SHOP/upload/1'],
      ['cobol/A.cbl', 'https://app.test/o/acme/specs/SHOP/upload/1?file=cobol%2FA.cbl'],
      ['ACME.PLI/PAY', 'https://app.test/o/acme/specs/SHOP/upload/1?file=ACME.PLI%2FPAY'],
      ['x.ts', null],
      ['x.ts', null],
      ['jobs/gone.jcl', null],
    ])
    // without what the hosts are, as from the tests' own shop: none can be opened
    expect(system(docs).boxes[0]!.code.every((at) => at.url === null)).toBe(true)
  })
  test('of more boxes than a map has, the oldest are there, and it says that some are left out', () => {
    const many = system([...Array(DESIGN_MAP_LIMITS.boxes + 1)].map((_, i) => doc(`Part ${i + 1}`, 'service', `Does ${i + 1}.`)))
    expect([many.boxes.length, many.truncated]).toEqual([DESIGN_MAP_LIMITS.boxes, true])
    expect(many.boxes.some((b) => b.name === `Part ${DESIGN_MAP_LIMITS.boxes + 1}`)).toBe(false)
  })
})

describe('"do not touch"', () => {
  const place = (path: string, repository = 'acme/shop'): PointPlace => ({ repositoryId: null, repository, path, lineFrom: 12, lineTo: 14, isGone: false })
  const pointAt = (...places: PointPlace[]): MapPoint => ({ pointId: documentId('one-basket'), number: 7, title: 'Runs at 03:10, not at midnight', why: 'The price list is loaded at midnight.', verdict: 'keep', by: 'Adam Admin', at: new Date(Date.UTC(2026, 10, 14)), until: '2027-01-31', question: null, difference: 3, places, documents: [] })
  const at = (...places: PointPlace[]) => {
    const map = system(SHOP, { points: [pointAt(...places)], repository: 'acme/shop' })
    return map.marks[0]!.boxes.map((id) => map.boxes.find((b) => b.id === id)!.name)
  }
  const beside = (points: MapPoint[], about: { document?: string; component?: string }, docs: readonly ShopDocument[] = SHOP) =>
    marksBeside(mapOf(docs, { points, repository: 'acme/shop' }), about.document === undefined ? { component: about.component } : { documentId: documentId(about.document) }).map(({ isOfDocument, components, places }) => ({ isOfDocument, components, paths: places.map((p) => p.path) }))

  test('stands at the piece whose code it is in, else at the part, else at none', () => {
    expect(at(place('services/checkout/src/clearing.ts'))).toEqual(['Clearing job'])
    expect(at(place('services/checkout/src/orders.ts'))).toEqual(['Checkout service'])
    expect(at(place('services/checkout-old/x.ts'))).toEqual([])
    expect(at(place('services/checkout/src/clearing.ts', 'acme/another'))).toEqual([])
    expect(at(place('services/checkout/src/clearing.ts'), place('services/payments/src/index.ts'))).toEqual(['Clearing job', 'Payment gateway'])
  })
  test('stands at the same piece for a reader who may not know the repository, whose name nobody hears', () => {
    const map = system(SHOP, { points: [pointAt(place('services/checkout/src/clearing.ts', '#0195d8a4'))], repository: '#0195d8a4' })
    expect(map.marks[0]!.boxes.map((id) => map.boxes.find((b) => b.id === id)!.name)).toEqual(['Clearing job'])
    expect(map.boxes.flatMap((b) => b.code).every((c) => c.repository === null)).toBe(true)
    expect(JSON.stringify(map)).not.toContain('0195d8a4')
  })
  test('a level answers what the server read of it, and no place: whoever may not open the code sees the words', () => {
    const { marks } = system(SHOP, { points: [pointAt(place('services/checkout/src/clearing.ts'))], repository: 'acme/shop' })
    expect(marks).toEqual([{ pointId: documentId('one-basket'), number: 7, title: 'Runs at 03:10, not at midnight', why: 'The price list is loaded at midnight.', verdict: 'keep', by: 'Adam Admin', at: '2026-11-14T00:00:00.000Z', until: '2027-01-31', question: null, difference: 3, boxes: [expect.any(String)] }])
    expect(JSON.stringify(marks)).not.toContain('clearing.ts')
  })
  test('a part shows only its own, the system every one', () => {
    const map = mapOf(SHOP, { points: [pointAt(place('apps/web/src/pages/a.tsx'))], repository: 'acme/shop' })
    expect(levelOf(map, documentId('payment-gateway'))!.marks).toEqual([])
    expect(levelOf(map, documentId('web-shop'))!.marks).toHaveLength(1)
  })

  describe('beside a design document', () => {
    const clearing = pointAt(place('services/checkout/src/clearing.ts'))
    const orders = pointAt(place('services/checkout/src/orders.ts'))
    const nowhere = pointAt(place('scripts/release.sh'))
    test('of a part: what lies in its code; of a piece with a document of its own: that document alone, and not once more at the block that describes it', () => {
      expect(beside([orders], { document: 'checkout-service' })).toEqual([{ isOfDocument: true, components: [], paths: ['services/checkout/src/orders.ts'] }])
      expect(beside([clearing], { document: 'checkout-service' })).toEqual([])
      expect(beside([clearing], { document: 'clearing-job' })).toEqual([{ isOfDocument: true, components: [], paths: ['services/checkout/src/clearing.ts'] }])
    })
    test('of a part whose document describes its pieces: each at its own component', () => {
      const docs = [doc('Checkout', 'service', 'Sells.', block('name: Prices', 'code: src/prices/'), block('name: Orders', 'code: src/orders/'), '[Its code](src/)')]
      const about = (path: string) => marksBeside(buildMap(inputOf(docs, { points: [pointAt(place(path))], repository: 'acme/shop' })), { documentId: documentId('whole-system') }).map((m) => [m.isOfDocument, m.components])
      expect(about('src/prices/sum.ts')).toEqual([[false, ['Prices']]])
      expect(about('src/orders/new.ts')).toEqual([[false, ['Orders']]])
      expect(about('src/index.ts')).toEqual([[true, []]])
    })
    test('one with places in the part and in a piece that its document describes stands at both', () => {
      const docs = [doc('Checkout', 'service', 'Sells.', block('name: Prices', 'code: src/prices/'), '[Its code](src/)')]
      const map = buildMap(inputOf(docs, { points: [pointAt(place('src/index.ts'), place('src/prices/sum.ts'))], repository: 'acme/shop' }))
      expect(marksBeside(map, { documentId: documentId('whole-system') })).toMatchObject([{ isOfDocument: true, components: ['Prices'] }])
    })
    test('of a passage in it: there, at the box of its piece, and also where the code is; without a file nothing else says where it is', () => {
      const passage = (name: string, ...places: PointPlace[]): MapPoint => ({ ...pointAt(...places), documents: [documentId(name)] })
      const boxes = (point: MapPoint) => {
        const map = system(SHOP, { points: [point], repository: 'acme/shop' })
        return map.marks[0]!.boxes.map((id) => map.boxes.find((b) => b.id === id)!.name)
      }
      expect(beside([passage('payment-gateway')], { document: 'payment-gateway' })).toEqual([{ isOfDocument: true, components: [], paths: [] }])
      expect(beside([passage('payment-gateway')], { document: 'checkout-service' })).toEqual([])
      expect(boxes(passage('payment-gateway'))).toEqual(['Payment gateway'])
      const both = passage('payment-gateway', place('services/checkout/src/orders.ts'))
      expect(boxes(both)).toEqual(['Checkout service', 'Payment gateway'])
      for (const document of ['payment-gateway', 'checkout-service']) expect(beside([both], { document })).toHaveLength(1)
      // a decision stands in no box
      expect(beside([passage('one-basket')], { document: 'one-basket' })).toHaveLength(1)
      expect(boxes(passage('one-basket'))).toEqual([])
    })
    test('of another part, or of a decision: nothing', () => {
      expect(beside([clearing, orders, nowhere], { document: 'payment-gateway' })).toEqual([])
      expect(beside([clearing, orders, nowhere], { document: 'one-basket' })).toEqual([])
    })
    test('of the whole system: what is in the code of no part', () => {
      expect(beside([clearing, nowhere], { document: 'whole-system' })).toEqual([{ isOfDocument: true, components: [], paths: ['scripts/release.sh'] }])
      // nobody can say any more where it is
      expect(beside([pointAt()], { document: 'whole-system' })).toEqual([{ isOfDocument: true, components: [], paths: [] }])
    })
    test('of a document that is no design, or of another project: nothing', () => {
      expect(marksBeside(mapOf(SHOP, { points: [clearing], repository: 'acme/shop' }), { documentId: '00000000-0000-4000-8000-00000000abcd' })).toEqual([])
    })
    test('of a component: its own alone, whatever case its name is written in', () => {
      expect(beside([clearing, orders, nowhere], { component: 'CLEARINGJOB' }).map((m) => m.paths)).toEqual([['services/checkout/src/clearing.ts']])
      expect(beside([clearing, orders], { component: 'Basket merge' })).toEqual([])
      expect(beside([clearing, nowhere], { component: 'No such piece' })).toEqual([])
    })
    test('one with places in two parts stands at both, with each of its places', () => {
      const both = pointAt(place('services/checkout/src/orders.ts'), place('services/payments/src/index.ts'))
      for (const document of ['checkout-service', 'payment-gateway']) expect(beside([both], { document })).toEqual([{ isOfDocument: true, components: [], paths: ['services/checkout/src/orders.ts', 'services/payments/src/index.ts'] }])
    })
  })
})

test('a place in the code as a block writes it', () => {
  expect(placeOfText('./services/checkout/', 'acme/shop')).toEqual({ repository: 'acme/shop', path: 'services/checkout' })
  expect(placeOfText('acme/old//src/**', 'acme/shop')).toEqual({ repository: 'acme/old', path: 'src' })
  expect(placeOfText('.', null)).toEqual({ repository: null, path: '' })
})
