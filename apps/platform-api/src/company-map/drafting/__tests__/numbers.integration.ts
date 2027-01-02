/**
 * DRF-2 (#2447): the numbers that a draft proposes. Two systems with 14 views, and for each number what it has to give, counted without any SQL (numbers-world.ts): each has its place and a try,
 * what two places count in different ways is a question, nothing is proposed twice, and whoever sees only some rows reads no value that is made of others.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapDraftNumber, CompanyMapDraftRun } from '@nexgile/platform-client'
import { viewerNow } from '../../across/propose.ts'
import { draftedMap } from '../numbers/map.ts'
import { type DraftWorld, draftWorld } from './draft-world.ts'
import { CRM, ERP, KNOWN, LAST, OLD, OF_A_ROW } from './numbers-world.ts'

let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { crm: CRM, erp: ERP } }) }, 110_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(() => w.empty())

const drafted = async (order: Parameters<DraftWorld['start']>[0] = {}, who = w.P.editor): Promise<CompanyMapDraftRun> => { const { id } = await w.start({ model: null, ...order }, who); await w.work(id); return w.get(id, who) }
/** By its first place: `v_margin.MARGE_EUR`. */
const byPlace = ({ numbers }: Pick<CompanyMapDraftRun, 'numbers'>) => new Map(numbers.map((one): [string, CompanyMapDraftNumber] => [`${one.places[0]!.name?.replace('sales.', '') ?? one.places[0]!.kind}.${one.places[0]!.column ?? '*'}`, one]))
const numbersOfMap = async () => (await w.entries()).filter(({ key }) => key.startsWith('number/'))
const same = (value: string, there = value) => ({ ...LAST, value, there, isSame: true, percent: 0 })
/** March 2027 has 13 of 17 deliveries in time, and 76.47058823529412 % is written with fewer digits. */
const digits = (value: number, most: number): string => String(Number(value.toFixed(most)))

