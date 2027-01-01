/**
 * DRF-2 (#2447): several rows that are one thing. Each case of this company has one to three letters, and a fifth of its members has an old and a new number. A draft with a model finds both, asks
 * whoever is in charge of the thing, and each number counts a case and a member once.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { CompanyMapDraftNumber, CompanyMapDraftRun } from '@nexgile/platform-client'
import type { GotByModel, ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import { type DraftWorld, draftWorld, type Shop, table } from './draft-world.ts'
import { LAST, monthBefore } from './numbers-world.ts'
import { addPaper, askedFor, honest, type SaidMeaning } from './papers-world.ts'

const COUNT = 'A case can have several letters, and we count the case and not its letters.'
const DAY = 'A case belongs to the day of its first letter.'
const PAPER = `# Cases\n\n## What a case is\n\n${COUNT}\n\n${DAY}\n`
const MEANINGS: SaidMeaning[] = [{ word: 'Cases', quote: COUNT, more: [DAY] }]

const on = (at: number, more = 0): string => new Date(Date.parse(monthBefore(1 + (at % 6))) + ((at % 20) + more) * 86_400_000).toISOString().slice(0, 10)
const CASES = 240
const letters = Array.from({ length: CASES }, (_, at) => Array.from({ length: 1 + (at % 3) }, (_one, n) => ({ case_no: 70_000 + at, written_on: on(at, n * 2), stars: n === 0 ? 1 + (at % 5) : 5, member: `M-${1_000 + (at % 50)}` }))).flat().map((one, at) => ({ id: at + 1, ...one }))
// of 50 members ten got another number: their old row names it, and they wrote under both
const members = Array.from({ length: 50 }, (_, at) => ({ no: `M-${1_000 + at}`, joined_on: '2024-03-01', moved: at >= 40 ? `M-${1_000 + at - 40}` : null }))
const firsts = letters.filter(({ id, case_no }) => !letters.some((other) => other.case_no === case_no && other.id < id))
// 7 of the last evening of the month, when it is the next day in India already
const cards = Array.from({ length: 30 }, (_, at) => ({ id: at + 1, sent_at: `${at < 7 ? LAST.to : LAST.from}T20:00:00Z` }))
const inLast = ({ written_on }: { written_on: string }) => written_on >= LAST.from && written_on <= LAST.to

const SUPPORT = {
  tables: ['members', 'letters', 'cards'],
  async fill(shop: Shop) {
    await table(shop, 'members', { no: 'text primary key', joined_on: 'date', moved: 'text references sales.members(no)' }, members)
    await shop.admin.query(`comment on column sales.members.moved is 'The number that this member has now'`)
    await table(shop, 'letters', { id: 'integer', case_no: 'integer', written_on: 'date', stars: 'integer', member: 'text references sales.members(no)' }, letters)
    await table(shop, 'cards', { id: 'integer primary key', sent_at: 'timestamptz' }, cards)
  },
}
let w: DraftWorld
beforeAll(async () => { w = await draftWorld({ instead: { crm: SUPPORT, erp: { tables: ['nothing'], fill: async (shop) => { await table(shop, 'nothing', { id: 'text primary key' }, []) } } } }) }, 110_000)
afterAll(async () => { await w?.close() }, 60_000)
let paper = ''
beforeEach(async () => {
  await w.empty()
  await w.w.t.admin`delete from knowledge_files where org_id = ${w.A}`
  paper = await addPaper(w, { name: 'cases.md', text: PAPER })
})

const ids = ({ talk }: GotByModel, text: string): string[] => talk.join('\n').split('\n').flatMap((line) => (/^s\d+ /.test(line) && line.includes(text) ? [line.slice(0, line.indexOf(' '))] : []))
const number = (said: Record<string, unknown>) => ({ is: '', meaning: '', also: [], where: '', day: '', unit: '', rate_day: '', sentences: [], asks: null, ...said })
const asked: GotByModel[] = []
/** It finds both, and its numbers go over the things that came of it: `claims` is what it calls the thing of the letters. */
const finds = (rows: (got: GotByModel) => object, claims = 'case') => {
  const reads = honest(MEANINGS)
  return (got: GotByModel): ModelSays => {
    const what = askedFor(got)
    if (what === 'rows') { asked.push(got); return { text: JSON.stringify(rows(got)) } }
    if (what !== 'numbers') return reads(got)
    return { text: JSON.stringify({ rates: null, numbers: [
      number({ name: 'cases', title: 'Cases', over: claims, formula: 'count()', day: 'written_on', unit: 'cases', sentences: ids(got, 'several letters') }), number({ name: 'stars', title: 'Average stars', over: claims, formula: 'average(stars)', day: 'written_on', unit: 'stars' }),
      number({ name: 'members', title: 'Members who wrote', over: 'letters', formula: 'count_different(member.no)', unit: 'members' }),
    ] }) }
  }
}
const BOTH = (got: GotByModel) => ({ moved: [{ table: 'member', column: 'moved', sentences: [] }], first: [{ table: 'letters', key: 'case_no', by: 'written_on', title: 'Case', sentences: ids(got, 'several letters') }] })
const drafted = async (order: Parameters<DraftWorld['start']>[0] = {}): Promise<CompanyMapDraftRun> => { const { start } = await w.list(); const { id } = await w.start({ model: start!.models[0]!.id, papers: [{ kind: 'file', id: paper }], sources: ['crm'], ...order }); await w.work(id); return w.get(id) }
const byTitle = ({ numbers }: CompanyMapDraftRun, title: string): CompanyMapDraftNumber | undefined => numbers.find((one) => one.title === title)
const thing = async (id: string) => (await w.entries()).find(({ key }) => key === `thing/${id}`)

