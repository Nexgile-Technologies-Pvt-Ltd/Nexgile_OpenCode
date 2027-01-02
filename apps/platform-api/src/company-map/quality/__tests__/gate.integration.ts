/** PRV-2 (#2477) on a real PostgreSQL: a new version of the company map, and a new model, are measured before they count (gate.ts), with a model that does what each test says. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type MapKnownNew, type MapQuality, RIGHT_IDS } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import type { GotByModel } from '../../../../test/helpers/scripted-chat.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { askTheMap } from '../../ask/answer.ts'
import { lookAtGates, RESTS_MS, WAITS_MS } from '../gate.ts'
import { type Call, MODEL } from '../../ask/__tests__/ask-world.ts'
import { count, type QualityWorld, qualityWorld } from './quality-world.ts'

let q: QualityWorld
let P: QualityWorld['P']
/** What each question was asked with, one after the other. */
let asked: Array<{ question: string; model: string | null | undefined; at: string | undefined }> = []
beforeAll(async () => {
  q = await qualityWorld()
  P = q.P
  await q.map.add('object/customer', { title: 'Customer' })
}, 120_000)
afterAll(async () => { await q?.close() }, 60_000)
beforeEach(async () => {
  await q.clean()
  asked = []
  await useModel(MODEL)
  await q.w.w.t.admin`delete from notifications where type = 'company_map.worse'`
  heard = (await allAudits()).length
})

const CUSTOMERS = 'How many customers do we have?'
const ORDERS = 'How many orders are there?'
const SALARIES = 'How much do we pay our people?'
const right = count()
const wrong = count({ sql: 'select count(*) as n from sales.orders', check_sql: 'select sum(1) as n from sales.orders' })
const known: MapKnownNew = { kind: 'number', is: '200', also: [] }
const ask: typeof askTheMap = (deps, env, one) => { asked.push({ question: one.question ?? '', model: one.modelId, at: typeof one.mapAt === 'string' ? one.mapAt : undefined }); return askTheMap(deps, env, one) }
const work = () => q.work({ ask })
/** What the model does the first time, the second time and so on that this question is asked. The last one goes on. */
const inTurn = (...steps: Call[][]) => { let n = 0; return (got: { talk: string[] }) => ({ calls: got.talk.some((one) => one.startsWith('tool: ')) ? steps[Math.max(0, n - 1)]! : steps[Math.min(n++, steps.length - 1)]! }) }
const gate = async (who: Person = P.admin): Promise<MapQuality['gate']> => (await q.quality(who)).gate
const row = async () => (await q.table('company_map_gates')).find(({ org_id }) => org_id === q.A)
const measures = async () => (await q.table('company_map_measures')).filter(({ org_id }) => org_id === q.A).sort((a, b) => a.created_at - b.created_at)
const rest = (ms = RESTS_MS + 1_000) => { q.w.w.clock.now += ms }
const PRO = 'deepseek-v4-pro'
/** Somebody who looks after the organisation makes this its usual model. */
const useModel = async (model: string, models = [MODEL, PRO]) => { await q.w.w.t.admin`update org_ai_connections set models = ${JSON.stringify(models)}::text::jsonb, default_model = ${model} where org_id = ${q.A}` }
let n = 0
/** A version of the map that says something new. */
const aNumber = (over: object = {}) => ({ title: `Number ${n}`, object: 'customer', formula: 'count()', unit: undefined, ...over })
const approve = (who?: Person) => q.map.add(`number/w${++n}`, aNumber(), { who })
/** One question that is right with what counts now. */
async function rightSoFar(question = CUSTOMERS) {
  const one = await q.add(question, known)
  q.answers({ [question]: [right] })
  await q.order(P.admin)
  expect(await work()).toEqual(['done'])
  asked = []
  return one
}
const letCount = (body: unknown, who: Person = P.admin) => q.send(who, 'POST', '/let-count', body)
const told = async () => ((await q.w.w.t.admin`select user_id as who, payload from notifications where type = 'company_map.worse' order by created_at, id`) as unknown as Array<{ who: string; payload: unknown }>).map(({ who, payload }) => ({ who, payload }))
let heard = 0
const audits = async () => (await allAudits()).slice(heard)
const allAudits = async () => ((await q.w.w.t.admin`select action, actor_type as actor, details from audit_events where action in ('company_map.version_waits', 'company_map.version_let_count') order by occurred_at, id`) as unknown as Array<Record<string, unknown>>).map((one) => ({ ...one }))