describe('numbers out of 14 views of two systems', () => {
  test('each one has its place and a try beside it, and what is not proposed says why', async () => {
    const run = await drafted()
    expect(run.state).toBe('asking')
    const all = byPlace(run)
    const short = ({ state, formula, where, day, tried, notTried, why }: CompanyMapDraftNumber) => ({ state, formula, where, day, tried, notTried, why: why?.code ?? null })
    const real = 'state != "cancelled" and not is_missing(state)'
    expect(Object.fromEntries([...all].map(([name, one]) => [name, short(one)]))).toEqual({
      'v_sales_month.UMSATZ_EUR': { state: 'proposed', formula: 'sum(net)', where: real, day: 'ordered_on', tried: same(KNOWN.UMSATZ_EUR), notTried: null, why: null },
      'v_sales_month.AUFTRAEGE': { state: 'proposed', formula: 'count()', where: real, day: 'ordered_on', tried: same(KNOWN.AUFTRAEGE), notTried: null, why: null },
      'v_delivery_month.LIEFERUNGEN': { state: 'proposed', formula: 'count()', where: null, day: 'delivered_on', tried: same(KNOWN.LIEFERUNGEN), notTried: null, why: null },
      'v_delivery_month.PUENKTLICH_PCT': { state: 'proposed', formula: '100 * count(delivered_on <= promised_on) / count()', where: null, day: 'delivered_on', tried: same(digits(KNOWN.PUENKTLICH_PCT, 4), digits(KNOWN.PUENKTLICH_PCT, 6)), notTried: null, why: null },
      'v_tickets_month.TICKETS': { state: 'proposed', formula: 'count()', where: null, day: 'opened_on', tried: same(KNOWN.TICKETS), notTried: null, why: null },
      'v_open_deals.OFFEN_EUR': { state: 'proposed', formula: 'sum(worth)', where: 'stage == "open"', day: null, tried: { from: null, to: null, value: KNOWN.OFFEN_EUR, there: KNOWN.OFFEN_EUR, isSame: true, percent: 0 }, notTried: null, why: null },
      // the view has one line for each seller, and an average of averages is another number
      'v_sellers.DURCHSCHNITT_DEAL_EUR': { state: 'proposed', formula: 'average(worth)', where: 'stage == "won"', day: null, tried: { from: null, to: null, value: expect.any(String), there: null, isSame: null, percent: null }, notTried: 'by_group', why: null },
      'v_margin.MARGE_EUR': { state: 'asks', formula: 'sum(net - cost)', where: real, day: 'ordered_on', tried: same(KNOWN.MARGE_EUR), notTried: null, why: null },
      'v_margin_alt.MARGE_EUR': { state: 'asks', formula: 'sum(net - cost)', where: null, day: 'ordered_on', tried: same(KNOWN.MARGE_EUR_ALT), notTried: null, why: null },
      'v_billed.billed': { state: 'left', formula: 'sum(amount)', where: null, day: 'billed_on', tried: null, notTried: null, why: 'two_currencies' },
      'v_kpi_2024.AKTIVE_KUNDEN': { state: 'left', formula: 'count_different(customer)', where: null, day: 'ordered_on', tried: { ...OLD, value: expect.any(String), there: expect.any(String), isSame: true, percent: 0 }, notTried: null, why: 'not_used' },
      'v_long.*': { state: 'left', formula: null, where: null, day: null, tried: null, notTried: null, why: 'text_closed' },
      'v_ranks.place': { state: 'left', formula: null, where: null, day: null, tried: null, notTried: null, why: 'over_rows' },
    })
    // a view over a view over a view has the same turnover under another name: one number, two places, and one more word for it
    const turnover = all.get('v_sales_month.UMSATZ_EUR')!
    expect(turnover).toMatchObject({ title: 'Umsatz', unit: 'EUR', places: [{ name: 'sales.v_sales_month' }, { name: 'sales.v_revenue', column: 'NET_REVENUE' }] })
    expect(run.steps.find((step) => step.do === 'numbers')).toEqual({ do: 'numbers', isDone: true, views: 14, others: 0, found: 11, proposed: 7 })
    // views that only count are no things of the company
    const places = (await w.entries()).filter(({ key }) => key.startsWith('object/')).map(({ content }) => content.table)
    for (const name of ['v_open_deals', 'v_sellers', 'v_margin', 'v_revenue']) expect(places).not.toContain(`sales.${name}`)
  }, 60_000)

  test('where the limits of a source do not allow the question over a view, the page says that, and not that the source is at fault', async () => {
    const { admin } = w.w.t
    const before = await admin`select id, max_rows from data_connections where name = 'ERP'`
    // the view has one line for each month, and the number itself is one line
    await admin`update data_connections set max_rows = 1 where name = 'ERP'`
    try {
      const all = byPlace(await drafted())
      expect(all.get('v_sales_month.UMSATZ_EUR')).toMatchObject({ state: 'proposed', notTried: 'limit', tried: { value: expect.any(String), there: null, isSame: null } })
      expect(all.get('v_open_deals.OFFEN_EUR')).toMatchObject({ state: 'proposed', notTried: null, tried: { value: KNOWN.OFFEN_EUR, there: KNOWN.OFFEN_EUR } })
    } finally {
      for (const { id, max_rows: rows } of before) await admin`update data_connections set max_rows = ${rows} where id = ${id}`
    }
  }, 60_000)

  test('a number of the map is a draft with its places, its words, and what a person has to look at, and no value of it stands there', async () => {
    const run = await drafted()
    const entries = await numbersOfMap()
    expect(entries.map(({ key }) => key)).toEqual(['number/auftraege', 'number/durchschnitt-deal', 'number/lieferungen', 'number/offen', 'number/puenktlich', 'number/tickets', 'number/umsatz'])
    for (const { state, counts } of entries) expect([state, counts]).toEqual(['draft', false])
    const { content, open } = (await w.w.t.admin`select content, about -> 'open' as open from company_map_entries where entry_id = 'umsatz'`)[0]! as { content: Record<string, unknown>; open: { code: string; text: string; reason?: string }[] }
    expect(content).toMatchObject({ title: 'Umsatz', also: ['Net revenue'], unit: 'EUR', formula: 'sum(net)', day: 'ordered_on', owner: `person:${w.P.editor.userId}`, source: [{ kind: 'database', ref: 'erp', place: 'sales.v_sales_month.UMSATZ_EUR' }, { place: 'sales.v_revenue.NET_REVENUE' }] })
    expect(open.map(({ code }) => code)).toEqual(['guessed_number', 'known_answer'])
    expect(open[0]!.reason).toBe(`From ${LAST.from} to ${LAST.to} it gives the same as there.`)
    const text = JSON.stringify(entries) + JSON.stringify(open)
    for (const value of [KNOWN.UMSATZ_EUR, KNOWN.MARGE_EUR, KNOWN.OFFEN_EUR]) expect(text).not.toContain(value)
    // they are decided together, after the tables on which they rest
    expect(run.groups.at(-1)).toMatchObject({ kind: 'numbers', title: '', entries: { length: 7 } })
    expect(JSON.stringify(run)).not.toMatch(OF_A_ROW)
  }, 60_000)

  test('a table is read as it stands in the map now, also where a map that was made anew has another text under the same revision', async () => {
    await drafted()
    const titles = () => w.env.db.withOrg(w.A, async (tx) => {
      const change = { objects: new Map(), numbers: [], standing: { owner: `person:${w.P.editor.userId}`, valid: { from: '2027-01-01', until: null } } }
      const { askable } = await draftedMap(tx, await viewerNow(w.env, tx, { orgId: w.A, userId: w.P.editor.userId }), change)
      return new Set(Object.values(askable.overThings!.map.objects).map(({ title }) => title))
    }, { name: 'test.titles' })
    expect((await titles()).size).toBeGreaterThan(2)
    await w.w.t.admin`update company_map_entries set content = jsonb_set(content::jsonb, '{title}', '"Made anew"')::json where org_id = ${w.A} and kind = 'object'`
    expect(await titles()).toEqual(new Set(['Made anew']))
  }, 60_000)

  test('of two views that say different things both are shown, a person says which one counts, and no second draft is made for what they did not choose', async () => {
    const run = await drafted()
    const [question, ...more] = run.questions
    expect(more).toEqual([])
    expect(question).toMatchObject({ asks: 'which_number', text: 'Two places count "Marge" in different ways. Which one counts?', options: [{ id: '1', text: 'sales.v_margin.MARGE_EUR' }, { id: '2', text: 'sales.v_margin_alt.MARGE_EUR' }, { id: 'each' }] })
    expect(question!.numbers.map((id) => run.numbers.find((one) => one.id === id)?.tried?.value)).toEqual([KNOWN.MARGE_EUR, KNOWN.MARGE_EUR_ALT])
    const far = Math.round((Number(KNOWN.MARGE_EUR_ALT) / Number(KNOWN.MARGE_EUR) - 1) * 1_000) / 10
    expect(question!.numbers.map((id) => run.numbers.find((one) => one.id === id)?.differs)).toEqual([null, far])
    expect((await numbersOfMap()).some(({ content }) => String(content.formula).includes('cost'))).toBe(false)

    const asked = async () => [await w.asked(), (await w.w.t.admin`select count(*)::int as n from data_questions_across`)[0]!.n]
    const before = await asked()
    expect((await w.answer(run.id, question!.id, '1')).status).toBe(200)
    await w.work(run.id)
    const after = await w.get(run.id)
    expect(after.state).toBe('done')
    expect(byPlace(after).get('v_margin.MARGE_EUR')).toMatchObject({ state: 'proposed', entry: { id: 'marge' } })
    expect(byPlace(after).get('v_margin_alt.MARGE_EUR')).toMatchObject({ state: 'left', why: { code: 'not_chosen' } })
    expect((await numbersOfMap()).filter(({ content }) => String(content.formula).includes('cost')).map(({ content }) => content.where)).toEqual(['state != "cancelled" and not is_missing(state)'])
    // everything else was known, so no number is asked a second time
    expect(await asked()).toEqual(before)
    expect((await w.w.t.admin`select count(*)::int as n from company_draft_work where org_id = ${w.A}`)[0]!.n).toBe(0)
  }, 60_000)

  test('each of them can count, and nobody has to know', async () => {
    const both = await drafted({ sources: ['erp'] })
    await w.answer(both.id, both.questions[0]!.id, 'each')
    await w.work(both.id)
    expect((await numbersOfMap()).filter(({ content }) => String(content.formula).includes('cost')).map(({ content }) => content.title).sort()).toEqual(['Marge (v_margin)', 'Marge (v_margin_alt)'])
    await w.empty()
    const none = await drafted({ sources: ['erp'] })
    await w.answer(none.id, none.questions[0]!.id, 'unknown')
    await w.work(none.id)
    const after = await w.get(none.id)
    expect(after.state).toBe('done')
    expect(['v_margin.MARGE_EUR', 'v_margin_alt.MARGE_EUR'].map((name) => byPlace(after).get(name))).toMatchObject([{ state: 'left', why: { code: 'nobody_knows' } }, { state: 'left', why: { code: 'nobody_knows' } }])
  }, 90_000)
})

