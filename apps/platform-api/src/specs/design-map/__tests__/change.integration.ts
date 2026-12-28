/**
 * MAP-2 through HTTP on PostgreSQL: the forms of the map (`POST …/design-map/changes`). Each says one thing of the map, and it is read
 * back from the map, from the document's text, and from the suggestions that wait. The permission matrix of the route is in
 * specs/__tests__/api.integration.ts, its tenant isolation in test/isolation-fixtures.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DesignMap, DesignMapChanged, SuggestionList, type DesignMapBox, type DesignMapChangeInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { connectionsWorld, type ConnectionsWorld, type Project } from '../../connections/__tests__/world.ts'
import { SHOP, type ShopDocument } from './shop-documents.ts'

setDefaultTimeout(60_000)

let x: ConnectionsWorld
let P: ConnectionsWorld['P']
beforeAll(async () => {
  x = await connectionsWorld('dchange')
  P = x.P
}, 120_000)
afterAll(async () => {
  await x?.close()
}, 60_000)
beforeEach(() => {
  // the limits of an hour count for each test alone
  x.w.clock.now += 7_201_000
})

const mapOf = async (p: Pick<Project, 'id'>, level?: string): Promise<DesignMap> => DesignMap.parse(await x.ok(P.viewer, 'GET', `/spec-projects/${p.id}/design-map${level === undefined ? '' : `?level=${encodeURIComponent(level)}`}`))
const change = (p: Pick<Project, 'id'>, body: DesignMapChangeInput, who: Person | null = P.editor, headers: Record<string, string> = {}) => x.w.call(who, 'POST', `${x.org}/spec-projects/${p.id}/design-map/changes`, body, headers)
async function done(p: Pick<Project, 'id'>, body: DesignMapChangeInput, who: Person = P.editor): Promise<DesignMapChanged> {
  const res = await change(p, body, who)
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return DesignMapChanged.parse(res.body)
}
/** What refused a change: the status, and why. */
async function refusal(p: Pick<Project, 'id'>, body: unknown, who: Person | null = P.editor): Promise<[number, string]> {
  const res = await change(p, body as DesignMapChangeInput, who)
  expect(res.body.error.message.length).toBeGreaterThan(8)
  const { details } = res.body.error
  return [res.status, Array.isArray(details) ? details.map((d: { path: string }) => d.path).join() : (details?.reason ?? res.body.error.code)]
}
const named = (map: DesignMap, name: string): DesignMapBox | undefined => map.boxes.find((b) => b.name === name)
/** The map once the change is in the documents' rows, which follow the live text. */
async function when(p: Pick<Project, 'id'>, is: (map: DesignMap) => boolean, level?: string): Promise<DesignMap> {
  for (let i = 0; i < 100; i++) {
    const map = await mapOf(p, level).catch(() => null)
    if (map && is(map)) return map
    await Bun.sleep(50)
  }
  throw new Error(`it did not come: ${JSON.stringify((await mapOf(p)).boxes.map((b) => [b.name, b.line, b.parent]))}`)
}
const textOf = async (documentId: string): Promise<string> => ((await x.w.t.admin`select markdown from spec_documents where id = ${documentId}`) as { markdown: string }[])[0]!.markdown
const waiting = async (documentId: string) => SuggestionList.parse(await x.ok(P.editor, 'GET', `/documents/${documentId}/suggestions?status=pending&limit=500`)).items
const accept = (id: string) => x.ok(P.editor, 'POST', `/suggestions/${id}/accept`)

async function design(p: Project, d: Pick<ShopDocument, 'title' | 'name' | 'scope' | 'text'>): Promise<string> {
  const { id } = await x.document(p, { kind: 'system_design', name: d.name, title: d.title, scope: d.scope })
  await x.write(id, `---\ninclusion: manual\nkind: system-design\nscope: ${d.scope}\n---\n\n# ${d.title}\n\n${d.text}\n`)
  return id
}
async function aShop(): Promise<{ p: Project; ids: Record<string, string>; boxes: Record<string, string> }> {
  const p = await x.project()
  const ids: Record<string, string> = {}
  for (const d of SHOP) ids[d.name] = await design(p, d)
  const map = await mapOf(p)
  return { p, ids, boxes: Object.fromEntries(map.boxes.map((b) => [b.name, b.id])) }
}

