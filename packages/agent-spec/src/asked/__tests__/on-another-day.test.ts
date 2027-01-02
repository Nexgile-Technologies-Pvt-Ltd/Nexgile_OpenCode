/** "How many open claims did we have at the end of June?" (#2481): numbers that say how things are today, and how they read for another day. */
import { describe, expect, test } from 'bun:test'
import { company, number } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, CAME_THEN, checkQuestion, FROM_THERE_ON, isOnlyOfToday, type MapEntries, tellTables, TOLD_OF_TODAY } from '../index.ts'
import { ofToday } from '../on-another-day.ts'

const may = { agents_may: ['show', 'group', 'add_up', 'join'] }
const [text, day, time] = [{ type: 'string', ...may }, { type: 'string', format: 'date', ...may }, { type: 'string', format: 'date-time', ...may }]
const table = (title: string, key: string, fields: object) => ({ title, table: title.toLowerCase(), key: [key], fields: { [key]: text, ...fields }, questions: { connection: 'support', time_zone: 'Europe/Berlin' } })
type Of = Record<string, string | undefined>
function over(more: Record<string, Of> = {}, fields: object = {}, links: object = {}): Askable {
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
    links, examples: {}, numbers: Object.fromEntries(Object.entries(numbers).map(([id, one]) => [id, { id, title: titleOf(id), state: 'approved', ...one }])),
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
    expect(numberOf('open-claims')).toEqual({ by: ['Closed at'], then: "SELECT count(*) FROM claim WHERE written_at < '2019-08-15' AND (closed_at IS NULL OR closed_at >= '2019-08-15')" })
    expect(numberOf('contract-fees')).toEqual({ by: ['First day', 'Last day'], then: "SELECT sum(fee) FROM contract WHERE begins_on <= '2019-08-14' AND (is_missing(ends_on) or ends_on >= '2019-08-14')" })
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
    expect(numberOf('closed', over({ closed: { object: 'claim', formula: 'count()', where: 'not is_missing(closed_at)' } }))).toEqual({ by: ['Closed at'], then: "SELECT count(*) FROM claim WHERE closed_at < '2019-08-15'" })
  })
  test('what the numbers of each month leave out too is no matter of today, and what only numbers of today have in common is one', () => {
    const fields = { deleted_at: { ...time, nullable: true, title: 'Deleted at' } }
    const kept = 'is_missing(deleted_at)'
    const askable = over({ claims: { object: 'claim', formula: 'count()', where: kept, day: 'written_at' }, 'open-claims': { object: 'claim', formula: 'count()', where: `${kept} and is_missing(closed_at)` }, 'open-and-late': { object: 'claim', formula: 'count()', where: `${kept} and is_missing(closed_at) and kind == "late"` } }, fields)
    expect(numberOf('open-claims', askable)).toEqual({ by: ['Closed at'], then: "SELECT count(*) FROM claim WHERE written_at < '2019-08-15' AND is_missing(deleted_at) AND (closed_at IS NULL OR closed_at >= '2019-08-15')" })
    expect(numberOf('open-and-late', askable)!.then).toEndWith(" AND kind = 'late'")
  })
  test('of two days that are always there nobody guesses the first one, unless the other numbers of the table count by it', () => {
    const more = { known_at: { ...time, title: 'Known at' } }
    expect(numberOf('open-claims', over({}, more))!.then).toStartWith("SELECT count(*) FROM claim WHERE written_at < '2019-08-15' AND")
    expect(numberOf('open-claims', over({ claims: { object: 'claim', formula: 'sum(1)', day: 'closed_at' } }, more))!.then).toEndWith(', and only what had begun by then (written_at, known_at)')
  })
  test('stands in the line of the number, and in no other one', () => {
    const lines = tellTables(MAP, ['How many open claims, claims, contract fees, pipeline, deals won?']).text.split('\n')
    const line = (name: string): string => lines.find((one) => one.startsWith(`- ${name}`))!
    expect(line('open_claims').match(TOLD_OF_TODAY)?.[0]).toContain('How it was on 2019-08-14, when that day was over: SELECT count(*) FROM claim WHERE')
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
  test('and when only what began on one day is taken: 6 machines were "on rent on 31 December", and 185 are (#2432)', () => {
    const FEES = ['"Contract fees" goes by "First day" and "Last day" as it is today. The time here goes by "First day".']
    for (const where of ["during(begins_on, '2026-06-30')", "begins_on = '2026-06-30'", "begins_on >= '2026-06-30' AND begins_on <= '2026-06-30'", "during(begins_on, '2026-06-30') AND contract_no <> 'A-1'"]) expect([where, notes(`SELECT contract_fees FROM contract WHERE ${where}`)]).toEqual([where, FEES])
    // today itself is no day that is over, and a day of the other column is the day on which it ended
    for (const where of ["during(begins_on, '2026-12-31')", "begins_on = today()"]) expect([where, notes(`SELECT contract_fees FROM contract WHERE ${where}`)]).toEqual([where, []])
    // what goes by its first day alone has never an end: those of one day are right
    const begun = over({ 'fees-so-far': { object: 'contract', formula: 'sum(fee)', where: 'begins_on <= today()' } })
    expect(notes("SELECT fees_so_far FROM contract WHERE during(begins_on, '2026-06-30')", begun)).toEqual([])
  })
  test('the same of a number over several systems, and of one whose days stand in the table beside it', () => {
    const map = company()
    Object.assign(map.objects.order!.fields.ordered_on!, { title: 'Ordered on' })
    Object.assign(map.objects.order!.fields.sent_on!, { title: 'Sent on' })
    const waits = (of: string): string => `${of}ordered_on <= today() and (is_missing(${of}sent_on) or ${of}sent_on >= today())`
    map.numbers.waiting = number('waiting', { title: 'Waiting', thing: 'order', where: waits('') })
    map.numbers['weight-waiting'] = number('weight-waiting', { title: 'Weight waiting', thing: 'customer', formula: 'sum(order.weight)', where: waits('order.') })
    const all = askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
    const said = (title: string): string[] => [`"${title}" goes by "Ordered on" and "Sent on" as it is today. The time here goes by "Ordered on".`]
    const waiting = (time: string): string => `SELECT region, waiting FROM order JOIN customer WHERE during(ordered_on, '${time}') GROUP BY region`
    expect([notes(waiting('2026-06-30'), all), notes(waiting('2026-06'), all)]).toEqual([said('Waiting'), []])
    const weight = (time: string): string => `SELECT region, weight_waiting FROM customer WHERE during(order.ordered_on, '${time}') GROUP BY region`
    expect([notes(weight('2026-06-30'), all), notes(weight('2026-06'), all)]).toEqual([said('Weight waiting'), []])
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

describe('a state with a time that has no end (#2481)', () => {
  test('"open at the end of September" as what closes after it is open today, and the answer says so', () => {
    const says = ['"Pipeline" goes by "Stage" as it is today. The time here goes by "Closes on", from there on.']
    expect(notes("SELECT pipeline FROM deal WHERE closes_on > '2026-09-30'")).toEqual(says)
    expect(notes("SELECT pipeline FILTER (WHERE closes_on >= '2026-10-01') AS worth FROM deal")).toEqual(says)
  })
  test('the same without the number of the company, however the state is written', () => {
    const says = (from = ''): string[] => [`"Deal" goes by "Stage" as it is today. The time here goes by "Closes on"${from}.`]
    for (const state of ["stage != 'won' AND stage <> 'lost'", "stage NOT IN ('won', 'lost')", "NOT (stage = 'won' OR stage = 'lost')"]) {
      expect([state, notes(`SELECT count(*) AS n FROM deal WHERE ${state} AND closes_on > '2026-10-01'`)]).toEqual([state, says(FROM_THERE_ON)])
      expect([state, notes(`SELECT count(*) AS n FROM deal WHERE ${state} AND during(closes_on, '2026-10-01')`)]).toEqual([state, says()])
      expect([state, notes(`SELECT count(*) AS n FROM deal WHERE ${state} AND during(closes_on, '2026-10')`)]).toEqual([state, []])
      expect([state, notes(`SELECT count(*) AS n FROM deal WHERE ${state}`)]).toEqual([state, []])
    }
    expect(notes("SELECT count(*) AS n FROM deal WHERE stage = 'new' AND closes_on > '2026-10-01'")).toEqual(says(FROM_THERE_ON))
    // the deals that were won on one day are won for ever, and so are those that are not lost
    for (const where of ["stage = 'won' AND during(closes_on, '2026-10-01')", "stage != 'lost' AND during(closes_on, '2026-10-01')", "kind = 'broken' AND written_at >= '2026-10-01'"]) expect([where, notes(`SELECT count(*) AS n FROM ${where.startsWith('kind') ? 'claim' : 'deal'} WHERE ${where}`)]).toEqual([where, []])
  })
  test('nothing is said of days that come, of a whole month, and of a number that has both days', () => {
    for (const query of [
      "SELECT pipeline FROM deal WHERE closes_on > '2027-01-31'", "SELECT pipeline FROM deal WHERE during(closes_on, '2026-09')", "SELECT deals_won FROM deal WHERE closes_on > '2026-09-30'",
      // the open ones of today that were written since October
      "SELECT open_claims FROM claim WHERE written_at >= '2026-10-01'",
    ]) expect([query, notes(query)]).toEqual([query, []])
  })
})

describe('what had not ended by a day, of those that began in some time (#2481)', () => {
  const came = (query: string, askable = MAP): string[] => asked(query, askable).notes.filter((note) => note.endsWith(CAME_THEN))
  const open = "(closed_at IS NULL OR closed_at >= '2026-12-01')"
  test('the answer says that what was there before is left out', () => {
    const ofOneDay = [`Only what has a "Written at" from 2026-11-30 to 2026-11-30 counts here. ${CAME_THEN}`]
    for (const where of [
      `during(written_at, '2026-11-30') AND ${open}`, "during(written_at, '2026-11-30') AND (closed_at IS NULL OR NOT during(closed_at, '2026-11-30'))",
      `written_at >= '2026-11-30' AND written_at < '2026-12-01' AND ${open}`, `written_at > '2026-11-29' AND written_at <= '2026-11-30' AND (closed_at > '2026-11-30' OR closed_at IS NULL)`,
    ]) {
      expect([where, came(`SELECT count(*) AS n FROM claim WHERE ${where}`)]).toEqual([where, ofOneDay])
      expect([where, came(`SELECT count(*) FILTER (WHERE ${where}) AS n FROM claim`)]).toEqual([where, ofOneDay])
    }
    expect(came(`SELECT count(*) AS n FROM claim WHERE during('2026-11') AND ${open}`)).toEqual([`Only what has a "Written at" from 2026-11-01 to 2026-11-30 counts here. ${CAME_THEN}`])
  })
  test('the day on which something began stands in another table: one day of it is no answer either, and neither is a year', () => {
    const both = over({}, { contract_no: { ...text, title: 'Contract' } }, { 'claim-contract': { title: 'is for', from: { object: 'claim', fields: ['contract_no'] }, to: { object: 'contract', fields: ['contract_no'] }, many: 'from' } })
    const query = (days: string): string => `SELECT count(DISTINCT contract.contract_no) AS n FROM claim JOIN contract ON claim.contract_no = contract.contract_no WHERE during(claim.written_at, '${days}') AND (contract.ends_on IS NULL OR contract.ends_on >= '2026-01-02')`
    expect(came(query('2026-01-01'), both)).toEqual([`Only what has a "Written at" from 2026-01-01 to 2026-01-01 counts here. ${CAME_THEN}`])
    expect(came(query('2025'), both)).toEqual([`Only what has a "Written at" from 2025-01-01 to 2025-12-31 counts here. ${CAME_THEN}`])
  })
  test('nothing is said of a right query, of today, or of a time that has nothing to do with it', () => {
    for (const where of [
      `written_at < '2026-12-01' AND ${open}`, 'closed_at IS NULL', "during('2026-11')", "during('2026-11') AND closed_at IS NULL", "closed_at >= '2026-11-01' AND closed_at < '2026-12-01'",
      // nothing has ended after today, so this is how it stands now, and another sentence says so
      "during('2026-11') AND (closed_at IS NULL OR closed_at >= '2027-01-01')",
      // since some day, without an end
      `written_at >= '2026-01-01' AND ${open}`,
    ]) expect([where, came(`SELECT count(*) AS n FROM claim WHERE ${where}`)]).toEqual([where, []])
  })
})

describe('one CASE for the end of each month (#2481)', () => {
  const problem = (query: string): string => { const found = checkQuestion(query, MAP, { today: TODAY, limit: 100 }); return found.ok ? '' : found.problems.map(({ message }) => message).join(' ') }
  const upTo = (day: string): string => `written_at < '${day}' AND (closed_at IS NULL OR closed_at >= '${day}')`
  test('a row that was there in several of them counts in the first one only, so it is refused', () => {
    for (const query of [
      `SELECT CASE WHEN ${upTo('2026-02-01')} THEN '2026-01' WHEN ${upTo('2026-03-01')} THEN '2026-02' END AS month, count(*) AS n FROM claim GROUP BY 1`,
      `SELECT CASE WHEN ${upTo('2026-02-01')} THEN '2026-01' WHEN ${upTo('2026-03-01')} THEN '2026-02' END AS month, count(*) AS n FROM claim WHERE (${upTo('2026-02-01')}) OR (${upTo('2026-03-01')}) GROUP BY 1`,
      "SELECT CASE WHEN begins_on <= '2026-01-31' AND ends_on >= '2026-01-31' THEN 'a' WHEN begins_on <= '2026-02-28' AND ends_on >= '2026-02-28' THEN 'b' END AS month, count(*) AS n FROM contract GROUP BY 1",
    ]) expect([query, problem(query)]).toEqual([query, expect.stringContaining('A row counts only in the first WHEN that fits it')])
  })
  test('one column for each of them, a CASE of times that lie apart, and one WHEN alone are taken', () => {
    for (const query of [
      `SELECT count(*) FILTER (WHERE ${upTo('2026-02-01')}) AS january, count(*) FILTER (WHERE ${upTo('2026-03-01')}) AS february FROM claim`,
      `SELECT CASE WHEN ${upTo('2026-02-01')} THEN 'open' ELSE 'not open' END AS how, count(*) AS n FROM claim GROUP BY 1`,
      "SELECT CASE WHEN written_at < '2026-02-01' THEN 'a' WHEN written_at < '2026-03-01' THEN 'b' END AS month, count(*) AS n FROM claim GROUP BY 1",
      "SELECT CASE WHEN written_at >= '2026-01-01' AND written_at < '2026-02-01' THEN 'a' WHEN written_at >= '2026-02-01' AND written_at < '2026-03-01' THEN 'b' END AS month, count(*) AS n FROM claim GROUP BY 1",
    ]) expect([query, problem(query)]).toEqual([query, ''])
  })
})
test('a day that is the first and the last one at once counts nothing, and that is said before it does', () => {
  const problem = (where: string): string | null => { const a = checkQuestion(`SELECT count(*) AS n FROM deal WHERE ${where}`, MAP, { today: TODAY, limit: 100 }); return a.ok ? null : a.problems.map(({ message }) => message).join(' ') }
  const says = '"closes_on" cannot lie before a day and behind it, so this counts nothing.'
  for (const where of [
    "closes_on < '2026-10-02' AND (closes_on IS NULL OR closes_on >= '2026-10-02')", "stage NOT IN ('won', 'lost') AND closes_on < '2026-10-02' AND (closes_on IS NULL OR closes_on >= '2026-10-02')",
    "(closes_on >= '2026-10-02' OR closes_on IS NULL) AND closes_on <= '2026-10-01'", "deal.closes_on <= '2026-10-01' AND (deal.closes_on IS NULL OR deal.closes_on > '2026-10-01')", "closes_on < date '2026-10-02' AND (closes_on IS NULL OR closes_on >= date '2026-10-02')",
  ]) expect([where, problem(where)]).toEqual([where, expect.stringContaining(says)])
  // each of these can be: the day itself, days between two days, and what is missing or outside
  for (const where of [
    "closes_on <= '2026-10-01' AND (closes_on IS NULL OR closes_on >= '2026-10-01')", "closes_on < '2026-10-02' AND (closes_on IS NULL OR closes_on >= '2026-10-01')", "closes_on < '2026-12-01' AND closes_on >= '2026-10-02'",
    "closes_on < '2026-10-02' OR closes_on >= '2026-12-01' OR closes_on IS NULL", "closes_on <> '2026-10-02' AND (closes_on IS NULL OR closes_on >= '2026-10-02')",
  ]) expect([where, problem(where)]).toEqual([where, null])
  const claims = checkQuestion("SELECT count(*) FILTER (WHERE written_at < '2026-10-02' AND (closed_at IS NULL OR closed_at >= '2026-10-02')) AS n FROM claim", MAP, { today: TODAY, limit: 100 })
  expect(claims.ok).toBe(true)
})
test('a number over several systems that began on one day says so too', () => {
  const came = (query: string): string[] => asked(query).notes.filter((note) => note.includes(CAME_THEN))
  const open = "(closed_at IS NULL OR closed_at >= '2026-10-02')"
  expect(came(`SELECT claims AS n FROM claim WHERE during('2026-10-01') AND ${open}`)).toEqual([`Only what has a "Written at" from 2026-10-01 to 2026-10-01 counts here. ${CAME_THEN}`])
  expect(came("SELECT claims AS n FROM claim WHERE during('2026-10-01')")).toEqual([])
})
test('now less three months ago: each of the two counts has its own day, and nothing is said of a right answer', () => {
  const at = (day: string): string => `count(*) FILTER (WHERE written_at < '${day}' AND (closed_at IS NULL OR closed_at >= '${day}'))`
  for (const query of [`SELECT ${at('2027-01-01')} - ${at('2026-10-01')} AS more FROM claim`, `SELECT count(*) FILTER (WHERE closed_at IS NULL) - ${at('2026-10-01')} AS more FROM claim`, `SELECT ${at('2027-01-01')} AS now, ${at('2026-10-01')} AS before FROM claim`]) expect([query, notes(query)]).toEqual([query, []])
  // what is open today and was written by October is another number, also as a part of one
  expect(notes("SELECT count(*) FILTER (WHERE closed_at IS NULL AND written_at < '2026-10-01') - count(*) FILTER (WHERE urgent) AS n FROM claim")).toEqual(['"Claim" goes by "Closed at" as it is today. The time here goes by "Written at".'])
})
test('now and three months ago as the two groups of one list: what was open on both days stands in one of them only', () => {
  const problem = (query: string): string | null => { const a = checkQuestion(query, MAP, { today: TODAY, limit: 100 }); return a.ok ? null : a.problems.map(({ message }) => message).join(' ') }
  const [label, then] = ["CASE WHEN closed_at IS NULL THEN 'now' ELSE 'before' END", "written_at < '2026-10-01' AND closed_at >= '2026-10-01'"]
  for (const query of [
    `SELECT ${label} AS at, count(*) AS n FROM claim WHERE closed_at IS NULL OR (${then}) GROUP BY 1`, `SELECT ${label} AS at, count(*) AS n FROM claim WHERE urgent AND ((${then}) OR closed_at IS NULL) GROUP BY 1`,
    `SELECT CASE WHEN closed_at IS NOT NULL THEN 'before' ELSE 'now' END AS at, count(*) AS n FROM claim WHERE closed_at IS NULL OR (${then}) GROUP BY 1`,
  ]) expect([query, problem(query)]).toEqual([query, expect.stringContaining('what was there on several of these days belongs to each of them')])
  // which of those that were open then still are, a split by something else, and two names of one day
  for (const query of [
    `SELECT ${label} AS at, count(*) AS n FROM claim WHERE written_at < '2026-10-01' AND (closed_at IS NULL OR closed_at >= '2026-10-01') GROUP BY 1`, `SELECT CASE WHEN urgent THEN 'urgent' ELSE 'others' END AS at, count(*) AS n FROM claim WHERE closed_at IS NULL OR closed_at >= '2026-10-01' GROUP BY 1`,
    `SELECT ${label} AS at, count(*) AS n FROM claim GROUP BY 1`,
  ]) expect([query, problem(query)]).toEqual([query, null])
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
test('a number of today with its own last day beside it, and without the day on which anything began, is still the one of today', () => {
  const says = ['"Open claims" goes by "Closed at" as it is today. The time here goes by "Closed at".']
  for (const where of ["closed_at >= '2025-12-31' OR closed_at IS NULL", "closed_at IS NULL OR closed_at >= '2026-10-01'", "during(closed_at, '2025-12-31') OR closed_at IS NULL"]) {
    expect([where, notes(`SELECT open_claims FROM claim WHERE ${where}`), notes(`SELECT open_claims FILTER (WHERE ${where}) AS n FROM claim`)]).toEqual([where, says, says])
  }
  // of today after all, and without the number nothing is as of today
  for (const query of ['SELECT open_claims FROM claim', "SELECT open_claims FROM claim WHERE closed_at IS NULL OR closed_at >= '2027-01-01'", "SELECT count(*) AS n FROM claim WHERE closed_at IS NULL OR closed_at >= '2026-10-01'"]) expect([query, notes(query)]).toEqual([query, []])
})
test('a mark beside everything that had begun by a day is the mark of today, and a state chosen among it is no question of that day', () => {
  const says = ['"Urgent" is as it is today here, and no day says since when.']
  for (const where of ["urgent AND written_at < '2026-01-01'", "written_at <= '2025-12-31' AND urgent = TRUE", "not urgent AND written_at < '2026-01-01' AND kind = 'late'"]) expect([where, notes(`SELECT count(*) AS n FROM claim WHERE ${where}`)]).toEqual([where, says])
  for (const query of [
    "SELECT count(*) AS n FROM claim WHERE urgent AND written_at >= '2025-01-01' AND written_at < '2026-01-01'", 'SELECT count(*) AS n FROM claim WHERE urgent', "SELECT count(*) AS n FROM claim WHERE urgent AND written_at < '2027-01-01'",
    "SELECT count(*) AS n FROM claim WHERE written_at < '2026-01-01' AND kind = 'late'", "SELECT count(*) AS n FROM deal WHERE stage = 'won' AND closes_on < '2026-01-01'",
  ]) expect([query, notes(query)]).toEqual([query, []])
})