describe('nothing is proposed twice', () => {
  test('a second run finds each number in the map, asks nothing again that a person has answered, and what somebody took out stays out', async () => {
    const first = await drafted({ sources: ['erp'] })
    await w.answer(first.id, first.questions[0]!.id, '1')
    await w.work(first.id)
    const before = await numbersOfMap()
    const at = `/api/v1/orgs/${w.A}/company-map/entries/number/lieferungen`
    const { revision } = (await w.app.call(w.P.owner, 'GET', at)).body as { revision: number }
    expect((await w.app.call(w.P.owner, 'POST', at, { decision: 'take_out', revision, note: 'Nobody needs it' })).status).toBe(200)
    const second = await drafted({ sources: ['erp'] })
    expect([second.state, second.questions]).toEqual(['done', []])
    const all = byPlace(second)
    expect(all.get('v_sales_month.UMSATZ_EUR')).toMatchObject({ state: 'there', entry: { id: 'umsatz', title: 'Umsatz' }, tried: same(KNOWN.UMSATZ_EUR) })
    expect(all.get('v_margin_alt.MARGE_EUR')).toMatchObject({ state: 'left', why: { code: 'other_there', name: 'Marge' }, entry: { id: 'marge' }, differs: expect.any(Number) })
    expect(all.get('v_delivery_month.LIEFERUNGEN')).toMatchObject({ state: 'left', why: { code: 'removed' }, entry: null })
    expect(second.numbers.filter(({ state }) => state === 'proposed')).toEqual([])
    expect((await w.app.call(w.P.owner, 'GET', at)).body).toMatchObject({ state: 'removed' })
    expect((await numbersOfMap()).map(({ key, content }) => [key, content])).toEqual(before.map(({ key, content }) => [key, content]))
  }, 90_000)

  test('a number that the map has under another name is said, and no second one is made', async () => {
    await drafted({ sources: ['erp'] })
    // as somebody of the company wrote it, in their own words and their own way to say it
    await w.w.t.admin`update company_map_entries set title = 'Turnover', content = jsonb_set(jsonb_set(content::jsonb, '{title}', '"Turnover"'), '{where}', '"not (state == \\"cancelled\\")"')::json where entry_id = 'umsatz'`
    await w.w.t.admin`delete from company_draft_runs where org_id = ${w.A}`
    const run = await drafted({ sources: ['erp'] })
    expect(byPlace(run).get('v_sales_month.UMSATZ_EUR')).toMatchObject({ state: 'there', entry: { id: 'umsatz', title: 'Turnover' } })
    expect((await numbersOfMap()).filter(({ content }) => content.formula === 'sum(net)').length).toBe(1)
  }, 90_000)
})