describe('a new version of the map', () => {
  test('counts at once while no question with a known answer was right', async () => {
    const before = await approve()
    expect(await q.map.counts()).toMatchObject({ version: before })
    expect(await row()).toBeUndefined()
    await q.add(CUSTOMERS, known)
    const at = await approve()
    expect(await q.map.counts()).toMatchObject({ version: at })
    // it is measured all the same, so that the next one can be held against it
    expect(await gate()).toBeNull()
    q.answers({ [CUSTOMERS]: [right] })
    rest()
    expect(await q.clock()).toMatchObject({ begun: 1 })
    expect(await work()).toEqual(['done'])
    expect(await q.quality()).toMatchObject({ gate: null, notMeasured: null, last: { why: 'version', state: 'done', person: { id: P.admin.userId } }, counts: { answers: { right: 1, of: 1 } } })
  })

  test('waits until nobody approved anything for a minute, is measured, and counts when nothing came out worse', async () => {
    await rightSoFar()
    const before = (await q.map.newest())!
    const first = await approve()
    expect(await gate()).toEqual({ state: 'waits', version: { at: first, number: expect.any(Number) }, model: null, counts: { version: { at: before, number: expect.any(Number) }, model: MODEL }, since: first, worse: 0, hidesWorse: false, mayLetCount: true })
    expect(await q.map.counts()).toMatchObject({ version: before })
    rest(40_000)
    const second = await approve()
    rest(40_000)
    expect(await q.clock()).toMatchObject({ begun: 0 })
    expect((await q.map.counts()).titles).not.toContain(`Number ${n}`)
    rest(21_000)
    await whileShut(q.w.w.t.admin, q.A, async () => expect(await q.clock()).toMatchObject({ begun: 0 }))
    expect(await q.clock()).toMatchObject({ begun: 1 })
    expect(await q.clock()).toMatchObject({ begun: 0 })
    expect(await gate()).toMatchObject({ state: 'waits', version: { at: second }, since: first })
    expect((await q.quality()).running).toMatchObject({ why: 'version', version: { at: second }, person: { id: P.admin.userId } })
    expect(await work()).toEqual(['done'])
    expect(asked).toEqual([{ question: CUSTOMERS, model: MODEL, at: second }])
    expect(await gate()).toBeNull()
    const now = await q.map.counts()
    expect([now.version, now.titles.includes(`Number ${n - 1}`), now.titles.includes(`Number ${n}`)]).toEqual([second, true, true])
    expect([await told(), await audits()]).toEqual([[], []])
  })

  test('is measured after ten minutes at most while somebody goes on approving', async () => {
    await rightSoFar()
    await approve()
    for (let minute = 0; minute < WAITS_MS / 50_000; minute++) { expect(await q.clock()).toMatchObject({ begun: 0 }); rest(50_000); await approve() }
    expect(await q.clock()).toMatchObject({ begun: 1 })
  })

  test('that answers worse does not count until somebody who may approve says yes, and they are told once', async () => {
    await rightSoFar()
    await q.add(SALARIES, { kind: 'none' }, { sources: [] })
    const before = (await q.map.newest())!
    const at = await approve()
    // wrong, wrong once more, and right with what counted before
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    rest()
    await q.clock()
    expect(await work()).toEqual(['done'])
    expect(asked.filter(({ question }) => question === CUSTOMERS).map((one) => one.at)).toEqual([at, at, before])
    expect(asked.filter(({ question }) => question === SALARIES)).toHaveLength(1)
    expect(await gate()).toMatchObject({ state: 'worse', version: { at }, counts: { version: { at: before } }, worse: 1, hidesWorse: false, mayLetCount: true })
    expect(await gate(P.editor)).toMatchObject({ state: 'worse', worse: 1, mayLetCount: false })
    expect((await q.questions(P.admin, 'only=worse')).items).toEqual([expect.objectContaining({ question: CUSTOMERS, last: expect.objectContaining({ verdict: 'wrong', isWorse: true }) })])
    expect(await q.map.counts()).toMatchObject({ version: before })
    // whoever may approve hears of it, in the app and by email, without the question
    const owners = (await told()).map(({ who }) => who).sort()
    expect(owners).toContain(P.admin.userId)
    expect(owners).not.toContain(P.editor.userId)
    expect(new Set(owners).size).toBe(owners.length)
    expect((await told())[0]!.payload).toEqual({ what: 'version', worse: 1 })
    expect(await audits()).toEqual([{ action: 'company_map.version_waits', actor: 'system', details: { version: expect.any(Number), model: MODEL, worse: 1 } }])
    // and nothing goes on by itself
    for (const ms of [61_000, 3_600_000]) { rest(ms); expect(await q.clock()).toMatchObject({ begun: 0 }) }
    expect(await gate()).toMatchObject({ state: 'worse' })

    // not by somebody who may not, not by another organisation, and not for something else than what stood there
    const body = { version: at, model: null }
    expect((await letCount(body, P.editor)).status).toBe(403)
    expect((await letCount(body, P.viewer)).status).toBe(403)
    expect((await letCount(body, q.x.outsider)).status).toBe(404)
    for (const other of [{ version: before, model: null }, { version: null, model: null }, { version: at, model: 'another' }]) expect(await letCount(other)).toMatchObject({ status: 409, body: { error: { details: { reason: 'changed' } } } })
    for (const not of [{}, { version: at }, { version: 1, model: null }, { version: at, model: null, more: 1 }]) expect((await letCount(not)).status).toBe(400)
    expect(await q.map.counts()).toMatchObject({ version: before })
    const both = await Promise.all([letCount(body), letCount(body)])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect(both[0]!.body.gate).toBeNull()
    expect(await q.map.counts()).toMatchObject({ version: at })
    expect((await audits()).slice(1)).toEqual([{ action: 'company_map.version_let_count', actor: 'user', details: { version: expect.any(Number), model: null, worse: 1 } }])
    // what is wrong now was wrong before the next one: it holds nothing up
    await approve()
    q.answers({ [CUSTOMERS]: [wrong] })
    rest()
    await q.clock()
    expect(await work()).toEqual(['done'])
    expect(await gate()).toBeNull()
  })

  test('is measured with its own words, and the third look takes the words that counted before', async () => {
    const at = n + 1
    await approve()
    await q.map.alter(`number/w${at}`, { title: 'Customers', description: 'Everybody who is in the list of customers.' })
    await rightSoFar()
    // the model goes by what it is told of the number
    const heard: string[] = []
    const goes = (got: GotByModel) => {
      const all = `${got.instructions}\n${got.talk.join('\n')}`
      heard.push(all.includes('Whoever has ordered') ? 'new' : all.includes('in the list of customers') ? 'old' : 'none')
      return { calls: [heard.at(-1) === 'old' ? right : wrong] }
    }
    q.answers({ [CUSTOMERS]: goes })
    await q.map.alter(`number/w${at}`, { description: 'Whoever has ordered something.' })
    // who asks now gets what counts
    await q.ask(CUSTOMERS)
    expect(new Set(heard.splice(0))).toEqual(new Set(['old']))
    rest()
    await q.clock()
    expect(await work()).toEqual(['done'])
    expect(heard.filter((one, place) => one !== heard[place - 1])).toEqual(['new', 'old'])
    expect(await gate()).toMatchObject({ state: 'worse', worse: 1 })
    heard.length = 0
    await q.ask(`${CUSTOMERS} `)
    await q.ask('How many customers are there?')
    expect(heard).not.toContain('new')
    // and with a yes the new words are what everybody gets
    expect((await letCount({ version: (await gate())!.version!.at, model: null })).status).toBe(200)
    heard.length = 0
    await q.ask(CUSTOMERS)
    expect(new Set(heard)).toEqual(new Set(['new']))
  })

  test('is not worse when a question is right the second time, or was wrong with the old one as well', async () => {
    await rightSoFar()
    await approve()
    q.answers({ [CUSTOMERS]: inTurn([wrong], [right]) })
    rest()
    await q.clock()
    expect(await work()).toEqual(['done'])
    expect([asked.length, await gate()]).toEqual([2, null])
    expect((await q.quality()).counts.answers).toEqual({ right: 1, of: 1 })

    const at = await approve()
    q.answers({ [CUSTOMERS]: [wrong] })
    asked = []
    rest()
    await q.clock()
    expect(await work()).toEqual(['done'])
    expect([asked.length, await gate()]).toEqual([3, null])
    // and it stands there as what it is
    expect((await q.questions(P.admin, 'only=wrong')).items).toHaveLength(1)
    expect((await q.questions(P.admin, 'only=worse')).items).toEqual([])
    expect(await q.map.counts()).toMatchObject({ version: at })
    expect(await told()).toEqual([])
  })

  test('that only stops an entry, or takes one out, holds from that moment on, also while something else waits', async () => {
    const [stays, outdated, away] = [n + 1, n + 2, n + 3]
    for (const _ of [1, 2, 3]) await approve()
    await rightSoFar()
    const stopped = await q.map.stop(`number/w${outdated}`)
    expect(await q.map.counts()).toMatchObject({ version: stopped })
    expect((await q.map.counts()).titles).not.toContain(`Number ${outdated}`)
    expect(await gate()).toBeNull()
    await approve()
    await q.map.takeOut(`number/w${away}`)
    const now = await q.map.counts()
    expect(now.version).toBe(stopped)
    expect([stays, outdated, away, n].map((one) => now.titles.includes(`Number ${one}`))).toEqual([true, false, false, false])
  })

  test('a newer one in the middle of a measurement waits for its own, and is held against what was measured', async () => {
    await rightSoFar()
    const first = await approve()
    rest()
    await q.clock()
    const second = await approve()
    q.answers({ [CUSTOMERS]: [right] })
    expect(await work()).toEqual(['done'])
    expect(await q.map.counts()).toMatchObject({ version: first })
    expect(await gate()).toMatchObject({ state: 'waits', version: { at: second }, counts: { version: { at: first } } })
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    asked = []
    rest()
    await q.clock()
    expect((await work()).at(-1)).toBe('done')
    expect(asked.map((one) => one.at)).toEqual([second, second, first])
    expect(await gate()).toMatchObject({ state: 'worse', version: { at: second }, counts: { version: { at: first } } })
    // the next one is measured in its turn, and when it is good, all of it counts
    const third = await approve()
    expect(await gate()).toMatchObject({ state: 'waits', version: { at: third }, counts: { version: { at: first } }, worse: 0 })
    q.answers({ [CUSTOMERS]: [right] })
    rest()
    await q.clock()
    expect(await work()).toEqual(['done'])
    expect(await q.map.counts()).toMatchObject({ version: third })
  })

  test('a newer one while the one before came out worse in the middle waits without a word to anybody', async () => {
    await rightSoFar()
    const before = (await q.map.newest())!
    await approve()
    rest()
    await q.clock()
    const second = await approve()
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    expect((await work()).at(-1)).toBe('done')
    expect(await gate()).toMatchObject({ state: 'waits', version: { at: second }, counts: { version: { at: before } } })
    expect(await told()).toEqual([])
  })
})