// the first one: what an entry with this id and revision says is kept by the program, and only a test makes the same entry twice
test('a day begins by the clock that was chosen: a card of the last evening of a month belongs to the next one in India', async () => {
  w.model.says = (got) => (askedFor(got) === 'numbers' ? { text: JSON.stringify({ rates: null, numbers: [number({ name: 'sent', title: 'Cards sent', over: 'cards', formula: 'count()', day: 'sent_at' })] }) } : finds(() => ({ moved: [], first: [] }))(got))
  const run = await drafted({ timeZone: 'Asia/Kolkata' })
  expect(byTitle(run, 'Cards sent')?.tried).toMatchObject({ ...LAST, value: '23' })
  expect((await w.entries()).find(({ key }) => key === 'object/card')?.content.questions).toMatchObject({ time_zone: 'Asia/Kolkata' })
}, 110_000)

test('a case with three letters counts once, by its first letter, and a member with two numbers once', async () => {
  asked.length = 0
  // the letters are only seen when it is asked once more, beside what it found
  w.model.says = finds((got) => ({ ...BOTH(got), ...(asked.length === 1 && { first: [] }) }))
  const run = await drafted()
  expect(asked.length).toBe(2)
  expect((await thing('case'))?.content).toMatchObject({ title: 'Case', in: { crm: { object: 'letter', key: 'case_no', first_by: 'written_on' } } })
  const last = firsts.filter(inLast)
  expect(byTitle(run, 'Cases')).toMatchObject({ state: 'proposed', tried: { ...LAST, value: String(last.length) } })
  expect(Number(byTitle(run, 'Average stars')!.tried!.value)).toBeCloseTo(last.reduce((sum, { stars }) => sum + stars, 0) / last.length, 2)
  expect(byTitle(run, 'Members who wrote')).toMatchObject({ state: 'proposed', tried: { value: '40' } })
}, 90_000)

test('whoever is in charge is asked whether it is so, and what was found about the tables before stays with it', async () => {
  w.model.says = finds(BOTH)
  await drafted()
  const points = async (kind: string, id: string): Promise<string[]> => ((await w.w.t.admin`select about -> 'open' as open from company_map_entries where kind = ${kind} and entry_id = ${id}`)[0] as { open: { code: string }[] | null }).open?.map(({ code }) => code) ?? []
  expect([await points('thing', 'case'), await points('thing', 'member-as-one')]).toEqual([['guessed_rows'], ['guessed_rows']])
  const without = async (): Promise<string[]> => { await w.empty(); w.model.says = finds(() => ({ moved: [], first: [] }), 'letters'); await drafted(); return points('object', 'letter') }
  const before = await points('object', 'letter')
  expect(before).toEqual(await without())
  expect(before.length).toBeGreaterThan(0)
}, 110_000)

test('without a sentence that says so, every letter counts, and so it does when the document is closed', async () => {
  w.model.says = finds((got) => ({ moved: [], first: [{ ...BOTH(got).first[0], sentences: [] }] }), 'letters')
  const run = await drafted()
  expect([await thing('case'), byTitle(run, 'Cases')]).toMatchObject([undefined, { state: 'proposed', tried: { value: String(letters.filter(inLast).length) } }])
}, 90_000)

test('a thing that somebody took out of the map does not come back, and no number rests on it', async () => {
  w.model.says = finds(BOTH)
  const run = await drafted()
  const at = `/api/v1/orgs/${w.A}/company-map/entries/thing/case`
  const { revision } = (await w.app.call(w.P.owner, 'GET', at)).body as { revision: number }
  expect((await w.app.call(w.P.owner, 'POST', at, { decision: 'take_out', revision, note: 'Our letters are no cases' })).status).toBe(200)
  await w.stop(run.id)
  const next = await drafted()
  expect((await w.app.call(w.P.owner, 'GET', at)).body).toMatchObject({ state: 'removed' })
  expect(next.numbers.filter(({ state, title }) => state === 'proposed' && title === 'Cases')).toEqual([])
}, 110_000)

test('the model is asked in one round of a run alone, also when a person answers in between, and not at all when it is away', async () => {
  asked.length = 0
  const own = finds(BOTH)
  w.model.says = (got) => (askedFor(got) === 'numbers' ? { text: JSON.stringify({ rates: null, numbers: [number({ name: 'old', title: 'Old letters', over: 'letters', formula: 'count(days_between(written_on, today()) > {limit})', asks: { question: 'After how many days is a letter old?', choices: [30, 60] } })] }) } : own(got))
  const run = await drafted()
  const question = run.questions.find(({ asks }) => asks === 'limit')!
  expect((await w.answer(run.id, question.id, '2')).status).toBe(200)
  await w.work(run.id)
  expect([asked.length, byTitle(await w.get(run.id), 'Old letters')?.state, (await thing('case')) !== undefined]).toEqual([2, 'proposed', true])
  await w.empty()
  w.model.says = (got) => (askedFor(got) === 'rows' ? { status: 401 } : own(got))
  const away = await drafted()
  expect([away.state, await thing('case')]).toEqual(['done', undefined])
}, 110_000)
