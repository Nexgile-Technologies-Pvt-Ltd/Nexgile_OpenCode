/** How often a database is asked up to when a table goes, and that nothing that goes wrong there reaches the answer. What it says on each system is in `reach-tests.ts`. */
import { describe, expect, test } from 'bun:test'
import { KnownReaches } from '@nexgile/agent-ontology/questions'
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { askableFor, askedOperation, type Asks } from '../../../gateway/asked.ts'
import { endingIn } from '../asked.ts'
import type { AskedOperation } from '../operation.ts'

const field = (more: Record<string, unknown>) => ({ agents_may: ['show', 'group'], ...more })
const objects = { orders: {
  id: 'orders', title: 'orders', key: ['id'], table: 'shop.orders', fields: { id: field({ type: 'integer' }), branch: field({ type: 'string' }), ordered_at: field({ type: 'string', format: 'date-time' }), paid_on: field({ type: 'string', format: 'date', agents_may: ['join'] }), born_on: field({ type: 'string', format: 'date', personal: true }), sent_at: field({ type: 'string', format: 'date-time', agents_may: ['group'] }) },
  questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'role:all', all: true }, { who: 'role:own', where: 'branch == ${person.email}' }] },
} }
const asks = { map: { objects, links: {}, numbers: {}, examples: {} }, ids: ['orders'], limit: 100, given: null, others: {}, entries: [] } as unknown as Asks
const operation = (query: string, { role = 'all', email = 'mia@acme.test' } = {}): AskedOperation => {
  const made = askedOperation(asks, askableFor(asks, new Set(), [role], '2027-01-20'), { true: query, shown: query }, { id: email, email, roles: [role] }, () => '2027-01-20')
  if (!made.ok) throw new Error(made.message)
  return made.operation as unknown as AskedOperation
}
const TODAY = "select count(*) as n from orders where ordered_at >= '2027-01-20'"

function world(newest: (isLater: boolean, until: string) => string[] | Error) {
  let now = new Date('2027-01-20T14:00:00Z')
  const asked: CheckedQuestion[] = []
  const known = new KnownReaches(() => now)
  return {
    asked, later: (minutes: number) => { now = new Date(now.getTime() + minutes * 60_000) },
    ask: (of: AskedOperation) => endingIn(of, known, (question) => {
      const found = newest(asked.push(question) > 0 && question.limit === 3, JSON.stringify(question.where).match(/\d{4}-\d\d-\d\d/g)![1]!)
      return found instanceof Error ? Promise.reject(found) : Promise.resolve(found.map((time) => [time]))
    }),
  }
}

