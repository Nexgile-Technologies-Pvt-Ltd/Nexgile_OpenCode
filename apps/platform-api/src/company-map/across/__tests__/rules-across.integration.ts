/**
 * ACR-3 (#2458): the rules of `data-connections/__tests__/ask.integration.ts` a second time, each through a part of a question over two sources. There is one way to a database, so a rule that
 * somebody takes out of it is missing in both, and both tests say so. What is about limits of a day, hidden columns, rights and rows of a person stands in `ask-across.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createDb, type OrgTx } from '@nexgile/db'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { PASSWORD } from '../../../data-connections/__tests__/data-world.ts'
import type { DataEnv } from '../../../data-connections/env.ts'
import type { AskedAcross } from '../ask.ts'
import { type AcrossWorld, acrossWorld, openTurnover, TURNOVER_OF_OPEN } from './across-world.ts'

/** `AWAY_SECONDS=30` and `SLEEP_SECONDS=40` for the long run. */
const AWAY_SECONDS = Number(process.env.AWAY_SECONDS ?? 3)
const SLEEP_SECONDS = Number(process.env.SLEEP_SECONDS ?? 3)

let a: AcrossWorld
beforeAll(async () => { a = await acrossWorld() }, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

const RIGHT = (): string[][] => [[openTurnover()]]
const ofErp = ({ question: { parts } }: AskedAcross) => parts.filter(({ name, isExtra }) => name === 'ERP' && !isExtra).map(({ state, reason }) => [state, reason])
const NO_ERP = '"ERP" gave no answer, so there is none to the whole question. '
/** No number, no row, and a sentence that names the source and what it said. */
function withoutErp(asked: AskedAcross, reason: NonNullable<AskedAcross['question']['parts'][number]['reason']>, said: string): void {
  expect([asked.answer, asked.question.rows, asked.question.reason]).toEqual([null, null, 'part'])
  expect(ofErp(asked).at(-1)?.[1]).toBe(reason)
  expect(asked.question.message).toStartWith(NO_ERP)
  expect(asked.question.message).toContain(said)
}
const askedOf = async (id: string): Promise<number> => (await a.sent(id)).length
const again = async (): Promise<void> => { expect((await a.ask(TURNOVER_OF_OPEN)).answer?.rows).toEqual(RIGHT()) }
/** Statements that run for the account of the ERP at this moment. */
const inErp = async (): Promise<number> => Number((await a.erpShop.admin.query(`select count(*) as n from pg_stat_activity where usename = '${a.erpShop.reader}' and state = 'active'`)).rows[0].n)
async function until(is: () => Promise<boolean>): Promise<void> {
  const end = Date.now() + 15_000
  while (!(await is())) { if (Date.now() > end) throw new Error('it did not come'); await Bun.sleep(25) }
}
const sessionsWith = (more: PropertyDescriptorMap): Partial<DataEnv> => ({ sessions: Object.create(a.x.env.sessions, more) as DataEnv['sessions'] })

describe('each source', () => {
  test('that is a copy says how far it is behind, by its name', async () => {
    const said = async (behindSeconds: number | 'unknown' | null) => {
      const read: DataEnv['sessions']['read'] = async (...asked) => ({ ...(await a.x.env.sessions.read(...asked)), behindSeconds })
      return (await a.ask(TURNOVER_OF_OPEN, { env: sessionsWith({ read: { value: read } }) })).answer!.notes.filter((note) => note.includes('copy'))
    }
    expect(await said(0)).toEqual([])
    const [late, unknown] = [await said(12), await said('unknown')]
    for (const [notes, how] of [[late, 'which is 12 s behind'], [unknown, 'which can be a little behind']] as const) for (const name of ['CRM', 'ERP']) expect(notes.some((note) => note.includes(name) && note.includes(how))).toBe(true)
  })

  test('that does not say how much it would read: none of them is asked, or only when somebody allowed it', async () => {
    const silent = sessionsWith({ estimate: { value: async () => null } })
    const no = await a.ask(TURNOVER_OF_OPEN, { env: silent })
    expect([no.answer, no.question.reason, no.question.parts.some(({ reason }) => reason === 'no_estimate'), await askedOf(no.question.id)]).toEqual([null, 'part', true, 0])
    for (const one of [a.crm, a.erp]) await a.limits(one, { asksWithoutEstimate: true })
    expect((await a.ask(TURNOVER_OF_OPEN, { env: silent })).answer?.rows).toEqual(RIGHT())
  }, 30_000)

  test('that takes longer than its limit is stopped there, and what the other one gave is gone', async () => {
    await a.limits(a.erp, { seconds: 5 })
    const release = await a.hold(a.erpShop)
    const from = Date.now()
    const no = await a.ask(TURNOVER_OF_OPEN)
    withoutErp(no, 'time', 'took too long')
    expect(Date.now() - from).toBeLessThan(15_000)
    await until(async () => (await inErp()) === 0)
    await release()
    await again()
  }, 40_000)

  test(`that sleeps for ${SLEEP_SECONDS} seconds is waited for, and nobody gets a part of the number before`, async () => {
    const release = await a.hold(a.erpShop)
    const id = Bun.randomUUIDv7()
    const answer = a.ask(TURNOVER_OF_OPEN, { id })
    await a.runsIn(id, 'ERP')
    await Bun.sleep(SLEEP_SECONDS * 1_000)
    expect(await a.record(id)).toMatchObject({ state: 'running', rows: null })
    await release()
    expect((await answer).answer?.rows).toEqual(RIGHT())
  }, 90_000)

  test('that is paused is not asked, and the other one is not asked for nothing', async () => {
    await a.set(a.erp, { isPaused: true })
    const no = await a.ask(TURNOVER_OF_OPEN)
    withoutErp(no, 'not_ready', 'This connection is paused.')
    expect(await askedOf(no.question.id)).toBe(0)
    await a.set(a.erp, { isPaused: false })
    await a.x.work()
    await again()
  }, 30_000)

  test('whose account can change something since a minute is asked by nobody any more', async () => {
    a.x.env.sessions.forget(a.x.A, a.erp.id)
    await a.erpShop.admin.query(`grant insert on sales.invoices to ${a.erpShop.reader}`)
    try {
      withoutErp(await a.ask(TURNOVER_OF_OPEN), 'not_ready', 'can change something')
      // from now on nobody even tries
      const next = await a.ask(TURNOVER_OF_OPEN)
      withoutErp(next, 'not_ready', 'is being checked')
      expect(await askedOf(next.question.id)).toBe(0)
      await a.x.work()
      withoutErp(await a.ask(TURNOVER_OF_OPEN), 'not_ready', 'Nobody has shown yet')
    } finally { await a.erpShop.admin.query(`revoke insert on sales.invoices from ${a.erpShop.reader}`) }
    await a.x.call(a.x.P.admin, 'POST', `${a.x.at(a.erp.id)}/check`, undefined, 202)
    await a.x.work()
    await again()
  }, 60_000)

  test('that got a new password is asked only after somebody looked at it', async () => {
    await a.set(a.erp, { place: { way: 'password', settings: a.erpShop.settings(), relaySystemId: null, secret: { password: PASSWORD } } })
    withoutErp(await a.ask(TURNOVER_OF_OPEN), 'not_ready', 'is being checked')
    await a.x.work()
    await again()
  }, 60_000)
})

describe('the database of the platform', () => {
  let line: ReturnType<typeof startTcpProxy>
  let db: Awaited<ReturnType<typeof createDb>>
  beforeAll(async () => {
    const url = new URL(a.x.w.t.url)
    line = startTcpProxy({ host: url.hostname, port: Number(url.port) })
    url.port = String(line.port)
    db = await createDb({ url: url.toString(), env: 'test', poolMax: 4, acquireTimeoutMs: 1_000, statementTimeoutMs: 5_000 })
  }, 30_000)
  afterAll(async () => { await db?.close(); line?.stop() })
  const told = async (id: string): Promise<string[]> => (await a.sql`select outcome from audit_events where action = 'data.asked_across' and target_id = ${id}`).map(({ outcome }: { outcome: string }) => outcome)
  const states = async (id: string): Promise<string[]> => (await a.sent(id)).map(({ state }) => state)

  test(`is away for ${AWAY_SECONDS} seconds in the middle: the answer comes when it is back, each source was asked once, and it stands in the record once`, async () => {
    const release = await a.hold(a.erpShop)
    const id = Bun.randomUUIDv7()
    const answer = a.ask(TURNOVER_OF_OPEN, { id, env: { db, seenEveryMs: 60_000 } })
    await a.runsIn(id, 'ERP')
    const before = (await a.sentForIt(id)).length
    line.down()
    await release()
    await Bun.sleep(AWAY_SECONDS * 1_000)
    expect(await a.record(id)).toMatchObject({ state: 'running' })
    line.up()
    const { question, answer: got } = await answer
    expect([question.state, question.message, got?.rows]).toEqual(['ok', null, RIGHT()])
    expect([(await a.sentForIt(id)).map(({ state }) => state), (await a.record(id))!.state, await told(id)]).toEqual([Array.from({ length: before }, () => 'ok'), 'ok', ['success']])
    // what only counts who has no partner (p3) is asked once at most. Where the line was down at its turn it is left out, and the answer says that nobody counted it
    const sent = (await a.sent(id)).map(({ part, state }) => `${part} ${state}`).sort()
    const isCounted = sent.some((one) => one.startsWith('p3'))
    expect([sent, got!.partners.notCounted.map(({ why }) => why)]).toEqual(isCounted ? [['p0 ok', 'p1 ok', 'p2 ok', 'p3 ok'], []] : [['p0 ok', 'p1 ok', 'p2 ok'], ['failed']])
  }, 90_000)

  /** The line breaks right at the end of the first transaction of this name: it is written, and nobody hears it. */
  const unheard = (name: string): typeof db => {
    let isLost = false
    return Object.assign(Object.create(db) as typeof db, {
      withOrg: <T>(orgId: string, work: (tx: OrgTx) => Promise<T>, options?: Parameters<typeof db.withOrg>[2]): Promise<T> => {
        if (options?.name === name && !isLost) { isLost = true; line.loseCommit('answer') }
        return db.withOrg(orgId, work, options)
      },
    })
  }
  test.each(['data_across.running', 'data.waits', 'data.reserve', 'data.ended', 'data_across.ended'])('breaks right at the end of `%s`: the answer comes, each source was asked once, and nothing stands there as if it ran', async (name) => {
    const id = Bun.randomUUIDv7()
    const { question, answer: got } = await a.ask(TURNOVER_OF_OPEN, { id, env: { db: unheard(name), seenEveryMs: 60_000 } })
    expect([question.state, question.message, got?.rows]).toEqual(['ok', null, RIGHT()])
    expect([(await a.sent(id)).map(({ part, state }) => `${part} ${state}`).sort(), (await a.record(id))!.state, await told(id)]).toEqual([['p0 ok', 'p1 ok', 'p2 ok', 'p3 ok'], 'ok', ['success']])
  }, 60_000)

  test('takes the end, and the line breaks before that is heard: the rows are given all the same, and it ends once', async () => {
    const release = await a.hold(a.erpShop)
    const id = Bun.randomUUIDv7()
    const answer = a.ask(TURNOVER_OF_OPEN, { id, env: { db, seenEveryMs: 60_000 } })
    await a.runsIn(id, 'ERP')
    // the next end is the one that is lost, and not the beginning of a part that comes a moment later
    await until(async () => (await states(id)).length === 4 && (await states(id)).filter((state) => state === 'running').length === (await inErp()))
    line.loseCommit('answer')
    await release()
    const { question, answer: got } = await answer
    expect([question.state, got?.rows]).toEqual(['ok', RIGHT()])
    // the end of a question to a source can be written a moment after the answer, when its line broke in between
    for (const until = Date.now() + 10_000; (await states(id)).includes('running') && Date.now() < until;) await Bun.sleep(50)
    expect([new Set(await states(id)), await told(id)]).toEqual([new Set(['ok']), ['success']])
  }, 60_000)
})

describe('at the end, because it does not come back', () => {
  test('a source that is taken out in the middle: no rows, and the record keeps the question', async () => {
    const release = await a.hold(a.erpShop)
    const id = Bun.randomUUIDv7()
    const answer = a.ask(TURNOVER_OF_OPEN, { id })
    await a.runsIn(id, 'ERP')
    await a.x.call(a.x.P.admin, 'DELETE', a.x.at(a.erp.id), undefined, 200)
    await release()
    expect((await answer).answer).toBeNull()
    expect((await a.record(id))!.state).not.toMatch(/running|ok/)
    // the map still has its tables, and nobody is told of a source that is not there as if it were
    const next = await a.ask(TURNOVER_OF_OPEN)
    expect([next.answer, next.question.state]).toEqual([null, 'refused'])
    expect(next.question.message).not.toMatch(/\d{2}/)
  }, 30_000)
})
