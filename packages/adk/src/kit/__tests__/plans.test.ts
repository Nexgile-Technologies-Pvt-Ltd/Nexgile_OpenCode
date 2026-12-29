/** An agent that plans its own work, in TypeScript (./packages/parts-offer.ts), says the same as in YAML (packages/agent-spec/fixtures/v1/parts-offer). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { action, agent, agentPackage, all, build, money, object, read, role, workflow, type StepBuilder } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import partsOffer from './packages/parts-offer.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/parts-offer')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()

test('a package whose agent plans its own work is the same in TypeScript and in YAML', () => {
  const built = build(partsOffer)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  // a mistake in the step leads to its line
  expect(built.sourceOf('workflows/offer.yaml', ['steps', 0])!.line! < built.sourceOf('workflows/offer.yaml', ['steps', 1])!.line!).toBeTrue()
})

const MONEY = { money: money('0.05', 'EUR') } as const
const from = { state: 'approved', source: { kind: 'service', ref: 'shop' }, owner: role('head'), valid: { from: '2026-12-01', until: null } } as const
const thing = object('thing', { title: 'Thing', key: ['id'], fields: { id: 'text' }, ...from })
const look = read('look', { title: 'Look', object: thing, connection: 'shop', call: { method: 'GET', path: '/{id}' }, input: { id: 'text' }, output: { id: 'text' }, ...from })
const writer = agent('writer', { role: 'You write.', instructions: 'Write.', model: 'main', mode: 'read', tools: [look], input: { letter: 'text' }, output: { text: 'text', words: 'integer' }, budget: MONEY, maxModelCalls: 2 })
const plain = agent('plain', { role: 'You write.', instructions: 'Write.', model: 'main', mode: 'read', tools: [], output: { text: 'text' }, budget: MONEY, maxModelCalls: 2 })

const INPUT = { letter: 'text' } as const
type Builder = StepBuilder<typeof INPUT>
/** The first step of a workflow that this writes, or the first problem. */
function written(steps: (w: Builder) => void): unknown {
  const flow = workflow('flow', { timeZone: 'UTC', case: { key: ({ input }) => input.letter }, input: INPUT, deadline: '1d' }, (w) => steps(w))
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {}, small: {} }, connections: { shop: { kind: 'http', access: 'itself' } }, contents: [flow] }))
  return built.ok ? built.package.workflows.flow!.steps[0] : built.problems[0]!.message
}
const HOW = { goal: 'One letter.', atOnce: 2, max: 6, budget: MONEY } as const

describe('what the step writes', () => {
  test('everything that it can say, and all that it gives is there with its types', () => {
    expect(written((w) => {
      const offer = w.plan('offer', writer, { letter: w.input.letter }, {
        ...HOW, tools: [look], rounds: 1, worker: { model: 'small', maxModelCalls: 3, timeout: '2m', budget: { ...MONEY, tokens: 500 } },
        approval: { to: role('head'), deadline: '4h', standIn: role('boss'), giveUp: '1d' }, timeout: '9m', onFailure: 'continue',
      })
      const { result, complete, missing, stopped, rounds, jobs } = offer.output
      w.end('done', { when: all(complete, result.words.above(1), missing.length().is(0), stopped.is('enough'), rounds.above(0), jobs.where('state', '==', 'done').length().above(1)), message: `${result.text}` })
    })).toEqual({
      id: 'offer', title: 'Offer', kind: 'plan', agent: 'writer', goal: 'One letter.', with: { letter: '${input.letter}' }, tools: ['read:look'], at_once: 2, max: 6, rounds: 1,
      worker: { model: 'small', max_model_calls: 3, timeout: '2m', budget: { money: { amount: '0.05', currency: 'EUR' }, tokens: 500 } }, approval: { to: 'role:head', deadline: '4h', stand_in: 'role:boss', give_up: '1d' },
      budget: { money: { amount: '0.05', currency: 'EUR' } }, timeout: '9m', on_failure: 'continue',
    })
  })
  test('only what it has to say, with an agent that has no input, and workers that only think', () => {
    expect(written((w) => { w.plan('offer', plain, {}, { ...HOW, tools: [] }) })).toEqual({
      id: 'offer', title: 'Offer', kind: 'plan', agent: 'plain', goal: 'One letter.', tools: [], at_once: 2, max: 6, budget: { money: { amount: '0.05', currency: 'EUR' } },
    })
  })
})

test('what cannot be written is said with a sentence that shows how it is right', () => {
  const plan = (how: unknown) => written((w) => w.plan('offer', writer, { letter: 'a' }, how as never))
  const step = 'The workflow "flow": The step "offer"'
  expect(plan(undefined)).toStartWith(`${step} says what has to be there at the end: w.plan('offer', writer,`)
  for (const field of ['goal', 'atOnce', 'max', 'budget']) expect(plan({ ...HOW, [field]: undefined })).toStartWith(`The workflow "flow": "${field}" is missing.`)
  expect(plan({ ...HOW, retry: { attempts: 2, wait: '1s' } })).toStartWith(`${step} (plan) has no field "retry".`)
  expect(plan({ ...HOW, tools: look })).toContain('"tools of the step "offer"" is a list of entries')
  expect(plan({ ...HOW, worker: 'small' })).toContain(`"worker" of the step "offer" says what one worker has at most: { model: 'small', maxModelCalls: 8, timeout: '3m' }. This is the text "small".`)
  expect(plan({ ...HOW, worker: { rounds: 2 } })).toContain('"worker" of the step "offer" has no field "rounds".')
  expect(plan({ ...HOW, worker: { budget: '0.05' } })).toContain('"budget" of the step "offer" says what it may cost')
  expect(plan({ ...HOW, approval: role('head') })).toContain('"approval" of the step "offer" says who looks at the plan first')
  expect(plan({ ...HOW, approval: { to: role('head') } })).toContain('"deadline" is missing.')
  // an action is no tool of an agent that can only look, and the check says that a worker never does more than its agent
  const book = action('book', { title: 'Book', object: thing, connection: 'shop', call: { method: 'POST', path: '/{id}' }, input: { id: 'text' }, effect: 'final', undo: null, key: ({ input }) => [input.id], keySentAs: { header: 'Key' }, check: { read: look, expect: ({ output }) => output.id.is('a') }, limit: { countOf: 'actions', max: 1, per: 'day', for: 'area' }, approval: { when: 'never', reason: 'It costs nothing.' }, ...from } as never)
  const flow = workflow('flow', { timeZone: 'UTC', case: { key: ({ input }) => input.letter }, input: INPUT, deadline: '1d' }, (w) => { w.plan('offer', writer, { letter: 'a' }, { ...HOW, tools: [book] }) })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {}, small: {} }, connections: { shop: { kind: 'http', access: 'itself' } }, contents: [flow] }))
  expect(built.ok ? checkPackage(built.files).findings.map(({ code }) => code) : built.problems).toContain('PLAN_TOOL_UNKNOWN')
})