describe('the forms of the map', () => {
  test('a new part, a piece, a job and an arrow of whoever may edit: in the documents at once, and on the map', async () => {
    const { p, ids, boxes } = await aShop()
    const part = await done(p, { what: 'box', name: 'Mail service', kind: 'service', line: 'Sends the receipts: one each' })
    expect(part).toMatchObject({ result: 'changed', isDocumentNew: false, box: 'name:mailservice', suggestionId: null, document: { id: ids['whole-system'], scope: 'overview' } })
    const piece = await done(p, { what: 'box', name: 'Gift cards', kind: 'piece', line: 'Pays with a card', partOf: boxes['Checkout service']! })
    expect(piece.document.id).toBe(ids['checkout-service']!)
    await done(p, { what: 'box', name: 'Night report', kind: 'job', partOf: boxes['Checkout service']! })
    await done(p, { what: 'box', name: 'Money format', kind: 'piece' })
    await done(p, { what: 'box', name: 'Old warehouse', kind: 'outside', line: null })
    let map = await when(p, (m) => ['Mail service', 'Gift cards', 'Night report', 'Money format', 'Old warehouse'].every((n) => named(m, n)))
    expect(named(map, 'Mail service')).toMatchObject({ id: part.box, kind: 'service', level: 'part', parent: null, line: 'Sends the receipts: one each', changes: ['name', 'line'] })
    expect(named(map, 'Gift cards')).toMatchObject({ kind: 'piece', parent: boxes['Checkout service'], line: 'Pays with a card' })
    expect(named(map, 'Night report')).toMatchObject({ kind: 'job', level: 'piece', parent: boxes['Checkout service'] })
    // the service stays what it was: the job in its document says where it belongs
    expect(named(map, 'Checkout service')).toMatchObject({ kind: 'service', level: 'part', line: 'Basket, prices and orders' })
    expect(named(map, 'Money format')).toMatchObject({ level: 'piece', parent: null })
    expect(named(map, 'Old warehouse')).toMatchObject({ kind: 'outside', level: 'part' })

    // an arrow from each kind of box: with a document, with a block in another one, with neither
    await done(p, { what: 'arrow', from: boxes['Payment gateway']!, to: part.box, word: 'asks for a receipt' })
    await done(p, { what: 'arrow', from: part.box, to: boxes['Customer']! })
    await done(p, { what: 'arrow', from: boxes['Orders']!, to: 'name:giftcards', word: 'pays with' })
    await done(p, { what: 'arrow', from: boxes['CardProvider']!, to: boxes['Payment gateway']!, word: 'answers' })
    const has = (m: DesignMap, from: string, to: string) => m.arrows.find((a) => a.from === from && a.to === to)
    map = await when(p, (m) => has(m, part.box, boxes['Customer']!) !== undefined && has(m, boxes['CardProvider']!, boxes['Payment gateway']!) !== undefined)
    expect(has(map, boxes['Payment gateway']!, part.box)?.word).toBe('asks for a receipt')
    expect(has(map, boxes['CardProvider']!, boxes['Payment gateway']!)?.word).toBe('answers')
    expect(named(map, 'CardProvider')).toMatchObject({ kind: 'outside', line: 'Outside our company' })
    const checkout = await when(p, (m) => has(m, boxes['Orders']!, 'name:giftcards') !== undefined, boxes['Checkout service'])
    expect(has(checkout, boxes['Orders']!, 'name:giftcards')?.word).toBe('pays with')
    // nobody has to answer anything
    for (const id of Object.values(ids)) expect(await waiting(id)).toEqual([])
    // what people wrote stays as it was
    const text = await textOf(ids['checkout-service']!)
    for (const d of ['Basket, prices and orders.', 'name: BasketMerge\ntitle: Basket merge', '- [Payment gateway](design-payment-gateway.md): takes the money']) expect(text).toContain(d)
  })

  test('other words of a box: with a document of its own, and in the document of another', async () => {
    const { p, ids, boxes } = await aShop()
    const own = await done(p, { what: 'words', box: boxes['Payment gateway']!, name: 'Payments', line: 'Takes and returns the money.' })
    expect(own).toMatchObject({ result: 'changed', box: boxes['Payment gateway'], document: { title: 'Payments' } })
    let map = await when(p, (m) => named(m, 'Payments')?.line === 'Takes and returns the money')
    expect(named(map, 'Payments')!.id).toBe(boxes['Payment gateway']!)
    expect(await textOf(ids['payment-gateway']!)).toContain('# Payments\n\nTakes and returns the money.\n')
    // the arrows to it are still there: another document calls it by its file
    expect(map.arrows.some((a) => a.from === boxes['Checkout service'] && a.to === boxes['Payment gateway'])).toBe(true)

    const block = await done(p, { what: 'words', box: boxes['Basket merge']!, name: 'Joined baskets', line: null })
    expect(block.box).toBe('name:joinedbaskets')
    map = await when(p, (m) => named(m, 'Joined baskets') !== undefined)
    expect(named(map, 'Joined baskets')).toMatchObject({ id: 'name:joinedbaskets', line: null, parent: boxes['Checkout service'] })
    // the job has a document with a block of its own: its line is written there, once
    await done(p, { what: 'words', box: boxes['Clearing job']!, line: 'Clears at 03:10' })
    map = await when(p, (m) => named(m, 'Clearing job')?.line === 'Clears at 03:10')
    expect((await textOf(ids['clearing-job']!)).match(/responsibility: Clears at 03:10/g)).toHaveLength(1)
  })

  test('the first sentence is the line: a hint stays, what follows stays, and an empty document gets one', async () => {
    const p = await x.project()
    const long = await design(p, { title: 'Search', name: 'search', scope: 'service', text: '_What it does, in one sentence._\n\nFinds **goods** by their name. It asks the index, e.g. for a colour.\n\nMore.' })
    const empty = await design(p, { title: 'Stock', name: 'stock', scope: 'service', text: '## Where it is\n\n- nowhere yet' })
    await done(p, { what: 'words', box: long, line: 'Finds goods by *colour*' })
    await done(p, { what: 'words', box: empty, line: 'Knows what is *left*' })
    const map = await when(p, (m) => named(m, 'Stock')?.line != null && named(m, 'Search')?.line !== 'Finds goods by their name')
    expect([named(map, 'Search')!.line, named(map, 'Stock')!.line]).toEqual(['Finds goods by *colour*', 'Knows what is *left*'])
    const text = await textOf(long)
    expect(text).toContain('_What it does, in one sentence._')
    expect(text).toContain(' It asks the index, e.g. for a colour.\n\nMore.')
    expect(await textOf(empty)).toMatch(/# Stock\n\nKnows what is .*\n\n## Where it is/)
    // a line that is a text cannot be taken away here
    expect(await refusal(p, { what: 'words', box: long, line: null })).toEqual([409, 'line_in_text'])
  })

  test('a box that is only named: its line describes it, its name is the list\'s', async () => {
    const p = await x.project()
    await design(p, { title: 'Billing', name: 'billing', scope: 'service', text: 'Bills.\n\n```component\nname: Billing\ndepends_on: [Ledger]\n```' })
    const ledger = named(await mapOf(p), 'Ledger')!
    expect([ledger.state, ledger.changes]).toEqual(['not_written', ['line']])
    expect(await refusal(p, { what: 'words', box: ledger.id, name: 'Books' })).toEqual([409, 'name_in_list'])
    // there is no overview yet: this makes one
    const made = await done(p, { what: 'words', box: ledger.id, line: 'Keeps every booking' })
    expect(made).toMatchObject({ result: 'changed', isDocumentNew: true, box: ledger.id, document: { scope: 'overview' } })
    const map = await when(p, (m) => named(m, 'Ledger')?.line === 'Keeps every booking')
    expect(named(map, 'Ledger')).toMatchObject({ id: ledger.id, kind: ledger.kind, state: 'not_checked', changes: ['name', 'line'] })
    expect(map.arrows).toHaveLength(1)
  })

  test('of somebody who may only suggest it waits, is not on the map, and is there once it is accepted', async () => {
    const { p, ids, boxes } = await aShop()
    const box = await done(p, { what: 'box', name: 'Mail service', kind: 'service', line: 'Sends the receipts' }, P.commenter)
    expect(box).toMatchObject({ result: 'suggested', box: 'name:mailservice' })
    const line = await done(p, { what: 'words', box: boxes['Basket merge']!, line: 'Joins baskets' }, P.commenter)
    const arrow = await done(p, { what: 'arrow', from: boxes['Web shop']!, to: boxes['Payment gateway']!, word: 'shows the state' }, P.commenter)
    const before = await mapOf(p)
    expect(named(before, 'Mail service')).toBeUndefined()
    // the same box once more, also of an editor: it is not on the map, and is not written twice
    for (const who of [P.commenter, undefined]) expect(await refusal(p, { what: 'box', name: 'mail-service', kind: 'service' }, who)).toEqual([409, 'waiting'])
    expect(named(before, 'Basket merge')!.line).toBe('Joins two baskets at sign-in')
    expect((await waiting(ids['whole-system']!)).map((s) => s.id)).toEqual([box.suggestionId!])
    for (const one of [box, line, arrow]) await accept(one.suggestionId!)
    const after = await when(p, (m) => named(m, 'Mail service') !== undefined && named(m, 'Basket merge')!.line === 'Joins baskets')
    expect(after.arrows.find((a) => a.from === boxes['Web shop'] && a.to === boxes['Payment gateway'])?.word).toBe('shows the state')
    // the title of a document cannot wait
    expect(await refusal(p, { what: 'words', box: boxes['Payment gateway']!, name: 'Payments' }, P.commenter)).toEqual([403, 'forbidden'])
    expect(named(await mapOf(p), 'Payment gateway')).toBeDefined()
  })

  test('in an approved document it waits, also of whoever may edit: the approval stays', async () => {
    const { p, ids, boxes } = await aShop()
    await x.w.t.admin`update spec_documents set lock = 'approved' where id = ${ids['checkout-service']!}`
    const made = await done(p, { what: 'box', name: 'Gift cards', kind: 'piece', partOf: boxes['Checkout service']! })
    expect(made.result).toBe('suggested')
    const [row] = (await x.w.t.admin`select lock from spec_documents where id = ${ids['checkout-service']!}`) as { lock: string }[]
    expect(row!.lock).toBe('approved')
  })

  test('what the map does not take is refused with one sentence, and nothing is written', async () => {
    const { p, ids, boxes } = await aShop()
    const texts = async () => JSON.stringify(await Promise.all(Object.values(ids).map(textOf)))
    const before = await texts()
    const at = (name: string) => boxes[name]!
    const cases: Array<[unknown, number, string]> = [
      [{ what: 'box', name: 'web-shop', kind: 'service' }, 409, 'there_already'],
      [{ what: 'box', name: 'Checkoutservice', kind: 'piece' }, 409, 'there_already'],
      [{ what: 'box', name: '123 ?!', kind: 'service' }, 400, 'name'],
      [{ what: 'box', name: '  ', kind: 'service' }, 400, 'body.name'],
      [{ what: 'box', name: 'x'.repeat(81), kind: 'service' }, 400, 'body.name'],
      [{ what: 'box', name: 'Two\nlines', kind: 'service' }, 400, 'body.name'],
      [{ what: 'box', name: 'A robot', kind: 'robot' }, 400, 'body.kind'],
      [{ what: 'box', name: 'Mail', kind: 'service', partOf: at('Web shop') }, 400, 'partOf'],
      [{ what: 'box', name: 'Mail', kind: 'piece', partOf: at('Orders') }, 400, 'partOf'],
      [{ what: 'box', name: 'Mail', kind: 'piece', partOf: 'name:nothing' }, 404, 'not_found'],
      [{ what: 'words', box: at('Orders') }, 409, 'no_change'],
      [{ what: 'words', box: at('Orders'), name: 'Orders', line: 'Makes the order once' }, 409, 'no_change'],
      [{ what: 'words', box: at('Orders'), name: 'Price check' }, 409, 'there_already'],
      [{ what: 'words', box: at('CardProvider'), line: 'Somebody else' }, 409, 'words_in_sheet'],
      [{ what: 'words', box: at('CardProvider'), name: 'Cards' }, 409, 'words_in_sheet'],
      [{ what: 'words', box: at('Orders'), line: 'x'.repeat(161) }, 400, 'body.line'],
      [{ what: 'arrow', from: at('Orders'), to: at('Orders') }, 400, 'to'],
      [{ what: 'arrow', from: at('Orders'), to: at('Checkout service') }, 409, 'inside'],
      [{ what: 'arrow', from: at('Web shop'), to: at('Checkout service') }, 409, 'arrow_there_already'],
      [{ what: 'arrow', from: at('Web shop'), to: 'name:nothing' }, 404, 'not_found'],
      [{ what: 'nothing' }, 400, 'body.what'],
    ]
    for (const [body, status, why] of cases) expect([JSON.stringify(body).slice(0, 80), ...(await refusal(p, body))]).toEqual([JSON.stringify(body).slice(0, 80), status, why])
    await Bun.sleep(300)
    expect(await texts()).toBe(before)
    for (const id of Object.values(ids)) expect(await waiting(id)).toEqual([])
  })

  test('two people make the same box at the same moment, and one of them twice: one box', async () => {
    const { p, ids } = await aShop()
    const body: DesignMapChangeInput = { what: 'box', name: 'Mail service', kind: 'service' }
    const key = { 'idempotency-key': crypto.randomUUID() }
    const answers = await Promise.all([change(p, body, P.editor, key), change(p, body, P.editor, key), change(p, body, P.owner)])
    expect(answers.every((a) => a.status < 500)).toBe(true)
    expect(answers.filter((a) => a.status === 200).length).toBeGreaterThanOrEqual(1)
    await when(p, (m) => named(m, 'Mail service') !== undefined)
    expect((await textOf(ids['whole-system']!)).match(/name: MailService/g)).toHaveLength(1)
  })

  test('names of other alphabets, and words that YAML reads as something else', async () => {
    const p = await x.project()
    for (const [name, line] of [['بوابة الدفع', 'تأخذ المال'], ['支付网关', '收款'], ['Größenprüfung: fein', '- yes: [no] #1'], ['No', 'null']] as const) await done(p, { what: 'box', name, kind: 'service', line })
    const map = await when(p, (m) => m.boxes.length === 4)
    expect(map.boxes.map((b) => [b.name, b.line]).sort()).toEqual([['Größenprüfung: fein', '- yes: [no] #1'], ['No', 'null'], ['بوابة الدفع', 'تأخذ المال'], ['支付网关', '收款']].sort())
  })

  test('whoever reads only, and whoever is not in it, writes nothing', async () => {
    const { p } = await aShop()
    const body = { what: 'box', name: 'Mail service', kind: 'service' } as const
    for (const [who, status] of [[P.viewer, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      const res = await change(p, body, who)
      expect(res.status).toBe(status)
      expect(JSON.stringify(res.body)).not.toContain('Whole system')
    }
    expect(named(await mapOf(p), 'Mail service')).toBeUndefined()
  })

  test('an edit tells nobody that something waits', async () => {
    const { p } = await aShop()
    await done(p, { what: 'box', name: 'Mail service', kind: 'service' })
    const rows = (await x.w.t.admin`select g.status, g.source from spec_suggestions g where g.project_id = ${p.id}`) as { status: string; source: string }[]
    expect(rows).toEqual([{ status: 'accepted', source: 'person' }])
    const told = (await x.w.t.admin`select count(*)::int as n from notifications where org_id = ${x.A} and payload::text like '%Whole system%'`.catch(() => [{ n: 0 }])) as { n: number }[]
    expect(told[0]!.n).toBe(0)
  })
})
