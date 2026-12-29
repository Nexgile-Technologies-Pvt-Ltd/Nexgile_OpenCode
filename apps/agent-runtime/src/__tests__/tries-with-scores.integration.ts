/**
 * Trying a draft with the steps that work with scores (FLW-6): the running program with its real engine, a made-up Studio and a made-up model. What
 * Studio is told of a letter that is sorted, ranked and answered in several drafts, and what holds when an answer of such a step is pinned.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { asksForSources, verdictsFor } from '@nexgile/agent-runtime/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { TryProgress, TryResult, type TryStep } from '@nexgile/agent-spec/studio-link'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { lettersFiles, lettersModel, lettersSettings, lettersWorld } from './letters-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = lettersWorld()
let t: TestInstallation
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
beforeAll(async () => {
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  t = await createInstallation((text) => lettersSettings(world.settings(text)).replaceAll('features: [chat]', 'features: [chat, answer_sources]').replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`).replace('    timeZone: Europe/Berlin\n', '$&    forTests: true\n'))
  await t.start({ env: t.env, fetch: undefined })
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
  await world.stop()
})
beforeEach(() => {
  world.heard.length = 0
  let made = 0
  world.script = lettersModel(() => `Draft ${++made}, worth ${made < 3 ? 3 : 5} of 5`)
})

const packed = packPackage(lettersFiles())
if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
const INPUT = { number: 'L-1', letter: 'Two chairs, please. 93 % order.', earlier: [{ id: 'A-1', text: 'Worth nothing' }, { id: 'A-2', text: 'worth 4 of 5' }] }
type Order = Extract<Parameters<MadeUpStudio['order']>[0], { do: 'try' }>
async function tried(more: Partial<Order> = {}, of = packed): Promise<{ id: string; result: TryResult; steps: Map<string, TryStep>; grew: number[] }> {
  const id = studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 5, area: 'finance', start: { workflow: 'letter' }, input: INPUT, ...more }, of.ok ? of.archive : new Uint8Array())
  await until('the order is answered', () => studio.answers.has(id), 30_000)
  const answer = studio.answers.get(id)![0]!
  if ('failed' in answer) throw new Error(`${answer.failed}: ${answer.message}`)
  const steps = new Map<string, TryStep>()
  /** How many answers were there each time when the page heard of the step. */
  const grew: number[] = []
  for (const said of studio.progress.get(id) ?? []) {
    for (const step of TryProgress.parse(said).steps) {
      steps.set(step.key, step)
      if (step.id === 'write') grew.push(step.answers?.length ?? 0)
    }
  }
  return { id, result: TryResult.parse(answer.result), steps, grew }
}

test('a try tells the scores of each class, the list in its order, and each answer with its score while the step works', async () => {
  const { result, steps, grew } = await tried()
  expect(result).toMatchObject({ state: 'done', problem: null, output: { value: { about: 'order', score: '5' } } })
  expect(steps.get('about')).toMatchObject({ kind: 'classify', state: 'done', output: { value: { class: 'order', score: '1.00' } } })
  expect(steps.get('about')!.models).toHaveLength(3)
  expect(steps.get('best')).toMatchObject({ kind: 'rank', output: { value: { best: { id: 'A-2' }, entries: [{ place: 1, score: '0.80' }, { place: 2, score: '0.00' }] } } })
  const write = steps.get('write')!
  expect(write.answers!.map(({ number, round, score, most }) => [number, round, score, most]).toSorted()).toEqual([[1, 1, '3', '5'], [2, 1, '3', '5'], [3, 2, '5', '5'], [4, 2, '5', '5']])
  expect(write.answers!.map(({ output }) => (output as { value: { answer: string } }).value.answer).toSorted()).toEqual(['Draft 1, worth 3 of 5', 'Draft 2, worth 3 of 5', 'Draft 3, worth 5 of 5', 'Draft 4, worth 5 of 5'])
  expect(write.answers!.every(({ reason }) => reason.startsWith('As the made-up judge sees it.'))).toBeTrue()
  // somebody who watches sees them come
  expect(grew).toEqual(grew.toSorted((a, b) => a - b))
  expect(grew.at(-1)).toBe(4)
})

