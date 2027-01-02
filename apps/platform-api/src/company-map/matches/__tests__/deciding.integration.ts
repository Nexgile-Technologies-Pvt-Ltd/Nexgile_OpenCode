/** ONE-4 (#2444): a person looks at doubtful pairs over the routes of the map, and what they said holds: in the kept pairs, in later matches, and for whoever asks. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { BORDERS, type MatchRow, TEACHES_EVERY } from '@nexgile/data-across/match'
import { createJobQueue } from '@nexgile/db'
import { MapMatch, MapMatchAnswered, MapMatchAnswers, MapMatchLook, type MapMatchLooked, MapMatchPairs } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type JobContext, JobRegistry } from '../../../jobs/registry.ts'
import { registerMatchJobs } from '../jobs.ts'
import { MATCH_DUE_JOB, MATCH_JOB, pairsFor } from '../work.ts'
import { matchEntry, objectEntry, put } from './lists-world.ts'
import { type MatchWorld, matchWorld, said } from './match-world.ts'

const ENTRY = 'clients'
let w: MatchWorld
let admin: Person
/** What was there before the first answer, for each test to begin with. */
let begin = { same: 0, look: 0, none: 0 }
const registry = new JobRegistry()
const call = (who: Person, method: string, rest = '', body?: unknown) => w.call(who, method, `/matches/${ENTRY}${rest}`, body)
const match = async (who = admin) => MapMatch.parse(await w.ok(call(who, 'GET')))
const look = async (body: object = {}, who = admin) => MapMatchLook.parse(await w.ok(call(who, 'POST', '/look', body)))
const say = (pair: Pick<MapMatchLooked, 'from' | 'to'>, answer: string, more: object = {}, who = admin) => call(who, 'POST', '/answers', { from: pair.from, to: pair.to, answer, ...more })
const answer = async (...given: Parameters<typeof say>) => MapMatchAnswered.parse(await w.ok(say(...given)))
const back = async (id: string, who = admin) => MapMatchAnswered.parse(await w.ok(call(who, 'POST', `/answers/${id}/back`, {})))
const answers = async (who = admin) => MapMatchAnswers.parse(await w.ok(call(who, 'GET', '/answers')))
/** All kept pairs: `key key result`. */
async function pairs(result: 'same' | 'look'): Promise<Map<string, string>> {
  const all = new Map<string, string>()
  for (let after: number | null = 0; after !== null; ) {
    const page = MapMatchPairs.parse(await w.ok(call(admin, 'GET', `/pairs?result=${result}&after=${after}`)))
    for (const { from, to } of page.pairs) all.set(from[0]!, to[0]!)
    after = page.next
  }
  return all
}
const run = (kind: string, orgId: string | null, payload: Record<string, unknown>) => registry.get(kind)!.handler(payload as never, {
  jobId: Bun.randomUUIDv7(), kind, orgId, attempt: 1, maxAttempts: 3, log: w.x.w.deps.logger, signal: new AbortController().signal, db: w.x.w.t.db, queue: createJobQueue(w.x.w.t.db), now: () => new Date(w.x.w.clock.now),
} as JobContext)
const jobs = async () => (await w.x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${MATCH_JOB} and status = 'queued' returning org_id as "orgId", payload`) as Array<{ orgId: string; payload: Record<string, unknown> }>
async function work(): Promise<void> { for (const { orgId, payload } of await jobs()) await run(MATCH_JOB, orgId, payload) }
/** The match once more, now, with everything that is in the lists. */
async function again(): Promise<MapMatch> {
  w.x.w.clock.now += 60_000
  await w.ok(call(admin, 'POST', '/runs', {}))
  await work()
  const now = await match()
  expect(now.runs[0]!.state).toBe('done')
  return now
}
const leftRow = (key: string): MatchRow => w.lists.left.find(([one]) => one === key)!
const rightRow = (key: string): MatchRow => w.lists.right.find(([one]) => one === key)!
const isOne = ({ from, to }: Pick<MapMatchLooked, 'from' | 'to'>): boolean => w.lists.truth.get(from[0]!) === to[0]!
const events = async (action: string) => (await w.x.w.t.admin`select details, actor_id from audit_events where action = ${action} order by id`) as Array<{ details: Record<string, unknown>; actor_id: string }>

beforeAll(async () => {
  w = await matchWorld({ seed: 51, left: 1_200, right: 1_200, both: 800 })
  registerMatchJobs(registry, () => w.env)
  admin = w.x.P.admin
  await w.write('object', objectEntry('client', 'sales.clients', 'support'))
  await w.write('object', objectEntry('customer', 'sales.customers_of_crm', 'crm'))
  await w.write('match', matchEntry())
  for (const key of ['object/client', 'object/customer', `match/${ENTRY}`]) await w.approve(key)
}, 120_000)
afterAll(() => w?.close(), 60_000)
beforeEach(async () => {
  // every request of a test counts for the limits of a minute
  w.x.w.clock.now += 120_000
  await w.ok(call(admin, 'PUT', '/kept', { keep: false }))
  await w.ok(call(admin, 'PUT', '/kept', { keep: true }))
  await work()
  const { kept } = await match()
  begin = { same: kept!.numbers!.same, look: kept!.numbers!.look, none: kept!.numbers!.none }
}, 60_000)

describe('the next pairs', () => {
  test('come with the fields of both records as the sources have them now, those first that teach the most', async () => {
    expect(begin.look).toBeGreaterThan(20)
    const first = await look()
    expect(first).toMatchObject({ left: begin.look, later: 0, why: null })
    expect(first.pairs).toHaveLength(10)
    // every third one is a pair that the program is sure of
    expect(first.pairs.map(({ result }) => result)).toEqual(['look', 'look', 'same', 'look', 'look', 'same', 'look', 'look', 'same', 'look'])
    for (const { from, to, fields, gone, before } of first.pairs) {
      expect([gone, before]).toEqual([null, null])
      const name = fields.find(({ as }) => as === 'name')!
      expect([name.from, name.to].map((parts) => parts?.map(({ text }) => text).join('') ?? null)).toEqual([leftRow(from[0]!)[1]?.trim() ?? null, rightRow(to[0]!)[1]?.trim() ?? null])
      // of a phone only the end, and of a mail address no name
      for (const { as, from: a, to: b } of fields) if (as === 'phone') for (const parts of [a, b]) expect(parts === null || /^…\d{1,15}$/.test(parts[0]!.text)).toBe(true)
    }
    const next = await look({ has: first.pairs.map(({ from, to }) => ({ from, to })) })
    expect(next.pairs.filter((pair) => first.pairs.some(({ from }) => from[0] === pair.from[0]))).toEqual([])
    // a name that changed in its source a moment ago
    const [{ from }] = first.pairs as [MapMatchLooked]
    await put(w.support, 'clients', [[from[0]!, 'Brettschneider Kranbau GmbH', ...leftRow(from[0]!).slice(2)] as never])
    const now = (await look()).pairs.find((pair) => pair.from[0] === from[0])!
    expect(now.fields.find(({ as }) => as === 'name')!.from!.map(({ text }) => text).join('')).toBe('Brettschneider Kranbau GmbH')
    await put(w.support, 'clients', [leftRow(from[0]!)])
  }, 60_000)

  test('leave no key in the record of questions, and no value of a record anywhere', async () => {
    const { pairs: some } = await look()
    await answer(some[0]!, 'same')
    await answer(some[1]!, 'other')
    const asked = (await w.x.w.t.admin`select statement, title from data_questions where title like '%to look at' order by id desc limit 2`) as Array<{ statement: string; title: string }>
    expect(asked.map(({ title }) => title).sort()).toEqual(['Match: Client of Support, 10 records to look at', 'Match: Customer, 10 records to look at'])
    for (const { statement } of asked) { expect(statement).toContain('in (…)'); expect(statement).toContain('The keys of 10 records were asked with it') }
    // nothing of these records is in any row of the platform, and their keys are not either
    const values = some.flatMap(({ from, to }) => [leftRow(from[0]!), rightRow(to[0]!)]).flatMap((row) => row.slice(1).filter((value): value is string => value !== null && value.length >= 9))
    expect(values.length).toBeGreaterThan(40)
    const tables = (await w.x.w.t.admin`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
    const found: string[] = []
    const needles = [...values, ...some.map(({ to }) => to[0]!)]
    for (const { name } of tables) {
      const [row] = (await w.x.w.t.admin.unsafe(`select string_agg(needle.zz, ' ') as found from unnest($1::text[]) as needle(zz) where exists (select 1 from "${name}" as one_row where position(needle.zz in one_row::text) > 0)`, [needles] as never)) as Array<{ found: string | null }>
      if (row?.found) found.push(`${name}: ${row.found}`)
    }
    expect(found).toEqual([])
  }, 60_000)

  test('a record that is gone is said, and a source that is away shows nothing from memory', async () => {
    const [first] = (await look()).pairs as [MapMatchLooked]
    await w.support.admin.query(`delete from sales.clients where "No" = ${Number(first.from[0])}`)
    expect((await look()).pairs.find(({ from }) => from[0] === first.from[0])).toMatchObject({ gone: 'from', fields: [] })
    await w.crm.admin.query('alter table sales.customers_of_crm rename to away')
    try {
      const away = await look()
      expect(away).toMatchObject({ pairs: [], left: begin.look, why: { reason: 'not_asked', details: { list: 'Customer', source: 'CRM' } } })
      for (const row of w.lists.left.slice(0, 200)) if (row[1] && row[1].length > 8) expect(JSON.stringify(away)).not.toContain(row[1])
    } finally {
      await w.crm.admin.query('alter table sales.away rename to customers_of_crm')
      await put(w.support, 'clients', [leftRow(first.from[0]!)])
    }
    expect((await look()).pairs).toHaveLength(10)
  }, 60_000)
})

