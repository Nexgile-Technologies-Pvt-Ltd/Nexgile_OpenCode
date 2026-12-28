/**
 * Every example and every ready project, run by the real interpreter (`runs-of-examples.ts` of the Runtime): the picture of each run shows
 * exactly the steps that its record has, each in the state in which the interpreter left it.
 */
import { expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { pictureOf, RunOnPicture } from '@nexgile/agent-picture'
import type { RunEventView } from '../../types.ts'
import { placeOf } from '../../words.ts'
import { runSoFar } from '../run-times.ts'
import { NAMES } from './told.ts'

const PROGRAM = resolve(import.meta.dir, '../../../../../../packages/agent-runtime/src/interpreter/__tests__/runs-of-examples.ts')
const RUNS = 24

/** As the program prints it. */
interface RunOfExample {
  from: string
  workflow: object
  events: Array<Omit<RunEventView, 'values'>>
  steps: Record<string, string>
}

function runsOfExamples(): RunOfExample[] {
  const { stdout, stderr, exitCode } = Bun.spawnSync([process.execPath, PROGRAM, String(RUNS)], { cwd: join(PROGRAM, '..') })
  if (exitCode !== 0) throw new Error(stderr.toString())
  return stdout.toString().trim().split('\n').map((line) => JSON.parse(line) as RunOfExample)
}

test('the picture of each run has the steps of its record, in their states', () => {
  /** How often a step stood in each state, in all runs together. */
  const stood = new Map<string, number>()
  const runs = runsOfExamples()
  // `smallest` has an agent alone, and no workflow that could run
  for (const name of ['refund', 'complaints', 'credit', 'everything']) expect([name, runs.some(({ from }) => from.endsWith(`/${name}`))]).toEqual([name, true])
  for (const { from, workflow, events, steps } of runs) {
    const picture = pictureOf('', workflow)
    const run = runSoFar(events.map((one) => ({ ...one, values: 'shown' })), NAMES)
    const on = new RunOnPicture(picture, run.times, null)
    // what a helper of an agent did stands at the step of the agent
    const kept = Object.entries(steps).filter(([key]) => placeOf(key).callerKey === null)
    expect([from, on.elsewhere]).toEqual([from, []])
    expect([from, run.hasGap || run.times.some(({ hasGap }) => hasGap)]).toEqual([from, false])
    const drawn = picture.steps.flatMap((step) => {
      const { state, times, earlier } = on.standing(step)
      stood.set(state, (stood.get(state) ?? 0) + 1)
      expect([from, step.id, state === 'not_reached']).toEqual([from, step.id, !kept.some(([key]) => placeOf(key).id === step.id)])
      // it stands inside of as many loops as its key has numbers
      for (const { rounds } of times) expect([from, step.id, rounds.length]).toEqual([from, step.id, on.loopsOf(step).length])
      return [...times, ...earlier].map((time) => [time.key, time.state === 'back' ? 'canceled' : time.state])
    })
    expect([from, drawn.sort()]).toEqual([from, kept.map(([key, state]) => [key, state === 'running' || state === 'waiting' ? 'canceled' : state]).sort()])
  }
  for (const state of ['done', 'failed', 'skipped', 'canceled', 'not_reached']) expect([state, stood.has(state)]).toEqual([state, true])
  expect(stood.get('done')).toBeGreaterThan(1_000)
}, 60_000)
