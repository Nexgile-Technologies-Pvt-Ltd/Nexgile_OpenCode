/** Runs for tests that go through the durable engine, before there is an interpreter in them: a step that fails or that is tried for long. */
import type { SQL } from 'bun'
import type { DurableContext, StepOptions } from '@nexgile/agent-runtime/contracts'
import { addRun, moveRun, takeCase } from '@nexgile/agent-runtime/store'
import { addTestRelease } from '@nexgile/agent-runtime/store/testing'
import type { Program } from '../program.ts'

const ONCE: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 1, retryOn: 'never' }
const releases = new WeakMap<Program, Map<string, Promise<string>>>()

/** What the step `book` finds: a system that answers, or not. */
export const bank = { answers: true }
/** The runs that the bank does not answer whatever `bank` says: tests make several runs that fail at the same moment, and a switch for all of them would be back on too early. */
const unanswered = new Set<string>()

function firstTime(program: Program): Map<string, Promise<string>> {
  const { engine, store, clock } = program.runtime
  const book = (runId: string) => async () => {
    if (!bank.answers || unanswered.has(runId)) throw new Error('the bank does not answer')
    return 'booked'
  }
  engine.register('books@test', async (ctx: DurableContext, area) => {
    try {
      return await ctx.step('book', book(ctx.runId), ONCE)
    } catch (err) {
      await ctx.step(`end ${ctx.retries}`, async () => {
        await store.inArea(String(area), (tx) => moveRun(tx, ctx.runId, { from: ['running'], to: 'failed', at: clock.now(), error: { code: 'step_failed', message: 'The bank does not answer.', step: 'book' } }))
        return null
      }, ONCE)
      throw err
    }
  })
  engine.register('approves@test', (ctx: DurableContext) => ctx.step('book@approval-1', book(ctx.runId), ONCE))
  engine.register('tries@test', (ctx: DurableContext) => ctx.step('book', book(ctx.runId), { ...ONCE, attempts: 50, backoffMs: 3_600_000, retryOn: 'any_error' }))
  const made = new Map<string, Promise<string>>()
  releases.set(program, made)
  return made
}

/** `books@test` ends at the first error, `approves@test` too, in the second step of the engine for one step of the workflow; `tries@test` tries again after an hour. */
export async function startTestRun(program: Program, area: string, name: 'books@test' | 'approves@test' | 'tries@test', runId = Bun.randomUUIDv7()): Promise<string> {
  const made = releases.get(program) ?? firstTime(program)
  if (!made.has(area)) made.set(area, addTestRelease(program.runtime.store, area))
  const releaseId = await made.get(area)!
  const { store, engine, clock } = program.runtime
  const at = clock.now()
  await store.inArea(area, async (tx) => {
    const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'refund', key: runId, caseId: Bun.randomUUIDv7(), runId, until: at, at })
    await addRun(tx, { id: runId, caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'p' }, input: { inline: null }, at })
  })
  await engine.start({ runId, program: name, input: area })
  return runId
}

/** A run that failed at its step `book`. */
export async function failedTestRun(program: Program, area = 'finance', name: 'books@test' | 'approves@test' = 'books@test'): Promise<string> {
  const runId = Bun.randomUUIDv7()
  unanswered.add(runId)
  await startTestRun(program, area, name, runId)
  await until('the run fails', async () => (await program.runtime.engine.status(runId)) === 'failed')
  unanswered.delete(runId)
  return runId
}

export async function until(what: string, holds: () => Promise<boolean> | boolean, withinMs = 20_000): Promise<void> {
  const end = performance.now() + withinMs
  while (!(await holds())) {
    if (performance.now() > end) throw new Error(`It did not happen: ${what}`)
    await Bun.sleep(10)
  }
}

/** The run has booked something in another system, as the gateway writes it down: it stands there. */
export async function didOutside(owner: SQL, runId: string, action = 'book-refund'): Promise<string> {
  const id = `did-${crypto.randomUUID()}`
  await owner`
    insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, key_fields, input, input_digest, input_canonical, is_repeatable, state, note, claimed_at, changed_at)
    select area_id, ${id}, id, case_id, 'd', ${id}, ${action}, ${id}, '[]', '{}', 'd', 'c', false, 'claimed', '{}', now(), now() from runs where id = ${runId}`
  await owner`update action_attempts set state = 'sent', sends = 1, sent_at = now(), changed_at = now() where id = ${id}`
  await owner`update action_attempts set state = 'done', settled_by = 'answer', ended_at = now(), changed_at = now() where id = ${id}`
  return id
}
