/**
 * What a workflow keeps from one run for the next one (#2084), in whole runs of the example "letters" and of small workflows: what a run finds
 * when it begins, what it leaves, a stop of the program at each moment, two runs at once, and what the record says.
 */
import { join, resolve } from 'node:path'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { describe, expect, test } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import { MadeUpKeptValues, MemoryWorkflows, type StopPlace } from '../../testing/index.ts'
import { flow } from './made-up.ts'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/letters')
const readLetters = (): AgentPackage => {
  const paths = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter(path => statSync(join(FOLDER, path)).isFile())
  const result = readPackage(new Map(paths.map(path => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))])))
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result.package.model
}
const LETTERS = readLetters()

const DAY = 'letters-of-a-day'
const nameOf = (workflow: string, name: string, key: string | null = null, of = 'letters') => MadeUpKeptValues.nameOf({ scope: { areaId: 'finance' }, package: of, workflow }, name, key)
const letter = (number: number, customer = 'C-1', print = `paper-${number}`) => ({ number, customer, print })
/** What stands there now, by short names. */
const left = ({ kept: { values, entries } }: MemoryWorkflows) => ({
  last: values.get(nameOf(DAY, 'last-letter')) ?? null, seen: [...(entries.get(nameOf(DAY, 'seen')) ?? [])].sort(),
  ofC1: values.get(nameOf('one-letter', 'letters-of-customer', 'C-1')) ?? null, customers: values.get(nameOf('one-letter', 'customers')) ?? null,
})

describe('the letters of a day', () => {
  test('the first run takes all, and the next one only what came since', async () => {
    const workflows = new MemoryWorkflows(LETTERS)
    const first = await workflows.run(DAY, { letters: [letter(107), letter(106)] })
    expect([first.result, first.output]).toEqual(['done', { taken: 2, twice: 0 }])
    expect(left(workflows)).toEqual({ last: 107, seen: ['paper-106', 'paper-107'], ofC1: 2, customers: ['C-1'] })
    const second = await workflows.play(await workflows.start(DAY, { letters: [letter(107), letter(108, 'C-1', 'paper-107'), letter(109)] }, { scope: { areaId: 'finance', runId: 'second', caseId: 'case-2', releaseDigest: 'sha256-made-up' } }))
    // 108 is the paper of 107 once more
    expect([second.result, second.output]).toEqual(['done', { taken: 2, twice: 1 }])
    expect(left(workflows)).toEqual({ last: 109, seen: ['paper-106', 'paper-107', 'paper-109'], ofC1: 3, customers: ['C-1'] })
  })

  test('a stop of the program at each of its moments loses nothing and counts nothing twice', async () => {
    const input = { letters: [letter(107), letter(108), letter(109, 'C-2')] }
    const whole = new MemoryWorkflows(LETTERS)
    const expected = await whole.run(DAY, input)
    const stands = left(whole)
    expect(stands).toEqual({ last: 109, seen: ['paper-107', 'paper-108', 'paper-109'], ofC1: 2, customers: ['C-1', 'C-2'] })
    const steps = whole.engine.begun.length
    expect(steps).toBeGreaterThan(20)
    for (const place of ['before', 'during', 'after'] as StopPlace[]) {
      for (let at = 1; at <= steps; at++) {
        const workflows = new MemoryWorkflows(LETTERS)
        workflows.engine.stopAt(at, place)
        const run = await workflows.run(DAY, input)
        expect([place, at, run.result, run.output, { ...left(workflows), customers: (left(workflows).customers as string[]).sort() }]).toEqual([place, at, expected.result, expected.output, stands])
      }
    }
  }, 60_000)

  test('of two runs at the same moment each letter is done once, and the slower one writes nothing over', async () => {
    const workflows = new MemoryWorkflows(LETTERS)
    const ids = ['one', 'two']
    for (const [index, runId] of ids.entries()) await workflows.start(DAY, { letters: [letter(107), letter(108), ...(index === 0 ? [letter(109)] : [])] }, { scope: { areaId: 'finance', runId, caseId: runId, releaseDigest: 'sha256-made-up' } })
    const runs = await Promise.all(ids.map(runId => workflows.play(runId)))
    expect(runs.map(({ engine }) => ((engine as { output?: { end?: { result?: string } } }).output?.end?.result)).sort()).toEqual(['done', 'overtaken'])
    expect(left(workflows)).toMatchObject({ seen: ['paper-107', 'paper-108', 'paper-109'], ofC1: 3 })
  })
})

/** A flow that takes what is kept by its name. */
const COUNTS = flow(
  `- { id: it, title: It, kind: remember, name: rounds, add: 1 }
- { id: say, title: Say, kind: data, results: { before: "\${kept.rounds}", isFirst: "is_missing(\${kept.last})" } }
- { id: keep, title: Keep, kind: remember, name: last, set: "\${input.invoiceId}" }`,
  `kept:
  rounds: { schema: { type: integer }, begin: 0, keep: 30d }
  last: { schema: { type: string }, keep: 30d }
  unused: { schema: { type: string }, keep: 30d }
output: { before: "\${steps.say.output.before}", isFirst: "\${steps.say.output.isFirst}" }`,
)

