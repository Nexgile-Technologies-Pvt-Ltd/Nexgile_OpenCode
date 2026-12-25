/** The programs of the trial. No import here may reach a clock, a network or a library: Temporal runs this file in its sandbox. */
import type { Ctx, Json, Program } from './contract'

type Done = { key: string; exec: string }

/** Five steps, a parallel part of three branches with two steps each (two at once), a wait for an answer with a deadline. */
export const caseProgram: Program = async (ctx, input: { ms: number; deadlineMs: number }) => {
  const steps: Done[] = []
  const run = async (key: string) => { const done = (await ctx.step(key, 'record', { ms: input.ms })) as Done; steps.push(done); return done }
  await run('1-read')
  await run('2-check')
  await ctx.all(['a', 'b', 'c'].map((b) => async () => { await run(`p-${b}-1`); return await run(`p-${b}-2`) }), { atOnce: 2 })
  const until = (await ctx.now()) + input.deadlineMs
  const answer = await ctx.waitFor('answer', { until })
  await run('3-decide')
  await run('4-act')
  await run('5-tell')
  return { answer: answer.kind, steps: steps as unknown as Json }
}

/** Test 2: one step, a long wait, one step. */
export const waitProgram: Program = async (ctx, input: { until: number }) => {
  const before = await ctx.step('1-ask', 'record', { ms: 1 })
  const answer = await ctx.waitFor('answer', { until: input.until })
  const after = await ctx.step('2-go-on', 'record', { ms: 1 })
  return { answer: answer.kind, steps: [before, after] }
}

/** Test 3. The old code: s1, s2, wait, s3, s4, s5. */
const upgradeOld = async (ctx: Ctx): Promise<Json> => {
  const keys: string[] = []
  const run = async (key: string) => { await ctx.step(key, 'record', { ms: 1 }); keys.push(key) }
  await run('s1'); await run('s2')
  await ctx.waitFor('answer', {})
  await run('s3'); await run('s4'); await run('s5')
  return { keys }
}
/** The new code without any care: a step more before the wait (s1b), and s2 has a new name. */
const upgradeNaive = async (ctx: Ctx): Promise<Json> => {
  const keys: string[] = []
  const run = async (key: string) => { await ctx.step(key, 'record', { ms: 1 }); keys.push(key) }
  await run('s1'); await run('s1b'); await run('s2-renamed')
  await ctx.waitFor('answer', {})
  await run('s3'); await run('s4'); await run('s5')
  return { keys }
}
/** The new code with the engine's own switch for changes. */
const upgradePatched = async (ctx: Ctx): Promise<Json> => {
  const keys: string[] = []
  const run = async (key: string) => { await ctx.step(key, 'record', { ms: 1 }); keys.push(key) }
  await run('s1')
  if (await ctx.changed('more-steps')) { await run('s1b'); await run('s2-renamed') } else { await run('s2') }
  await ctx.waitFor('answer', {})
  await run('s3'); await run('s4'); await run('s5')
  return { keys }
}

/** A step that returns what it was asked to return. */
export const returnProgram: Program = async (ctx, input: { what: string }) => {
  const got = await ctx.step('1-return', 'returns', { what: input.what }, { attempts: 1 })
  return { type: typeof got, length: typeof got === 'string' ? got.length : null, value: typeof got === 'string' ? got.slice(0, 20) : got ?? 'undefined' }
}

/** One long step between two short ones: for the database that goes away and for the worker that hangs. */
export const longStepProgram: Program = async (ctx, input: { ms: number }) => {
  const a = await ctx.step('1-short', 'record', { ms: 1 })
  const b = await ctx.step('2-long', 'record', { ms: input.ms })
  const c = await ctx.step('3-short', 'record', { ms: 1 })
  return { steps: [a, b, c] }
}

/** Many steps, for the size of the history and the speed. */
export const manyStepsProgram: Program = async (ctx, input: { steps: number }) => {
  for (let i = 0; i < input.steps; i++) await ctx.step(`s${i}`, 'nothing', {})
  return input.steps
}

export function programs(version: string): Record<string, Program> {
  const upgrade = version === 'v2-naive' ? upgradeNaive : version === 'v2-patched' ? upgradePatched : upgradeOld
  return {
    case: caseProgram,
    wait: waitProgram,
    upgrade,
    // The third way: the version is part of the program's name, and the old code stays beside the new one.
    'upgrade@1': upgradeOld,
    ...(version === 'v1' ? {} : { 'upgrade@2': upgradeNaive }),
    returns: returnProgram,
    long: longStepProgram,
    many: manyStepsProgram,
  }
}
