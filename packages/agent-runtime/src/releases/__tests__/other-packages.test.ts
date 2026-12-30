/** What a release needs from its area because of other packages and of teams with three levels (FLW-5, #2066). */
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { expect, test } from 'bun:test'
import { featuresOf, labelsMissing } from '../index.ts'
import { exampleFiles } from '../testing/index.ts'

const helper = (agent: string, more: object = {}) => ({ agent, ...more })
const packageOf = (agents: Record<string, object>, workflows: Record<string, { steps?: object[]; open_to?: string[] }> = {}) => ({
  manifest: { name: 'offers' }, connections: { connections: {} }, reads: {}, actions: {}, python: {}, javascript: {}, judges: {}, models: { models: {} },
  agents: Object.fromEntries(Object.entries(agents).map(([id, one]) => [id, { id, model: 'main', tools: [], ...one }])),
  workflows: Object.fromEntries(Object.entries(workflows).map(([id, one]) => [id, { id, triggers: [], steps: [], ...one }])),
}) as unknown as AgentPackage
const uses = (...of: Parameters<typeof packageOf>) => featuresOf(packageOf(...of)).includes('flows')

test('the part "flows" is needed for each way to use another package, and for more than two levels', () => {
  expect(uses({ one: {}, two: { team: { helpers: [helper('one')] } } }, { run: { steps: [{ id: 'other', kind: 'workflow', workflow: 'sub' }] } })).toBe(false)
  const far = { id: 'other', kind: 'workflow', package: 'credit-check', release: '^3.2.0', workflow: 'check' }
  expect(uses({}, { run: { steps: [far] } })).toBe(true)
  // however deep it stands
  expect(uses({}, { run: { steps: [{ id: 'branch', kind: 'choose', branches: [{ when: 'x', steps: [{ id: 'all', kind: 'each', steps: [far] }] }] }] } })).toBe(true)
  expect(uses({ one: { team: { helpers: [helper('expert', { package: 'credit-check', release: '^3.2.0' })] } } })).toBe(true)
  // whoever may be called, too: without the part nobody could
  expect(uses({}, { run: { open_to: ['offers'] } })).toBe(true)
  expect(uses({ one: { open_to: ['offers'] } })).toBe(true)
  expect(uses({ one: {}, two: { team: { helpers: [helper('one')] } }, three: { team: { helpers: [helper('two')] } } })).toBe(true)
})

test('the packages of the examples say it too', () => {
  const of = (name: string) => {
    const read = readPackage(exampleFiles(name))
    if (!read.ok) throw new Error(name)
    return featuresOf(read.package.model).includes('flows')
  }
  expect(['new-offer', 'credit-check', 'refund', 'credit', 'everything'].map(of)).toEqual([true, true, false, false, false])
})

test('the labels of an agent hold for everybody below it in the team, at each level, and for nobody of another package', () => {
  const asked: Array<[string, string[]]> = []
  const lacks = (role: string, labels: readonly string[]) => {
    asked.push([role, [...labels].sort()])
    return labels.filter((label) => label !== 'eu')
  }
  const pkg = packageOf({
    lead: { model: 'large', model_labels: ['eu', 'no-training'], team: { helpers: [helper('middle'), helper('expert', { package: 'credit-check' })] } },
    middle: { model: 'main', team: { helpers: [helper('last')] } },
    last: { model: 'small', model_labels: ['eu'] },
    alone: { model: 'other' },
  })
  expect(labelsMissing(pkg, lacks)).toEqual([
    { role: 'large', agent: 'lead', labels: ['no-training'] }, { role: 'main', agent: 'middle', labels: ['no-training'] }, { role: 'small', agent: 'last', labels: ['no-training'] },
  ])
  expect(asked).toEqual([['large', ['eu', 'no-training']], ['main', ['eu', 'no-training']], ['small', ['eu', 'no-training']]])
})
