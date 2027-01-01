/** BLD-2: what counts as a result of an agent, when it counts no more, and when a cheaper model did as well. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { type PackageFiles, readPackage } from '../../files/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { good, MODELS, packageOf, reportOf } from '../../test-report/__tests__/made-up.ts'
import { testsOfAgent } from '../../test-report/index.ts'
import { asGood, reservesAsGood, resultOf, toTry, workOf } from '../index.ts'

const folder = (name: string): PackageFiles => filesOf(join(import.meta.dir, '../../../ready', name))
const text = (value: string) => new TextEncoder().encode(value)
const words = (files: PackageFiles, path: string) => new TextDecoder().decode(files.get(path))
const read = (files: PackageFiles): AgentPackage => readPackage(files).package.model as AgentPackage
const withText = (files: PackageFiles, path: string, change: (was: string) => string): PackageFiles => new Map([...files, [path, text(change(words(files, path)))]])

describe('the mark of the work', () => {
  const files = folder('help-desk')
  const mark = workOf(read(files), 'help-desk')
  test('is another one when the agent, a tool of it or one of its tests is another one', () => {
    expect(mark).toBeString()
    expect(workOf(read(withText(files, 'agents/help-desk.yaml', (was) => was.replace(/^role: /m, 'role: Now '))), 'help-desk')).not.toBe(mark)
    expect(workOf(read(withText(files, 'tests/in-german.yaml', (was) => was.replace(/^title: /m, 'title: Now '))), 'help-desk')).not.toBe(mark)
    const without = new Map(files)
    without.delete('tests/in-german.yaml')
    expect(workOf(read(without), 'help-desk')).not.toBe(mark)
  })
  test('stays when only its model is another one, or the words of the project', () => {
    expect(workOf(read(withText(files, 'agents/help-desk.yaml', (was) => was.replace(/^model: main$/m, 'model: small'))), 'help-desk')).toBe(mark!)
    expect(workOf(read(withText(files, 'agent-package.yaml', (was) => was.replace(/^title: .*$/m, 'title: Another title'))), 'help-desk')).toBe(mark!)
  })
  test('there is none of an agent that nobody knows', () => {
    for (const id of ['nobody', 'constructor', '__proto__']) expect(workOf(read(files), id)).toBeNull()
  })
})

describe('the files of a try', () => {
  test('no role has a reserve, comments and the other fields stay, and the draft is not touched', () => {
    const files = new Map(folder('help-desk'))
    const before = '# our models\nmodels:\n  main:\n    description: Talks. # with people\n    reserve: second\n  second: {}\n  third:\n    reserve: main\n'
    files.set('models.yaml', text(before))
    const changed = new Map(toTry(files, 'help-desk', 'small')!.map(({ path, content }) => [path, content]))
    expect([...changed.keys()].sort()).toEqual(['agents/help-desk.yaml', 'models.yaml'])
    expect(changed.get('models.yaml')).not.toContain('reserve')
    expect(changed.get('models.yaml')).toContain('description: Talks. # with people')
    expect(changed.get('models.yaml')).toContain('small: {}')
    expect(words(files, 'models.yaml')).toBe(before)
  })
  test('the role that the agent has already changes nothing but the reserves', () => {
    const files = new Map(folder('help-desk'))
    files.set('models.yaml', text('models:\n  main:\n    reserve: second\n  second: {}\n'))
    expect(toTry(files, 'help-desk', 'main')!.map(({ path }) => path)).toEqual(['models.yaml'])
    files.set('models.yaml', text('models:\n  main: {}\n'))
    expect(toTry(files, 'help-desk', 'main')).toEqual([])
  })
  test('nobody can read the file, or there is no such agent', () => {
    const files = new Map(folder('help-desk'))
    expect(toTry(files, 'nobody', 'main')).toBeNull()
    files.set('models.yaml', text('models: [\n'))
    expect(toTry(files, 'help-desk', 'main')).toBeNull()
  })
})

describe('the tests of an agent', () => {
  test('are those that name it, or a workflow in which it works', () => {
    const pkg = read(folder('help-desk'))
    // the other two are about an action alone, and ask no model
    expect(testsOfAgent(pkg, 'help-desk').map(({ id }) => id)).toEqual(Object.keys(pkg.tests).filter((id) => id !== 'lead-is-away' && id !== 'lost-answer').sort())
    expect(testsOfAgent(pkg, 'nobody')).toEqual([])
  })
})

describe('what a report says', () => {
  const cases = good(4)
  const pkg = packageOf(cases)
  const [agent] = Object.keys(pkg.agents) as [string]
  const ofTwo = (reserve: { runs: string | null }) => reportOf({ cases, reserve: { name: 'made-up-other-1', runs: ({ runs }) => reserve.runs ?? runs } })

  test('of the model of the agent alone, by the name that it had in the tests', async () => {
    const report = await reportOf({ cases })
    expect(resultOf(report, pkg, agent)).toMatchObject({ model: MODELS.main.name, tests: 4, right: 4, runs: 12, costUsd: expect.closeTo(0.01, 6) })
    expect(resultOf(report, pkg, 'nobody')).toBeNull()
    expect(resultOf(report, { ...pkg, tests: {} }, agent)).toBeNull()
  })

  test('the model that steps in did as well: only when it is right as often and costs less', async () => {
    const [worse, same] = [await ofTwo({ runs: '++-' }), await ofTwo({ runs: null })]
    const copy = (report: typeof same): typeof same => structuredClone(report)
    const halved = copy(same)
    for (const part of halved.parts) if (part.reserve_for !== null) for (const one of part.cases) for (const run of one.runs) run.cost_usd = '0.0026'
    expect(reservesAsGood(halved, pkg)[0]).toEqual({ agent, found: { role: null, model: 'made-up-other-1', now: MODELS.main.name, savesPercent: 74, tests: 4, right: 4, rightNow: 4 } })
    // the same price, or a test that it does not pass
    expect(reservesAsGood(same, pkg)).toEqual([])
    const both = copy(worse)
    for (const part of both.parts) if (part.reserve_for !== null) for (const one of part.cases) for (const run of one.runs) run.cost_usd = '0.0026'
    expect(reservesAsGood(both, pkg)).toEqual([])
  })
})

describe('as good and cheaper', () => {
  const now = { role: 'main', model: 'm', tests: 20, right: 18, runs: 60, costUsd: 0.01, ms: 900 }
  const other = (more: Partial<typeof now>) => ({ ...now, role: 'small', model: 's', costUsd: 0.004, ...more })
  test('the cheapest of those that did at least as well', () => {
    expect(asGood(now, [other({}), other({ role: 'tiny', model: 't', costUsd: 0.001 }), other({ role: 'bad', model: 'b', costUsd: 0.0001, right: 17 })])).toMatchObject({ role: 'tiny', savesPercent: 90 })
  })
  test('nothing to say: another set of tests, no price, the same model, hardly cheaper, or none was right', () => {
    const none: Array<ReturnType<typeof other>> = [other({ tests: 19 }), other({ costUsd: null as unknown as number }), other({ model: 'm' }), other({ costUsd: 0.0096 })]
    for (const one of none) expect(asGood(now, [one])).toBeNull()
    expect(asGood({ ...now, right: 0 }, [other({ right: 0 })])).toBeNull()
    expect(asGood({ ...now, costUsd: 0 }, [other({ costUsd: 0 })])).toBeNull()
    expect(asGood(now, [])).toBeNull()
  })
})
