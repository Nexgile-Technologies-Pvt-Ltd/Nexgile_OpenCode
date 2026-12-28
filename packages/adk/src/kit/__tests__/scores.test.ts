/** Steps with a score, in TypeScript (./packages/incoming-letters.ts), say the same as in YAML (packages/agent-spec/fixtures/v1/incoming-letters). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, all, build, fields, integer, judge, list, money, role, rule, text, workflow, type StepBuilder } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import incomingLetters from './packages/incoming-letters.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/incoming-letters')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()

test('a package that decides, ranks and improves is the same in TypeScript and in YAML', () => {
  const built = build(incomingLetters)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  // a mistake in a step leads to its line
  const lineOf = (step: number) => built.sourceOf('workflows/letter.yaml', ['steps', step])!.line!
  expect([lineOf(0) < lineOf(2), lineOf(2) < lineOf(3)]).toEqual([true, true])
})

const MONEY = { money: money('0.05', 'EUR') } as const
const CLASSES = { order: { title: 'Order', description: 'Wants to buy.' }, other: { title: 'Other', description: 'The rest.' } } as const
const writer = agent('writer', { role: 'You write.', instructions: 'Write.', model: 'main', mode: 'read', tools: [], input: { letter: 'text' }, output: { text: 'text', words: 'integer' }, budget: MONEY, maxModelCalls: 2 })
const plain = agent('plain', { role: 'You write.', instructions: 'Write.', model: 'main', mode: 'read', tools: [], output: { text: 'text' }, budget: MONEY, maxModelCalls: 2 })
const good = judge('good', { question: 'Is it good?', scale: 'percent', goodFrom: 80 })
const points = rule('points', { input: { text: 'text' }, output: { points: integer({ maximum: 10 }), why: 'text' }, expressions: { points: ({ input }) => input.text.length(), why: ({ input }) => input.text }, state: 'approved', source: { kind: 'person', ref: 'role:head' }, owner: role('head'), valid: { from: '2027-01-01', until: null } })

const INPUT = { letter: 'text', lines: list(fields({ part: 'text', pieces: 'integer' })), any: text() } as const
type Builder = StepBuilder<typeof INPUT>
/** The first step of a workflow that this writes, or the first problem. */
function written(steps: (w: Builder) => void): unknown {
  const flow = workflow('flow', { timeZone: 'UTC', case: { key: ({ input }) => input.letter }, input: INPUT, deadline: '1d' }, (w) => steps(w))
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {}, small: {}, judge: {} }, contents: [flow] }))
  return built.ok ? built.package.workflows.flow!.steps[0] : built.problems[0]!.message
}
const HOW = { by: 'The dearest first.', max: 9, model: 'small', budget: MONEY } as const
const WAY = { score: { judges: [good] }, goodFrom: '80', atOnce: 1, max: 2, budget: MONEY } as const

describe('what the steps write', () => {
  test('classify: data to look at, and the scores as they were set right', () => {
    expect(written((w) => {
      const about = w.classify('about', { letter: w.input.letter, from: 'shop' }, { classes: CLASSES, model: 'small', budget: { ...MONEY, tokens: 500 }, setRight: { cases: 60, of: `sha256:${'a'.repeat(64)}`, points: [{ said: 90, right: 70 }] }, timeout: '1m' })
      w.end('sure', { when: all(about.output.said.above('0.9'), about.output.class.is('order'), about.output.scores.length().is(2)), message: `${about.output.reason}` })
    })).toEqual({
      id: 'about', title: 'About', kind: 'classify', of: { letter: '${input.letter}', from: 'shop' },
      classes: [{ id: 'order', title: 'Order', description: 'Wants to buy.' }, { id: 'other', title: 'Other', description: 'The rest.' }],
      model: 'small', set_right: { cases: 60, of: `sha256:${'a'.repeat(64)}`, points: [{ said: 90, right: 70 }] }, budget: { money: { amount: '0.05', currency: 'EUR' }, tokens: 500 }, timeout: '1m',
    })
  })

  test('rank: a list that was made in the workflow, and its entries afterwards', () => {
    expect(written((w) => {
      const first = w.rank('first', w.input.lines.where('pieces', '>', 1), { ...HOW, atOnce: 2 })
      w.end('done', { message: `${first.output.best.part}`, when: all(first.output.best.pieces.above(3), first.output.entries.length().above(1)) })
    })).toEqual({ id: 'first', title: 'First', kind: 'rank', items: 'where(${input.lines}, "pieces", ">", 1)', by: 'The dearest first.', max: 9, model: 'small', at_once: 2, budget: { money: { amount: '0.05', currency: 'EUR' } } })
  })

  test('improve: scored by a rule with the answer, and an agent without an input', () => {
    expect(written((w) => {
      const best = w.improve('write', writer, { letter: w.input.letter }, { ...WAY, score: { rule: points, with: ({ output }) => ({ text: output.text }), field: 'points' }, withoutGain: 1, timeout: '5m' })
      w.end('done', { when: all(best.output.stopped.is('good'), best.output.best.words.below(100), best.output.answers.length().above(1)), message: `${best.output.score} of ${best.output.most}` })
    })).toEqual({
      id: 'write', title: 'Write', kind: 'improve', agent: 'writer', with: { letter: '${input.letter}' }, score: { rule: 'points', with: { text: '${output.text}' }, field: 'points' },
      good_from: '80', at_once: 1, max: 2, without_gain: 1, budget: { money: { amount: '0.05', currency: 'EUR' } }, timeout: '5m',
    })
    expect(written((w) => { w.improve('write', plain, {}, WAY) })).toEqual({
      id: 'write', title: 'Write', kind: 'improve', agent: 'plain', score: { judges: ['good'] }, good_from: '80', at_once: 1, max: 2, budget: { money: { amount: '0.05', currency: 'EUR' } },
    })
  })
})

