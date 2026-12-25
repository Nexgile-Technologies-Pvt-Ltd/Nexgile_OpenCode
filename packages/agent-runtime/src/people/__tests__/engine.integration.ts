/** Approvals and questions with the real engine (GTW-4, RTM-2): a run waits for a person without a process, and hears how it ended. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { approvalSignal, questionSignal, type ApprovalState, type Json, type Question } from '../../contracts/index.ts'
import { migrateEngine, PostgresEngine } from '../../engine/index.ts'
import { InboxClockwork, PostgresApprovals, PostgresQuestions, type PeopleDeps } from '../index.ts'
import { HOUR, peopleWorld, reasonQuestion, refundRequest, type PeopleWorld } from './world.ts'

let w: PeopleWorld
const open = new Set<PostgresEngine>()
beforeAll(async () => {
  w = await peopleWorld()
  await migrateEngine({ databaseUrl: w.t.ownerUrl })
})
afterAll(async () => {
  for (const engine of open) await engine.close()
  await w?.drop()
})

/** One process of the Runtime: an engine with a program that books a refund as soon as a person allows it. */
async function startProgram(): Promise<{ engine: PostgresEngine; approvals: PostgresApprovals; questions: PostgresQuestions; clockwork: InboxClockwork; stop(): Promise<void> }> {
  const engine = new PostgresEngine({ databaseUrl: w.t.ownerUrl, objects: w.t.store.objects, beatEveryMs: 50, deadAfterMs: 300, lookEveryMs: 50 })
  const deps: PeopleDeps = { ...w.deps, engine }
  const approvals = new PostgresApprovals(deps)
  const questions = new PostgresQuestions(deps)
  const once = { timeoutMs: 10_000, attempts: 1, backoffMs: 0, retryOn: 'never' } as const
  engine.register('refund', async ctx => {
    const request = refundRequest(w, ctx.runId)
    const id = await ctx.step('ask', async () => (await approvals.ask(request)).approvalId, once)
    const said = await ctx.waitFor<ApprovalState>(approvalSignal(id), {})
    if (said.kind !== 'signal' || said.value !== 'given') return { booked: false, because: said.kind === 'signal' ? said.value : said.kind }
    return await ctx.step('book', async () => {
      const used = await approvals.use({ areaId: 'finance', approvalId: id, runId: ctx.runId, requestKey: request.requestKey, digest: request.digest })
      return { booked: used.kind === 'ok', people: used.kind === 'ok' ? used.people : [] }
    }, once)
  })
  engine.register('reason', async ctx => {
    const id = await ctx.step('ask', async () => (await questions.ask(reasonQuestion(w, ctx.runId))).questionId, once)
    const said = await ctx.waitFor<Json>(questionSignal(id), {})
    return said.kind === 'signal' ? (said.value as unknown as Question).answer : null
  })
  await engine.open()
  open.add(engine)
  return {
    engine, approvals, questions,
    clockwork: new InboxClockwork({ ...deps, clock: { now: w.clock.now, waitUntil: async () => {} } }, { mail: null }),
    async stop() {
      open.delete(engine)
      await engine.close()
    },
  }
}

async function until<T>(what: string, look: () => Promise<T | null | undefined | false>): Promise<T> {
  const end = Date.now() + 10_000
  while (Date.now() < end) {
    const found = await look()
    if (found) return found
    await Bun.sleep(20)
  }
  throw new Error(`waited 10 seconds: ${what}`)
}
const idFor = (runId: string, table: 'approvals' | 'questions') =>
  until('the run asks', async () => ((await w.sql.unsafe(`select id from ${table} where run_id = $1 and state = 'open'`, [runId])) as Array<{ id: string }>)[0]?.id)
const endOf = (engine: PostgresEngine, runId: string) => until('the run ends', async () => {
  const status = await engine.status(runId)
  return status !== null && status !== 'running' && status !== 'waiting' ? await engine.result(runId) : null
})

test('a yes lets the run go on, and the approval is used', async () => {
  const p = await startProgram()
  const runId = await w.newRun()
  await p.engine.start({ runId, program: 'refund', input: null })
  const approvalId = await idFor(runId, 'approvals')
  await p.approvals.decide({ areaId: 'finance', approvalId, person: 'ada', answer: 'yes', reason: null })
  expect(await endOf(p.engine, runId)).toMatchObject({ output: { booked: true, people: ['ada'] } })
  expect((await p.approvals.get('finance', approvalId))!.state).toBe('used')
  await p.stop()
}, 30_000)

test('nobody answers for 96 hours: the run hears that it is over, and books nothing', async () => {
  const p = await startProgram()
  const runId = await w.newRun()
  await p.engine.start({ runId, program: 'refund', input: null })
  await idFor(runId, 'approvals')
  for (let i = 0; i < 4; i++) {
    w.clock.forward(24 * HOUR)
    await p.clockwork.round()
  }
  expect(await endOf(p.engine, runId)).toMatchObject({ output: { booked: false, because: 'over' } })
  await p.stop()
}, 30_000)

test('the program stops while people are asked: the answer that came meanwhile is there when it starts again', async () => {
  const first = await startProgram()
  const [refund, reason] = [await w.newRun(), await w.newRun()]
  await first.engine.start({ runId: refund, program: 'refund', input: null })
  await first.engine.start({ runId: reason, program: 'reason', input: null })
  const approvalId = await idFor(refund, 'approvals')
  const questionId = await idFor(reason, 'questions')
  await first.stop()
  // the engine of this process is closed: what people say is kept, and the runs cannot hear it yet
  expect((await first.approvals.decide({ areaId: 'finance', approvalId, person: 'ada', answer: 'yes', reason: null })).kind).toBe('taken')
  expect((await first.questions.answer({ areaId: 'finance', questionId, person: 'sam', answer: { reason: 'broken' } })).kind).toBe('taken')

  const second = await startProgram()
  await second.clockwork.round()
  expect(await endOf(second.engine, refund)).toMatchObject({ output: { booked: true, people: ['ada'] } })
  expect(await endOf(second.engine, reason)).toMatchObject({ output: { reason: 'broken' } })
  expect(await w.sql`select 1 from approvals where signal_due`).toHaveLength(0)
  await second.stop()
}, 30_000)