describe('what nobody can measure counts, and the page says why', () => {
  const counts = async (at: string, why: string) => {
    expect(await q.map.counts()).toMatchObject({ version: at })
    expect(await q.quality(P.admin)).toMatchObject({ gate: null, notMeasured: { why, at: expect.any(String) } })
  }
  test('whoever approved may not ask the sources', async () => {
    await rightSoFar()
    const at = await approve()
    await q.w.w.t.admin`update company_map_gates set person_id = ${P.viewer.userId}`
    rest()
    expect(await q.clock()).toMatchObject({ begun: 0 })
    await counts(at, 'right')
    // and the next one that is measured says nothing of it any more
    await approve()
    q.answers({ [CUSTOMERS]: [right] })
    rest()
    await q.clock()
    await work()
    expect((await q.quality()).notMeasured).toBeNull()
  })
  test('a gate of an organisation without the map does not stand before the others, however long nobody looked at it', async () => {
    const [sql, B] = [q.w.w.t.admin, q.w.x.c.orgB.id]
    const looks = async (isOn: (orgId: string) => boolean): Promise<string[]> => {
      await sql`delete from company_map_gates`
      for (const [org, days] of [[B, 30], [q.w.A, 1]] as const) await sql`insert into company_map_gates (org_id, looked_at) values (${org}, ${new Date(q.w.w.clock.now - days * 86_400_000)})`
      await lookAtGates(q.env({ mapOn: isOn }), 1)
      return ((await sql`select org_id as id from company_map_gates where looked_at = ${new Date(q.w.w.clock.now)}`) as unknown as Array<{ id: string }>).map(({ id }) => id)
    }
    expect(await looks(() => true)).toEqual([B])
    expect(await looks((orgId) => orgId !== B)).toEqual([q.w.A])
    await sql`delete from company_map_gates`
  })
  test('databases are switched off', async () => {
    await rightSoFar()
    const at = await approve()
    rest()
    await q.clock()
    const { lookForMeasures } = await import('../work.ts')
    await q.w.w.t.admin`delete from company_map_measures where state = 'waiting'`
    await lookForMeasures(q.env({ isOn: () => false }))
    await counts(at, 'off')
  })
  test('the budget is used up, and the one who measures loses their right', async () => {
    await rightSoFar()
    for (const [error, why] of [['budget', 'limit'], ['no_model', 'model']] as const) {
      const at = await approve()
      rest()
      await q.clock()
      const says: typeof askTheMap = async (_deps, _env, one) => one.emit({ error } as never)
      expect(await q.work({ ask: says })).toEqual(['failed'])
      await counts(at, why)
    }
    const at = await approve()
    rest()
    await q.clock()
    await q.w.w.t.admin`update company_map_measures set person_id = ${P.viewer.userId} where state = 'waiting'`
    expect(await work()).toEqual(['failed'])
    await counts(at, 'right')
  })
  test('but not when a question was found to be worse before the money was gone', async () => {
    await rightSoFar()
    await q.add(ORDERS, { kind: 'number', is: '1' })
    await approve()
    rest()
    await q.clock()
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    await work()
    expect(await gate()).toMatchObject({ state: 'worse' })
  })
  test('a source is away to the end for a question that was right', async () => {
    await rightSoFar()
    const at = await approve()
    rest()
    await q.clock()
    const away: typeof askTheMap = async (_deps, _env, one) => one.emit({ error: 'model_away' } as never)
    for (let pass = 0; pass < 4; pass++) { await q.work({ ask: away }); rest(16 * 60_000) }
    await counts(at, 'broken')
    // a source that is back says the truth again: the last thing that was known of the question still is what the next one is held against
    await approve()
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    rest()
    await q.clock()
    await work()
    expect(await gate()).toMatchObject({ state: 'worse', worse: 1 })
  })
  test('somebody who may approve stops it or does not want to wait; an editor may not', async () => {
    await rightSoFar()
    const at = await approve()
    rest()
    await q.clock()
    const { running } = await q.quality(P.admin)
    expect([(await q.quality()).running!.mayStop, running!.mayStop]).toEqual([false, true])
    expect((await q.send(P.editor, 'POST', `/measures/${running!.id}/stop`, {})).status).toBe(403)
    expect(await gate()).toMatchObject({ state: 'waits' })
    expect((await q.send(P.admin, 'POST', `/measures/${running!.id}/stop`, {})).body).toMatchObject({ state: 'stopped', ended: 'person' })
    await counts(at, 'person')

    const next = await approve()
    rest()
    await q.clock()
    expect((await letCount({ version: next, model: null })).status).toBe(200)
    await counts(next, 'person')
    expect((await measures()).at(-1)).toMatchObject({ state: 'stopped' })
    expect(await work()).toEqual([])
    // one that decides nothing is still stopped by whoever writes
    const own = await q.order()
    expect(own.mayStop).toBe(true)
    expect((await q.send(P.editor, 'POST', `/measures/${own.id}/stop`, {})).status).toBe(200)
  })
  test('the last question is taken away while it waits', async () => {
    const { id } = await rightSoFar()
    const at = await approve()
    await q.send(P.admin, 'DELETE', `/questions/${id}`)
    rest()
    await q.clock()
    await counts(at, 'question')
  })
})