describe('an answer', () => {
  test('counts at once, once, and stands in the audit log without the keys', async () => {
    const [one, two] = (await look()).pairs as [MapMatchLooked, MapMatchLooked]
    const before = (await events('company_map.match_answered')).length
    const same = await answer(one, 'same')
    expect(same).toMatchObject({ taught: false, same: begin.same + 1, look: begin.look - 1, none: begin.none, answers: { said: 1, until: TEACHES_EVERY - 1 } })
    expect(await answer(one, 'same')).toMatchObject({ id: same.id, same: begin.same + 1, answers: { said: 1 } })
    const other = await answer(two, 'other')
    expect(other).toMatchObject({ same: begin.same + 1, look: begin.look - 2, none: begin.none + 1, answers: { said: 2 } })
    expect(await answer(two, 'other')).toMatchObject({ id: other.id, answers: { said: 2 } })
    expect([(await pairs('same')).get(one.from[0]!), (await pairs('look')).has(one.from[0]!), (await pairs('look')).has(two.from[0]!)]).toEqual([one.to[0], false, false])
    expect((await match()).kept!.numbers).toMatchObject({ same: begin.same + 1, look: begin.look - 2, none: begin.none + 1 })
    const written = (await events('company_map.match_answered')).slice(before)
    expect(written.map(({ details, actor_id }) => [details, actor_id])).toEqual([[{ answer: 'same', id: same.id }, admin.userId], [{ answer: 'other', id: other.id }, admin.userId]])
    expect((await answers()).answers).toMatchObject([
      { id: other.id, from: two.from, to: two.to, said: 'other', person: { id: admin.userId }, asksAgain: false }, { id: same.id, from: one.from, to: one.to, said: 'same' },
    ])
    // whoever asks a question over both lists has it already
    const found = await pairsFor(w.env, { orgId: w.x.A, userId: w.x.P.editor.userId, manages: false }, ENTRY, (await w.env.db.withOrg(w.x.A, (tx) => w.env.entries.find(tx, { orgId: w.x.A, userId: admin.userId, manages: true }, ENTRY, 'counts'), { name: 'test' }))!.match, new AbortController().signal)
    expect(found!.pairs.find(({ left }) => left === one.from[0])).toMatchObject({ right: one.to[0], result: 'same' })
    expect(found!.pairs.some(({ left }) => left === two.from[0])).toBe(false)
  }, 60_000)

  test('is taken back: the pair is there again, somebody is asked again, and twice is once', async () => {
    const [one, two, sure] = (await look()).pairs as [MapMatchLooked, MapMatchLooked, MapMatchLooked]
    const ids = [(await answer(one, 'same')).id!, (await answer(two, 'other')).id!, (await answer(sure, 'same')).id!]
    for (const id of ids) await back(id)
    // somebody takes back what they said of a pair that the program was sure of: then it is looked at, until the next match
    expect(await back(ids[0]!)).toMatchObject({ id: null, same: begin.same - 1, look: begin.look + 1, none: begin.none, answers: { said: 0 } })
    const shown = (await look()).pairs.map(({ from }) => from[0])
    expect([one, two].every(({ from }) => shown.includes(from[0]))).toBe(true)
    expect((await answers()).total).toBe(0)
    expect((await events('company_map.match_answer_back')).slice(-3).map(({ details }) => details.answer)).toEqual(['same', 'other', 'same'])
    expect((await again()).kept!.numbers).toMatchObject(begin)
  }, 60_000)

  test('"later" is no answer: the pair comes again when somebody wants to see those', async () => {
    const [one] = (await look()).pairs as [MapMatchLooked]
    expect(await answer(one, 'later')).toMatchObject({ id: null, look: begin.look, answers: { said: 0 } })
    const without = await look()
    expect([without.left, without.later, without.pairs.some(({ from }) => from[0] === one.from[0])]).toEqual([begin.look - 1, 1, false])
    const has = (await look({ later: true })).pairs
    expect(has.find(({ from }) => from[0] === one.from[0])).toMatchObject({ later: true })
    // it is put off also after the next match, and an answer ends that
    await again()
    expect((await look()).later).toBe(1)
    await answer(one, 'same')
    expect((await look()).later).toBe(0)
  }, 60_000)

  test('of two people at the same moment: one counts, and the other one hears who said what', async () => {
    const { owner } = w.x.P
    const [one, two] = (await look()).pairs as [MapMatchLooked, MapMatchLooked]
    const both = await Promise.all([say(one, 'same'), say(one, 'other', {}, owner)])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    const [won, lost] = both[0]!.status === 200 ? [both[0]!, both[1]!] : [both[1]!, both[0]!]
    const id = (won.body as unknown as MapMatchAnswered).id!
    expect(lost.body.error.details).toMatchObject({ reason: 'answered', id, by: expect.any(String), at: expect.any(String) })
    expect((await answers()).total).toBe(1)
    // who has seen that answer may say something else
    const first = (await answers()).answers[0]!.said
    const next = await answer(one, first === 'same' ? 'other' : 'same', { instead: id }, owner)
    expect((await answers()).answers).toMatchObject([{ id: next.id, said: first === 'same' ? 'other' : 'same', person: { id: owner.userId } }])
    // the same answer by both is one answer
    const alike = await Promise.all([say(two, 'same'), say(two, 'same', {}, owner)])
    expect([alike.map(({ status }) => status), (await answers()).total]).toEqual([[200, 200], 2])
  }, 60_000)
})

