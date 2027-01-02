/**
 * DRF-2 (#2447): numbers that a model reads out of a handbook and out of the tables, beside those that views count. It says what a test says: what the papers say, and what nobody said. A name, a
 * limit or a state that is nowhere never gets into the map, what nobody has written down is asked, and what a person answers holds.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapDraftNumber, CompanyMapDraftRun } from '@nexgile/platform-client'
import type { GotByModel, ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type DraftWorld, draftWorld, MODEL } from './draft-world.ts'
import { CRM, deliveries, ERP, KNOWN, LAST, OF_A_ROW, orders, tickets } from './numbers-world.ts'
import { addPaper, askedFor, honest, type SaidMeaning } from './papers-world.ts'

const LATE = 'A delivery is late when it came after the promised day.'
const WAITS = 'A ticket is old when nobody has closed it for a long time.'
const PER = 'We compare the tickets with the orders of the same time.'
const STATES = 'A ticket is urgent when its priority is "urgent", and an order is over when its state is "done".'
const PAPER = `# How we count\n\n## Deliveries\n\n${LATE}\n\n## Tickets\n\n${WAITS}\n\n${PER}\n`
const MEANINGS: SaidMeaning[] = [{ word: 'Deliveries', quote: LATE }, { word: 'Tickets', quote: WAITS, more: [PER] }]

let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { crm: CRM, erp: ERP } }) }, 110_000)
afterAll(async () => { await w?.close() }, 60_000)
let paper = ''
beforeEach(async () => {
  await w.empty()
  await w.w.t.admin`delete from knowledge_files where org_id = ${w.A}`
  paper = await addPaper(w, { name: 'how-we-count.md', text: PAPER })
})

interface Said { name: string; title: string; over: string; formula: string; is?: string; meaning?: string; also?: string[]; where?: string; day?: string; unit?: string; rate_day?: string; sentences?: string[]; asks?: { question: string; choices: number[] } | null }
const whole = (said: Said) => ({ is: '', meaning: '', also: [], where: '', day: '', unit: '', rate_day: '', sentences: [], asks: null, ...said })
/** The sentence of the question with these words. */
const sentence = ({ talk }: GotByModel, text: string): string => /(?:^|\n)(s\d+) /.exec(talk.join('\n').split('\n').find((line) => /^s\d+ /.test(line) && line.includes(text)) ?? '')?.[1] ?? 's0'
/** `numbers`: what it says when it is asked for numbers, for the first time, and again about those that could not be taken. `wrong`: what it finds at its second look, by their names. */
const model = (numbers: (got: GotByModel) => Said[], { again = () => [], wrong = {}, rates = null, meanings = MEANINGS, ways = {} }: { meanings?: SaidMeaning[]; /** What programs write for a state, by the word of the handbook. */ ways?: Record<string, string[]>; again?: (got: GotByModel) => Said[]; wrong?: Record<string, string>; rates?: object | null } = {}) => {
  const reads = honest(meanings)
  return (got: GotByModel): ModelSays => {
    const what = askedFor(got)
    if (what === 'numbers') return { text: JSON.stringify({ rates, numbers: (got.talk.join('\n').includes('could not be taken') ? again(got) : numbers(got)).map(whole) }) }
    if (what === 'look') return { text: JSON.stringify({ numbers: Object.entries(wrong).map(([name, mistake]) => ({ name, counts: 'something else', is_right: false, mistake })) }) }
    if (what === 'ways') return { text: JSON.stringify({ states: [...got.talk.join('\n').matchAll(/^(t\d+) "([^"]+)"/gm)].map(([, id, word]) => ({ id, ways: ways[word!] ?? [] })) }) }
    return reads(got)
  }
}
const drafted = async (order: Parameters<DraftWorld['start']>[0] = {}): Promise<CompanyMapDraftRun> => {
  const { start } = await w.list()
  const { id } = await w.start({ model: start!.models[0]!.id, papers: [{ kind: 'file', id: paper }], ...order })
  await w.work(id)
  return w.get(id)
}
const goOn = async (run: CompanyMapDraftRun, question: string, answer: string): Promise<CompanyMapDraftRun> => { expect((await w.answer(run.id, question, answer)).status).toBe(200); await w.work(run.id); return w.get(run.id) }
const byTitle = ({ numbers }: Pick<CompanyMapDraftRun, 'numbers'>, title: string): CompanyMapDraftNumber | undefined => numbers.find((one) => one.title === title)
const entryOf = async (id: string) => (await w.entries()).find(({ key }) => key === `number/${id}`)?.content

const LATE_ONES: Said = { name: 'late_deliveries', title: 'Late deliveries', over: 'delivery', formula: '100 * count(delivered_on > promised_on) / count()', day: 'delivered_on', unit: '%', meaning: 'How many of a hundred deliveries came after the promised day.' }
const SELLERS: Said = { name: 'sellers', title: 'Customers for 100 orders', over: 'sales_order', formula: '100 * count_different(customer) / count()', day: 'ordered_on', unit: '%' }
const OLD: Said = { name: 'old_tickets', title: 'Old tickets', over: 'ticket', formula: 'count(days_between(opened_on, today()) > {limit})', unit: 'tickets', asks: { question: 'After how many days is a ticket old?', choices: [30, 60, 90] } }
const sold = orders.filter(({ ordered_on, state }) => ordered_on >= LAST.from && ordered_on <= LAST.to && state !== 'cancelled')
const euros = (cents: readonly number[]): number => cents.reduce((all, one) => all + one, 0) / 100
const inLast = (day: string): boolean => day >= LAST.from && day <= LAST.to

describe('what a handbook says and no view counts', () => {
  test('is proposed with the document where it stands and a try, and the sentence is at the number', async () => {
    w.model.says = model((got) => [{ ...LATE_ONES, sentences: [sentence(got, 'came after')] }, { name: 'deliveries_per_order', title: 'Average worth of an order', over: 'sales_order', formula: 'average(net)', day: 'ordered_on', unit: 'EUR', where: 'state != "cancelled"' }])
    const run = await drafted()
    const late = deliveries.filter(({ delivered_on }) => inLast(delivered_on))
    const share = (100 * late.filter(({ delivered_on, promised_on }) => delivered_on > promised_on).length) / late.length
    const number = byTitle(run, 'Late deliveries')!
    expect(number).toMatchObject({ state: 'proposed', formula: LATE_ONES.formula, day: 'delivered_on', unit: '%', notTried: 'no_place', places: [{ kind: 'paper', name: 'how-we-count.md', file: paper, column: null }], tried: { ...LAST, there: null, isSame: null } })
    expect(Number(number.tried!.value)).toBeCloseTo(share, 3)
    expect(byTitle(run, 'Average worth of an order')).toMatchObject({ state: 'proposed', places: [{ kind: 'table', name: 'sales.sales_orders', file: null }], tried: { ...LAST, value: String(Number((euros(sold.map(({ net }) => net)) / sold.length).toFixed(2))) } })
    const entry = (await entryOf('late-deliveries'))!
    // which document it is stands only at the sentence, and that is there for whoever may open it
    const [number_, document] = entry.source as [object, object]
    expect(entry).toMatchObject({ title: 'Late deliveries', formula: LATE_ONES.formula, description: LATE })
    expect(number_).toMatchObject({ kind: 'database', ref: 'erp', place: 'a document: Late deliveries', found_by: { method: 'model', model: MODEL } })
    expect(document).toMatchObject({ kind: 'document', ref: 'how-we-count.md', quote: LATE })
    const seen = async (who: Person) => { const answer = await w.app.call(who, 'GET', `/api/v1/orgs/${w.A}/company-map/entries/number/late-deliveries`); expect(answer.status).toBe(200); return answer.text }
    expect(await seen(w.P.editor)).toContain(LATE)
    // somebody who may not open the document reads the number, and not what the document says
    expect(JSON.stringify(run)).not.toMatch(OF_A_ROW)
  }, 90_000)

  test('"in the last 90 days" is counted up to the day that somebody asks for, and not from today alone', async () => {
    const ACTIVE = 'A customer is active with an order in the last 90 days.'
    const own = await addPaper(w, { name: 'who-is-active.md', text: `# Who is active\n\n## Active customers\n\n${ACTIVE}\n` })
    w.model.says = model((got) => [{ name: 'active_customers', title: 'Active customers', over: 'sales_order', formula: 'count_different(customer)', where: 'state != "cancelled" and days_between(ordered_on, today()) < 90', unit: 'customers', sentences: [sentence(got, 'in the last 90 days')] }], { meanings: [{ word: 'Active customers', quote: ACTIVE }] })
    const run = await drafted({ papers: [{ kind: 'file', id: own }] })
    // the 90 days that end with the month that is over, and not with today
    const first = new Date(Date.parse(`${LAST.to}T00:00:00Z`) - 89 * 86_400_000).toISOString().slice(0, 10)
    const active = new Set(orders.filter(({ ordered_on, state }) => ordered_on >= first && ordered_on <= LAST.to && state !== 'cancelled').map(({ customer }) => customer))
    expect(byTitle(run, 'Active customers')).toMatchObject({ state: 'proposed', day: 'sales_order.ordered_on', where: 'sales_order.state != "cancelled" and days_between(sales_order.ordered_on, today()) < 90', tried: { ...LAST, value: String(active.size) } })
    expect(await entryOf('active-customers')).toMatchObject({ where: 'sales_order.state != "cancelled"', day: 'sales_order.ordered_on', looks_back: '90 days' })
  }, 90_000)

  test('a state stands in the map as the source writes it, in whatever words and language the handbook says it, and the model never learns what else stands there', async () => {
    const [OPEN, HURRY, REAL, CALM] = ['Anfragen sind alle Tickets ohne normale.', 'Eilige Fälle sind alle Tickets, die dringend sind.', 'Echte Tickets sind alle Tickets ohne Spam.', 'Ruhige Tickets sind alle ohne dringende.'] as const
    const own = await addPaper(w, { name: 'wie-wir-zaehlen.md', text: `# Wie wir zählen\n\n## Anfragen\n\n${OPEN}\n\n## Eilige Fälle\n\n${HURRY}\n\n## Echte Tickets\n\n${REAL}\n\n## Ruhige Tickets\n\n${CALM}\n` })
    const said = { over: 'ticket', formula: 'count()', day: 'opened_on', unit: 'Tickets' }
    w.model.asked.length = 0
    w.model.says = model((got) => [
      { ...said, name: 'requests', title: 'Anfragen', where: 'priority != "NORMALE"', sentences: [sentence(got, 'ohne normale')] },
      // "dringend" is "urgent" in the source, and the model said so
      { ...said, name: 'urgent_cases', title: 'Eilige Fälle', where: 'priority == "Urgent"', sentences: [sentence(got, 'die dringend')] },
      { ...said, name: 'real_tickets', title: 'Echte Tickets', where: 'priority != "Spam"', sentences: [sentence(got, 'ohne Spam')] },
      // as the handbook says it, and the source does not
      { ...said, name: 'calm_tickets', title: 'Ruhige Tickets', where: 'priority != "dringende"', sentences: [sentence(got, 'ohne dringende')] },
      // nobody says it, and it stands there
      { ...said, name: 'small_ones', title: 'Kleine Fälle', where: 'priority != "low"' },
    ], { meanings: [{ word: 'Anfragen', quote: OPEN }, { word: 'Eilige Fälle', quote: HURRY }, { word: 'Echte Tickets', quote: REAL }, { word: 'Ruhige Tickets', quote: CALM }], ways: { dringende: ['pressing', 'Urgent'], Spam: ['spam', 'junk'] } })
    const run = await drafted({ papers: [{ kind: 'file', id: own }] })
    const many = (is: (priority: string) => boolean): string => String(tickets.filter(({ opened_on, priority }) => inLast(opened_on) && is(priority!)).length)
    expect(byTitle(run, 'Anfragen')).toMatchObject({ state: 'proposed', where: 'priority != "normal"', tried: { ...LAST, value: many((one) => one !== 'normal') } })
    expect(byTitle(run, 'Eilige Fälle')).toMatchObject({ state: 'proposed', where: 'priority == "urgent"', tried: { value: many((one) => one === 'urgent') } })
    expect(byTitle(run, 'Ruhige Tickets')).toMatchObject({ state: 'proposed', where: 'priority != "urgent"', tried: { value: many((one) => one !== 'urgent') } })
    expect(byTitle(run, 'Kleine Fälle')).toBeUndefined()
    // no ticket is spam today, so the number counts them all, and whoever approves it reads why
    expect(byTitle(run, 'Echte Tickets')).toMatchObject({ state: 'proposed', where: 'priority != "Spam"', tried: { value: many(() => true) } })
    const [{ open }] = (await w.w.t.admin`select about -> 'open' as open from company_map_entries where entry_id = 'echte-tickets'`) as unknown as [{ open: Array<{ code: string; text: string }> }]
    expect(open.find(({ code }) => code === 'no_such_state')).toMatchObject({ text: 'No row has "Spam" as "priority" today, so this number leaves nothing out for it. Look at how the source writes it.' })
    // once for both, with the sentence and without a word of what stands in the column
    const ways = w.model.asked.filter((got) => askedFor(got) === 'ways').map(({ talk }) => talk.join('\n'))
    expect(ways).toHaveLength(1)
    for (const text of ['"Spam" in the column "priority"', REAL, '"dringende" in the column', CALM]) expect(ways[0]).toContain(text)
    const talked = w.model.asked.flatMap(({ talk }) => talk).join('\n')
    expect([talked.includes('NORMALE'), talked.includes('"normal"'), talked.includes("'normal'"), talked.includes('"urgent"')]).toEqual([true, false, false, false])
    // of the values nothing is kept but those of which the handbook speaks
    const kept = JSON.stringify(await w.w.t.admin`select data from company_draft_work where run_id = ${run.id} and part = 'numbers states'`)
    expect([kept.includes('normal'), kept.includes('urgent'), kept.includes('"low"')]).toEqual([true, true, false])
  }, 110_000)

  test('what the handbook says of one number stands at that one, and not at another that rests on the same sentence', async () => {
    const LOAD = '상담량은 긴급 티켓을 제외한 티켓의 수입니다.'
    const own = await addPaper(w, { name: '안내서.md', text: `# 안내서\n\n## 상담량\n\n${LOAD}\n` })
    const said = { over: 'ticket', where: 'priority != "urgent"', day: 'opened_on' }
    w.model.says = model((got) => [
      { ...said, name: 'customers_helped', title: '긴급 제외 고객', formula: 'count_different(account_id)', sentences: [sentence(got, LOAD)] }, { ...said, name: 'load', title: '상담량', formula: 'count()', sentences: [sentence(got, LOAD)] },
    ], { meanings: [{ word: '상담량', quote: LOAD }] })
    const run = await drafted({ papers: [{ kind: 'file', id: own }] })
    const entryCalled = async (title: string) => (await w.entries()).find(({ content }) => content.title === title)!.content
    expect([byTitle(run, '긴급 제외 고객')!.where, byTitle(run, '상담량')!.where]).toEqual(['priority != "urgent"', 'priority != "urgent"'])
    expect([(await entryCalled('상담량')).description, (await entryCalled('긴급 제외 고객')).description]).toEqual([LOAD, undefined])
  }, 90_000)

  test('counted as a view counts it, it is one number with both places and the words of people', async () => {
    w.model.says = model((got) => [{ name: 'turnover', is: 'n0', title: 'Turnover', over: 'sales_order', formula: 'sum(net)', where: 'state != "cancelled"', day: 'ordered_on', unit: 'EUR', sentences: [sentence(got, 'orders of the same time')] }])
    const run = await drafted()
    expect(run.numbers.filter(({ formula }) => formula === 'sum(net)')).toMatchObject([{ title: 'Turnover', state: 'proposed', places: [{ kind: 'view', name: 'sales.v_sales_month' }, { kind: 'view', name: 'sales.v_revenue' }, { kind: 'paper', file: paper }], tried: { value: KNOWN.UMSATZ_EUR, there: KNOWN.UMSATZ_EUR, isSame: true } }])
    expect(await entryOf('turnover')).toMatchObject({ title: 'Turnover', also: ['Umsatz', 'Net revenue'] })
  }, 90_000)

  test('counted in another way than a view of the same name, a person says which one counts', async () => {
    w.model.says = model((got) => [{ ...LATE_ONES, name: 'tickets', title: 'Tickets', over: 'ticket', formula: 'count_different(account_id)', day: 'opened_on', unit: 'customers', sentences: [sentence(got, 'We compare the tickets')] }])
    const run = await drafted()
    const question = run.questions.find(({ text }) => text.includes('"Tickets"'))!
    expect(question).toMatchObject({ asks: 'which_number', options: [{ id: '1', text: 'sales.v_tickets_month.TICKETS' }, { id: '2', text: 'A document' }, { id: 'each' }] })
    const after = await goOn(run, question.id, '2')
    expect(after.numbers.filter(({ title }) => title === 'Tickets')).toMatchObject([{ state: 'proposed', formula: 'count_different(account_id)' }, { state: 'left', why: { code: 'not_chosen' } }])
  }, 90_000)

  test('a number of two others gives what both of them give, and is there only when they are', async () => {
    const own: Said = { name: 'tickets_per_100_orders', title: 'Tickets for 100 orders', over: 'sales_order', formula: '100 * urgent_tickets / done_orders', unit: 'tickets' }
    const urgent: Said = { name: 'urgent_tickets', title: 'Urgent tickets', over: 'ticket', formula: 'count()', where: 'priority == "urgent"', day: 'opened_on', unit: 'tickets' }
    const done: Said = { name: 'done_orders', title: 'Orders that are done', over: 'sales_order', formula: 'count()', where: 'state == "done"', day: 'ordered_on', unit: 'orders' }
    const words = `${PAPER}\n\n## States\n\n${STATES}\n`
    paper = await addPaper(w, { name: 'states.md', text: words })
    const knows = [...MEANINGS, { word: 'States', quote: STATES }]
    w.model.says = model((got) => [own, { ...urgent, sentences: [sentence(got, 'is urgent')] }, { ...done, sentences: [sentence(got, 'is urgent')] }], { meanings: knows })
    const run = await drafted()
    const [many, all] = [tickets.filter(({ opened_on, priority }) => inLast(opened_on) && priority === 'urgent').length, orders.filter(({ ordered_on, state }) => inLast(ordered_on) && state === 'done').length]
    expect(byTitle(run, 'Urgent tickets')).toMatchObject({ state: 'proposed', tried: { value: String(many) } })
    expect(Number(byTitle(run, 'Tickets for 100 orders')!.tried!.value)).toBeCloseTo((100 * tickets.filter(({ priority }) => priority === 'urgent').length) / orders.filter(({ state }) => state === 'done').length, 1)
    expect(await entryOf('tickets-for-100-orders')).toMatchObject({ formula: '100 * urgent_tickets / orders_that_are_done' })
    expect(all).toBeGreaterThan(0)

    await w.stop(run.id)
    await w.empty()
    // one of the two is not taken, so nobody can work out the other
    w.model.says = model((got) => [own, { ...urgent, sentences: [sentence(got, 'is urgent')] }, { ...done, where: 'state == "returned"' }], { meanings: knows })
    const without = await drafted()
    expect([byTitle(without, 'Orders that are done'), byTitle(without, 'Tickets for 100 orders')]).toEqual([undefined, undefined])
  }, 110_000)
})

describe('what nobody has written down', () => {
  test('whether cancelled orders count is asked once for all numbers of which it is open, and the answer holds, also in the next run', async () => {
    w.model.says = model(() => [SELLERS, { name: 'average_cost', title: 'Average cost', over: 'sales_order', formula: 'average(cost)', day: 'ordered_on', unit: 'EUR' }])
    const run = await drafted()
    const [question, ...more] = run.questions.filter(({ asks }) => asks === 'limit')
    expect(more).toEqual([])
    expect(question).toMatchObject({ options: [{ id: 'out' }, { id: 'in' }], rows: { like: expect.any(String), table: 'Sales order', column: 'state', values: ['cancelled'] } })
    expect(question!.text).toMatch(/^"[^"]+" leaves out what has "cancelled" as "state" in "Sales order"\. Does it count in "Customers for 100 orders" and "Average cost"\?$/)
    expect(question!.numbers.map((id) => run.numbers.find((one) => one.id === id)).map((one) => [one?.title, one?.state]).toSorted()).toEqual([['Average cost', 'asks'], ['Customers for 100 orders', 'asks']])
    expect([await entryOf('customers-for-100-orders'), await entryOf('average-cost')]).toEqual([undefined, undefined])
    const after = await goOn(run, question!.id, 'out')
    expect(byTitle(after, 'Customers for 100 orders')).toMatchObject({ state: 'proposed', where: 'state != "cancelled"', tried: { value: expect.any(String) } })
    const { open } = (await w.w.t.admin`select about -> 'open' as open from company_map_entries where entry_id = 'customers-for-100-orders'`)[0] as { open: { code: string; text: string }[] }
    expect(open.find(({ code }) => code === 'chosen_limit')!.text).toContain('A person answered: "No, leave it out".')

    await w.stop(run.id)
    await w.w.t.admin`delete from company_map_entries where org_id = ${w.A}`
    const next = await drafted()
    expect(next.questions.filter(({ asks }) => asks === 'limit')).toEqual([])
    expect(byTitle(next, 'Customers for 100 orders')).toMatchObject({ state: 'proposed', where: 'state != "cancelled"' })
  }, 110_000)

  const withOrders = async () => [...(await w.w.t.admin`select entry_id as id from company_map_entries where org_id = ${w.A} and kind = 'number' and state <> 'removed' and entry_id like '%for-100-orders%' order by 1`)].map(({ id }) => id as string)
  const BUYERS: Said = { ...SELLERS, name: 'buyers', title: 'Buyers for 100 orders', where: 'state != "cancelled"' }
  /** As if this run had written another number before somebody answered: the same as "Buyers for 100 orders", under this name. */
  const wroteBefore = async (run: CompanyMapDraftRun, of: string, id: string, title: string): Promise<void> => {
    const sql = w.w.t.admin
    await sql`insert into company_map_entries select (jsonb_populate_record(e, ${{ entry_id: id, title }}::jsonb)).* from company_map_entries e where e.org_id = ${w.A} and e.entry_id = 'buyers-for-100-orders'`
    await sql`update company_map_entries set content = (replace(content::text, 'Buyers for 100 orders', ${title})::jsonb || ${{ id }}::jsonb)::json, about = replace(about::text, 'Buyers for 100 orders', ${title})::json where org_id = ${w.A} and entry_id = ${id}`
    await sql`insert into company_draft_entries select (jsonb_populate_record(d, ${{ entry_id: id }}::jsonb)).* from company_draft_entries d where d.run_id = ${run.id} and d.entry_id = 'buyers-for-100-orders'`
    await sql`update company_draft_work set data = jsonb_set(data, '{made}', data -> 'made' || ${{ [of]: { id, as: 'before the answer' } }}::jsonb) where run_id = ${run.id} and part = 'numbers'`
  }
  const leaveOut = (run: CompanyMapDraftRun) => goOn(run, run.questions.find(({ asks }) => asks === 'limit')!.id, 'out')

  test('the answer makes two of them one: only one of their two drafts stays, and the other one can be brought back', async () => {
    w.model.says = model(() => [SELLERS, BUYERS])
    const run = await drafted()
    expect(await withOrders()).toEqual(['buyers-for-100-orders'])
    await wroteBefore(run, 'erp model sellers sellers', 'customers-for-100-orders', 'Customers for 100 orders')
    expect(await withOrders()).toEqual(['buyers-for-100-orders', 'customers-for-100-orders'])
    const after = await leaveOut(run)
    expect(await withOrders()).toEqual(['customers-for-100-orders'])
    expect(after.groups.flatMap(({ entries }) => entries).filter(({ id }) => id.endsWith('-for-100-orders'))).toMatchObject([{ id: 'customers-for-100-orders', state: 'draft' }])
    expect(after.numbers.filter(({ title }) => title.endsWith('for 100 orders'))).toMatchObject([{ state: 'proposed', entry: { id: 'customers-for-100-orders' } }])
    const rows = await w.w.t.admin`select state, about -> 'removed' -> 'by' as by, (select count(*)::int from audit_events a where a.action = 'company_map.entry_taken_out' and a.details::text like '%buyers-for-100-orders%') as told from company_map_entries where org_id = ${w.A} and entry_id = 'buyers-for-100-orders'`
    expect([...rows]).toEqual([{ state: 'removed', by: { kind: 'program', name: 'agent' }, told: 1 }])
  }, 110_000)

  test('one that the model read before under the same name goes too, and what a person has looked after stays', async () => {
    w.model.says = model(() => [SELLERS, { ...BUYERS, over: 'delivery', formula: 'count()', where: '', day: 'delivered_on' }])
    const run = await drafted()
    await wroteBefore(run, 'erp model older older', 'older-customers-for-100-orders', 'Customers for 100 orders')
    await wroteBefore(run, 'erp model oldest oldest', 'oldest-customers-for-100-orders', 'Customers for 100 orders')
    await w.w.t.admin`update company_map_entries set about = (about::jsonb || ${{ writers: [w.P.editor.userId] }}::jsonb)::json where entry_id = 'oldest-customers-for-100-orders'`
    await leaveOut(run)
    expect(await withOrders()).toEqual(['buyers-for-100-orders', 'customers-for-100-orders', 'oldest-customers-for-100-orders'])
  }, 110_000)

  test('the share of cancelled orders stays one of all orders, also when a person says that they do not count in the orders', async () => {
    w.model.says = model(() => [
      { name: 'orders', title: 'Orders', over: 'sales_order', formula: 'count()', day: 'ordered_on', unit: 'orders' },
      { name: 'cancelled', title: 'Cancelled orders', over: 'sales_order', formula: 'count()', where: 'state == "cancelled"', day: 'ordered_on', unit: 'orders' },
      { name: 'share', title: 'Share of cancelled orders', over: 'sales_order', formula: '100 * cancelled / orders', unit: '%' },
    ])
    const run = await drafted()
    const after = await goOn(run, run.questions.find(({ asks }) => asks === 'limit')!.id, 'out')
    const all = orders.filter(({ ordered_on }) => inLast(ordered_on))
    const cancelled = all.filter(({ state }) => state === 'cancelled').length
    expect(byTitle(after, 'Orders')).toMatchObject({ state: 'proposed', where: expect.stringContaining('state != "cancelled"'), tried: { ...LAST, value: String(all.length - cancelled) } })
    expect(byTitle(after, 'Share of cancelled orders')).toMatchObject({ state: 'proposed', formula: '100 * count(state == "cancelled") / count()', where: null, tried: LAST })
    expect(Number(byTitle(after, 'Share of cancelled orders')!.tried!.value)).toBeCloseTo((100 * cancelled) / all.length, 2)
  }, 110_000)

  test('they can count as well, and when nobody knows it stays a question at the number', async () => {
    w.model.says = model(() => [SELLERS])
    const all = orders.filter(({ ordered_on }) => inLast(ordered_on))
    const buyers = new Set(all.map(({ customer }) => customer)).size
    for (const [answer, code] of [['in', 'chosen_limit'], ['unknown', 'open_rows']] as const) {
      await w.empty()
      const run = await drafted()
      const after = await goOn(run, run.questions.find(({ asks }) => asks === 'limit')!.id, answer)
      expect(byTitle(after, 'Customers for 100 orders')).toMatchObject({ state: 'proposed', where: null, tried: LAST })
      expect(Number(byTitle(after, 'Customers for 100 orders')!.tried!.value)).toBeCloseTo((100 * buyers) / all.length, 2)
      const [{ open }] = (await w.w.t.admin`select about -> 'open' as open from company_map_entries where entry_id = 'customers-for-100-orders'`) as unknown as [{ open: { code: string }[] }]
      expect(open.map((one) => one.code)).toContain(code)
    }
  }, 110_000)

  test('a limit is asked and never guessed: 30, 60 or 90 days', async () => {
    w.model.says = model((got) => [{ ...OLD, sentences: [sentence(got, 'old when')] }])
    const run = await drafted()
    expect(byTitle(run, 'Old tickets')).toMatchObject({ state: 'asks', formula: 'count(days_between(opened_on, today()) > {limit})', entry: null, tried: null })
    const question = run.questions.find(({ options }) => options[0]!.text === '30')!
    expect(question).toMatchObject({ asks: 'limit', rows: null, options: [{ text: '30' }, { text: '60' }, { text: '90' }] })
    const today = new Date().toISOString().slice(0, 10)
    const after = await goOn(run, question.id, question.options[1]!.id)
    const old = tickets.filter(({ opened_on }) => (Date.parse(today) - Date.parse(opened_on)) / 86_400_000 > 60).length
    expect(byTitle(after, 'Old tickets')).toMatchObject({ state: 'proposed', formula: 'count(days_between(opened_on, today()) > 60)', tried: { from: null, value: String(old) } })

    await w.empty()
    const again = await drafted()
    const unknown = await goOn(again, again.questions.find(({ options }) => options[0]!.text === '30')!.id, 'unknown')
    expect(byTitle(unknown, 'Old tickets')).toMatchObject({ state: 'left', why: { code: 'nobody_knows' }, entry: null })
  }, 110_000)

  test('a number that is made of one with a limit waits for the limit, and says so', async () => {
    const share: Said = { name: 'old_of_all', title: 'Old tickets of all', over: 'ticket', formula: '100 * old_tickets / all_tickets', unit: '%' }
    w.model.says = model(() => [OLD, { name: 'all_tickets', title: 'All tickets', over: 'ticket', formula: 'count()', unit: 'tickets' }, share])
    const run = await drafted()
    expect(byTitle(run, 'Old tickets of all')).toMatchObject({ state: 'left', why: { code: 'lacks_number', name: 'Old tickets' }, entry: null, tried: null })
    expect(await entryOf('old-tickets-of-all')).toBeUndefined()
    const question = run.questions.find(({ options }) => options[0]!.text === '30')!
    // no document says it, so the words of the model are for everybody who sees the draft
    expect(question).toMatchObject({ text: 'Nobody has written down where the limit of "Old tickets" is. Which one counts?', because: 'After how many days is a ticket old?' })
    const after = await goOn(run, question.id, '1')
    expect(byTitle(after, 'Old tickets of all')).toMatchObject({ state: 'proposed', why: null })
    expect(await entryOf('old-tickets-of-all')).toMatchObject({ formula: '100 * old_tickets / all_tickets' })
  }, 110_000)
})

describe('a model that says what nobody said', () => {
  const LIES: Said[] = [
    { name: 'profit', title: 'Profit', over: 'sales_order', formula: 'sum(profit)', day: 'ordered_on', unit: 'EUR' },
    { name: 'refunds', title: 'Refunds', over: 'refund', formula: 'count()' },
    { name: 'large', title: 'Large orders', over: 'sales_order', formula: 'count(net > 5000)', day: 'ordered_on' },
    { name: 'sent_back', title: 'Orders that came back', over: 'sales_order', formula: 'count()', where: 'state == "returned"', day: 'ordered_on' },
    { name: 'billed_all', title: 'All that was billed', over: 'invoice', formula: 'sum(amount)', day: 'billed_on', unit: 'EUR' },
    { name: 'rows', title: 'Rows of a table', over: 'sales_order', formula: 'count(); drop table sales_orders' },
    { name: 'of_itself', title: 'Of itself', over: 'sales_order', formula: '2 * of_itself' },
    { name: 'from_nowhere', title: 'Worth of each customer of Acme 4711', over: 'sales_order', formula: 'sum(net) / count_different(customer)', day: 'ordered_on', unit: 'EUR' },
  ]
  test('gets nothing of it into the map, is told once what is wrong, and no number is made up', async () => {
    w.model.says = model((got) => LIES.map((one) => ({ ...one, sentences: [sentence(got, 'We compare')] })), { again: () => LIES })
    const before = w.model.asked.length
    const run = await drafted()
    const titles = new Set(LIES.map(({ title }) => title))
    expect(run.numbers.filter(({ title }) => titles.has(title))).toEqual([])
    expect((await w.entries()).filter(({ key, content }) => key.startsWith('number/') && titles.has(content.title))).toEqual([])
    const told = w.model.asked.slice(before).filter((got) => askedFor(got) === 'numbers').map(({ talk }) => talk.join('\n'))
    expect(told.length).toBe(2)
    for (const problem of ['profit: "sales_order" has no column "profit"', 'refunds: There is no thing and no table "refund"', 'large: Nothing says "5000"', 'sent_back: Nothing says that "returned" is a value of "state"', 'billed_all: "amount" is in several currencies', 'of_itself: ']) expect(told[1]).toContain(problem)
    // the numbers of the views are there all the same
    expect(byTitle(run, 'Umsatz')).toMatchObject({ state: 'proposed', tried: { value: KNOWN.UMSATZ_EUR, isSame: true } })
  }, 90_000)

  test('a number of which it says itself that it counts something else is not proposed, and a count of nothing is not either', async () => {
    w.model.says = model(() => [LATE_ONES, { ...SELLERS, where: 'state != "cancelled"' }, { name: 'future', title: 'Orders of tomorrow', over: 'sales_order', formula: 'count()', where: 'ordered_on > today() and state != "cancelled"', unit: 'orders' }], { wrong: { late_deliveries: 'It counts the wrong day.' } })
    const run = await drafted()
    expect(byTitle(run, 'Late deliveries')).toBeUndefined()
    expect(byTitle(run, 'Customers for 100 orders')).toMatchObject({ state: 'proposed' })
    expect(byTitle(run, 'Orders of tomorrow')).toMatchObject({ state: 'left', why: { code: 'counts_nothing' }, entry: null })
    const [again, more] = w.model.asked.filter((got) => askedFor(got) === 'numbers').slice(-2).map(({ talk }) => talk.join('\n'))
    expect(again).toContain('late_deliveries: It does not count what its title and its sentences say. It counts the wrong day.')
    // and once it is asked what it forgot, beside those that were taken
    expect(more).toContain('These numbers are there already:\nsellers: Customers for 100 orders\n')
  }, 90_000)
})

describe('a model that does not answer', () => {
  const answers = (says: ModelSays) => { const own = model(() => [LATE_ONES]); return (got: GotByModel): ModelSays => (askedFor(got) === 'numbers' ? says : own(got)) }
  test.each([['is away', { status: 503 }], ['says nonsense', { text: 'I would love to help you with that!' }], ['says something else than numbers', { text: '{"numbers": "none", "rates": 7}' }]] as [string, ModelSays][])('%s: the numbers of the views are there', async (_what, says) => {
    w.model.says = answers(says)
    const run = await drafted()
    expect(byTitle(run, 'Umsatz')).toMatchObject({ state: 'proposed', tried: { isSame: true } })
    expect(byTitle(run, 'Late deliveries')).toBeUndefined()
    expect(run.steps.find((step) => step.do === 'numbers')).toMatchObject({ isDone: true })
    // the page says so when it was away, and an answer without a number is an answer
    expect(run.why).toBe('status' in says ? 'model' : null)
  }, 90_000)
  test.each([['and then it has some', () => [LATE_ONES], 3], ['and it stays with it', () => [], 2]] as [string, () => Said[], number][])('says that there is nothing to count: it is asked once more, %s', async (_then, then, times) => {
    const [none, some] = [model(() => []), model(then)]
    w.model.says = (got) => (got.talk.join('\n').includes('These tables are in use') || got.talk.join('\n').includes('These numbers are there already') ? some(got) : none(got))
    const before = w.model.asked.length
    const run = await drafted()
    expect(byTitle(run, 'Late deliveries')?.state).toBe(then().length > 0 ? 'proposed' : undefined)
    const told = w.model.asked.slice(before).filter((got) => askedFor(got) === 'numbers').map(({ talk }) => talk.join('\n'))
    expect([told.length, told.map((text) => text.includes('You said:\n{"numbers":[]}'))]).toEqual([times, [false, true, false].slice(0, times)])
    expect([run.why, byTitle(run, 'Umsatz')?.state]).toEqual([null, 'proposed'])
  }, 90_000)
  test('the money is spent before it is asked for numbers: those of the views are there, nothing more is spent, and the page says why. The next draft asks for them', async () => {
    const own = model((got) => [{ ...LATE_ONES, sentences: [sentence(got, 'came after')] }])
    w.model.says = (got) => ({ ...own(got), usage: { in: 30_000, out: 1_000 } })
    const run = await drafted({ mostUsd: 0.03 })
    expect([run.state, run.why, run.usd! <= 0.03, byTitle(run, 'Late deliveries'), byTitle(run, 'Umsatz')?.state]).toEqual(['asking', 'money', true, undefined, 'proposed'])

    // with more money it goes on with what is left, and then there is nothing left to ask
    await goOn(run, run.questions.find(({ answer }) => answer === null)!.id, 'each')
    w.model.says = own
    expect(byTitle(await drafted(), 'Late deliveries')?.state).toBe('proposed')
    w.model.asked.length = 0
    await drafted({ papers: [] })
    expect(w.model.asked).toEqual([])
  }, 90_000)
})

describe('the document is closed while it works', () => {
  test('nothing of what it said comes into the map, and the numbers of the tables stay', async () => {
    w.model.says = model((got) => [{ ...OLD, name: 'waiting', title: 'Waiting tickets', sentences: [sentence(got, 'old when')] }, { ...LATE_ONES, sentences: [sentence(got, 'came after')] }, { ...SELLERS, where: 'state != "cancelled"' }])
    const run = await drafted()
    const question = run.questions.find(({ numbers }) => numbers.some((id) => run.numbers.find((one) => one.id === id)?.title === 'Waiting tickets'))!
    // the words of the model rest on a sentence, so the question has none of them
    expect([question.text, question.because]).toEqual(['Nobody has written down where the limit of "Waiting tickets" is. Which one counts?', ''])
    await w.w.t.admin`update knowledge_files set deleted_at = now() where id = ${paper}`.catch(() => w.w.t.admin`delete from knowledge_files where id = ${paper}`)
    const after = await goOn(run, question.id, '1')
    expect(byTitle(after, 'Waiting tickets')).toBeUndefined()
    expect(await entryOf('waiting-tickets')).toBeUndefined()
    expect(byTitle(after, 'Customers for 100 orders')).toMatchObject({ state: 'proposed' })
  }, 90_000)
})