describe('up to when a table goes', () => {
  test('a list that keeps a row for each time is not late when nobody has moved since', async () => {
    const day = field({ type: 'string', format: 'date' })
    const addresses = { ...objects.orders, id: 'addresses', title: 'addresses', table: 'shop.addresses', key: ['partner_no', 'valid_from'], fields: { partner_no: field({ type: 'string' }), branch: field({ type: 'string' }), valid_from: day, valid_until: day, entered_on: day } }
    const over = { ...(asks as object), map: { objects: { addresses }, links: {}, numbers: {}, examples: {} }, ids: ['addresses'] } as unknown as Asks
    const { asked, ask } = world(() => ['2026-07-01'])
    const now = (day: string) => {
      const query = `select branch, count(*) as n from addresses where ${day} <= today() and (valid_until is null or valid_until >= today()) group by branch`
      const made = askedOperation(over, askableFor(over, new Set(), ['all'], '2027-01-20'), { true: query, shown: query }, { id: 'mia@acme.test', email: 'mia@acme.test', roles: ['all'] }, () => '2027-01-20')
      if (!made.ok) throw new Error(made.message)
      return ask(made.operation as unknown as AskedOperation)
    }
    expect(await now('valid_from')).toEqual([])
    expect(asked).toEqual([])
    // the day on which somebody wrote it down says up to when the list goes, as everywhere
    expect(await now('entered_on')).toEqual([expect.stringContaining('The newest "entered_on" of the rows of "addresses" is 2026-07-01')])
  })
  test('a question without a day, and one of long ago, ask nothing more', async () => {
    const { asked, ask } = world(() => [])
    for (const query of ['select count(*) as n from orders', "select count(*) as n from orders where ordered_at < '2025-01-01'"]) expect(await ask(operation(query))).toEqual([])
    expect(asked).toEqual([])
  })
  test('a table that goes far enough is asked once, and again only when its newest row is too old for the question', async () => {
    const { asked, ask, later } = world(() => ['2027-01-20 13:58', '2027-01-20 13:50'])
    for (let at = 0; at < 5; at++) expect(await ask(operation(TODAY))).toEqual([])
    expect(asked).toHaveLength(1)
    // 17:30: this question may miss three and a half hours now. The month does not
    later(210)
    expect(await ask(operation("select count(*) as n from orders where ordered_at >= '2027-01-01'"))).toEqual([])
  })
  test('one that ends too early is asked for later days too, and once more a minute later, because it may have been filled', async () => {
    let times = ['2027-01-18 01:58', '2027-01-18 01:50']
    const { asked, ask, later } = world((isLater) => (isLater ? [] : times))
    expect(await ask(operation(TODAY))).toEqual([expect.stringContaining('is 2027-01-18 01:58, so there is none of 2027-01-20')])
    expect(await ask(operation(TODAY))).toHaveLength(1)
    expect(asked).toHaveLength(2)
    later(2)
    times = ['2027-01-20 14:01']
    expect(await ask(operation(TODAY))).toEqual([])
    expect(asked).toHaveLength(3)
  })
  test('what is known from later on, before the clock of the machine was set back, counts no more', async () => {
    let times = ['2027-01-20 13:58']
    const { asked, ask, later } = world((isLater) => (isLater ? [] : times))
    expect(await ask(operation(TODAY))).toEqual([])
    later(-120)
    times = ['2027-01-18 01:58']
    expect(await ask(operation(TODAY))).toEqual([expect.stringContaining('is 2027-01-18 01:58')])
    expect(asked).toHaveLength(3)
  })
  test('a run that writes a thousand rows on one day of each month is not late after two weeks, and is after two months', async () => {
    const run = (days: string[]) => world((isLater, until) => { const day = isLater ? undefined : days.find((one) => one <= until); return day === undefined ? [] : Array.from({ length: 100 }, () => `${day} 02:00`) })
    const month = operation("select count(*) as n from orders where ordered_at >= '2027-01-01'")
    const usual = run(['2027-01-05', '2026-12-05', '2026-11-05', '2026-10-05'])
    expect(await usual.ask(month)).toEqual([])
    // the run before says how often there is one
    expect(usual.asked).toHaveLength(2)
    expect(await usual.ask(month)).toEqual([])
    expect(usual.asked).toHaveLength(2)
    expect(await run(['2026-11-05', '2026-10-05', '2026-09-05']).ask(operation("select count(*) as n from orders where ordered_at >= '2026-11-01'"))).toEqual([expect.stringContaining('is 2026-11-05 02:00, so the 76 days after it are not in this answer')])
    // the first run of all: nobody knows when there is another one
    expect(await run(['2027-01-05']).ask(month)).toEqual([expect.stringContaining('is 2027-01-05 02:00, so the 15 days after it')])
  })
  test('two questions at the same moment ask it once', async () => {
    const { asked, ask } = world((isLater) => (isLater ? [] : ['2027-01-18 01:58']))
    expect((await Promise.all([ask(operation(TODAY)), ask(operation(TODAY))])).map(({ length }) => length)).toEqual([1, 1])
    expect(asked).toHaveLength(2)
  })
  test('a day for which somebody plans is none on which a table ends', async () => {
    const { asked, ask } = world((isLater) => (isLater ? ['2027-02-03 10:00', '2027-02-02 10:00', '2027-01-29 10:00'] : ['2027-01-18 01:58']))
    for (let at = 0; at < 3; at++) expect(await ask(operation(TODAY))).toEqual([])
    expect(asked).toHaveLength(2)
  })
  test('the newest day of what only joins, or says something about a person, is told to nobody, and where nobody may see single values there is no hour', async () => {
    const { asked, ask } = world((isLater) => (isLater ? [] : ['2027-01-18']))
    for (const name of ['paid_on', 'born_on']) expect(await ask(operation(`select count(*) as n from orders where ${name} >= '2027-01-20'`))).toEqual([])
    expect(asked).toEqual([])
    expect(await ask(operation("select count(*) as n from orders where sent_at >= '2027-01-20'"))).toEqual([expect.stringContaining('is 2027-01-18, so there is none of 2027-01-20')])
    expect(asked[0]!.keys).toEqual([{ kind: 'part', part: 'day', field: expect.stringMatching(/\.sent_at$/) }])
  })
  test('what the database does not say leaves the answer as it is, and it is not asked each time', async () => {
    const { asked, ask, later } = world(() => new Error('canceled'))
    for (let at = 0; at < 3; at++) expect(await ask(operation(TODAY))).toEqual([])
    expect(asked).toHaveLength(1)
    later(6)
    await ask(operation(TODAY))
    expect(asked).toHaveLength(2)
  })
  test('what one person sees says nothing about another one, and who sees everything shares it', async () => {
    const { asked, ask } = world(() => ['2027-01-20 13:58'])
    for (const email of ['mia@acme.test', 'lena@acme.test', 'mia@acme.test']) await ask(operation(TODAY, { role: 'own', email }))
    expect(asked).toHaveLength(2)
    for (const email of ['mia@acme.test', 'lena@acme.test']) await ask(operation(TODAY, { email }))
    expect(asked).toHaveLength(3)
    // the database has rules of its own for each person
    for (const email of ['mia@acme.test', 'lena@acme.test']) await ask({ ...operation(TODAY, { email }), person: 'row_rules' })
    expect(asked).toHaveLength(5)
  })
})
