/**
 * How many working days until we ship, and until it arrives (#2215), in questions over the company map: one word says on which days the company works, and then every source counts by it, alone and
 * together. That each kind of database counts right is tested in packages/agent-runtime/src/ontology-checks/__tests__/working-days-tests.ts. The truth here is somebody who goes through a calendar.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { MapAskLine } from '@nexgile/platform-client'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { type Call, first, MODEL } from '../../ask/__tests__/ask-world.ts'
import { askTheMap } from '../../ask/answer.ts'
import { accountNo, type AcrossWorld, acrossWorld, debtorNo, ENTRIES, regionOf } from './across-world.ts'

const NOW = '2026-12-30T09:00:00Z'
const HEAD = { description: 'Made up.', source: { kind: 'person', ref: 'Adam' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
const may = (...agents_may: string[]) => ({ description: 'Made up.', agents_may })
const [TEXT, WHOLE] = [{ type: 'string', ...may('show', 'group', 'join') }, { type: 'integer', ...may('show', 'group', 'join') }]
const day = (title: string) => ({ type: 'string', format: 'date', title, ...may('show', 'group') })
const object = (title: string, connection: string, table: string, fields: object) => ({ ...HEAD, title, table, key: ['no'], questions: { connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] }, fields: { no: WHOLE, ...fields } })
const WORD = { title: 'Working day', description: 'A day on which our warehouse sends goods out.', also: ['Arbeitstag'], working_days: { holidays: 'de-be', days_off: ['2026-12-24'] } }

const at = (from: string, days: number): string => new Date(Date.parse(from) + days * 86_400_000).toISOString().slice(0, 10)
/** The parcels of a year: each tenth has not been shipped yet. They arrive some days later, and the system of the sellers knows that. */
const PARCELS = Array.from({ length: 360 }, (_, n) => {
  const ordered = at('2025-12-20', n)
  const shipped = n % 10 === 9 ? null : at(ordered, n % 17)
  return { no: n + 1, customer: (n % 40) + 1, ordered, shipped, arrived: shipped && at(shipped, n % 6) }
})
/** The public holidays of Berlin in these months, from the calendar of the city. */
const HOLIDAYS = ['2025-12-25', '2025-12-26', '2026-01-01', '2026-03-08', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14', '2026-05-25', '2026-10-03', '2026-12-25', '2026-12-26', '2027-01-01']
const isWeekend = (one: string): boolean => [0, 6].includes(new Date(one).getUTCDay())
const isFree = (one: string): boolean => isWeekend(one) || HOLIDAYS.includes(one) || one === '2026-12-24'
/** One day after the other: the first does not count, and the last does. */
function walked(first: string, last: string, isOff = isFree): number { let count = 0; for (let one = at(first, 1); one <= last; one = at(one, 1)) count += isOff(one) ? 0 : 1; return count }
const sum = (numbers: readonly number[]): string => String(numbers.reduce((all, one) => all + one, 0))
const SHIPPED = PARCELS.flatMap((one) => (one.shipped ? [{ ...one, shipped: one.shipped, arrived: one.arrived! }] : []))
const inAll = (isOff = isFree): string => sum(SHIPPED.map(({ ordered, shipped }) => walked(ordered, shipped, isOff)))

let a: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  a = await acrossWorld(async ({ erpShop, crmShop }) => {
    await erpShop.admin.query('create table sales.parcels (no int primary key, customer_no text, ordered_on date, shipped_on date)')
    await erpShop.admin.query('insert into sales.parcels select * from unnest($1::int[], $2::text[], $3::date[], $4::date[])', [PARCELS.map(({ no }) => no), PARCELS.map(({ customer }) => debtorNo(customer)), PARCELS.map(({ ordered }) => ordered), PARCELS.map(({ shipped }) => shipped)])
    await erpShop.admin.query(`grant select on sales.parcels to ${erpShop.reader}`)
    await crmShop.admin.query('create table sales.arrivals (no int primary key, account_no text, arrived_on date)')
    await crmShop.admin.query('insert into sales.arrivals select * from unnest($1::int[], $2::text[], $3::date[])', [SHIPPED.map(({ no }) => no), SHIPPED.map(({ customer }) => accountNo(customer)), SHIPPED.map(({ arrived }) => arrived)])
    await crmShop.admin.query(`grant select on sales.arrivals to ${crmShop.reader}`)
  }, undefined, { at: NOW, entries: {
    ...ENTRIES, 'word/working-day': WORD,
    'object/parcel': object('Parcel', 'erp', 'sales.parcels', { customer_no: TEXT, ordered_on: day('Ordered on'), shipped_on: day('Shipped on') }),
    'object/arrival': object('Arrival', 'crm', 'sales.arrivals', { account_no: TEXT, arrived_on: day('Arrived on') }),
    'link/parcel-debtor': { title: 'is for', from: { object: 'parcel', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' },
    'link/arrival-parcel': { title: 'is of', from: { object: 'arrival', fields: ['no'] }, to: { object: 'parcel', fields: ['no'] }, many: 'none' },
    'number/days-to-ship': { title: 'Days to ship', object: 'parcel', formula: 'sum(working_days_between(ordered_on, shipped_on))', unit: 'working days', day: 'ordered_on' },
    'number/days-in-all': { title: 'Days in all', object: 'parcel', formula: 'sum(days_between(ordered_on, shipped_on))', unit: 'days', day: 'ordered_on' },
  } })
  app = a.x.w.app({ deps: { flags: a.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = a.quiet(dataEnv(app.deps))
  expect((await app.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })).status).toBeLessThan(300)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await a?.close() }, 60_000)
beforeEach(async () => { model.reset(); await a.reset(); await a.sql`delete from company_map_asked` })

const revisionOf = async (name: string): Promise<number> => (await a.map(a.admin, 'GET', `/entries/${name}`)).revision
const stop = async (name: string): Promise<void> => { await a.map(a.admin, 'POST', `/entries/${name}`, { decision: 'stop', revision: await revisionOf(name), note: 'Made up' }) }
const IN_ALL = 'select sum(working_days_between(ordered_on, shipped_on)) as days from parcel'
const BY_WORD = 'Working days are counted as "Working day" says: Monday to Friday, without the public holidays of Germany, Berlin (de-be) and without one day on which the company is closed.'
const NOBODY_SAID = 'Working days are Monday to Friday here, and public holidays are counted like them: the company map does not say on which days nobody works.'

describe('a question that counts working days', () => {
  test('counts by the word of the map, says so, and has the word among what it rests on', async () => {
    const { answer, question } = await a.ask(IN_ALL)
    expect([answer?.rows, answer?.notes]).toEqual([[[inAll()]], expect.arrayContaining([BY_WORD])])
    expect(question.uses.map(({ kind, id }) => `${kind}/${id}`).sort()).toEqual(['object/parcel', 'word/working-day'])
    const late = await a.ask('select count(*) as n from parcel where working_days_between(ordered_on, shipped_on) > 5')
    expect(late.answer?.rows).toEqual([[String(SHIPPED.filter(({ ordered, shipped }) => walked(ordered, shipped) > 5).length)]])
    // nobody asked for them: the word is no part of the answer
    const other = await a.ask('select sum(days_between(ordered_on, shipped_on)) as days from parcel')
    expect([other.question.uses.map(({ kind }) => kind), other.answer?.notes.filter((note) => note.includes('orking days'))]).toEqual([['object'], []])
  })

  test('up to today, for what waits', async () => {
    const { answer } = await a.ask('select no, working_days_between(ordered_on, today()) as waits from parcel where shipped_on is null order by waits desc limit 3')
    const waiting = PARCELS.filter(({ shipped }) => shipped === null).map(({ no, ordered }) => [String(no), String(walked(ordered, '2026-12-30'))]).sort((one, other) => Number(other[1]) - Number(one[1])).slice(0, 3)
    expect(answer?.rows.map((row) => row.map(String))).toEqual(waiting)
  })

  test('a number of the map that counts them, for each region that another system knows', async () => {
    const { answer, question } = await a.ask('select c.region, days_to_ship from parcel p join customer c on c.customer_no = p.customer_no group by c.region order by c.region')
    expect(question.parts.filter(({ isExtra }) => !isExtra).map(({ name }) => name).sort()).toEqual(['CRM', 'ERP'])
    expect(answer?.rows).toEqual(['North', "South's"].map((region) => [region, sum(SHIPPED.filter(({ customer }) => regionOf(customer) === region).map(({ ordered, shipped }) => walked(ordered, shipped)))]))
    expect(question.uses.map(({ kind, id }) => `${kind}/${id}`)).toContain('word/working-day')
    expect(answer?.notes).toContain(BY_WORD)
  })

  test('how much there is per working day in each month, in one system and over two of them, and sorted by what comes out', async () => {
    const months = [...new Set(PARCELS.map(({ ordered }) => ordered.slice(0, 7)))].sort()
    const lastOf = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10)
    const before = (month: string): string => new Date(Date.parse(`${month}-01`) - 86_400_000).toISOString().slice(0, 10)
    const short = (value: number): string => String(Number(value.toFixed(4)))
    const open = (month: string): number => walked(before(month), lastOf(month) < '2026-12-30' ? lastOf(month) : '2026-12-30')
    const ordered = (month: string, region?: string): number => PARCELS.filter((one) => one.ordered.startsWith(month) && (region === undefined || regionOf(one.customer) === region)).length
    const { answer, question } = await a.ask("select date_trunc('month', ordered_on) as month, count(*) as parcels, working_days() as days, parcels / days as per_day from parcel group by 1 order by 1")
    expect(answer?.rows).toEqual(months.map((month) => [month, String(ordered(month)), String(open(month)), short(ordered(month) / open(month))]))
    expect([answer!.notes.includes(BY_WORD), question.uses.map(({ kind, id }) => `${kind}/${id}`).sort()]).toEqual([true, ['object/parcel', 'word/working-day']])
    // the region stands in another system
    const both = await a.ask("select date_trunc('month', p.ordered_on) as month, c.region, count(*) / working_days() as per_day from parcel p join customer c on c.customer_no = p.customer_no where during(p.ordered_on, '2026-05') group by 1, 2 order by c.region")
    expect([both.question.parts.filter(({ isExtra }) => !isExtra).length, both.answer?.rows]).toEqual([2, ['North', "South's"].map((region) => ['2026-05', region, short(ordered('2026-05', region) / open('2026-05'))])])
    const best = await a.ask("select date_trunc('month', ordered_on) as month, count(*) / working_days() as per_day from parcel group by 1 order by per_day desc limit 1")
    expect(best.answer?.rows).toEqual([months.map((month) => [month, ordered(month) / open(month)] as const).toSorted(([, one], [, other]) => other - one).map(([month, perDay]) => [month, short(perDay)])[0]!])
  })

  test('between two days that lie in two systems', async () => {
    const { answer, question } = await a.ask('select sum(working_days_between(p.shipped_on, r.arrived_on)) as days from arrival r join parcel p on r.no = p.no')
    expect([question.message, answer?.rows]).toEqual([null, [[sum(SHIPPED.map(({ shipped, arrived }) => walked(shipped, arrived)))]]])
  })
})

describe('without one word that counts', () => {
  test('two that differ answer nothing until the question names one, and both are named', async () => {
    await a.write('word/shop-day', { title: 'Day in the shop', description: 'The shop in the town.', working_days: { week: ['tue', 'wed', 'thu', 'fri', 'sat'] } })
    await a.approve('word/shop-day')
    try {
      const open = await a.ask(IN_ALL)
      expect([open.answer, open.question.message]).toEqual([null, expect.stringContaining('The map has more than one kind of working days: ')])
      // the entry of a number that names none of them says so to whoever looks after the map
      expect((await a.map(a.admin, 'GET', '/entries/number/days-to-ship')).problems).toEqual([expect.objectContaining({ path: ['formula'], message: expect.stringContaining('The map has more than one kind of working days: ') })])
      const inShop = (one: string): boolean => [0, 1].includes(new Date(one).getUTCDay())
      expect((await a.ask(IN_ALL.replace('shipped_on)', "shipped_on, 'Day in the shop')"))).answer?.rows).toEqual([[inAll(inShop)]])
      expect((await a.ask(IN_ALL.replace('shipped_on)', "shipped_on, 'Working day')"))).answer?.rows).toEqual([[inAll()]])
    } finally { await stop('word/shop-day') }
    expect((await a.ask(IN_ALL)).answer?.rows).toEqual([[inAll()]])
  })

  test('where nobody has said it, Monday to Friday count and the answer says what was not left out', async () => {
    const [{ version }] = (await a.sql`select version_at as version from company_maps where org_id = ${a.x.A}`) as unknown as [{ version: Date }]
    a.x.w.clock.now += 60_000
    await stop('word/working-day')
    try {
      const { answer, question } = await a.ask(IN_ALL)
      expect([answer?.rows, answer?.notes, question.uses.map(({ kind }) => kind)]).toEqual([[[inAll(isWeekend)]], expect.arrayContaining([NOBODY_SAID]), ['object']])
      expect((await a.ask('select days_to_ship from parcel')).answer?.rows).toEqual([[inAll(isWeekend)]])
      // whoever tries the map as it was before counts as it was said then
      expect((await a.ask(IN_ALL, { mapAt: version.toISOString() })).answer?.rows).toEqual([[inAll()]])
    } finally { await a.approve('word/working-day') }
  })
})

describe('a number that counts them, in the other places that work it out', () => {
  const call = async (method: 'GET' | 'POST', path: string, body?: object) => {
    const answer = await app.call(a.admin, method, `/api/v1/orgs/${a.x.A}/company-map${path}`, body)
    expect([path, answer.status, answer.status < 300 ? '' : answer.text.slice(0, 600)]).toEqual([path, expect.any(Number), ''])
    return answer.body
  }

  test('its value for a program, with the sentence that says how was counted', async () => {
    const october = SHIPPED.filter(({ ordered }) => ordered.startsWith('2026-10'))
    const { value, notes } = await call('GET', '/numbers/days-to-ship/value?from=2026-10-01&to=2026-10-31')
    expect([value, notes]).toEqual([sum(october.map(({ ordered, shipped }) => walked(ordered, shipped))), expect.arrayContaining([BY_WORD])])
  })

  test('what a change of it does: each day before, and only the working days after', async () => {
    const now = await a.map(a.editor, 'GET', '/entries/number/days-in-all')
    const after = (await a.map(a.editor, 'PUT', '/entries/number/days-in-all', { revision: now.revision, content: { ...now.content, formula: 'sum(working_days_between(ordered_on, shipped_on))', unit: 'working days' } })).entry.revision
    const { periods } = await call('POST', '/values', { id: 'days-in-all', before: { at: '2099-01-01T00:00:00.000Z' }, after: { revision: after } })
    expect(periods.map(({ period }: { period: string }) => period)).toEqual(['month', 'year'])
    for (const { from, until, before, after } of periods) {
      const among = SHIPPED.filter(({ ordered }) => ordered >= from && ordered <= until)
      expect([from, until, before.value, after.value]).toEqual([from, until, sum(among.map(({ no }) => (no - 1) % 17)), sum(among.map(({ ordered, shipped }) => walked(ordered, shipped)))])
    }
  })
})

describe('Ask', () => {
  const ask = async (question: string, calls: Call[]) => {
    const lines: MapAskLine[] = []
    // a question that was asked before is answered without a model
    await a.sql`delete from company_map_asked`
    model.reset(first(...calls.map((call) => [call])))
    await askTheMap(app.deps, env, { orgId: a.x.A, userId: a.editor.userId, manages: false, id: Bun.randomUUIDv7(), question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) } })
    return { answer: lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0] ?? null, heard: model.asked.at(-1)!.talk.filter((one) => one.startsWith('tool: ')).join('\n') }
  }
  const count = (query: string, question: string, unit: string): Call => ['count_with_map', { query, row: 'last', unit, question }] as Call
  const QUESTION = 'How many working days did we need for all parcels?'
  const EACH = 'select sum(days_between(ordered_on, shipped_on)) as days from parcel'

  test('a model that counts each day hears of the working days, and counts again', async () => {
    const { answer, heard } = await ask(QUESTION, [count(EACH, QUESTION, 'days'), count(IN_ALL, QUESTION, 'working days')])
    expect(heard).toContain('The question speaks of working days, and query counts each day, also Saturdays, Sundays and public holidays.')
    expect(heard).toContain('"Working day": Monday to Friday, without the public holidays of Germany, Berlin (de-be) and without one day on which the company is closed.')
    expect([answer?.card?.value, answer?.card?.says?.filter((note) => note.includes('speaks of'))]).toEqual([inAll(), []])
    expect(answer!.card!.says).toContain(BY_WORD)
  })

  test('what counts each day all the same says so beside the number, also where a number of the company does it', async () => {
    for (const query of [EACH, 'select days_in_all from parcel']) {
      const { answer } = await ask(QUESTION, [count(query, QUESTION, 'days'), count(query, QUESTION, 'days')])
      expect([query, answer?.card?.value]).toEqual([query, sum(SHIPPED.map(({ no }) => (no - 1) % 17))])
      expect(answer!.card!.says).toContain('The question speaks of working days, and every day of the week counts here.')
    }
  })

  test('how much there is per working day goes by the same days: the model hears how many there are without the holidays of the map, and the card names the word (#2557)', async () => {
    const asked = 'How many parcels were ordered per working day in May 2026?'
    const inMay = PARCELS.filter(({ ordered }) => ordered.startsWith('2026-05'))
    const open = walked('2026-04-30', '2026-05-31')
    const each = "SELECT avg(parcels) AS a_day FROM (SELECT date_trunc('day', ordered_on) AS day, count(*) AS parcels FROM parcel WHERE during(ordered_on, '2026-05') GROUP BY 1)"
    const { answer, heard } = await ask(asked, [count(each, asked, 'parcels'), count("SELECT count(*) / working_days() AS a_day FROM parcel WHERE during(ordered_on, '2026-05')", asked, 'parcels')])
    expect([inMay.length, open]).toEqual([31, 18])
    expect(heard).toContain('divide by working_days(): SELECT count(*) / working_days() AS per_day.')
    expect(heard).toContain('and from 2026-05-01 to 2026-05-31 there are 18 working days as "Working day" says them. Leave none of it out')
    expect(heard).toContain("write weekday(that_day) IN (1, 2, 3, 4, 5) AND that_day NOT IN ('2026-05-01', '2026-05-14', '2026-05-25') into WHERE")
    expect([Number(answer?.card?.value).toFixed(4), answer?.card?.says?.filter((note) => /working day/i.test(note))]).toEqual([(31 / 18).toFixed(4), ['There are 18 working days from 2026-05-01 to 2026-05-31.', BY_WORD]])
    // whoever writes their number by hand is right too
    const own = count(`SELECT count(*) / ${open}.0 AS a_day FROM parcel WHERE during(ordered_on, '2026-05')`, asked, 'parcels')
    const byHand = await ask(asked, [own, own])
    expect([Number(byHand.answer?.card?.value).toFixed(4), byHand.answer?.card?.says?.filter((note) => /working day/i.test(note))]).toEqual([(31 / 18).toFixed(4), [BY_WORD]])
  })
})