describe('somebody measures by themselves', () => {
  test('while something waits, and theirs decides when it asks everything', async () => {
    await rightSoFar()
    const at = await approve()
    const own = await q.order(P.admin)
    rest()
    expect(await q.clock()).toMatchObject({ begun: 0 })
    expect(await work()).toEqual(['done'])
    expect([await gate(), (await q.map.counts()).version, (await q.quality()).last!.id]).toEqual([null, at, own.id])
  })
  test('what came out worse is not measured until it passes by somebody who may not say yes', async () => {
    await rightSoFar()
    const at = await approve()
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    rest()
    await q.clock()
    await work()
    q.answers({ [CUSTOMERS]: [right] })
    await q.order(P.editor)
    expect(await work()).toEqual(['done'])
    expect(await gate()).toMatchObject({ state: 'worse', version: { at } })
    await q.order(P.admin)
    expect(await gate()).toMatchObject({ state: 'waits' })
    expect(await work()).toEqual(['done'])
    expect([await gate(), (await q.map.counts()).version]).toEqual([null, at])
  })
})

describe('a new model', () => {
  const askNow = async (more: { modelId?: string } = {}) => { const { status } = await q.ask(`What is new, for the ${++n}th time?`, more); expect(status).toBe(200); return ((await q.w.w.t.admin`select model from company_map_asked where not measured order by created_at desc, id desc limit 1`) as unknown as Array<{ model: string }>)[0]!.model }
  test('is measured before questions to the map go to it, and then they do', async () => {
    await rightSoFar()
    await useModel(PRO)
    expect(await askNow()).toBe(MODEL)
    // whoever chooses one gets that one
    expect(await askNow({ modelId: PRO })).toBe(PRO)
    rest()
    expect(await q.clock()).toMatchObject({ begun: 0 })
    expect(await gate()).toMatchObject({ state: 'waits', version: null, model: PRO, counts: { model: MODEL }, mayLetCount: true })
    rest()
    expect(await q.clock()).toMatchObject({ begun: 1 })
    expect(await work()).toEqual(['done'])
    expect(asked).toEqual([{ question: CUSTOMERS, model: PRO, at: expect.any(String) }])
    expect(await q.quality()).toMatchObject({ gate: null, last: { why: 'model', model: PRO } })
    expect(await askNow()).toBe(PRO)
  })
  test('that answers worse is not used until somebody says yes, and choosing the old one again ends it', async () => {
    await rightSoFar()
    const worse = async () => {
      rest()
      await q.clock()
      rest()
      q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
      asked = []
      await q.clock()
      expect(await work()).toEqual(['done'])
      expect(asked.map(({ model }) => model)).toEqual([PRO, PRO, MODEL])
      expect(await gate()).toMatchObject({ state: 'worse', version: null, model: PRO, worse: 1 })
      q.answers({ [CUSTOMERS]: [right] })
      expect(await askNow()).toBe(MODEL)
    }
    await useModel(PRO)
    await worse()
    expect((await told())[0]!.payload).toEqual({ what: 'model', worse: 1 })
    for (const _ of [1, 2, 3]) { rest(); expect(await q.clock()).toMatchObject({ begun: 0 }) }
    await useModel(MODEL)
    rest()
    expect(await q.clock()).toMatchObject({ begun: 0 })
    expect(await gate()).toBeNull()
    await useModel(PRO)
    await worse()
    expect((await letCount({ version: null, model: PRO })).status).toBe(200)
    expect([await gate(), await askNow()]).toEqual([null, PRO])
  })
  test('comes while a version waits: both are measured together', async () => {
    await rightSoFar()
    const at = await approve()
    await useModel(PRO)
    rest()
    await q.clock()
    expect(await gate()).toMatchObject({ version: { at }, model: PRO, counts: { model: MODEL } })
    const before = (await q.map.counts()).version
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    await work()
    expect(asked.map((one) => [one.model, one.at])).toEqual([[PRO, at], [PRO, at], [MODEL, before!]])
    expect(await gate()).toMatchObject({ state: 'worse' })
    // another model again while that stands there: it is measured in its turn
    await useModel(MODEL)
    rest()
    await q.clock()
    rest()
    q.answers({ [CUSTOMERS]: [right] })
    await q.clock()
    expect(await work()).toEqual(['done'])
    expect([await gate(), (await q.map.counts()).version]).toEqual([null, at])
  })
  test('the one that was measured is taken away: the one that is there answers, and no question is lost', async () => {
    await rightSoFar()
    await useModel(PRO, [PRO])
    expect(await askNow()).toBe(PRO)
  })
})