describe('a later match', () => {
  test('never overrules a person, also not when it reads everything again', async () => {
    const { pairs: some } = await look()
    const sure = some.find(({ result }) => result === 'same')!
    const doubtful = some.filter(({ result }) => result === 'look').slice(0, 3)
    await answer(sure, 'other')
    for (const pair of doubtful) await answer(pair, 'same')
    const numbers = (await match()).kept!.numbers!
    const now = await again()
    expect(now.kept!.numbers!.same).toBe(numbers.same)
    const [same, toLook] = [await pairs('same'), await pairs('look')]
    for (const { from, to } of doubtful) expect(same.get(from[0]!)).toBe(to[0]!)
    expect([same.get(sure.from[0]!), toLook.get(sure.from[0]!)]).not.toContain(sure.to[0]!)
    expect((await answers()).answers.every(({ asksAgain }) => !asksAgain)).toBe(true)
  }, 60_000)

  test('asks again when the records speak against an answer now, and the answer holds until then', async () => {
    const [one] = (await look()).pairs as [MapMatchLooked]
    await answer(one, 'same')
    await put(w.support, 'clients', [[one.from[0]!, 'Quarzwerk Oberlausitz AG', 'Am Steinbruch 7', '02977', 'Hoyerswerda', 'DE', '03571 448822', 'post@quarzwerk.test', null, null] as never], '2026-12-02 08:00:00+00')
    try {
      await again()
      expect((await pairs('same')).get(one.from[0]!)).toBe(one.to[0]!)
      const first = (await look()).pairs[0]!
      expect(first).toMatchObject({ from: one.from, to: one.to, before: { said: 'same', person: { id: admin.userId }, asksAgain: true } })
      expect(first.fields.find(({ as }) => as === 'name')).toMatchObject({ is: 'other' })
      // without a word about the answer that stands there it is not replaced
      expect((await say(one, 'other')).body.error.details.reason).toBe('answered')
      // "yes, still the same" ends the question
      const still = await answer(one, 'same', { instead: first.before!.id })
      expect((await look()).pairs.some(({ before }) => before !== null)).toBe(false)
      await again()
      expect((await answers()).answers).toMatchObject([{ id: still.id, asksAgain: false }])
    } finally {
      await put(w.support, 'clients', [leftRow(one.from[0]!)])
    }
  }, 90_000)

  test('takes in what somebody said while it was on its way', async () => {
    const { pairs: some } = await look()
    const [one, two, three] = some.filter(({ result }) => result === 'look') as [MapMatchLooked, MapMatchLooked, MapMatchLooked]
    const early = await answer(three, 'same')
    w.x.w.clock.now += 60_000
    await w.ok(call(admin, 'POST', '/runs', {}))
    const [job] = await jobs()
    const own = w.env.matching
    // the lists are read and compared, and at that moment somebody answers two pairs and takes back a third one
    const { ownProcess } = await import('@nexgile/agent-runtime/own-process')
    const { MATCH_PROCESS } = await import('@nexgile/data-across/match')
    const real = ownProcess(MATCH_PROCESS)
    w.env.matching = { own: { run: async (bytes, options) => {
      const came = await real.run(bytes, options)
      await answer(one, 'same'); await answer(two, 'other'); await back(early.id!)
      return came
    } } }
    try {
      await run(MATCH_JOB, job!.orgId, job!.payload)
    } finally {
      w.env.matching = own
    }
    const [same, toLook] = [await pairs('same'), await pairs('look')]
    expect([same.get(one.from[0]!), toLook.has(two.from[0]!), same.has(two.from[0]!), toLook.get(three.from[0]!)]).toEqual([one.to[0], false, false, three.to[0]])
    expect((await match()).kept!.numbers).toMatchObject({ same: begin.same + 1, look: begin.look - 2, none: begin.none + 1 })
    // the one that is two things now may have another partner, which this match did not look for: the next night reads everything, and the one after it only what is new
    const readAll = async () => ((await w.x.w.t.admin`select full_at as at from company_match_keeps`)[0] as { at: Date | null }).at
    expect(await readAll()).toBeNull()
    await again()
    expect(await readAll()).toBeInstanceOf(Date)
  }, 60_000)

  test('somebody who sees only some rows gets their own pairs, and what people said holds in them', async () => {
    const { pairs: some } = await look()
    const sure = some.find(({ result }) => result === 'same')!
    await answer(sure, 'other')
    const reader = { orgId: w.x.A, userId: w.x.P.editor.userId, manages: false }
    const entry = await w.env.db.withOrg(w.x.A, (tx) => w.env.entries.find(tx, reader, ENTRY, 'counts'), { name: 'test' })
    await w.bindRows(['DE', 'D', 'Germany', 'Deutschland', 'FR', 'GB', 'PL', 'US', 'France', 'Poland', 'USA'])
    try {
      const theirs = await pairsFor(w.env, reader, ENTRY, entry!.match, new AbortController().signal)
      expect([theirs!.at, theirs!.pairs.length > 100, theirs!.pairs.some(({ left, right }) => left === sure.from[0] && right === sure.to[0])]).toEqual([null, true, false])
      // and they hear of no doubtful pair: it can name a record that they may not see
      expect((await call(w.x.P.editor, 'GET', '/answers')).status).toBe(409)
    } finally {
      await w.bindRows(null)
    }
  }, 60_000)
})

