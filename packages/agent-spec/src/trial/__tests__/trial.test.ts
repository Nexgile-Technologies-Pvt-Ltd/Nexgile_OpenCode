import { describe, expect, test } from 'bun:test'
import { filesOfReady, READY_IDS, type ReadyId } from '../../app-store/index.ts'
import { type PackageFiles, readPackage } from '../../files/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { examplesOf, madeUpFor, trialOf } from '../index.ts'

function read(files: PackageFiles) {
  const opened = readPackage(files)
  if (!opened.ok) throw new Error(JSON.stringify(opened.problems))
  return opened.package.model
}
const changed = (files: PackageFiles, path: string, change: (text: string) => string): PackageFiles => new Map([...files, [path, new TextEncoder().encode(change(new TextDecoder().decode(files.get(path))))]])

/** What stands in their systems when a trial begins says each made-up copy itself: their tests give the answers and no records. */
const OWN_DATA: readonly ReadyId[] = ['prepare-visit', 'answer-comments', 'plan-sprint', 'set-up-project']
/** An agent at a shell needs the sealed box of a Runtime, and a trial has none. */
const NEEDS_A_BOX: ReadyId[] = ['repair-mistake']

describe('the ready projects', () => {
  test.each(READY_IDS.filter((id) => !NEEDS_A_BOX.includes(id)))('%s can be active in a trial, and somebody can start it by hand with an example, or talk with it', async (id) => {
    const pkg = read(await filesOfReady(id))
    const { systems, obstacles, starts, chats } = trialOf(pkg)
    expect(obstacles).toEqual([])
    expect(systems.filter(({ madeUp }) => madeUp === null).map(({ name }) => name)).toEqual([])
    const { start, examples } = examplesOf(pkg)
    // what people start first is the normal case, also where another workflow has a name that comes earlier
    if (starts.length > 0) expect([starts[0]!.workflow, starts[0]!.example?.id]).toEqual([examples[0]!.workflow, examples[0]!.id])
    else expect(chats).not.toEqual([])
    // a knowledge base begins with the documents of the package, and a system of the catalogue with what stands there already
    expect(Object.keys(start)).toEqual(OWN_DATA.includes(id) ? [] : systems.filter(({ madeUp }) => madeUp !== 'knowledge').map(({ name }) => name))
    for (const { id: of, workflow, input } of examples) expect(pkg.tests[of]).toMatchObject({ workflow, input })
  })

  test.each(NEEDS_A_BOX)('%s works at a shell, and Studio says before a trial that it cannot be tried there', async (id) => {
    expect(trialOf(read(await filesOfReady(id))).obstacles).toEqual(['code'])
  })
})

test('a system is made up by what it is, and one that is a system of the company alone is left out', () => {
  const of = (name: string, kind: string, app?: string) => madeUpFor(name, { kind, app } as Parameters<typeof madeUpFor>[1])
  expect(madeUpFor('guides', { kind: 'knowledge', test_documents: ['laptops'] })).toBe('knowledge')
  expect([madeUpFor('guides', { kind: 'knowledge', test_documents: [] }), of('guides', 'knowledge')]).toEqual([null, null])
  expect([of('ledgerly', 'http'), of('desk', 'servicenow'), of('crm', 'app', 'hubspot')]).toEqual(['ledgerly', 'servicenow', 'hubspot'])
  expect([of('erp', 'http'), of('ledgerly', 'sql'), of('to-dos', 'app', 'todoist'), of('files', 'sharepoint'), of('tools', 'mcp'), of('code', 'worker'), of('other', 'a2a')]).toEqual(Array(7).fill(null))
})