test('a pinned answer of each of them stands there as it is, and nobody is asked; one that no such step can give is refused', async () => {
  const about = { class: 'question', score: '0.95', scores: [{ class: 'question', score: '0.95' }, { class: 'order', score: '0.05' }, { class: 'complaint', score: '0' }, { class: 'invoice', score: '0' }, { class: 'other', score: '0' }], reason: 'It asks.' }
  const write = { best: { answer: 'Yes.' }, score: '4.8', most: '5', stopped: 'good', answers: [{ number: 1, round: 1, score: '4.8', reason: 'Good.' }] }
  const pins = (steps: Record<string, unknown>) => ({ steps: Object.entries(steps).map(([step, output]) => ({ step, output })), reads: [] }) as Order['pins']
  const { result, steps } = await tried({ pins: pins({ about, write }) })
  expect(result).toMatchObject({ state: 'done', output: { value: { about: 'question', answer: 'Yes.', score: '4.8' } } })
  expect([steps.get('about')!.state, steps.get('write')!.state, steps.get('best')!.state]).toEqual(['pinned', 'pinned', 'done'])
  // the list was asked for, and nothing else
  expect(world.heard.every(({ asked }) => asked[0]!.startsWith('What counts: '))).toBeTrue()
  await expect(tried({ pins: pins({ about: { ...about, class: 'thanks' } }) })).rejects.toThrow(/about/)
})

test('a try begins again at a step in which an agent answers several times, with another input for it, and what was before is taken over', async () => {
  const first = await tried()
  world.heard.length = 0
  const again = await tried({ from: { order: first.id, step: 'write', input: { letter: 'Four tables, please.' } } })
  expect(again.result).toMatchObject({ state: 'done', output: { value: { about: 'order', score: '5' } } })
  expect(again.steps.get('write')).toMatchObject({ state: 'done', input: { value: { letter: 'Four tables, please.' } } })
  expect(again.steps.get('about')?.state).toBe('taken_over')
  expect(world.heard.some(({ asked }) => asked.some((text) => text.includes('Four tables, please.')))).toBeTrue()
  expect(world.heard.some(({ asked }) => asked.some((text) => text.includes('Two chairs, please.')))).toBeFalse()
  await expect(tried({ from: { order: first.id, step: 'about', input: { letter: 'Other' } } })).rejects.toThrow('The step "about" takes no input of its own.')
})

test('an answer whose sentences need a source comes with each of them and what says it (SAF-5)', async () => {
  const files = lettersFiles()
  const writer = new TextDecoder().decode(files.get('agents/writer.yaml'))
  files.set('agents/writer.yaml', new TextEncoder().encode(`${writer.trimEnd()}\nsources: { every_sentence: true, below: say_so }\n`))
  const wants = packPackage(files)
  const { script } = world
  world.script = (heard) => {
    if (asksForSources(heard.told)) return verdictsFor(heard.asked[0]!, { 'Draft one': null, 'You want': 'Two chairs' })
    return heard.told.includes('You answer the customers') ? JSON.stringify({ answer: 'You want two chairs. Draft one, worth 5 of 5. You get 3 of them for EUR 12.00.' }) : script(heard)
  }
  const { result, steps } = await tried({}, wants)
  expect(result).toMatchObject({ state: 'done' })
  expect(steps.get('write')!.sentences).toEqual({
    answer: 1, claims: 3, held: 1, percent: 33, least: '0.8', became: 'said', without: null, more: 0,
    lines: [
      { field: 'answer', text: 'You want two chairs.', is: 'held', missing: [], says: '', by: [{ kind: 'input', title: 'What the step was given', tool: null, place: '', quote: expect.stringContaining('Two chairs, please.') }] },
      { field: 'answer', text: 'Draft one, worth 5 of 5.', is: 'none', missing: expect.any(Array), says: expect.any(String), by: [] },
      { field: 'answer', text: 'You get 3 of them for EUR 12.00.', is: 'none', missing: ['3', 'EUR 12.00'], says: '', by: [] },
    ],
  })
})