describe('what the answers teach', () => {
  test(`after ${TEACHES_EVERY} of them the border is worked out again, the kept pairs are sorted anew at once, and the next match finds the same`, async () => {
    let last: MapMatchAnswered | null = null
    const seen = new Set<string>()
    for (let count = 0; count < TEACHES_EVERY; ) {
      const { pairs: some } = await look()
      for (const pair of some.slice(0, TEACHES_EVERY - count)) { expect(seen.has(pair.from[0]!)).toBe(false); seen.add(pair.from[0]!); last = await answer(pair, isOne(pair) ? 'same' : 'other'); count++ }
      w.x.w.clock.now += 10_000
    }
    expect(last).toMatchObject({ taught: true, answers: { said: TEACHES_EVERY, until: TEACHES_EVERY, taughtAt: expect.any(String) } })
    const now = await match()
    expect(now.borders!.sure).not.toBe(BORDERS.sure)
    expect(now.borders!.look).toBe(BORDERS.look)
    expect(now.kept!.numbers).toMatchObject({ same: last!.same, look: last!.look, none: last!.none })
    expect(last!.same + last!.look + last!.none).toBe(1_200)
    expect([(await pairs('same')).size, (await pairs('look')).size]).toEqual([last!.same, last!.look])
    expect((await events('company_map.match_answered')).at(-1)!.details.taught).toBe(now.borders!.sure)
    // measured on what people said, by today's border
    expect(now.answers!.sure).toBeGreaterThan(3)
    expect(now.answers!.sureRight).toBe(now.answers!.sure)
    const sure = await pairs('same')
    const next = await again()
    const [then, later] = [[...sure.keys()], await pairs('same')]
    expect(then.filter((key) => later.get(key) !== sure.get(key)).length).toBeLessThanOrEqual(3)
    expect(Math.abs(next.kept!.numbers!.same - last!.same)).toBeLessThanOrEqual(5)
    expect(next.borders).toEqual(now.borders)
  }, 90_000)

  test('a lesson takes no pair away from somebody who has it before them, or has decided it a moment before', async () => {
    const keysOf = (lefts: Map<string, string>, left: string) => ({ from: [left], to: [lefts.get(left)!] })
    /** The same wrong answers each time: of this kind of pairs no one is the same, so the program sorts others of the kind out. */
    const teach = async (waits: ReturnType<typeof keysOf>[]): Promise<Map<string, string>> => {
      const open = await pairs('look')
      const wrong = [...open.keys()].slice(0, TEACHES_EVERY)
      for (const [no, left] of wrong.entries()) {
        const { taught } = await answer(keysOf(open, left), 'other', no === TEACHES_EVERY - 1 ? { waits } : {})
        expect(taught).toBe(no === TEACHES_EVERY - 1)
      }
      for (const left of wrong) open.delete(left)
      const now = [await pairs('look'), await pairs('same')]
      for (const of of now) for (const left of of.keys()) open.delete(left)
      return open
    }
    const gone = await teach([])
    expect(gone.size).toBeGreaterThan(3)
    const [first] = gone.keys()
    const refused = await say(keysOf(gone, first!), 'same')
    expect([refused.status, (refused.body as { error: { details: { reason: string } } }).error.details.reason]).toEqual([409, 'gone'])

    // the same once more from the beginning, and three of them stand on the page of this person
    await w.ok(call(admin, 'PUT', '/kept', { keep: false }))
    await w.ok(call(admin, 'PUT', '/kept', { keep: true }))
    await work()
    w.x.w.clock.now += 120_000
    const three = [...gone.keys()].slice(0, 3)
    const now = await teach([...three.map((left) => keysOf(gone, left)), { from: ['nobody'], to: ['nothing'] }])
    expect([...now.keys()].sort()).toEqual([...gone.keys()].filter((left) => !three.includes(left)).sort())
    const { same, look: left, none } = (await match()).kept!.numbers!
    expect(same + left + none).toBe(1_200)
    expect([(await pairs('same')).size, (await pairs('look')).size]).toEqual([same, left])
    const [one, two, later] = three.map((key) => keysOf(gone, key))
    expect((await answer(one!, 'same')).same).toBe(same + 1)
    expect((await answer(two!, 'other')).none).toBe(none + 1)
    expect(await answer(later!, 'later')).toMatchObject({ id: null, look: left - 2 })
    expect((await answers()).answers.filter(({ from }) => three.includes(from[0]!)).map(({ said }) => said).sort()).toEqual(['other', 'same'])
    // more than a page can have before it is no answer
    expect((await say(one!, 'same', { waits: Array.from({ length: 61 }, () => one) })).status).toBe(400)
  }, 90_000)

  test('a border that somebody wrote into the match and another one approved stays', async () => {
    await w.x.w.t.admin`update company_match_keeps set lessons = ${{ sure: 0.8, says: { all: 3 } }}::jsonb, taught_at = now()`
    expect((await match()).borders).toEqual({ sure: 0.8, look: 0.6 })
    const change = async (more: object) => {
      const { revision } = (await w.ok(w.call(admin, 'GET', `/entries/match/${ENTRY}`))) as { revision: number }
      await w.ok(w.call(w.x.P.editor, 'PUT', `/entries/match/${ENTRY}`, { revision, content: said(matchEntry(more)) }))
      await w.approve(`match/${ENTRY}`)
    }
    await change({ sure: '0.95' })
    try {
      expect((await match()).borders).toEqual({ sure: 0.95, look: 0.6 })
      // what was learned about the pairs themselves counts all the same
      expect((await again()).kept!.numbers!.same).not.toBe(begin.same)
    } finally {
      await change({})
    }
  }, 60_000)
})

