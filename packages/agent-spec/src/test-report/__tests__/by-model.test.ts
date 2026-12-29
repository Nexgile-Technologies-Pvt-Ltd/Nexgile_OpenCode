import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '../../schema/index.ts'
import { modelsInTests } from '../index.ts'
import { good, LEVEL_MODELS, MODELS, packageOf, reportOf, runsOf } from './made-up.ts'

const CASES = good(4)
const pkg = packageOf(CASES)
const withRole = (model: string, one: AgentPackage = pkg): AgentPackage => ({ ...one, agents: Object.fromEntries(Object.entries(one.agents).map(([id, agent]) => [id, { ...agent, model }])) })

describe('what the tests say about each model', () => {
  test('the model of the role, the one that stepped in, and the one for easy requests, each with its own numbers', async () => {
    const report = await reportOf({
      cases: CASES,
      reserve: { name: 'made-up-other-1', runs: ({ id, runs }) => (id === 'good-1' ? '++-' : runs) },
      levelled: { runs: ({ id, runs }) => (id === 'good-2' || id === 'good-3' ? '---' : runs), cost: '0.004' },
    })
    const found = modelsInTests(report, pkg)
    expect(found.map(({ name, version, as, role, numbers: { tests, right, runs } }) => [name, version, as, role, `${right} of ${tests}`, runs])).toEqual([
      [MODELS.main.name, MODELS.main.version, 'role', 'main', '4 of 4', 12],
      ['made-up-other-1', null, 'reserve', 'main', '3 of 4', 12],
      [LEVEL_MODELS.easy.name, null, 'easy', 'main', '2 of 4', 12],
    ])
    expect(found[0]!.numbers.costUsd).toBeCloseTo(0.01)
    expect(found[2]!.numbers.costUsd).toBeCloseTo(0.004)
    expect(found[0]!.numbers.ms).toBe(1300)
    expect(found[0]!.agents.map(({ id, numbers }) => [id, numbers.right, numbers.tests])).toEqual(Object.keys(pkg.agents).map((id) => [id, 4, 4]))
  })

  test('a test that asks no model says nothing about one, and a locked one counts without the name of an agent', async () => {
    const locked = good(2, { locked: true })
    const report = await reportOf({ cases: [...CASES, ...locked] })
    const alone: AgentPackage = { ...pkg, tests: { ...pkg.tests, 'good-1': { id: 'good-1', title: 'The limit', rule: 'limit', input: {}, expect: {} } as unknown as AgentPackage['tests'][string] } }
    const [main] = modelsInTests(report, alone)
    // three tests of the workflow and the two locked ones
    expect([main!.numbers.tests, main!.numbers.right]).toEqual([5, 5])
    expect(main!.agents.map(({ numbers }) => numbers.tests)).toEqual(Object.keys(pkg.agents).map(() => 3))
  })

  test('the model of a role that no agent has is left out, and so is one that answered no request or whose runs are missing', async () => {
    const report = await reportOf({ cases: CASES, levelled: { requests: { easy: 0, normal: 12, hard: 0 } }, part: { models: { ...MODELS, judge: { name: 'made-up-judge', version: null } } } })
    expect(modelsInTests(report, pkg).map(({ name }) => name)).toEqual([MODELS.main.name])
    // the agents have another role now
    expect(modelsInTests(report, withRole('small'))).toEqual([])
    const none = await reportOf({ cases: CASES.map((one) => ({ ...one, runs: '' })) })
    expect(modelsInTests(none, pkg)).toEqual([])
    // one that could not run did run: it did not pass
    const away = await reportOf({ cases: CASES.map((one) => ({ ...one, runs: '???' })) })
    expect(modelsInTests(away, pkg)[0]!.numbers).toMatchObject({ tests: 4, right: 0, runs: 12 })
  })

  test('an agent alone: only the tests that name it count for it, and each helper of a team has those of the team', async () => {
    const [first] = Object.values(pkg.agents)
    const two: AgentPackage = {
      ...pkg,
      agents: { ...pkg.agents, writer: { ...first!, id: 'writer', title: 'Writes', team: undefined } as unknown as AgentPackage['agents'][string] },
      tests: { ...pkg.tests, 'good-4': { ...pkg.tests['good-4']!, workflow: undefined, agent: 'writer' } as unknown as AgentPackage['tests'][string] },
    }
    const report = await reportOf({ cases: CASES, part: { results: CASES.flatMap(({ id }) => runsOf(id, id === 'good-4' ? '-' : '+++')) } })
    const [main] = modelsInTests(report, two)
    expect(main!.numbers).toMatchObject({ tests: 4, right: 3 })
    expect(main!.agents.map(({ id, title, numbers }) => [id, title, `${numbers.right}/${numbers.tests}`])).toEqual([[first!.id, first!.title, '3/3'], ['writer', 'Writes', '0/1']])
  })
})
