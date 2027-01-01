/**
 * Trying a draft with code of its own (SBX-2): one step alone, and a step of a whole workflow. The running program with its real engine and
 * a made-up Studio. The service of the boxes is the real one over HTTP; behind it the programs run as processes of this machine.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { TryProgress, TryResult, type TryStep } from '@nexgile/agent-spec/studio-link'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { chartAndTable, withCalculating } from './calculating-desk.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HelpdeskWorld } from './helpdesk.ts'
import { answeringBoxes } from './made-up-boxes.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/deliveries')
/** The same script in a workflow that asks no system. */
const SUMS = `id: sums
title: Work out the days late
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { due: { type: string, format: date }, came: { type: string, format: date } }, required: [due, came] }
steps:
  - { id: rest, title: Rest, kind: wait, for: 1s }
  - id: late
    title: Days late
    kind: script
    language: python
    script: days-late
    input: { type: object, properties: { due: { type: string, format: date }, came: { type: string, format: date }, value: { type: string, format: decimal } }, required: [due, came, value] }
    with: { due: "\${input.due}", came: "\${input.came}", value: "100.00" }
    output: { type: object, properties: { days: { type: integer }, claim: { type: string, format: decimal } }, required: [days, claim] }
output: { days: "\${steps.late.output.days}" }
deadline: 1h
`
const SCRIPT = 'scripts/days-late.py'
const drafted = (script?: string): Uint8Array => {
  const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(EXAMPLE, file), 'utf8')]))
  files.set('workflows/sums.yaml', SUMS)
  if (script !== undefined) files.set(SCRIPT, script)
  const packed = packPackage(new Map([...files].map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
}

let t: TestInstallation
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
let boxes: Awaited<ReturnType<typeof answeringBoxes>>
const processes = new ProcessBoxes()
const world = new HelpdeskWorld()
let program: Program
let admin: TestCaller
beforeAll(async () => {
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  boxes = await answeringBoxes((call) => processes.run(call))
  const area = (id: string, more = '') => `  ${id}:\n    name: ${id}\n    timeZone: Europe/Berlin\n    forTests: true\n    roles: { administrator: { people: [owner@acme.test] } }\n${more}`
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)}\n${area('try-out', '    features: [sealed_box]\n')}${area('half', '    features: [sealed_box]\n')}${area('without')}${boxes.settings}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    made-up: { kind: openai-compatible, address: "${world.origin}/v1", key: none }\n  areas:\n    try-out: { main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } }, reserve: { connection: made-up, model: made-up-too, prices: { input: "1.00", output: "5.00" } } }\n`, undefined, { off: { without: ['sealed_box'] } })
  Object.assign(t.env, boxes.env)
  program = await t.start({ env: t.env })
  admin = await addPerson(program, 'Adam', { 'try-out': ['administrator'], half: ['administrator'] })
  await allow('try-out', true)
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await server?.stop()
  await boxes?.stop()
  await world.stop()
})

const allow = async (area: string, isOn: boolean) => expect((await call(program, admin, 'PUT', `/api/v1/areas/${area}/box`, { isOn, reason: 'For the sums.' })).status).toBe(200)
type Order = Extract<Parameters<MadeUpStudio['order']>[0], { do: 'try' }>
const ALONE: Order['start'] = { step: { workflow: 'late-delivery', step: 'days-late' } }
const INPUT = { due: '2027-03-01', came: '2027-03-05', value: '1200.00' }
const order = (more: Partial<Order> = {}, archive = drafted()): string => studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 4, area: 'try-out', start: ALONE, input: INPUT, ...more }, archive)
async function over(id: string): Promise<{ result: TryResult; steps: Map<string, TryStep> }> {
  await until('the order is answered', () => studio.answers.has(id), 30_000)
  const answer = studio.answers.get(id)![0]!
  if ('failed' in answer) throw new Error(`${answer.failed}: ${answer.message}`)
  const steps = new Map<string, TryStep>()
  for (const said of studio.progress.get(id) ?? []) for (const step of TryProgress.parse(said).steps) steps.set(step.key, step)
  return { result: TryResult.parse(answer.result), steps }
}

describe('one step with code alone', () => {
  test('gets the input that somebody typed in, and gives its result, what it printed, its limits and its times', async () => {
    const script = `${readFileSync(join(EXAMPLE, SCRIPT), 'utf8').replace('    days = ', '    print("due", due)\n    days = ')}`
    const { result, steps } = await over(order({}, drafted(script)))
    expect(result).toMatchObject({ state: 'done', problem: null, costUsd: '0', output: { value: { answer: { days: 4, claim: '24.00' } } } })
    expect([...steps.keys()]).toEqual(['days-late'])
    expect(steps.get('days-late')).toMatchObject({
      id: 'days-late', kind: 'script', state: 'done', input: { value: INPUT }, output: { value: { days: 4, claim: '24.00' } }, problem: null,
      code: [{
        key: 'days-late/box', language: 'python', state: 'done', limit: null, refusal: null, limits: { seconds: 2, memoryBytes: 128 * 1024 * 1024 }, times: { tookMs: expect.any(Number) },
        output: { text: 'due 2027-03-01\n', bytes: 15 }, errors: { text: '', bytes: 0 },
      }],
    })
  }, 30_000)

  test('that fails says in which line, with the words of the language; the run does not go on after the error', async () => {
    const { result, steps } = await over(order({}, drafted('def run(input):\n    late = {}["days"]\n    return {"days": late, "claim": "0.00"}\n')))
    expect(result).toMatchObject({ state: 'failed', problem: { code: 'script_failed', message: 'The script "days-late" failed in line 2 (KeyError).', step: 'days-late' } })
    const step = steps.get('days-late')!
    expect(step.problem).toMatchObject({ code: 'script_failed' })
    expect(step.code).toMatchObject([{ state: 'failed', line: 2 }])
    expect(step.code![0]!.errors.text).toContain('KeyError: \'days\'')
  }, 30_000)

  test('that comes to a limit says its name', async () => {
    const { result, steps } = await over(order({}, drafted('def run(input):\n    while input:\n        pass\n    return {"days": 0, "claim": "0.00"}\n')))
    expect(result.problem).toMatchObject({ code: 'code_time', message: 'The script "days-late" was broken off: it took longer than 2 seconds.' })
    expect(steps.get('days-late')!.code).toMatchObject([{ state: 'broke_off', limit: 'time', line: null }])
  }, 30_000)

  test('is refused with words when its input does not fit, when there is no such step, or when the step has no code', async () => {
    await expect(over(order({ input: { due: '2027-03-01' } }))).rejects.toThrow(/^input_refused: The input does not fit: .*"came" is missing/)
    for (const step of ['nothing', 'delivery']) {
      await expect(over(order({ start: { step: { workflow: 'late-delivery', step } } }))).rejects.toThrow(`package_refused: The draft has no step with code "${step}" in the workflow "late-delivery".`)
    }
  }, 30_000)

  test('runs nowhere without a box: neither in an area whose administrator has not allowed code, nor in one without the part', async () => {
    const before = processes.seen.length
    for (const [area, code] of [['half', 'code_not_allowed'], ['without', 'code_not_here']] as const) {
      const { result, steps } = await over(order({ area }))
      expect(result).toMatchObject({ state: 'failed', problem: { code } })
      expect(steps.get('days-late')!.code).toMatchObject([{ state: 'refused', refusal: code.slice('code_'.length), limits: null, times: null }])
    }
    expect(processes.seen.length).toBe(before)
  }, 30_000)
})

test('an agent that calculates with code: the person who tries it sees each program, what it printed, its errors and its files', async () => {
  const wrong = 'print("one")\nprint({}["amount"])\n'
  const programs = [wrong, chartAndTable(4)]
  world.script = ({ answers }) => (answers.length < 2 ? { tool: 'calculate', input: { code: programs[answers.length]! } } : JSON.stringify({ answer: 'It is 8.00.' }))
  const { files } = withCalculating()!
  const packed = packPackage(files!)
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  const { result, steps } = await over(order({ start: { workflow: 'figures' }, input: { question: 'What did we spend?' } }, packed.archive))
  expect(result).toMatchObject({ state: 'done', output: { value: { answer: 'It is 8.00.' } } })
  expect(steps.get('figures')!.code).toMatchObject([
    { language: 'python', state: 'failed', program: { text: wrong, bytes: wrong.length }, output: { text: 'one\n' }, line: 2, files: [] },
    { state: 'done', program: { text: programs[1]! }, line: null, files: [{ name: 'spend.csv', bytes: expect.any(Number) }, { name: 'spend.png', bytes: expect.any(Number) }] },
  ])
  // a script of the package stands in the package
  const alone = await over(order())
  expect(alone.steps.get('days-late')!.code).toMatchObject([{ program: null, files: [] }])
}, 30_000)

test('Studio hears where code runs, and no more where an administrator turns it off', async () => {
  const says = () => studio.asked.at(-1)!.areas.map(({ id, code }) => [id, code])
  expect(says()).toEqual([['finance', undefined], ['sales', undefined], ['try-out', 'on'], ['half', 'off'], ['without', 'not_here']])
  await allow('half', true)
  // it says so with its next question, which it asks at once after an order
  await over(order())
  await until('it says so', () => says().find(([id]) => id === 'half')![1] === 'on')
  await allow('half', false)
}, 30_000)

test('a try of the whole workflow begins at the step with code, with another input for it', async () => {
  const first = order({ start: { workflow: 'sums' }, input: { due: '2027-03-01', came: '2027-03-02' } })
  await until('it rests', () => (studio.progress.get(first)?.length ?? 0) > 0)
  studio.say(first, { do: 'go_on', step: 'rest' })
  expect((await over(first)).result).toMatchObject({ state: 'done', output: { value: { days: 1 } } })
  const next = order({ start: { workflow: 'sums' }, input: { due: '2027-03-01', came: '2027-03-02' }, from: { order: first, step: 'late', input: { ...INPUT, came: '2027-03-11' } } })
  const { result, steps } = await over(next)
  expect(result).toMatchObject({ state: 'done', output: { value: { days: 10 } } })
  expect([...steps.values()].map(({ key, state }) => [key, state])).toEqual([['rest', 'taken_over'], ['late', 'done']])
}, 30_000)
