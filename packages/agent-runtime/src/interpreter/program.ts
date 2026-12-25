/** The program that the durable engine runs for every workflow of every package. */
import { pause } from '../clock/index.ts'
import { type DurableContext, type DurableEngine, type Json, RunCanceled, StepFailed } from '../contracts/index.ts'
import { type CheckedWorkflow, checkedWorkflow } from './checked.ts'
import { CannotRun, problemOf, StepProblem } from './problems.ts'
import type { InterpreterServices, RunStart } from './services.ts'
import { finish, WorkflowRun, writeNote } from './workflow-run.ts'

/**
 * The name under which the engine knows it. A change that gives an open run other steps, another order of waits or another meaning of a
 * result gets the next number, and the old program stays beside it as long as runs use it. One more step, or a step with another name, is no
 * such change (docs/agents/engine.md).
 */
export const PROGRAM = 'workflow@2'
/** Decides about the sign of a value that the area hides, and not about the value. Its runs may have gone on by that already. */
const ON_SIGNS = 'workflow@1'

/** Names the programs to the engine. Do it before the engine begins to work. */
export function registerInterpreter(engine: Pick<DurableEngine, 'register'>, services: InterpreterServices): void {
  for (const name of [PROGRAM, ON_SIGNS]) engine.register(name, async (ctx, input) => (await runWorkflow(ctx, input as unknown as RunStart, services, name === ON_SIGNS)) as unknown as Json)
}

const WRITING = { timeoutMs: 60_000, attempts: 10, backoffMs: 1_000, retryOn: 'any_error' } as const

export async function runWorkflow(ctx: DurableContext, start: RunStart, services: InterpreterServices, decidesOnSigns = false) {
  const { scope } = start
  await ctx.step(
    '@begin',
    async () => {
      await services.journal.runBegins(start)
      if (start.content) await writeNote(start, services, { kind: 'system' }, null, 'input', start.content)
      return null
    },
    WRITING,
  )
  // A person let the step on which the run had failed go again: the run is open once more
  if (ctx.retries > 0) {
    await ctx.step(
      `@again-${ctx.retries}`,
      async () => {
        await services.journal.runGoesOn(scope, ctx.retries)
        return null
      },
      WRITING,
    )
  }
  try {
    return await new WorkflowRun(ctx, start, await open(ctx, start, services), services, decidesOnSigns).all()
  } catch (error) {
    // A step that failed has written the end of the run already. Of a canceled run nothing can be written in here: `cancelRun` does it
    if (RunCanceled.is(error) || (StepFailed.is(error) && error.step !== '@check')) throw error
    const problem = StepFailed.is(error) ? problemOf(error) : { code: 'internal', message: 'Something went wrong in the Runtime itself. An operator finds the reason at the failed runs.' }
    await finish(ctx, start, services, { result: 'failed', output: null, problem, observationIds: [] })
    throw error
  }
}

/** Between two attempts to read the release, about a minute together: what keeps it can be away for a moment, and that ends no run. */
const READ_AGAIN_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]

/** The release was checked before it was installed. Should this one not run all the same, the run fails and says why. */
async function open(ctx: DurableContext, { scope, workflow }: RunStart, { releases, clock }: InterpreterServices): Promise<CheckedWorkflow> {
  for (let failures = 0; ; failures++) {
    try {
      return checkedWorkflow(await releases.open(scope.areaId, scope.releaseDigest), workflow)
    } catch (error) {
      if (error instanceof CannotRun) {
        await ctx.step('@check', () => Promise.reject(new StepProblem('cannot_run', error.message)), { ...WRITING, retryOn: 'never' })
        throw error
      }
      const wait = READ_AGAIN_MS[failures]
      if (wait === undefined) throw error
      // No step of the engine: when it was read changes nothing, and a package is too large to be kept for each run
      await pause(clock, wait)
    }
  }
}

