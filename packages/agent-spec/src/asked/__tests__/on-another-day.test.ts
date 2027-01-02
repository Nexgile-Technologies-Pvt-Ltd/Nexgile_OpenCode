/** "How many open claims did we have at the end of June?" (#2481): numbers that say how things are today, and how they read for another day. */
import { describe, expect, test } from 'bun:test'
import { type Askable, askableOf, checkQuestion, isOnlyOfToday, type MapEntries, tellTables, TOLD_OF_TODAY } from '../index.ts'
import { ofToday } from '../on-another-day.ts'

const may = { agents_may: ['show', 'group', 'add_up', 'join'] }
const [text, day, time] = [{ type: 'string', ...may }, { type: 'string', format: 'date', ...may }, { type: 'string', format: 'date-time', ...may }]
const table = (title: string, key: string, fields: object) => ({ title, table: title.toLowerCase(), key: [key], fields: { [key]: text, ...fields }, questions: { connection: 'support', time_zone: 'Europe/Berlin' } })
type Of = Record<string, string | undefined>
function over(more: Record<string, Of> = {}, fields: object = {}): Askable {
  const numbers: Record<string, Of> = {
    'open-claims': { object: 'claim', formula: 'count()', where: 'is_missing(closed_at)' },
    claims: { object: 'claim', formula: 'count()', day: 'written_at' },
    'contract-fees': { object: 'contract', formula: 'sum(fee)', where: 'begins_on <= today() and (is_missing(ends_on) or ends_on >= today())' },
    pipeline: { object: 'deal', formula: 'sum(worth)', where: 'stage != "won" and stage != "lost"' },
    'deals-won': { object: 'deal', formula: 'count()', where: 'stage == "won"', day: 'closes_on' },
    ...more,
  }
  const titleOf = (id: string): string => `${id[0]!.toUpperCase()}${id.slice(1).replaceAll('-', ' ')}`
  const entries = {
    objects: {
      claim: table('Claim', 'claim_no', { kind: { ...text, title: 'Kind', enum: ['broken', 'late'] }, urgent: { type: 'boolean', title: 'Urgent', ...may }, written_at: { ...time, title: 'Written at' }, closed_at: { ...time, nullable: true, title: 'Closed at' }, ...fields }),
      contract: table('Contract', 'contract_no', { begins_on: { ...day, title: 'First day' }, ends_on: { ...day, nullable: true, title: 'Last day' }, fee: { type: 'string', format: 'decimal', currency: 'EUR', ...may } }),
      deal: table('Deal', 'deal_no', { stage: { ...text, title: 'Stage', enum: ['new', 'won', 'lost'] }, closes_on: { ...day, title: 'Closes on' }, worth: { type: 'string', format: 'decimal', currency: 'EUR', ...may } }),
    },
    links: {}, examples: {}, numbers: Object.fromEntries(Object.entries(numbers).map(([id, one]) => [id, { id, title: titleOf(id), state: 'approved', ...one }])),
  }
  return askableOf(entries as unknown as MapEntries, Object.keys(entries.objects), () => true)
}
const MAP = over()
const numberOf = (id: string, askable = MAP) => ofToday(askable, askable.numbers.find((one) => one.id === id)!)
const TODAY = '2026-12-31'
function asked(query: string, askable = MAP) {
  const found = checkQuestion(query, askable, { today: TODAY, limit: 100 })
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
const notes = (query: string, askable = MAP): string[] => asked(query, askable).notes.filter((note) => note.includes(' today'))

describe('how a number of today reads for another day', () => {
  test('what had begun by then and had not ended: the query is right, and the program takes it', () => {
    expect(numberOf('open-claims')).toEqual({ by: ['Closed at'], then: "SELECT count(*) FROM claim WHERE written_at < '2026-01-01' AND (closed_at IS NULL OR closed_at >= '2026-01-01')" })
    expect(numberOf('contract-fees')).toEqual({ by: ['First day', 'Last day'], then: "SELECT sum(fee) FROM contract WHERE begins_on <= '2025-12-31' AND (is_missing(ends_on) or ends_on >= '2025-12-31')" })
    for (const id of ['open-claims', 'contract-fees']) expect(notes(numberOf(id)!.then!)).toEqual([])
  })
  test('a state has no day, and then nobody knows how it was', () => {
    expect(numberOf('pipeline')).toEqual({ by: ['Stage'], then: null })
    // a kind of claim never changes, and says nothing about today
    expect(numberOf('broken', over({ broken: { object: 'claim', formula: 'count()', where: 'kind == "broken"' } }))).toBeNull()
    // one kind of rows that is left out is a habit, also when nobody wrote down by which day the rest counts
    expect(numberOf('deals', over({ deals: { object: 'deal', formula: 'count()', where: 'stage != "lost"' } }))).toBeNull()
    expect(numberOf('urgent', over({ urgent: { object: 'claim', formula: 'count()', where: 'urgent' } }))).toEqual({ by: ['Urgent'], then: null })
  })
  test('a number with a day of its own is another one in each month, and a day that it works with is none of today', () => {
    expect([numberOf('claims'), numberOf('deals-won')]).toEqual([null, null])
    // what its formula works with has to be there
    const took = over({ 'days-to-close': { object: 'claim', formula: 'average(days_between(written_at, closed_at))', where: 'not is_missing(closed_at)' } })
    expect(numberOf('days-to-close', took)).toBeNull()
    expect(numberOf('closed', over({ closed: { object: 'claim', formula: 'count()', where: 'not is_missing(closed_at)' } }))).toEqual({ by: ['Closed at'], then: "SELECT count(*) FROM claim WHERE closed_at < '2026-01-01'" })
  })
  test('what the numbers of each month leave out too is no matter of today, and what only numbers of today have in common is one', () => {
    const fields = { deleted_at: { ...time, nullable: true, title: 'Deleted at' } }
    const kept = 'is_missing(deleted_at)'
    const askable = over({ claims: { object: 'claim', formula: 'count()', where: kept, day: 'written_at' }, 'open-claims': { object: 'claim', formula: 'count()', where: `${kept} and is_missing(closed_at)` }, 'open-and-late': { object: 'claim', formula: 'count()', where: `${kept} and is_missing(closed_at) and kind == "late"` } }, fields)
    expect(numberOf('open-claims', askable)).toEqual({ by: ['Closed at'], then: "SELECT count(*) FROM claim WHERE written_at < '2026-01-01' AND is_missing(deleted_at) AND (closed_at IS NULL OR closed_at >= '2026-01-01')" })
    expect(numberOf('open-and-late', askable)!.then).toEndWith(" AND kind = 'late'")
  })
  test('of two days that are always there nobody guesses the first one, unless the other numbers of the table count by it', () => {
    const more = { known_at: { ...time, title: 'Known at' } }
    expect(numberOf('open-claims', over({}, more))!.then).toStartWith("SELECT count(*) FROM claim WHERE written_at < '2026-01-01' AND")
    expect(numberOf('open-claims', over({ claims: { object: 'claim', formula: 'sum(1)', day: 'closed_at' } }, more))!.then).toEndWith(', and only what had begun by then (written_at, known_at)')
  })
  test('stands in the line of the number, and in no other one', () => {
    const lines = tellTables(MAP, ['How many open claims, claims, contract fees, pipeline, deals won?']).text.split('\n')
    const line = (name: string): string => lines.find((one) => one.startsWith(`- ${name}`))!
    expect(line('open_claims').match(TOLD_OF_TODAY)?.[0]).toContain('How it was on 2025-12-31, when that day was over: SELECT count(*) FROM claim WHERE')
    expect(line('pipeline').match(TOLD_OF_TODAY)?.[0]).toBe('It says how things are today. No day says since when "Stage" is as it is, so how many there were on a day that is over is not known here. What is of a month is counted as with any other number.')
    for (const name of ['claims', 'deals_won']) expect(line(name)).not.toContain('how things are today')
  })
})

describe('the same number with a time that is over', () => {
  const OPEN = ['"Open claims" goes by "Closed at" as it is today. The time here goes by "Written at".']
  test('is as of today in everything else, and the answer says so', () => {
    for (const where of ["during(written_at, '2026-06-30')", "during(written_at, '2026-06')", "written_at <= '2026-06-30'", "written_at >= '2026-06-01' AND written_at < '2026-07-01'"]) expect([where, notes(`SELECT open_claims FROM claim WHERE ${where}`)]).toEqual([where, OPEN])
    expect(notes("SELECT date_trunc('month', written_at) AS month, open_claims FROM claim GROUP BY 1")).toEqual(OPEN)
    for (const where of ["during(closes_on, '2026-09-30')", "closes_on <= '2026-09-30'"]) expect(notes(`SELECT pipeline FROM deal WHERE ${where}`)).toEqual(['"Pipeline" goes by "Stage" as it is today. The time here goes by "Closes on".'])
    // written by hand
    expect(notes("SELECT count(*) AS n FROM claim WHERE closed_at IS NULL AND during(written_at, '2026-06-30')")).toEqual(['"Claim" goes by "Closed at" as it is today. The time here goes by "Written at".'])
  })
  test('is as of today too when only the first of its two days is moved', () => {
    const FEES = ['"Contract fees" goes by "First day" and "Last day" as it is today. The time here goes by "First day".']
    for (const where of ["begins_on <= '2026-06-30'", "begins_on < '2026-07-01' AND (ends_on IS NULL OR ends_on >= '2026-06-30')"]) expect([where, notes(`SELECT contract_fees FROM contract WHERE ${where}`)]).toEqual([where, FEES])
    // those of one month and those of more than 30 days are asked for as they are
    for (const where of ["during(begins_on, '2026-06')", "begins_on >= '2026-06-01' AND begins_on < '2026-07-01'", "begins_on < today() - interval '30 day'", "begins_on < '2026-12-31'"]) expect([where, notes(`SELECT contract_fees FROM contract WHERE ${where}`)]).toEqual([where, []])
  })
  test('is as of today too when the month stands beside it, and the rest in the number', () => {
    const CLAIM = ['"Claim" goes by "Closed at" as it is today. The time here goes by "Written at".']
    for (const open of ['closed_at IS NULL', "closed_at IS NULL OR closed_at >= '2027-01-01'", "closed_at >= '2026-12-31' OR closed_at IS NULL"]) for (const where of ['', " WHERE during(written_at, '2026')"]) {
      const query = `SELECT date_trunc('month', written_at) AS month, count(DISTINCT claim_no) FILTER (WHERE ${open}) AS n FROM claim${where} GROUP BY 1`
      expect([query, notes(query)]).toEqual([query, CLAIM])
    }
    // "month by month" with one day for all of them: whoever asks for the claims of each month that were open on one later day gets no sentence
    const byMonth = (day: string): string[] => asked(`SELECT month(written_at) AS month, count(DISTINCT claim_no) AS n FROM claim WHERE during(written_at, '2026-01 to 2026-06') AND (closed_at IS NULL OR closed_at >= '${day}') GROUP BY 1`).notes
    expect([byMonth('2026-01-01'), byMonth('2026-09-30')]).toEqual([['"Claim" goes by "Closed at" as it was on 2026-01-01. The time here goes by "Written at".'], []])
    expect(notes("SELECT open_claims FILTER (WHERE written_at < '2026-07-01') AS june, open_claims AS now FROM claim")).toEqual(OPEN)
    // each number has its own days: what is open now, and what was on another day
    const on = (day: string): string => `count(*) FILTER (WHERE written_at < '${day}' AND (closed_at IS NULL OR closed_at >= '${day}'))`
    for (const query of [`SELECT ${on('2027-01-01')} AS now, ${on('2026-10-01')} AS three_months_ago FROM claim`, "SELECT open_claims, claims FILTER (WHERE during(written_at, '2026-06')) AS of_june FROM claim"]) expect([query, notes(query)]).toEqual([query, []])
    expect(notes(`SELECT count(*) FILTER (WHERE urgent) AS urgent_ones, ${on('2026-10-01').replace('WHERE', 'WHERE urgent AND')} AS n FROM claim`)).toEqual(['"Urgent" is as it is today here, and no day says since when.'])
  })
  test('says nothing where nothing is mixed: no time, one that is not over, a number of each month', () => {
    for (const query of ['SELECT open_claims FROM claim', "SELECT open_claims FROM claim WHERE written_at >= '2026-06-01'", "SELECT pipeline FROM deal WHERE during(closes_on, '2027-Q1')", "SELECT pipeline FROM deal WHERE during(closes_on, '2026-09')", "SELECT claims FROM claim WHERE during('2026-06')", "SELECT deals_won FROM deal WHERE during('2026-06')"]) expect([query, notes(query)]).toEqual([query, []])
  })
  test('a mark beside both days of something is the one of today', () => {
    const on = "written_at < '2026-07-01' AND (closed_at IS NULL OR closed_at >= '2026-07-01')"
    expect(notes(`SELECT count(*) AS n FROM claim WHERE urgent AND ${on}`)).toEqual(['"Urgent" is as it is today here, and no day says since when.'])
    expect(notes(`SELECT count(*) AS n FROM claim WHERE kind = 'broken' AND ${on}`)).toEqual([])
    expect(notes('SELECT count(*) AS n FROM claim WHERE urgent AND (closed_at IS NULL OR closed_at >= today())')).toEqual([])
  })
  test('what has no time at all is known as such', () => {
    const isOnly = (query: string): boolean => isOnlyOfToday(query, asked(query), MAP)
    for (const query of ['SELECT open_claims FROM claim', 'SELECT pipeline FROM deal', 'SELECT count(*) AS n FROM claim WHERE urgent']) expect([query, isOnly(query)]).toEqual([query, true])
    for (const query of ["SELECT open_claims FROM claim WHERE during(written_at, '2026')", 'SELECT claims FROM claim', 'SELECT count(*) AS n FROM claim WHERE days_between(written_at, today()) > 30']) expect([query, isOnly(query)]).toEqual([query, false])
  })
})
describe('looked for among what runs today, for a question about a year (#2558)', () => {
  const fields = { no: text, customer: { ...text, title: 'Customer' } }
  const entries = {
    objects: {
      customer: table('Customer', 'customer_no', { name: text }), invoice: table('Invoice', 'no', { ...fields, sent_on: { ...day, title: 'Invoice day' }, amount: { type: 'string', format: 'decimal', currency: 'EUR', ...may } }),
      rental: table('Rental', 'no', { ...fields, kind: text, begins_on: { ...day, title: 'First day' }, ends_on: { ...day, nullable: true, title: 'Last day' } }),
    },
    links: Object.fromEntries(['invoice', 'rental'].map((id) => [id, { id, title: id, state: 'approved', from: { object: id, fields: ['customer'] }, to: { object: 'customer', fields: ['customer_no'] }, many: 'from' }])), examples: {}, numbers: {}, things: {}, matches: {},
  }
  for (const { questions } of Object.values(entries.objects)) Object.assign(questions, { rows: [{ who: 'role:sales', all: true }] })
  const askable = askableOf(entries as never, Object.keys(entries.objects), () => true, ['sales'], { things: [], connections: ['support'] })
  const whom = (where: string, time = "during(i.sent_on, '2026-06')", is = 'EXISTS'): string => `SELECT sum(i.amount) AS t FROM invoice i JOIN customer c ON i.customer = c.customer_no WHERE ${time} AND ${is} (SELECT 1 FROM rental r WHERE r.customer = c.customer_no AND r.kind = 'crane'${where})`
  const [begun, open] = [' AND r.begins_on <= today()', ' AND (r.ends_on IS NULL OR r.ends_on >= today())']
  const SAID = ['"Rental" goes by "Last day" as it is today. The time here goes by "Invoice day".']
  test('whoever has brought it back since is missing, and the answer says so', () => {
    for (const where of [`${begun}${open}`, open, ' AND r.ends_on >= today()', " AND (r.ends_on IS NULL OR r.ends_on > '2027-01-31')"]) expect([where, notes(whom(where), askable)]).toEqual([where, SAID])
    // split into months there is a time as well
    expect(notes(`${whom(open, '1 = 1').replace('SELECT', "SELECT date_trunc('month', i.sent_on) AS month,")} GROUP BY 1`, askable)).toEqual(SAID)
  })
  test('nothing is said where nothing is missing: all of them, those of that time, a question without a time, and who has none today', () => {
    for (const query of [whom(''), whom(begun), whom(" AND (r.ends_on IS NULL OR r.ends_on >= '2026-06-01')"), whom(' AND r.ends_on IS NULL'), whom(open, '1 = 1'), whom(open, "i.sent_on >= '2026-06-01'"), whom(open, undefined, 'NOT EXISTS')]) expect([query, notes(query, askable)]).toEqual([query, []])
  })
})