describe('rights', () => {
  test('whoever may not approve decides nothing, another organisation finds nothing, and a wrong body is refused with the name of its field', async () => {
    const { editor, viewer } = w.x.P
    const [one] = (await look()).pairs as [MapMatchLooked]
    const { id } = await answer(one, 'same')
    const given = { from: one.from, to: one.to, answer: 'other', instead: id }
    for (const who of [editor, viewer]) {
      for (const [rest, body] of [['/look', {}], ['/answers', given], [`/answers/${id}/back`, {}]] as const) expect([rest, (await call(who, 'POST', rest, body)).status]).toEqual([rest, 403])
    }
    for (const [method, rest, body] of [['POST', '/look', {}], ['POST', '/answers', given], ['GET', '/answers', undefined], ['POST', `/answers/${id}/back`, {}]] as const) expect([rest, (await call(w.x.outsider, method, rest, body)).status]).toEqual([rest, 404])
    for (const [body, field] of [
      [{}, 'from'], [{ ...given, answer: 'perhaps' }, 'answer'], [{ ...given, from: [] }, 'from'], [{ ...given, from: '1' }, 'from'], [{ ...given, more: 1 }, 'more'], [{ ...given, from: ['x'.repeat(1_001)] }, 'from'], [{ ...given, instead: 'x' }, 'instead'],
    ] as const) {
      const { status, text } = await call(admin, 'POST', '/answers', body)
      expect([status, text]).toEqual([400, expect.stringContaining(field)])
    }
    expect((await call(admin, 'POST', '/look', { has: Array.from({ length: 61 }, () => ({ from: ['1'], to: ['1'] })) })).status).toBe(400)
    // a pair that is not there, and a key of another form
    for (const [from, to] of [[['1'], ['nothing']], [['1', '2'], ['3']]]) expect((await say({ from: from!, to: to! }, 'same')).body.error.details.reason).toBe('gone')
    // the editor sees what was said, as they see the pairs, and the viewer may not ask a source at all
    expect([(await answers(editor)).total, (await call(viewer, 'GET', '/answers')).status]).toEqual([1, 404])
    expect((await answers()).answers).toMatchObject([{ id, said: 'same' }])
  }, 60_000)

  test('somebody who gets only some rows by now, or may not approve any more: from the next press on no pair, no number and no answer', async () => {
    const [one, two] = (await look()).pairs as [MapMatchLooked, MapMatchLooked]
    const { id } = await answer(two, 'same')
    const press = () => Promise.all([call(admin, 'POST', '/look', {}), say(one, 'same'), call(admin, 'POST', `/answers/${id}/back`, {}), call(admin, 'GET', '/answers')])
    await w.bindRows(['DE'])
    try {
      for (const { status, text } of await press()) { expect(status).toBe(409); expect(text).not.toContain(one.to[0]!); expect(text).not.toContain(two.to[0]!) }
      expect(await match()).toMatchObject({ why: { reason: 'some_rows' }, runs: [], kept: null, answers: null, may: { decide: false } })
    } finally {
      await w.bindRows(null)
    }
    await w.x.w.t.admin`update memberships set role = 'editor' where org_id = ${w.x.A} and user_id = ${admin.userId}`
    try {
      expect((await press()).map(({ status }) => status)).toEqual([403, 403, 403, 200])
    } finally {
      await w.x.w.t.admin`update memberships set role = 'admin' where org_id = ${w.x.A} and user_id = ${admin.userId}`
    }
    expect((await answers()).answers).toMatchObject([{ id }])
  }, 60_000)
})