test('what cannot be written is said with a sentence that shows how it is right', () => {
  const classify = (what: unknown) => written((w) => w.classify('about', w.input.letter, what as never))
  const rank = (how: unknown) => written((w) => w.rank('first', w.input.lines, how as never))
  const improve = (how: unknown) => written((w) => w.improve('write', writer, { letter: 'a' }, how as never))
  const step = (name: string) => `The workflow "flow": The step "${name}"`
  expect(classify(undefined)).toStartWith(`${step('about')} decides between classes: w.classify('about', w.input.letter,`)
  expect(classify({ model: 'small', budget: MONEY })).toStartWith(`${step('about')} decides between classes, by their ids:`)
  expect(classify({ classes: CLASSES, budget: MONEY })).toStartWith('The workflow "flow": "model" is missing.')
  expect(classify({ classes: CLASSES, model: 'small', budget: '0.05' })).toBe(`The workflow "flow": "budget" of the step "about" says what it may cost: { money: money('0.05', 'EUR') }. This is the text "0.05".`)
  expect(classify({ classes: { order: 'Order', other: 'Other' }, model: 'small', budget: MONEY })).toContain('The class "order" of the step "about" has a title and says what belongs to it')
  expect(classify({ classes: { order: { name: 'Order' } }, model: 'small', budget: MONEY })).toContain('The class "order" of the step "about" has no field "name".')
  expect(classify({ classes: CLASSES, model: 'small', budget: MONEY, setRight: 0.9 })).toContain('"setRight" of the step "about" is copied as Studio wrote it')
  expect(classify({ classes: CLASSES, model: 'small', budget: MONEY, sure: 1 })).toStartWith(`${step('about')} (classify) has no field "sure".`)
  expect(rank({ ...HOW, by: undefined })).toStartWith('The workflow "flow": "by" is missing.')
  expect(rank('dear')).toStartWith(`${step('first')} says what counts:`)
  expect(improve(undefined)).toStartWith(`${step('write')} says when an answer is good enough:`)
  expect(improve({ ...WAY, retry: { attempts: 2, wait: '1s' } })).toStartWith(`${step('write')} (improve) has no field "retry".`)
  expect(improve({ ...WAY, score: undefined })).toStartWith('The workflow "flow": "score" is missing.')
  for (const score of [{}, { judges: [good], rule: points }]) expect(improve({ ...WAY, score })).toContain('"score" of the step "write" says who scores the answers, in one way')
  expect(improve({ ...WAY, score: { judges: good } })).toContain('"judges" of the step "write" is a list of judges: [goodLetter].')
  expect(improve({ ...WAY, score: { rule: points } })).toContain('"field" is missing.')
  // one class is none to decide between, and the format says it
  expect(String(classify({ classes: { order: CLASSES.order }, model: 'small', budget: MONEY }))).toStartWith('With one class there is nothing to decide.')
})