describe('whoever does not see all of it', () => {
  test('hears of no version and of no question that is not for them', async () => {
    const secret = await q.add(CUSTOMERS, known, { who: q.fiona, sources: ['shop', 'finance'] })
    q.answers({ [CUSTOMERS]: [right] })
    await q.order(P.admin)
    await work()
    const at = await q.map.add(`object/w${++n}`, { title: `Number ${n}`, source: { kind: 'database', ref: 'finance' } }, { by: q.fiona })
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    rest()
    await q.clock()
    await work()
    expect(await gate()).toMatchObject({ state: 'worse', version: { at }, worse: 1, hidesWorse: false })
    const page = await q.send(P.editor, 'GET', '')
    expect(page.body.gate).toBeNull()
    expect(page.text).not.toMatch(new RegExp(`${secret.id}|${at}`))
    expect((await q.questions(P.editor, 'only=worse')).items).toEqual([])
    // a version that they see, with a question that they do not see
    const open = await approve()
    q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
    rest()
    await q.clock()
    await work()
    expect(await gate(P.editor)).toMatchObject({ state: 'worse', version: { at: open }, worse: 0, hidesWorse: true, mayLetCount: false })
  })

  test('tells nobody who sees none of the questions that came out worse, also when they may approve', async () => {
    const [sql, role] = [q.w.w.t.admin, Bun.randomUUIDv7()]
    await q.flag('cloud.own_roles', true)
    await sql`insert into org_roles (org_id, id, name, description, rights, known) values (${q.A}, ${role}, 'Approves', '', ${['company_map.approve']}, ${[...RIGHT_IDS]})`
    await sql`insert into org_role_grants (org_id, id, role_id, user_id) values (${q.A}, ${Bun.randomUUIDv7()}, ${role}, ${P.editor.userId})`
    try {
      for (const sources of [['shop', 'finance'], ['shop']]) {
        await sql`delete from notifications where type = 'company_map.worse'`
        await q.add(CUSTOMERS, known, { who: q.fiona, sources })
        q.answers({ [CUSTOMERS]: [right] })
        await q.order(P.admin)
        await work()
        await approve()
        q.answers({ [CUSTOMERS]: inTurn([wrong], [wrong], [right]) })
        rest()
        await q.clock()
        await work()
        const heardOfIt = (await told()).map(({ who }) => who)
        expect([sources, (await gate())?.state, heardOfIt.includes(P.admin.userId), heardOfIt.includes(P.editor.userId)]).toEqual([sources, 'worse', true, sources.length === 1])
        await q.clean()
      }
    } finally {
      await sql`delete from org_role_grants where org_id = ${q.A} and role_id = ${role}`
      await q.flag('cloud.own_roles', false)
    }
  })
})

describe('two at once', () => {
  test('approving, measuring, the clock and a yes at the same moment end in one state, and nobody waits for ever', async () => {
    await rightSoFar()
    for (let round = 0; round < 8; round++) {
      const at = await approve()
      rest()
      q.answers({ [CUSTOMERS]: [right] })
      await Promise.all([q.clock(), q.clock(), q.order(P.admin).catch(() => undefined), letCount({ version: at, model: null }), approve(), q.clock()])
      rest()
      await q.clock()
      await work()
      rest()
      await q.clock()
      await work()
      expect([round, await gate(), (await q.map.counts()).version]).toEqual([round, null, await q.map.newest()])
      expect((await measures()).filter(({ state }) => state === 'waiting')).toEqual([])
    }
  })
})
