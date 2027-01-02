/**
 * #2519: a company that writes its bills as most programs do. The amounts stand in the lines, and the day and "cancelled" on the bill. A year and a number together are its key, and nobody has said that a
 * bill is a thing. The draft proposes its turnover with the bill, a person approves both, and the turnover of the last month is the one that the view gives.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { CompanyMapValues, type CompanyMapDraftNumber, type CompanyMapDraftRun } from '@nexgile/platform-client'
import { addPaper, askedFor, honest } from './papers-world.ts'
import { type DraftWorld, draftWorld, type Shop, table } from './draft-world.ts'
import { LAST, monthBefore } from './numbers-world.ts'

const later = (day: string, days: number): string => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10)
const firms = Array.from({ length: 30 }, (_, at) => ({ id: `K-${500 + at}`, land: at % 3 === 0 ? 'AT' : 'DE', test: at === 7 }))
const bills = Array.from({ length: 360 }, (_, at) => ({ jahr: Number(later(monthBefore(1 + Math.floor(at / 30)), at % 27).slice(0, 4)), nr: 1 + at, kunde: firms[at % 30]!.id, datum: later(monthBefore(1 + Math.floor(at / 30)), at % 27), storno: at % 9 === 0 }))
const positions = bills.flatMap(({ jahr, nr }, at) => Array.from({ length: 1 + (at % 3) }, (_, pos) => ({ jahr, rechnung: nr, pos: pos + 1, betrag: (1_999 + ((at * 7_919 + pos * 311) % 90_000)) / 100 })))
const firmOf = new Map(firms.map((one) => [one.id, one]))
const inLast = bills.filter(({ datum, storno }) => !storno && datum >= LAST.from && datum <= LAST.to)
const cents = (some: readonly { nr: number }[]): number => { const own = new Set(some.map(({ nr }) => nr)); return positions.reduce((sum, { rechnung, betrag }) => sum + (own.has(rechnung) ? Math.round(betrag * 100) : 0), 0) }
const KNOWN = { turnover: cents(inLast) / 100, german: inLast.filter(({ kunde }) => firmOf.get(kunde)!.land === 'DE').length, busy: new Set(bills.filter(({ datum, storno }) => !storno && datum > later(LAST.to, -14) && datum <= LAST.to).map(({ kunde }) => kunde)).size, real: cents(inLast.filter(({ kunde }) => !firmOf.get(kunde)!.test)) / 100 }

const RENTS = {
  tables: ['kunden', 'rechnungen', 'positionen', 'v_umsatz_mon', 'v_inland'],
  async fill(shop: Shop) {
    const { admin, reader } = shop
    await table(shop, 'kunden', { id: 'text primary key', land: 'text', test: 'boolean' }, firms)
    await table(shop, 'rechnungen', { jahr: 'integer', nr: 'integer', kunde: 'text references sales.kunden(id)', datum: 'date', storno: 'boolean, primary key (jahr, nr)' }, bills)
    await table(shop, 'positionen', { jahr: 'integer', rechnung: 'integer', pos: 'integer', betrag: 'numeric(12, 2), primary key (jahr, rechnung, pos), foreign key (jahr, rechnung) references sales.rechnungen (jahr, nr)' }, positions)
    await admin.query(`
      create view sales.v_umsatz_mon as select to_char(r.datum, 'YYYY-MM') as "MONAT", sum(p.betrag) as "UMSATZ" from sales.rechnungen r join sales.positionen p on p.jahr = r.jahr and p.rechnung = r.nr where not r.storno group by 1;
      create view sales.v_inland as select to_char(r.datum, 'YYYY-MM') as "MONAT", count(*) as "RECHNUNGEN_INLAND" from sales.rechnungen r join sales.kunden k on k.id = r.kunde where not r.storno and k.land = 'DE' group by 1;
      grant select on sales.v_umsatz_mon, sales.v_inland to ${reader}`)
  },
}
let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { crm: { tables: ['nothing'], fill: async (shop) => { await table(shop, 'nothing', { id: 'text primary key' }, []) } }, erp: RENTS } }) }, 110_000)
afterAll(async () => { await w?.close() }, 60_000)
beforeEach(() => w.empty())

const drafted = async (order: Parameters<DraftWorld['start']>[0] = {}): Promise<CompanyMapDraftRun> => { const { id } = await w.start({ sources: ['erp'], ...order }); await w.work(id); return w.get(id) }
const byColumn = ({ numbers }: CompanyMapDraftRun, column: string): CompanyMapDraftNumber | undefined => numbers.find(({ places }) => places.some((one) => one.column === column))
const things = async () => (await w.entries()).filter(({ key }) => key.startsWith('thing/'))
const at = (key: string): string => `/api/v1/orgs/${w.A}/company-map/entries/${key}`
const decides = async (key: string, decision: 'approve' | 'take_out'): Promise<number> => {
  const { digest, revision } = (await w.app.call(w.P.owner, 'GET', at(key))).body as { digest: string; revision: number }
  return (await w.app.call(w.P.owner, 'POST', at(key), { decision, revision, ...(decision === 'approve' ? { seen: digest } : { note: 'Not for us' }) })).status
}

test('a thing that somebody took out does not come back, and no number rests on it', async () => {
  await drafted()
  const [thing] = await things()
  const numbers = (await w.entries()).filter(({ key }) => key.startsWith('number/'))
  for (const { key } of [...numbers, thing!]) expect([key, await decides(key, 'take_out')]).toEqual([key, 200])
  const next = await drafted()
  expect(next.numbers.map(({ state, why }) => [state, why?.code])).toEqual([['left', 'removed'], ['left', 'removed']])
  for (const { key } of [...numbers, thing!]) expect((await w.app.call(w.P.owner, 'GET', at(key))).body).toMatchObject({ state: 'removed' })
}, 110_000)

test('a thing comes with the numbers that are left: with one of two that were taken out it is there for the other one, and with none it is not there', async () => {
  // the numbers of the first draft go and their thing with them, as if the draft had never written it
  const { admin } = w.w.t
  const without = async (some: string[]) => {
    await w.empty()
    await drafted()
    for (const id of some) expect(await decides(`number/${id}`, 'take_out')).toBe(200)
    await admin`delete from company_map_entries where org_id = ${w.A} and (kind = 'thing' or (kind = 'number' and state <> 'removed'))`
    await admin`delete from company_draft_runs where org_id = ${w.A}`
    const run = await drafted()
    return { states: run.numbers.map(({ state }) => state).sort(), things: (await things()).length }
  }
  await drafted()
  const ids = (await w.entries()).filter(({ key }) => key.startsWith('number/')).map(({ content }) => content.id as string)
  expect(await without(ids.slice(0, 1))).toEqual({ states: ['left', 'proposed'], things: 1 })
  expect(await without(ids)).toEqual({ states: ['left', 'left'], things: 0 })
}, 110_000)

test('what a model reads out of the tables goes the same way, and the thing that it makes is no news for which the model is asked again', async () => {
  const NET = 'A bill of a test account does not count for the real turnover.'
  const OLD = 'A bill is old when a long time has gone by.'
  const BUSY = 'A customer is busy with a bill in the last 14 days.'
  const reads = honest([{ word: 'Turnover', quote: NET, more: [OLD, BUSY] }])
  const number = (said: Record<string, unknown>) => ({ is: '', meaning: '', also: [], where: '', day: '', unit: '', rate_day: '', sentences: [], asks: null, ...said })
  w.model.says = (got) => {
    const what = askedFor(got)
    if (what === 'look') return { text: JSON.stringify({ numbers: [] }) }
    if (what !== 'numbers') return reads(got)
    const sentence = /^(s\d+) .*in the last 14 days/m.exec(got.talk.join('\n'))?.[1] ?? 's0'
    return { text: JSON.stringify({ rates: null, numbers: [
      number({ name: 'real', title: 'Real turnover', over: 'rechnungen', formula: 'sum(positionen.betrag)', where: 'not storno and not kunden.test', day: 'datum' }),
      number({ name: 'busy', title: 'Busy customers', over: 'rechnungen', formula: 'count_different(kunde)', where: 'days_between(datum, today()) < 14 and not storno', sentences: [sentence] }),
      number({ name: 'old', title: 'Old bills', over: 'rechnungen', formula: 'count(days_between(datum, today()) > {limit})', asks: { question: 'After how many days is a bill old?', choices: [30, 60] } }),
    ] }) }
  }
  const paper = await addPaper(w, { name: 'how-we-count.md', text: `# How we count\n\n## Turnover\n\n${NET}\n\n${OLD}\n\n${BUSY}\n` })
  const { start } = await w.list()
  const run = await drafted({ model: start!.models[0]!.id, papers: [{ kind: 'file', id: paper }] })
  const of = (one: CompanyMapDraftRun, title: string) => one.numbers.find((each) => each.title === title)
  expect(of(run, 'Real turnover')).toMatchObject({ state: 'proposed', where: expect.stringMatching(/^not storno and not \w+\.test/), tried: { ...LAST, value: String(KNOWN.real) } })
  // with the bill as a thing it holds for each day, and not for today alone
  expect(of(run, 'Busy customers')).toMatchObject({ state: 'proposed', day: 'datum', tried: { ...LAST, value: String(KNOWN.busy) } })
  const [thing, ...others] = await things()
  expect(others).toEqual([])
  const entry = async (title: string) => (await w.entries()).find(({ content }) => content.title === title)!.content
  expect((await entry('Real turnover')).thing).toBe(thing!.content.id)
  expect(await entry('Busy customers')).toMatchObject({ thing: thing!.content.id, looks_back: '14 days', where: 'not storno' })
  // the run goes on after an answer, and the next one begins with the same question to the model
  const asked = () => w.model.asked.filter((got) => askedFor(got) === 'numbers').length
  const before = asked()
  expect(before).toBeGreaterThan(0)
  // the limit, and then whether a cancelled bill counts in it, which the views beside it leave out
  for (const column of [undefined, 'storno']) {
    const { id, options, rows } = (await w.get(run.id)).questions.find(({ answer }) => answer === null)!
    expect(rows?.column).toBe(column)
    expect((await w.answer(run.id, id, options[0]!.id)).status).toBe(200)
    await w.work(run.id)
  }
  expect([asked(), of(await w.get(run.id), 'Old bills')?.state]).toEqual([before, 'proposed'])
}, 110_000)

// the last one of this file: what counts once stays in the versions of the map, and an emptied map still knows it
test('the turnover of a view over two tables is proposed with its thing, and once both are approved it gives what the view gives', async () => {
  const run = await drafted()
  const same = (value: number) => ({ ...LAST, value: String(value), there: String(value), isSame: true, percent: 0 })
  expect(byColumn(run, 'UMSATZ')).toMatchObject({ state: 'proposed', formula: 'sum(positionen.betrag)', where: 'not storno and not is_missing(storno)', day: 'datum', tried: same(KNOWN.turnover), why: null })
  // the customers of another table, and the same thing for both
  expect(byColumn(run, 'RECHNUNGEN_INLAND')).toMatchObject({ state: 'proposed', formula: 'count()', tried: same(KNOWN.german) })

  const [thing, ...others] = await things()
  expect(others).toEqual([])
  expect(thing).toMatchObject({ state: 'draft', counts: false, content: { in: { erp: { key: ['jahr', 'nr'] } }, source: { kind: 'database', ref: 'erp', place: 'sales.rechnungen' }, owner: `person:${w.P.editor.userId}` } })
  const numbers = (await w.entries()).filter(({ key }) => key.startsWith('number/'))
  expect(numbers.map(({ content }) => content.thing)).toEqual([thing!.content.id, thing!.content.id])
  // whoever decides reads for which numbers it is there, and decides on it before them
  const [{ open }] = await w.w.t.admin`select about -> 'open' as open from company_map_entries where kind = 'thing'` as unknown as [{ open: { code: string; text: string; reason: string }[] }]
  expect(open).toMatchObject([{ code: 'thing_of_rows', text: expect.stringContaining('Is each row of'), reason: expect.stringMatching(/"Rechnungen inland" and "Umsatz"|"Umsatz" and "Rechnungen inland"/i) }])
  const group = run.groups.at(-1)!
  expect([group.kind, ...group.entries.map(({ kind }) => kind)]).toEqual(['numbers', 'thing', 'number', 'number'])

  for (const kind of ['object', 'link', 'thing', 'number']) for (const { key } of await w.entries()) if (key.startsWith(`${kind}/`)) expect([key, await decides(key, 'approve')]).toEqual([key, 200])
  const turnover = numbers.find(({ content }) => content.formula !== 'count()')!
  const { revision } = (await w.app.call(w.P.owner, 'GET', at(turnover.key))).body as { revision: number }
  const { body } = await w.app.call(w.P.owner, 'POST', `/api/v1/orgs/${w.A}/company-map/values`, { id: turnover.content.id, before: { revision }, after: { revision } })
  expect(CompanyMapValues.parse(body).periods.find(({ period }) => period === 'month')!.after).toMatchObject({ value: String(KNOWN.turnover) })

  // what is approved stays as it is, and the next draft knows both numbers
  const next = await drafted()
  expect(next.numbers.map(({ state }) => state)).toEqual(['there', 'there'])
  expect((await things()).map(({ key, state }) => [key, state])).toEqual([[thing!.key, 'approved']])
}, 110_000)
