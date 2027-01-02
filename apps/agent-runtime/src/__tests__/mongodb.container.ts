/** People ask an agent about documents of a real MongoDB (KNW-6), over HTTP, in the whole program: `bun run test:databases mongodb`. What a pipeline may be is tested in the packages. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { figureRows, grownDocuments } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { FigureDocumentsWorld, placedIn } from './figures-documents-world.ts'
import { asker, asks, figuresClock, figuresIn } from './figures-world.ts'
import type { Says, Talker } from './helpdesk.ts'
import { killedWhileAsked } from './tables-killed-tests.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const edit = placedIn(grownDocuments(figureRows(5)))

describe('a question about documents', () => {
  let world: FigureDocumentsWorld
  let t: TestInstallation
  let program: Program
  let lena: Talker
  let dora: Talker
  let mia: Talker

  beforeAll(async () => {
    world = await FigureDocumentsWorld.open(grownDocuments)
    t = await createInstallation(world.settings)
    program = await t.start({ fetch: world.desk.fetch, clock: figuresClock(), env: world.env })
    await figuresIn(program, { edit })
    const all = () => program
    ;[lena, dora, mia] = await Promise.all([asker(all, 'Lena', ['finance-lead']), asker(all, 'Dora', ['sales-de']), asker(all, 'Mia', ['sales-person'], { email: 'Mia@Acme.test' })])
  }, 120_000)
  afterAll(async () => {
    await t?.drop()
    await world?.stop()
  })
  beforeEach(() => { world.desk.heard.length = 0 })

  const toolsOf = (answer: any): any[] => answer.parts.filter(({ kind }: { kind: string }) => kind === 'tool')
  async function askedBy(who: Talker, script: typeof world.desk.script) {
    world.desk.script = script
    const talk = await who.begin('How did it go?')
    const answer = await who.answer(talk)
    const views = await Promise.all(toolsOf(answer).filter(({ id }) => id !== null).map(async ({ id }) => (await who.ask('GET', `/conversations/${talk.conversation}/tools/${id}`)).body))
    return { answer, views, view: views.at(-1) }
  }
  const eventsOf = async (run: string, type: string) => ((await t.owner`select details from run_events where type = ${type} and run_id = ${run}`) as Array<{ details: any }>).map(({ details }) => details)

  test('says how it was found: in steps with the names of the map, in one short line, as the pipeline that ran, and how many documents were looked at', async () => {
    const query = "select p.name, sum(l.pieces) as pieces from order_line l join order o on l.order_no = o.order_no join product p on l.product = p.product_no where o.region in ('AT', 'DE') and during(o.order_day, 'last year') group by p.name order by 2 desc limit 3"
    const { answer, view } = await askedBy(lena, asks(query))
    const orders = new Map(world.rows.order.filter(({ region, order_day: day }) => ['AT', 'DE'].includes(String(region)) && String(day) >= '2025-12-31T23' && String(day) < '2026-12-31T23').map((row) => [row.order_no, row]))
    const names = new Map(world.rows.product.map(({ product_no: no, name }) => [no, String(name)]))
    const pieces = new Map<string, number>()
    for (const { order_no: no, product, pieces: some } of world.rows['order-line']) if (orders.has(no!)) pieces.set(names.get(product!)!, (pieces.get(names.get(product!)!) ?? 0) + Number(some))
    expect(view.data.rows.map(([, sum]: string[]) => Number(sum))).toEqual([...pieces.values()].sort((a, b) => b - a).slice(0, 3))
    const { documents } = view.query // a matcher such as "any number" takes the place of what it is compared with
    expect(view.query).toMatchObject({
      system: 'mongodb', tables: [{ id: 'order-line', title: 'Order lines' }, { id: 'order', title: 'Orders' }, { id: 'product', title: 'Products' }],
      brief: '$match  $unwind lines  $group product  $lookup products  $group name  $sort  $limit 3', documents: expect.any(Number), ms: expect.any(Number), readBytes: null, most: { rows: 3, bytes: 500_000_000 },
      way: [
        { is: 'rows', table: 'Order lines' }, { is: 'beside', table: 'Orders' }, { is: 'beside', table: 'Products' },
        { is: 'one_of', of: { field: 'Region', table: 'Orders' }, values: [{ text: 'AT', isText: true }, { text: 'DE', isText: true }] }, { is: 'times', of: { field: 'Order day', table: 'Orders' }, spans: [{ from: '2026-01-01', to: '2026-12-31' }] },
        { is: 'lines', by: [{ of: { field: 'Product name', table: 'Products' } }] }, { is: 'order', column: 1, isDescending: true }, { is: 'first', count: 3 },
      ],
    })
    expect(documents).toBeLessThanOrEqual(world.rows.order.length)
    expect(view.query.sql).toStartWith('db.orders.aggregate([')
    // no value of the question stands in the text. In the record the short line can be read, and what may hold a word of the person is encrypted
    expect(view.query.sql).not.toMatch(/"(?:AT|DE)"/)
    const [asked] = await eventsOf(answer.run, 'database.asked')
    expect(asked).toMatchObject({ system: 'mongodb', brief: view.query.brief })
    expect(Object.keys(asked).filter((key) => ['sql', 'values', 'way'].includes(key))).toEqual([])
    const [done] = await eventsOf(answer.run, 'action.done')
    expect(done.used).toEqual({ statedBytes: expect.any(Number), readBytes: null, ms: expect.any(Number), documents })
  })

  test('two people get two sums, each over the rows that they may see, and the record keeps the address of neither', async () => {
    const query = 'select count(*), sum(net_amount) from order'
    const sumOf = (keeps: (row: Record<string, unknown>) => boolean) => { const rows = world.rows.order.filter(keeps); return [String(rows.length), rows.reduce((sum, { net_amount: net }) => sum + Math.round(Number(net) * 100), 0)] }
    const seen = async (who: Talker) => { const { view } = await askedBy(who, asks(query)); const [[count, sum]] = view.data.rows; return { figures: [count, Math.round(Number(sum) * 100)], view } }
    const [all, germany, own] = [await seen(lena), await seen(dora), await seen(mia)]
    expect([all.figures, germany.figures, own.figures]).toEqual([sumOf(() => true), sumOf(({ region }) => region === 'DE'), sumOf(({ sales_person: person }) => person === 'mia@acme.test')])
    expect(new Set([all, germany, own].map(({ figures }) => figures.join())).size).toBe(3)
    expect([all.view.query.partly, germany.view.query.partly]).toEqual([undefined, [{ id: 'order', title: 'Orders' }]])
    expect(own.view.query.values).toContain('person.email')
    expect(JSON.stringify(own.view)).not.toMatch(/mia@acme\.test/i)
  })

  test('a field that is not described, one that no agent may ask, and another collection never reach the database', async () => {
    for (const [query, why] of [
      ['select secret from order', /no column|has no/], ['select bank_account from order', /bank_account/], ['select count(*) from payroll', /payroll/], ['select "lines" from order', /lines/], ['select name from order o join payroll p on o.order_no = p.no', /payroll/],
      ["select count(*) from order where sales_person = 'x'", /sales_person/],
    ] as Array<[string, RegExp]>) {
      const heard: string[] = []
      const { answer, views } = await askedBy(lena, ({ answers }): Says => { heard.push(...answers.slice(-1)); return answers.length === 0 ? { tool: 'ask-figures', input: { query } } : 'I cannot answer this from these tables.' })
      expect({ query, tools: toolsOf(answer).map(({ state }) => state), views }).toEqual({ query, tools: ['not_done'], views: [] })
      expect(heard.join()).toMatch(why)
      expect(await eventsOf(answer.run, 'database.asked')).toEqual([])
    }
  })

  test('the page of the connection shows a collection with the lists in its documents, and describes one that nobody has described out of 1,000 documents', async () => {
    const ONE = '/api/v1/areas/finance/connections/warehouse/questions'
    const ada = await addPerson(program, 'Ada', { finance: ['administrator'] }, { endsAt: new Date(program.runtime.clock.now().getTime() + 86_400_000) })
    const ask = async (method: string, path: string, body?: unknown) => { const answer = await call(program, ada, method, `${ONE}${path}`, body); expect(answer.status).toBe(200); return answer.body }
    const db = world.database
    expect(await ask('GET', '')).toMatchObject({ system: 'mongodb', title: 'MongoDB', isOfDocuments: true, whyNot: null })
    const { tables } = await ask('GET', '/table?place=orders')
    expect(tables.map(({ id, place }: any) => [id, place])).toEqual([['order', 'orders'], ['order-line', 'orders.lines[]']])

    // an old program has kept some of these as texts, and one field came later
    await world.server.admin.db(db).collection('returns').insertMany(Array.from({ length: 1_204 }, (_, at) => ({
      no: `R-${at}`, customer: { name: `Customer ${at % 40}`, mail: `someone${at}@acme.test` }, total: at % 100 === 7 ? `${at}.50` : at + 0.5, ...(at % 5 !== 0 && { arrived: new Date(Date.UTC(2026, 0, 1 + (at % 300))) }),
      lines: [{ sku: `A-${at % 9}`, count: at % 4 }],
    })))
    const { seen: list, problem } = await ask('POST', '/look', {})
    expect(problem).toBeNull()
    expect(list.tables.map(({ schema, name }: any) => `${schema}.${name}`)).toContain(`${db}.returns.lines[]`)
    const { seen } = await ask('POST', '/drafts', { tables: [{ schema: db, name: 'returns' }, { schema: db, name: 'returns.lines[]' }] })
    expect(seen.entries.map(({ kind, content }: any) => [kind, content.id, content.table])).toEqual([['object', 'return', `${db}.returns`], ['object', 'return-line', `${db}.returns.lines[]`], ['link', 'return-line-return', undefined]])
    expect(seen.entries[0].content.fields.total).toEqual({ type: 'string', format: 'decimal', nullable: true, agents_may: ['show', 'add_up'] })
    // the half of them that is oldest and the half that is newest
    const [first, last] = [Array.from({ length: 500 }, (_, at) => at), Array.from({ length: 500 }, (_, at) => 704 + at)]
    const count = (isSo: (at: number) => boolean): number => [...first, ...last].filter(isSo).length
    expect(seen.seen).toMatchObject([
      { place: `${db}.returns`, documents: 1_000, fields: { total: { missing: 0, others: [{ kind: 'text', count: count((at) => at % 100 === 7) }], mostly: 'decimal' }, arrived: { missing: count((at) => at % 5 === 0), others: [] } } },
      { place: `${db}.returns.lines[]`, documents: 1_000 },
    ])
    expect(JSON.stringify([list, seen])).not.toMatch(/Customer \d|@acme|R-\d/)
  })
})

killedWhileAsked('questions about documents while programs fall', () => FigureDocumentsWorld.open(grownDocuments, { orders: 400 }), edit)
