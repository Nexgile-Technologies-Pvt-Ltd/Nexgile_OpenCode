/** The program that the durable engine runs for every workflow of every package. */
import { withTextsOf } from '../classes/index.ts'
import { type DurableContext, type DurableEngine, type Json, RunCanceled, StepFailed } from '../contracts/index.ts'
import { asRuntime } from '../store/index.ts'
import { type CheckedWorkflow, checkedWorkflow } from './checked.ts'
import { CannotRun, OnlyAnotherVersion, problemOf, StepProblem } from './problems.ts'
import { readAgain } from './read-again.ts'
import type { InterpreterServices, OthersOfRun, RunStart } from './services.ts'
import { finish, WorkflowRun, writeNote, WRITING } from './workflow-run.ts'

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
  for (const name of [PROGRAM, ON_SIGNS]) engine.register(name, async (ctx, input) => {
    const start = input as unknown as RunStart
    // what a person has begun here is work of the Runtime, and all that it hands on belongs to this run
    return await asRuntime(() => withTextsOf({ runId: start.scope.runId }, async () => (await runWorkflow(ctx, start, services, name === ON_SIGNS)) as unknown as Json))
  })
}


export async function runWorkflow(ctx: DurableContext, begun: RunStart, services: InterpreterServices, decidesOnSigns = false) {
  const { scope } = begun
  /** The run did nothing before now. */
  let isNew = false
  const others = (await ctx.step(
    '@begin',
    async () => {
      isNew = true
      const chosen = begun.parentRunId === null ? await chooseOthers(begun, services) : null
      const uses = await services.journal.runBegins(chosen ? { ...begun, uses: chosen.uses } : begun)
      if (begun.content) await writeNote(begun, services, { kind: 'system' }, null, 'input', begun.content)
      return chosen && ({ uses: uses ?? chosen.uses, problem: chosen.problem } as unknown as Json)
    },
    WRITING,
  )) as Awaited<ReturnType<typeof chooseOthers>>
  const start: RunStart = others ? { ...begun, uses: others.uses } : begun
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
    // these packages use each other without an end
    if (others?.problem) await ctx.step('@check', () => Promise.reject(new StepProblem('cannot_run', others.problem!.message)), { ...WRITING, retryOn: 'never' })
    return await new WorkflowRun(ctx, start, await open(ctx, start, services, isNew), services, decidesOnSigns).all()
  } catch (error) {
    // A step that failed has written the end of the run already. Of a canceled run nothing can be written in here: `cancelRun` does it
    if (RunCanceled.is(error) || (StepFailed.is(error) && error.step !== '@check')) throw error
    const problem = StepFailed.is(error) ? problemOf(error) : { code: 'internal', message: 'Something went wrong in the Runtime itself. An operator finds the reason at the failed runs.' }
    await finish(ctx, start, services, { result: 'failed', output: null, problem, observationIds: [] })
    throw error
  }
}

/** The releases of other packages for this run and all below it. A run whose own release cannot be read says so when it opens it. */
async function chooseOthers(start: RunStart, { others }: InterpreterServices): Promise<Awaited<ReturnType<OthersOfRun['choose']>>> {
  try {
    return (await others?.choose(start)) ?? null
  } catch (error) {
    if (error instanceof CannotRun) return null
    throw error
  }
}

/**
 * The release was checked before it was installed. Should this one not run all the same, a new run fails and says why. One that is on its way
 * stands still with all that it waits for, and goes on when its release can be opened: were it to fail, nobody could answer its questions any
 * more. So does a new one whose release only another version of the Runtime can read.
 */
async function open(ctx: DurableContext, { scope, workflow }: RunStart, { releases, clock }: InterpreterServices, isNew: boolean): Promise<CheckedWorkflow> {
  try {
    const opened = await readAgain(clock, async () => checkedWorkflow(await releases.open(scope.areaId, scope.releaseDigest), workflow), (error) => error instanceof CannotRun)
    await ctx.goesOn()
    return opened
  } catch (error) {
    if (error instanceof OnlyAnotherVersion || (error instanceof CannotRun && !isNew && error.mends)) return await ctx.standStill(error.mends!, error.message)
    if (error instanceof CannotRun) await ctx.step('@check', () => Promise.reject(new StepProblem('cannot_run', error.message)), { ...WRITING, retryOn: 'never' })
    throw error
  }
}