test('what no trial can have is said', async () => {
  const files = await filesOfReady('help-answers')
  const withBase = read(changed(files, 'connections.yaml', (yaml) => `${yaml}\n  rules: { kind: knowledge, base: refund-rules, access: itself }\n`))
  expect(trialOf(withBase)).toMatchObject({ obstacles: ['knowledge_base'], systems: [] })
  // with documents of its own that stand in for the base, the trial makes one, and one of two is not enough
  const own = Object.keys(read(files).documents).slice(0, 1)
  const standsIn = `  rules: { kind: knowledge, title: The rules, base: refund-rules, access: itself, test_documents: [${own.join()}] }\n`
  expect(trialOf(read(changed(files, 'connections.yaml', (yaml) => `${yaml}\n${standsIn}`)))).toMatchObject({ obstacles: [], systems: [{ name: 'rules', title: 'The rules', kind: 'knowledge', madeUp: 'knowledge' }] })
  expect(trialOf(read(changed(files, 'connections.yaml', (yaml) => `${yaml}\n${standsIn}  others: { kind: knowledge, base: others, access: itself }\n`))).obstacles).toEqual(['knowledge_base'])
  const agent = 'agents/help-desk.yaml'
  expect(trialOf(read(changed(files, agent, (yaml) => `${yaml}\nmodel_labels: [eu]\n`))).obstacles).toEqual(['model_label'])
  // by words alone needs no model, and a search by meaning needs one that a trial does not have
  const search = 'ontology/reads/search-documents.yaml'
  for (const [by, expected] of [['words', []], ['meaning', ['by_meaning']], ['both', ['by_meaning']]] as const) {
    expect(trialOf(read(changed(files, search, (yaml) => yaml.replace('limit: 5 }', `limit: 5, by: ${by} }`)))).obstacles).toEqual([...expected])
  }
  const withCode = { ...read(files), python: { sum: {} } } as unknown as Parameters<typeof trialOf>[0]
  expect(trialOf(withCode).obstacles).toEqual(['code'])
  // a program that only judges holds up nobody: there it says that no box is here
  expect(trialOf(fixture('bills')).obstacles).toEqual([])
  // a flow of another package, which nobody sent there
  expect(trialOf(fixture('new-offer')).obstacles).toEqual(['other_packages'])
})

describe('an example', () => {
  test('is one in which nobody is asked something, if there is one', async () => {
    const pkg = read(await filesOfReady('leave-request'))
    const asks = examplesOf(pkg).examples.map(({ id }) => pkg.tests[id]!.answers !== undefined)
    expect(asks).toEqual([...asks].sort((a, b) => Number(a) - Number(b)))
    expect(asks[0]).toBeFalse()
  })

  test('is the one that is called a normal case, also when somebody is asked in it', async () => {
    const files = await filesOfReady('bank-complaint')
    const first = (pkg: ReturnType<typeof read>) => examplesOf(pkg).examples[0]!.id
    expect(read(files).tests['a-normal-case']!.answers).toBeDefined()
    expect(first(read(files))).toBe('a-normal-case')
    // one that cannot be done by hand is no example, whatever its name
    expect(first(read(changed(files, 'tests/a-normal-case.yaml', (yaml) => `${yaml}\nat: "2027-01-11T09:00:00Z"\n`)))).toBe('only-a-question')
  })

  test('is none when something else has to be arranged for it, or when its systems hold something else than those of the first', async () => {
    const files = await filesOfReady('it-tickets')
    const pkg = read(files)
    // each of its tests has a ticket of its own
    expect(examplesOf(pkg).examples).toHaveLength(1)
    for (const more of ['faults: [{ connection: desk, fault: error_500 }]', 'at: "2027-01-11T09:00:00Z"']) {
      const without = read(changed(files, 'tests/a-team.yaml', (yaml) => `${yaml}\n${more}\n`))
      expect(examplesOf(without).examples.map(({ id }) => id)).not.toContain('a-team')
    }
  })

  test('is none when it needs a system that is left out', async () => {
    const pkg = read(await filesOfReady('it-tickets'))
    const left = { ...pkg, connections: { ...pkg.connections!, connections: { desk: { ...pkg.connections!.connections.desk!, kind: 'sql' as const } } } }
    expect(examplesOf(left)).toEqual({ start: {}, examples: [] })
    expect(trialOf(left)).toMatchObject({ systems: [{ name: 'desk', madeUp: null }], starts: [{ example: null }] })
  })

  test('there are at most ten', async () => {
    expect(examplesOf(read(await filesOfReady('leave-request'))).examples).toHaveLength(10)
  })
})