describe('what is kept of an answer', () => {
  const count = async () => (await w.x.w.t.admin`select count(*)::int as n, count(person_id)::int as named from company_match_answers`)[0] as { n: number; named: number }
  test('goes when somebody has the pairs forgotten, and stays while they only wait', async () => {
    const [one, two] = (await look()).pairs as [MapMatchLooked, MapMatchLooked]
    await answer(one, 'same')
    await answer(two, 'other')
    // the one with whose rights the night runs is gone for a while: no pair is kept, what people said is
    await w.x.w.t.admin`update company_match_keeps set paused = 'no_right', next_at = null, before = null, numbers = null, matched_at = null, full_at = null`
    await w.x.w.t.admin`delete from company_match_pairs`
    expect(await match()).toMatchObject({ kept: { paused: 'no_right', numbers: null }, answers: { said: 2 }, may: { decide: false } })
    expect((await call(admin, 'POST', '/look', {})).body.error.details.reason).toBe('not_kept')
    await w.ok(call(admin, 'PUT', '/kept', { keep: true }))
    await work()
    expect([(await pairs('same')).get(one.from[0]!), (await pairs('look')).has(two.from[0]!)]).toEqual([one.to[0], false])
    const forgotten = (await events('company_map.match_forgotten')).length
    await w.ok(call(admin, 'PUT', '/kept', { keep: false }))
    expect([await count(), (await match()).answers]).toEqual([{ n: 0, named: 0 }, null])
    expect((await events('company_map.match_forgotten')).slice(forgotten).map(({ details }) => details.answers)).toEqual([2])
  }, 60_000)

  test('a copy of a row under another match does not open', async () => {
    await answer((await look()).pairs[0]!, 'same')
    await w.x.w.t.admin`update company_match_answers set id = ${Bun.randomUUIDv7()}`
    expect((await call(admin, 'GET', '/answers')).status).toBeGreaterThanOrEqual(500)
  }, 60_000)
})
