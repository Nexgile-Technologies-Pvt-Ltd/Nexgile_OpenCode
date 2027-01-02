/**
 * #2519: a number over two tables of a company that has never said what an invoice is. Its view joins the invoices and the customers, and leaves out its own branches, which are customers there too. The
 * draft proposes the number together with the thing over which it goes, tries it beside the view, and a person approves both.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { CompanyMapDraftNumber, CompanyMapDraftRun } from '@nexgile/platform-client'
import type { GotByModel, ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import { type DraftWorld, draftWorld, type Shop, table } from './draft-world.ts'
import { LAST, monthBefore } from './numbers-world.ts'
import { askedFor, honest } from './papers-world.ts'

const on = (at: number): string => new Date(Date.parse(monthBefore(1 + (at % 5))) + (at % 27) * 86_400_000).toISOString().slice(0, 10)
const customers = Array.from({ length: 60 }, (_, at) => ({ no: 4_000 + at, name: `Hofbetrieb Nr. ${at}`, sort: at % 12 === 0 ? 'X' : ['A', 'B', 'C'][at % 3]!, internal: at % 12 === 0 }))
const invoices = Array.from({ length: 500 }, (_, at) => ({ no: 880_000 + at, customer: 4_000 + ((at * 7) % 60), billed_on: on(at), cents: 10_000 + ((at * 7_919) % 90_000), void: at % 11 === 0 }))
const isOwn = ({ customer }: { customer: number }): boolean => customers.find(({ no }) => no === customer)!.sort === 'X'
const inLast = ({ billed_on }: { billed_on: string }): boolean => billed_on >= LAST.from && billed_on <= LAST.to
const count = invoices.filter((one) => inLast(one) && !one.void && !isOwn(one))
const euros = (cents: number): string => (cents / 100).toFixed(2).replace(/\.?0+$/, '')
const TURNOVER = euros(count.reduce((sum, { cents }) => sum + cents, 0))

const BILLING = {
  tables: ['clients', 'bills', 'v_turnover', 'v_by_customer'],
  async fill(shop: Shop) {
    await table(shop, 'clients', { no: 'integer primary key', name: 'text', sort: 'text', internal: 'boolean' }, customers)
    await table(shop, 'bills', { no: 'integer primary key', customer: 'integer references sales.clients(no)', billed_on: 'date', amount: 'numeric(12, 2)', void: 'boolean not null' }, invoices.map(({ cents, ...one }) => ({ ...one, amount: (cents / 100).toFixed(2) })))
    const view = async (name: string, query: string) => { await shop.admin.query(`create view sales."${name}" as ${query}; grant select on sales."${name}" to ${shop.reader}`) }
    await view('v_turnover', `select to_char(i.billed_on, 'YYYY-MM') as "MONAT", sum(i.amount) as "UMSATZ_EUR", count(i.no) as "RECHNUNGEN" from sales.clients c join sales.bills i on c.no = i.customer where not i.void and c.sort <> 'X' group by 1`)
    // how much each customer bought is counted over the customers, and not added up once more for each invoice
    await view('v_by_customer', `select c.sort, count(*) as "KUNDEN" from sales.clients c group by 1`)
  },
}
let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { erp: BILLING, crm: { tables: ['nothing'], fill: async (shop) => { await table(shop, 'nothing', { id: 'text primary key' }, []) } } } }) }, 110_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(() => w.empty())

const drafted = async (order: Parameters<DraftWorld['start']>[0] = {}): Promise<CompanyMapDraftRun> => { const { id } = await w.start({ model: null, ...order }); await w.work(id); return w.get(id) }
const withModel = async (): Promise<CompanyMapDraftRun> => { const { start } = await w.list(); return drafted({ model: start!.models[0]!.id }) }
const byTitle = ({ numbers }: CompanyMapDraftRun, title: string): CompanyMapDraftNumber | undefined => numbers.find((one) => one.title === title)
const keys = async (): Promise<string[]> => (await w.entries()).map(({ key }) => key)
const things = async (): Promise<string[]> => (await keys()).filter((key) => key.startsWith('thing/'))
const openAt = async (key: string) => ((await w.w.t.admin`select about -> 'open' as open from company_map_entries where kind || '/' || entry_id = ${key}`)[0] as { open: { code: string; text: string; reason?: string }[] | null }).open ?? []
const at = () => `/api/v1/orgs/${w.A}/company-map`

test('a person who turns the thing down gets no number that rests on it, and it does not come back', async () => {
  const run = await drafted()
  const [own] = await things()
  const { revision } = (await w.app.call(w.P.owner, 'GET', `${at()}/entries/${own}`)).body as { revision: number }
  expect((await w.app.call(w.P.owner, 'POST', `${at()}/entries/${own}`, { decision: 'take_out', revision, note: 'We count by orders' })).status).toBe(200)
  await w.stop(run.id)
  const next = await drafted()
  expect((await w.app.call(w.P.owner, 'GET', `${at()}/entries/${own}`)).body).toMatchObject({ state: 'removed' })
  expect(next.numbers.filter(({ state, title }) => state === 'proposed' && ['Umsatz', 'Rechnungen'].includes(title))).toEqual([])
}, 110_000)

const number = (said: Record<string, unknown>) => ({ is: '', meaning: '', also: [], where: '', day: '', unit: '', rate_day: '', sentences: [], asks: null, ...said })
test('a number of a model goes over the same thing, its questions are asked in one round, and nothing of its condition is left out', async () => {
  const asked: GotByModel[] = []
  w.model.says = (got): ModelSays => {
    const what = askedFor(got)
    if (what === 'numbers') asked.push(got)
    if (what !== 'numbers') return honest([])(got)
    return { text: JSON.stringify({ rates: null, numbers: [
      number({ name: 'void_invoices', title: 'Cancelled invoices', over: 'bill', formula: 'count()', where: 'void and not client.internal', day: 'billed_on' }),
      number({ name: 'old', title: 'Old invoices', over: 'bill', formula: 'count(days_between(billed_on, today()) > {limit})', asks: { question: 'After how many days is an invoice old?', choices: [30, 60] } }),
    ] }) }
  }
  const run = await withModel()
  const rounds = asked.length
  const first = byTitle(run, 'Cancelled invoices')
  expect(first).toMatchObject({ state: 'proposed', formula: 'count()', tried: { ...LAST, value: String(invoices.filter((one) => inLast(one) && one.void && !isOwn(one)).length) } })
  expect(await things()).toHaveLength(1)
  // the thing of this run is in the map now, and no model is asked once more for that
  let now = run
  for (let turn = 0; now.state === 'asking' && turn < 4; turn++) {
    for (const { id, asks, answer, options } of now.questions) if (answer === null) expect([asks, (await w.answer(run.id, id, options.at(-1)!.id)).status]).toEqual([asks, 200])
    await w.work(run.id)
    now = await w.get(run.id)
  }
  expect([now.state, now.questions.some(({ asks }) => asks === 'limit'), asked.length]).toEqual(['done', true, rounds])
  expect(byTitle(now, 'Old invoices')).toMatchObject({ state: 'proposed' })
  expect(byTitle(now, 'Cancelled invoices')).toMatchObject({ state: 'proposed' })
  expect(await things()).toHaveLength(1)
  expect(await openAt((await things())[0]!)).toHaveLength(1)
}, 110_000)

// the last one: what it approves stays
test('the turnover of a view over two tables is proposed with its invoice, and gives what the view gives', async () => {
  const run = await drafted()
  const real = 'not void and not is_missing(void) and client.sort != "X" and not is_missing(client.sort)'
  expect(byTitle(run, 'Umsatz')).toMatchObject({ state: 'proposed', formula: 'sum(amount)', day: 'billed_on', tried: { ...LAST, value: TURNOVER, there: TURNOVER, isSame: true } })
  expect(byTitle(run, 'Umsatz')!.where?.replace(/client\w*\./g, 'client.')).toBe(real)
  // counted by its key it counts the invoices, and not the customers beside them
  expect(byTitle(run, 'Rechnungen')).toMatchObject({ state: 'proposed', formula: 'count()', tried: { ...LAST, value: String(count.length), isSame: true } })
  const [own, ...more] = await things()
  expect(more).toEqual([])
  expect((await w.entries()).find(({ key }) => key === own)?.content).toMatchObject({ title: 'Bill', in: { erp: { object: 'bill', key: 'no' } }, owner: `person:${w.P.editor.userId}` })
  const [point, ...others] = await openAt(own!)
  expect(others).toEqual([])
  expect(point).toMatchObject({ code: 'thing_of_rows', reason: expect.stringMatching(/^"(?:Umsatz|Rechnungen)" and "(?:Umsatz|Rechnungen)" need more than this table/) })
  // it stands among what the run found, beside the numbers that need it
  const group = run.groups.find(({ kind }) => kind === 'numbers')!
  expect(group.entries.map(({ kind, id }) => `${kind}/${id}`)).toEqual(expect.arrayContaining([own!, 'number/umsatz', 'number/rechnungen']))

  // a person approves one after the other, and then the number counts
  for (const one of run.groups) {
    const { body: { entries } } = await w.app.call(w.P.admin, 'GET', `${at()}?state=open&draft=${run.id}&group=${encodeURIComponent(one.id)}`)
    for (const { kind, id, digest, revision } of entries as Array<Record<'kind' | 'id' | 'digest', string> & { revision: number }>) {
      const answer = await w.app.call(w.P.admin, 'POST', `${at()}/entries/${kind}/${id}`, { decision: 'approve', seen: digest, revision })
      expect([kind, id, answer.status, answer.status === 200 ? null : answer.body.error.details.problems]).toEqual([kind, id, 200, null])
    }
  }
  expect((await w.entries()).filter(({ key, counts }) => !counts && !key.startsWith('object/nothing')).map(({ key }) => key)).toEqual([])
  // the same once more brings nothing new, and no second invoice
  const before = await keys()
  const next = await drafted()
  expect(byTitle(next, 'Umsatz')?.state).toBe('there')
  expect(await keys()).toEqual(before)
}, 110_000)
