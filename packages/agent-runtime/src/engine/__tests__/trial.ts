/**
 * The run that the tests stop at random moments: steps one after the other, steps side by side, a signal, a time. Each
 * step writes down that it began, so that a test can see afterwards whether a finished step ran again.
 */
import type { SQL } from 'bun'
import type { DurableContext, Json, StepOptions } from '../../contracts/index.ts'

type Program = (ctx: DurableContext, input: Json) => Promise<Json>

export interface TrialInput {
  rounds: number
  /** Each step takes a random time up to this. */
  stepMs: number
}

const BRANCHES = 4
export const STEP: StepOptions = { timeoutMs: 30_000, attempts: 3, backoffMs: 5, retryOn: 'any_error' }

/** `extra` is the change of a new version: one step more in each round, and one with another name. */
export function trialProgram(began: (runId: string, step: string, attempt: number) => Promise<void>, extra = false): Program {
  return async (ctx: DurableContext, input: Json): Promise<Json> => {
    const { rounds, stepMs } = input as unknown as TrialInput
    const step = (key: string, value: number) =>
      ctx.step(
        key,
        async (attempt) => {
          await began(ctx.runId, key, attempt)
          await Bun.sleep(Math.random() * stepMs)
          return value
        },
        STEP,
      )
    let sum = 0
    for (let round = 0; round < rounds; round++) {
      sum += await step(`r${round}.first`, 1)
      if (extra) sum += await step(`r${round}.new`, 0)
      sum += await step(extra ? `r${round}.second-renamed` : `r${round}.second`, 2)
      const parts = await ctx.all(
        Array.from({ length: BRANCHES }, (_, i) => async () => (await step(`r${round}.b${i}.x`, 10)) + (await step(`r${round}.b${i}.y`, 100))),
        { atOnce: 3 },
      )
      sum += parts.reduce((a, b) => a + b, 0)
      const answer = await ctx.waitFor<number>('go', { until: new Date(ctx.now().getTime() + 3_600_000) })
      sum += answer.kind === 'signal' ? 1000 : -1_000_000
      await ctx.sleepUntil(new Date(ctx.now().getTime() + 5))
    }
    return sum
  }
}

export const trialResult = (rounds: number): number => rounds * (1 + 2 + BRANCHES * 110 + 1000)

/** The place of a step in its run: what has a lower place in the same branch, or before all branches, ended before it began. */
function place(step: string): { round: number; at: number; branch: number | null } {
  const [, round, rest] = /^r(\d+)\.(.+)$/.exec(step)!
  const branch = /^b(\d+)\.([xy])$/.exec(rest!)
  if (branch) return { round: Number(round), at: branch[2] === 'x' ? 3 : 4, branch: Number(branch[1]) }
  return { round: Number(round), at: { first: 0, new: 1, second: 2, 'second-renamed': 2 }[rest!]!, branch: null }
}

const before = (a: ReturnType<typeof place>, b: ReturnType<typeof place>): boolean =>
  a.round !== b.round ? a.round < b.round : (a.branch === null || b.branch === null || a.branch === b.branch) && a.at < b.at

/** Steps, in the order in which they began, that began although a later one had begun, which means that they had ended: each one is a finished step that ran twice. */
export function ranAgain(steps: ReadonlyArray<string>): string[] {
  const again: string[] = []
  const seen = new Map<string, ReturnType<typeof place>>()
  for (const step of steps) {
    const here = place(step)
    // A later step is at most one round ahead of what can still run, so the last entries are enough
    if (seen.has(step) && [...seen.values()].some((other) => before(here, other))) again.push(step)
    seen.delete(step)
    seen.set(step, here)
  }
  return again
}

export async function createTrialTable(sql: SQL): Promise<void> {
  await sql.unsafe(`
    create table trial_steps (
      seq bigint generated always as identity primary key, run_id text not null, step text not null, attempt int not null, worker text not null,
      -- by the clock of this machine, because the row of a worker that is stopped can come much later
      began_at timestamptz not null default clock_timestamp(),
      -- the worker stood still between the yes of the database and the first line of the work: see worker.ts
      stood_still boolean not null default false
    )`)
}

/** One step, for which the program has to read something that only the newer version knows. `worker` null: this is the older one. */
export const readsProgram =
  (worker: string | null, look: (runId: string) => void = () => {}): Program =>
  async (ctx) => {
    look(ctx.runId)
    if (worker === null) return ctx.standStill('version', 'It has a step that this version does not know.')
    await ctx.goesOn()
    return ctx.step('one', async () => worker, STEP)
  }
