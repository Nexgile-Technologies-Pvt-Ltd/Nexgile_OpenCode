/** Flows and agents of other packages, in TypeScript (./packages/{credit-check,new-offer}.ts) as in YAML (packages/agent-spec/fixtures/v1). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, build, money, otherAgent, otherWorkflow, role, testCase, text, workflow } from '@nexgile/adk'
import type { BooleanExpr, StepBuilder } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import creditCheck from './packages/credit-check.ts'
import newOffer from './packages/new-offer.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')

test.each([['credit-check', creditCheck], ['new-offer', newOffer]] as const)('%s is the same in TypeScript and in YAML', (name, written) => {
  const built = build(written)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(join(YAML, name))].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, name, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.tests).toEqual(theirs.package.model.tests)
  expect(mine.package.model.agents).toEqual(theirs.package.model.agents)
})

const INPUT = { customerId: 'text' } as const
const check = otherWorkflow('credit-check', 'check-customer', { release: '^3.2', input: INPUT, output: { onAccount: 'boolean' } })
const silent = otherWorkflow('credit-check', 'write-it-down', { release: '3.2.0', input: {}, changes: true })
const expert = otherAgent('credit-check', 'credit-expert', { release: '^3.2', input: INPUT, output: { why: 'text' } })

function flow(steps: (w: StepBuilder<typeof INPUT>) => void) {
  const { problems } = build(agentPackage({
    name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('a'),
    contents: [workflow('one', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.customerId }, input: INPUT, deadline: '1d' }, steps)],
  })) as { problems?: { message: string }[] }
  return problems?.map(({ message }) => message) ?? []
}

describe('the editor and the types', () => {
  test('know what goes in and what comes back', () => {
    expect(flow((w) => {
      const done = w.workflow('check', check, { customerId: w.input.customerId })
      const answer: BooleanExpr = done.output.onAccount
      w.end('fine', { when: answer })
      w.workflow('note', silent, {})
      // @ts-expect-error: it gives nothing else
      expect(() => done.output.rating).toThrow('rating')
      // @ts-expect-error: a field that nobody takes. The check of the package says it too
      w.workflow('more', check, { customerId: w.input.customerId, amount: '1' })
    })).toEqual([])
  })
  test('nothing comes back when nothing is expected', () => {
    flow((w) => {
      const done = w.workflow('note', silent, {})
      expect(() => (done.output as unknown as Record<string, unknown>).anything).toThrow('anything')
    })
  })
})

describe('what is wrong is said where it stands', () => {
  test('an agent is no step, and a workflow is no helper', () => {
    expect(flow((w) => { w.workflow('ask', expert as never, {}) })[0]).toContain('"credit-expert" of "credit-check" is an agent')
    const helper = agent('a', { role: 'A.', instructions: 'A.', model: 'main', mode: 'read', tools: [], output: { a: 'text' }, budget: { money: money('1', 'USD') }, maxModelCalls: 1, team: { helpers: [check as never] } })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('a'), models: { main: {} }, contents: [helper] }))
    expect(built.ok ? '' : built.problems[0]!.message).toContain('is the workflow "check-customer" of "credit-check". A helper is an agent')
  })
  test('a release and an input are needed, and nothing else is taken', () => {
    expect(() => otherWorkflow('credit-check', 'a', { input: {} } as never)).toThrow('release')
    expect(() => otherWorkflow('credit-check', 'a', { release: '^1' } as never)).toThrow('input')
    expect(() => otherAgent('credit-check', 'a', { release: '^1', input: {}, version: '1' } as never)).toThrow('version')
    expect(() => otherAgent('credit-check', { release: '^1', input: {} } as never, undefined as never)).toThrow("otherAgent('credit-check', 'credit-expert'")
    expect(() => otherWorkflow('credit-check', 'a', undefined as never)).toThrow('says which releases are taken')
  })
  test('in a test, the one that answers is named by its constant', () => {
    const one = workflow('one', { timeZone: 'Europe/Berlin', case: { key: 'a' }, input: { a: text() }, deadline: '1d' }, (w) => { w.workflow('note', silent, {}) })
    const of = (value: unknown) => {
      const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('a'), contents: [testCase('t', { workflow: one, input: { a: 'a' }, others: [value as never], expect: { state: 'done' } })] }))
      return built.ok ? [] : built.problems.map(({ message }) => message)
    }
    expect(of({ of: 'check-customer', gave: {} })[0]).toContain('"others[0].of" says who answers')
    expect(of({ of: silent, gave: {}, step: 'note' })[0]).toContain('step')
    expect(of({ of: silent, gave: {} })).toEqual([])
  })
})
