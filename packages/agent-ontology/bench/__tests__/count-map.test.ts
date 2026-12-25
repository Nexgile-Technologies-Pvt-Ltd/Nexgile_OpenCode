/** The count of ONT-8, with small maps that were made by hand. The right map of the whole company: at the end. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { STOCKLY_LINKS, STOCKLY_OBJECTS } from '../../../../infra/dev/fake-business/stockly.ts'
import { companyDocuments, endOf, rightMap, type RightMap } from '../company.ts'
import { countMap, inOrder, measureWay, MINUTES, minutesOf, orderHolds, PARTS, type DraftedMap, type Run } from '../count-map.ts'
import { readPackage } from '../read-package.ts'

const link = (from: string, to: string) => ({ from: endOf(from), to: endOf(to) })
const right: RightMap = {
  objects: [{ at: 'public.orders', is: 'Order', keys: [['id'], ['number']] }, { at: 'public."Lines"', is: 'Line', keys: [['order', 'pos']] }, { at: 'finance:CreditNote', is: 'Credit note', keys: [['id']] }, { at: 'old.places', is: 'Place', keys: [] }],
  links: [
    { ...link('public."Lines" (order)', 'public.orders (id)'), or: null, key: true, found: null },
    { ...link('public.notes (order)', 'public.orders (id)'), or: endOf('public."Lines" (order)'), key: false, found: null },
    { ...link('public.stock (shelf, sku)', 'public.places (shelf, sku)'), or: null, key: false, found: null },
  ],
  rules: [
    { rule: 'The desk decides up to 150 euros', quote: 'The desk decides about credits of up to 150 euros.', bounds: ['at_most 150 EUR'], who: 'desk' },
    { rule: 'Nobody decides about their own', quote: 'Nobody decides about a request that they have opened.' },
  ],
  operations: [{ call: 'GET /credits/{id}', kind: 'read', check: [] }, { call: 'POST /credits', kind: 'action', check: ['GET /credits/{id}'] }],
  also: { objects: ['public.v_orders', 'public.v_lines'], links: [link('public.v_orders (id)', 'public.orders (id)')], operations: ['GET /health', 'GET /version'], sentences: ['Please look at the photos first.', 'Be friendly to everybody.'] },
}
const NOTHING: DraftedMap = { objects: [], links: [], rules: [], operations: [] }
const drafted = (more: Partial<DraftedMap>): DraftedMap => ({ ...NOTHING, ...more })
const rule = (sentence: string, limits: DraftedMap['rules'][number]['limits'] = [], people: string[] = [], title = 'A rule') => ({ title, sentences: [sentence], limits, people })

describe('objects', () => {
  const count = (...objects: [at: string, ...key: string[]][]) => countMap(right, drafted({ objects: objects.map(([at, ...key]) => ({ at, key })) })).objects
  test('are found by their table, however it is written, and with any right key in any order', () => {
    expect(count(['orders', 'number'], ['public.lines', 'pos', '"order"'], ['finance:credit-note', 'id'], ['old.places'])).toEqual({ right: 4, found: 4, incomplete: [], missing: [], wrong: [], also: 0 })
  })
  test('another key is half of it, another table or the same one twice is wrong, and a view is neither', () => {
    expect(count(['orders', 'customer'], ['public.v_orders', 'id'], ['archive.orders', 'id'], ['orders', 'id'])).toEqual({ right: 4, found: 1, incomplete: [], missing: ['public."Lines"', 'finance:CreditNote', 'old.places'], wrong: ['archive.orders', 'orders'], also: 1 })
    expect(count(['orders'], ['lines', 'pos'])).toMatchObject({ found: 0, incomplete: ['public.orders (key: none, right: id)', 'public."Lines" (key: pos, right: order, pos)'] })
  })
})

describe('links', () => {
  const count = (...links: [string, string][]) => countMap(right, drafted({ links: links.map(([from, to]) => link(from, to)) })).links
  test('are found with their columns side by side, and another way to say the same counts', () => {
    expect(count(['lines ("ORDER")', 'orders (ID)'], ['public.notes (order)', 'public.lines (order)'], ['stock (sku, shelf)', 'places (sku, shelf)'])).toEqual({ right: 3, found: 3, incomplete: [], missing: [], wrong: [], also: 0 })
  })
  test('the wrong way round, with other columns, or twice is wrong. What follows from others is neither', () => {
    expect(count(['orders (id)', 'lines (order)'], ['stock (sku, shelf)', 'places (shelf, sku)'], ['stock (sku)', 'places (sku)'], ['v_orders (id)', 'orders (id)'], ['lines (order)', 'orders (id)'], ['lines (order)', 'orders (id)'])).toEqual({
      right: 3, found: 1, incomplete: [], also: 1,
      missing: ['public.notes (order) → public.orders (id)', 'public.stock (shelf, sku) → public.places (shelf, sku)'],
      wrong: ['orders (id) → lines (order)', 'stock (sku, shelf) → places (shelf, sku)', 'stock (sku) → places (sku)', 'lines (order) → orders (id)'],
    })
  })
})

describe('rules', () => {
  const count = (...rules: DraftedMap['rules']) => countMap(right, drafted({ rules })).rules
  const UP_TO = 'The desk decides about credits of up to 150 euros'
  test('are found by their sentence, with the limit on the right side and the person', () => {
    expect(count(rule(UP_TO, [{ is: 'more', value: 150 }], ['service desk']), rule('nobody decides about a request that they have opened.'))).toMatchObject({ found: 2, incomplete: [], missing: [], wrong: [] })
    // the sentence is kept, and a person decides: nothing is lost
    expect(count(rule(UP_TO, [], ['desk'])).found).toBe(1)
    // from two sentences, or in two drafts of which one has the limit and the other one the person
    expect(count({ ...rule('Something else entirely.', [{ is: 'at_most', value: 150 }], ['desk']), sentences: ['Something else entirely.', UP_TO] })).toMatchObject({ found: 1, wrong: [] })
    expect(count(rule(UP_TO, [{ is: 'at_most', value: 150 }]), rule(UP_TO, [], ['desk']))).toMatchObject({ found: 1, incomplete: [], wrong: [] })
    expect(count(rule(UP_TO, [{ is: 'at_most', value: 100 }], ['desk']), rule(UP_TO, [], ['desk'])).incomplete).toHaveLength(1)
    // a limit more than the list names, such as "within 30 days" beside the count of requests, takes nothing away
    expect(count(rule(UP_TO, [{ is: 'at_most', value: 150 }, { is: 'at_most', value: 30 }], ['desk']))).toMatchObject({ found: 1, incomplete: [], wrong: [] })
  })
  test('without the limit, with the limit on the other side, or without the person is half of it', () => {
    const [none, side, nobody] = [[], [{ is: 'at_least' as const, value: 150 }], [{ is: 'at_most' as const, value: 150 }]].map((limits, index) => count(rule(UP_TO, limits, index === 2 ? ['somebody'] : index === 0 ? [] : ['desk'])).incomplete)
    expect([none, side, nobody]).toEqual([['The desk decides up to 150 euros (without: at_most 150 EUR, desk)'], ['The desk decides up to 150 euros (without: at_most 150 EUR)'], ['The desk decides up to 150 euros (without: desk)']])
  })
  test('that no sentence of the list holds are wrong, and small duties are neither', () => {
    expect(count(rule('Credits are always fine.', [], [], 'Always fine'), { ...rule('look at the photos first'), sentences: ['Another one of these.', 'look at the photos first'] }, rule('150'))).toMatchObject({ found: 0, also: 1, wrong: ['Always fine', 'A rule'] })
  })
})

test('operations: as what they are, and an action with the read that shows it', () => {
  const count = (...operations: DraftedMap['operations']) => countMap(right, drafted({ operations })).operations
  expect(count({ call: 'get /credits/${input.id}', kind: 'read', check: null }, { call: 'POST /credits/', kind: 'action', check: 'GET /credits/{creditId}' })).toMatchObject({ found: 2, incomplete: [], missing: [], wrong: [] })
  expect(count({ call: 'POST /credits', kind: 'read', check: null })).toMatchObject({ incomplete: ['POST /credits (it is an action)'], missing: ['GET /credits/{id}'] })
  expect(count({ call: 'POST /credits', kind: 'action', check: null }, { call: 'GET /health', kind: 'read', check: null }, { call: 'POST /token', kind: 'action', check: null })).toMatchObject({ incomplete: ['POST /credits (without the read that shows it)'], also: 1, wrong: ['POST /token'] })
  expect(count({ call: 'POST /credits', kind: 'action', check: 'GET /credits' }).incomplete).toHaveLength(1)
  // as a read and as an action: one of them is right, and the other one is too many
  expect(count({ call: 'POST /credits', kind: 'read', check: null }, { call: 'POST /credits', kind: 'action', check: 'GET /credits/{id}' }, { call: 'POST /credits', kind: 'action', check: null })).toMatchObject({ found: 1, incomplete: [], wrong: ['POST /credits', 'POST /credits'] })
})

describe('the minutes of a person', () => {
  const run = (map: DraftedMap | null, more: Partial<Run> = {}): Run => ({ seconds: 1, money: null, map, ...more })
  const few = drafted({ links: [link('lines (order)', 'orders (id)')] })
  const all = [link('lines (order)', 'orders (id)'), link('notes (order)', 'orders (id)'), link('stock (shelf, sku)', 'places (shelf, sku)')]
  const invented = Array.from({ length: 9 }, (_, index) => link(`stock (c${index})`, 'orders (id)'))
  test('are those for reading, repairing, removing and writing', () => {
    const count = countMap(right, few)
    // one link to read. Two links, four objects, two rules and two operations to write
    expect(minutesOf(count)).toBe(MINUTES.links.read + 2 * MINUTES.links.write + 4 * MINUTES.objects.write + 2 * MINUTES.rules.write + 2 * MINUTES.operations.write)
    const wrong = countMap(right, drafted({ links: [...few.links, ...invented], objects: [{ at: 'orders', key: ['x'] }, { at: 'v_orders', key: [] }] }))
    expect(minutesOf(wrong) - minutesOf(count)).toBeCloseTo(9 * (MINUTES.links.read + MINUTES.links.remove) + 2 * MINUTES.objects.read + MINUTES.objects.repair - MINUTES.objects.write, 6)
  })
  test('decide, and not the number of finds: a way that finds more and invents more comes second', () => {
    const [careful, busy] = [{ name: 'careful', runs: [run(few)] }, { name: 'busy', runs: [run(drafted({ links: [...all, ...invented] }))] }]
    const measured = [busy, careful].map((way) => measureWay(right, way))
    expect(measured.map(({ runs: [one] }) => one!.count.links.found)).toEqual([3, 1])
    expect(inOrder(measured).map(({ name }) => name)).toEqual(['careful', 'busy'])
    // the same finds without the inventions come first
    expect(inOrder([...measured, measureWay(right, { name: 'best', runs: [run(drafted({ links: all }))] })])[0]!.name).toBe('best')
  })
  test('a run that did not finish counts as such: nothing was found, and the way comes last', () => {
    const stopped = measureWay(right, { name: 'stopped', runs: [run(drafted({ links: all })), run(null, { why: 'No answer after 20 minutes.' }), run(drafted({ links: all }))] })
    expect(stopped.runs.map(({ why, count }) => [why, count.links.found])).toEqual([[null, 3], ['No answer after 20 minutes.', 0], [null, 3]])
    expect(stopped.unfinished).toBe(1)
    expect(measureWay(right, { name: 'x', runs: [run(null)] }).runs[0]!.why).toBe('It did not finish.')
    const slow = measureWay(right, { name: 'finished, and bad', runs: [run(NOTHING)] })
    expect(slow.minutes).toBeGreaterThan(stopped.minutes)
    expect(inOrder([stopped, slow]).map(({ name }) => name)).toEqual(['finished, and bad', 'stopped'])
    expect(() => measureWay(right, { name: 'none', runs: [] })).toThrow('“none” has no run.')
  })
  test('the middle run speaks for its way, and whoever doubts a guessed minute hears whether it matters', () => {
    const two = [few, NOTHING, drafted({ links: all })].map((map) => run(map))
    expect(measureWay(right, { name: 'three', runs: two }).minutes).toBe(minutesOf(countMap(right, few)))
    const nothing = { name: 'nothing', runs: [run(NOTHING)] }
    expect(orderHolds(right, [nothing, { name: 'all', runs: [run(drafted({ links: all }))] }])).toEqual({ holds: true, decidedBy: [] })
    // three links more, seven inventions more: 9 minutes to write against 9.5 to read and remove
    const close = { name: 'close', runs: [run(drafted({ links: [...all, ...invented.slice(0, 7)] }))] }
    const { holds, decidedBy } = orderHolds(right, [nothing, close])
    expect([holds, decidedBy]).toEqual([false, ['links, read: 0.125 minutes', 'links, remove: 0.5 minutes', 'links, write: 6 minutes']])
  })
})

describe('the folder of a package', () => {
  const root = mkdtempSync(join(tmpdir(), 'count-map-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const write = (name: string, text: string) => { const path = join(root, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }
  test('gives the tables with their columns, the calls, and every limit and person of a rule', () => {
    write('ontology/objects/order.yaml', 'id: order\ntitle: Order\ntable: sales.orders\nkey: [orderNo]\nfields: { orderNo: { type: string, column: order_no }, buyer: { type: string } }\nsource: { kind: database, ref: shop }\n')
    write('ontology/objects/credit-note.yaml', 'id: credit-note\ntitle: Credit note\nkey: [id]\nfields: { id: { type: string }, orderNo: { type: string } }\nsource: [{ kind: document, ref: a.md }, { kind: service, ref: finance }]\n')
    write('ontology/objects/broken.yaml', 'id: [\n')
    write('ontology/objects/notes.txt', 'nothing')
    write('ontology/links/a.yaml', 'id: a\nfrom: { object: credit-note, fields: [orderNo] }\nto: { object: order, fields: [orderNo] }\n')
    write('ontology/links/b.yaml', 'id: b\nfrom: { object: order, fields: [buyer] }\nto: { object: gone, fields: [id] }\n')
    write('ontology/reads/get-credit.yaml', 'id: get-credit\ncall: { method: GET, path: "/credits/{id}" }\n')
    write('ontology/reads/orders.yaml', 'id: orders\ncall: { table: sales.orders, columns: { a: b } }\n')
    write('ontology/reads/half.yaml', 'id: half\ncall: { method: GET }\n')
    write('ontology/actions/book.yaml', 'id: book\ntitle: Book a credit\ncall: { method: POST, path: /credits }\ncheck: { read: get-credit, expect: "true" }\napproval: { when: "${input.amount} > 150", by: role:team-lead }\nsource: [{ kind: document, ref: a.md, quote: Above 150 euros the team lead approves. }, { kind: service, ref: finance, quote: Books a credit }]\n')
    write('ontology/actions/cancel.yaml', 'id: cancel\ncall: { method: POST, path: /cancel }\ncheck: { read: gone }\napproval: { when: always }\nsource: { kind: service, ref: finance, quote: Cancels it }\n')
    write('ontology/rules/a.yaml', 'id: a\ntitle: Who decides\noutput: { type: object, properties: { by: { type: string } } }\ntable: { rows: [{ id: x, when: { amount: { more: "50.00", at_most: "150.00" }, days: { expr: "30 >= ${input.days}" }, kind: [a, b], on: { at_least: "2026-01-01", less: "" }, kilos: { at_least: 2, less: 30 } }, then: { by: desk agent } }], otherwise: { by: head of service } }\nsource: { kind: document, ref: a.md, quote: Up to 150 euros the desk agent decides. }\n')
    write('ontology/rules/b.yaml', 'id: b\ntitle: Photos\noutput: { type: object, properties: { fraud_desk_needed: { type: boolean }, ok: { type: boolean, title: "Buyer: needed" } } }\nexpressions: { ok: "decimal(${input.sum}) < 2.5 and ${input.photos} >= \'2\'", who: "\'clerk\'" }\nsource: { kind: document, ref: a.md, quote: Two photos. }\n')
    write('ontology/rules/c.yaml', 'id: c\ndecided_by: role:fraud-desk\nsource: { kind: document, ref: a.md }\n')
    const map = readPackage(root)
    expect(map.objects).toEqual([{ at: 'finance:credit-note', key: ['id'] }, { at: 'sales.orders', key: ['order_no'] }])
    expect(map.links).toEqual([{ from: { at: 'finance:credit-note', columns: ['orderNo'] }, to: { at: 'sales.orders', columns: ['order_no'] } }, { from: { at: 'sales.orders', columns: ['buyer'] }, to: { at: 'nothing.gone', columns: ['id'] } }])
    expect(map.operations).toEqual([{ call: 'GET /credits/{id}', kind: 'read', check: null }, { call: 'POST /credits', kind: 'action', check: 'GET /credits/{id}' }, { call: 'POST /cancel', kind: 'action', check: null }])
    expect(map.rules).toEqual([
      { title: 'Who decides', sentences: ['Up to 150 euros the desk agent decides.'], limits: [{ is: 'more', value: 50 }, { is: 'at_most', value: 150 }, { is: 'at_most', value: 30 }, { is: 'at_least', value: 2 }, { is: 'less', value: 30 }], people: ['desk agent', 'head of service', 'by'] },
      { title: 'Photos', sentences: ['Two photos.'], limits: [{ is: 'less', value: 2.5 }, { is: 'at_least', value: 2 }], people: ['clerk', 'fraud_desk', 'ok', 'Buyer'] },
      { title: 'c', sentences: [], limits: [], people: ['fraud-desk'] },
      { title: 'Book a credit, approval', sentences: ['Above 150 euros the team lead approves.'], limits: [{ is: 'more', value: 150 }], people: ['team-lead'] },
    ])
    expect(readPackage(join(root, 'nothing'))).toEqual(NOTHING)
  })
  test('the thing of a service whose name was taken is known without the number at its end, and by its own name when it says it', () => {
    const service = 'source: { kind: service, ref: finance }\n'
    const entry = (id: string, more: string) => write(`second/ontology/objects/${id}.yaml`, `id: ${id}\nkey: [id]\n${more}`)
    entry('customer', 'table: sales.customers\n')
    entry('customer-2', service)
    // this one is called so
    entry('route-66', service)
    entry('order-2', `table: Order\n${service}`)
    expect(readPackage(join(root, 'second')).objects.map(({ at }) => at).sort()).toEqual(['finance:Order', 'finance:customer', 'finance:route-66', 'sales.customers'])
  })
})

describe('the right map of the company', () => {
  const company = rightMap({ objects: STOCKLY_OBJECTS, links: STOCKLY_LINKS })
  test('has 40 tables, a service, two procedures, and every quote stands in its procedure', () => {
    expect(company.objects.filter(({ at }) => !at.startsWith('finance:'))).toHaveLength(40)
    expect(PARTS.map((part) => company[part].length)).toEqual([44, 65, 28, 13])
    const plain = (text: string) => text.replace(/\s+/g, ' ')
    const texts = companyDocuments().map(({ text }) => plain(text)).join('\n')
    for (const quote of [...company.rules.map((one) => one.quote), ...company.also.sentences]) expect(texts).toContain(plain(quote))
    const tables = new Set([...company.objects.map(({ at }) => at), ...company.also.objects])
    for (const { from, to } of [...company.links, ...company.also.links]) expect([tables.has(from.at), tables.has(to.at), from.columns.length]).toEqual([true, true, to.columns.length])
    const calls = new Set(company.operations.map(({ call }) => call))
    for (const { check, kind } of company.operations) { expect(check.length > 0).toBe(kind === 'action'); for (const read of check) expect(calls).toContain(read) }
  })
  test('held against itself, everything is found, and a person only reads', () => {
    const itself: DraftedMap = {
      objects: company.objects.map(({ at, keys }) => ({ at, key: keys[0] ?? [] })), links: company.links,
      rules: company.rules.map(({ rule: title, quote, bounds = [], who }) => ({ title, sentences: [quote], limits: bounds.map((words) => { const [is, value] = words.split(' '); return { is: is as 'more', value: Number(value) } }), people: who === undefined ? [] : [who] })),
      operations: company.operations.map(({ call, kind, check }) => ({ call, kind, check: check[0] ?? null })),
    }
    const count = countMap(company, itself)
    for (const part of PARTS) expect(count[part]).toEqual({ right: company[part].length, found: company[part].length, incomplete: [], missing: [], wrong: [], also: 0 })
    expect(minutesOf(count)).toBe(44 * 0.5 + 65 * 0.25 + 28 + 13 * 0.5)
    // by hand, from nothing
    expect(minutesOf(countMap(company, NOTHING))).toBe(44 * 4 + 65 * 3 + 28 * 6 + 13 * 6)
  })
})