describe('what a run finds when it begins', () => {
  test('stands in expressions, stays for the whole run, and the record says what it was', async () => {
    const workflows = new MemoryWorkflows(COUNTS)
    expect((await workflows.run('flow', { invoiceId: 'R-1' })).output).toEqual({ before: 0, isFirst: true })
    const again = await workflows.play(await workflows.start('flow', { invoiceId: 'R-2' }, { scope: { areaId: 'finance', runId: 'second', caseId: 'case-2', releaseDigest: 'sha256-made-up' } }))
    // the step before had counted already
    expect(again.output).toEqual({ before: 1, isFirst: false })
    const found = ['run-flow', 'second'].map(run => workflows.record.of(run, 'kept.found'))
    expect(found).toEqual([
      [{ type: 'kept.found', v: 1, names: ['rounds', 'last'], found: [], values: { rounds: 0 } }],
      [{ type: 'kept.found', v: 1, names: ['rounds', 'last'], found: ['rounds', 'last'], values: { rounds: 1, last: 'R-1' } }],
    ])
    // it stands right behind the beginning
    expect(workflows.record.of('second').slice(0, 2).map(({ type }) => type)).toEqual(['run.started', 'kept.found'])
  })

  test('is asked for only by a workflow that takes it by its name', async () => {
    const workflows = new MemoryWorkflows(LETTERS)
    await workflows.run('one-letter', { number: 1, customer: 'C-1' })
    expect(workflows.record.of('run-one-letter', 'kept.found')).toEqual([])
    expect(workflows.engine.begun.some((name: string | { name?: string }) => JSON.stringify(name).includes('@kept'))).toBe(false)
  })

  test('is what the rules of the area let through by now, and a run that may not have it does not begin', async () => {
    const start = async (verdict: 'pass' | 'refuse', value: Json) => {
      const workflows = new MemoryWorkflows(COUNTS, { content: { check: async ({ place, value: checked }) => (place === 'from_outside' ? { verdict, value: value as never, found: [{ kind: 'email', by: null as never, count: 1, paths: ['/last'] }] as never, marks: [], raisesApproval: false, gaps: [] } : { verdict: 'pass', value: checked as never, found: [], marks: [], raisesApproval: false, gaps: [] }) } })
      return { workflows, run: await workflows.run('flow', { invoiceId: 'R-1' }) }
    }
    const refused = await start('refuse', {})
    expect(refused.run).toMatchObject({ result: 'failed', problem: { code: 'content_refused' } })
    expect(refused.workflows.record.of('run-flow', 'step.started')).toEqual([])
    const hidden = await start('pass', { rounds: 5, last: '[email 1 bcdfg]' })
    expect(hidden.workflows.record.of('run-flow', 'kept.found')[0]).toMatchObject({ values: { rounds: 5, last: '[email 1 bcdfg]' } })
    expect(hidden.run.output).toEqual({ before: 5, isFirst: false })
  })

  test('has the key of this case, and a case without one does not begin', async () => {
    const pkg = flow(
      '- { id: it, title: It, kind: remember, name: rounds, add: 1 }\n- { id: other, title: Other, kind: remember, name: rounds, key: "\'of-all\'", add: 1 }',
      'kept: { rounds: { schema: { type: integer }, begin: 0, key: "${input.invoiceId}", keep: 30d } }\noutput: { before: "${kept.rounds}", now: "${steps.it.output.value}" }',
    )
    const workflows = new MemoryWorkflows(pkg)
    const run = async (invoiceId: string, runId: string) => (await workflows.play(await workflows.start('flow', { invoiceId }, { scope: { areaId: 'finance', runId, caseId: runId, releaseDigest: 'sha256-made-up' } }))).output
    expect([await run('A', 'a1'), await run('A', 'a2'), await run('B', 'b1')]).toEqual([{ before: 0, now: 1 }, { before: 1, now: 2 }, { before: 0, now: 1 }])
    expect(workflows.kept.values.get(nameOf('flow', 'rounds', 'of-all', pkg.manifest.name))).toBe(3)
    expect(await new MemoryWorkflows(pkg).run('flow', {})).toMatchObject({ result: 'failed' })
  })
})

test('what a step looks up is what the rules of the area let through by now', async () => {
  const pkg = flow('- { id: it, title: It, kind: remember, name: last, look: true }\n- { id: over, title: Over, kind: end, result: over, message: "${steps.it.output.value}" }', 'kept: { last: { schema: { type: string }, keep: 30d } }')
  const look = async (verdict: 'pass' | 'refuse') => {
    const workflows = new MemoryWorkflows(pkg, {
      content: { check: async ({ place, value }) => ({ verdict: place === 'from_outside' ? verdict : 'pass', value: (place === 'from_outside' ? { value: '[email 1 bcdfg]' } : value) as never, found: [], marks: [], raisesApproval: false, gaps: [] }) },
    })
    workflows.kept.values.set(nameOf('flow', 'last', null, pkg.manifest.name), 'ada@example.test')
    return workflows.run('flow', {})
  }
  expect((await look('pass')).engine).toMatchObject({ output: { end: { message: '[email 1 bcdfg]' } } })
  expect(await look('refuse')).toMatchObject({ result: 'failed', problem: { code: 'content_refused' } })
})

test('a value that is hidden or wrong ends the step and not the program, and "on_failure" can go on from it', async () => {
  const pkg = flow(
    `- id: it
  title: It
  kind: remember
  name: last
  set: 5
  only_if: 4
  on_failure:
    steps: [{ id: told, title: Told, kind: end, result: overtaken }]
    then: stop`,
    'kept: { last: { schema: { type: integer }, keep: 30d } }',
  )
  const workflows = new MemoryWorkflows(pkg)
  const run = await workflows.run('flow', {})
  expect(run.engine).toMatchObject({ output: { end: { result: 'overtaken' } } })
  expect(workflows.record.of('run-flow', 'step.finished').find(({ step }) => step === 'it')).toMatchObject({ result: 'failed', problem: { code: 'value_changed' } })
})
