/** Agents with a workbench, in a step of its own and as a tool. One finding of each code has its example in ../examples. */
import { describe, expect, test } from 'bun:test'
import { readPackage } from '../../files/index.ts'
import { oneAgentOf } from '../../one-agent/index.ts'
import { PACKAGE_LIMITS, packageNameProblem, PACKAGES_FROM, type PackagesFrom, WorkbenchSchema } from '../../schema/index.ts'
import { trialOf } from '../../trial/index.ts'
import { swap } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { changed, codes, found, good } from './helpers.ts'

const FLOW = 'workflows/check-delivery.yaml'
const CLERK = 'agents/data-clerk.yaml'
const COUNTER = 'agents/counter.yaml'
const BASE = 'data-delivery'
const SITES = 'sites: [files.example.test]'
const PACKAGES = 'packages: { pypi: [charset-normalizer] }'
const ASK = '      # another package than the one above needs a yes, for this one run\n      ask: { to: role:data-team, deadline: 4h, stand_in: role:data-head }\n'
const step = (from: string, to: string) => swap(FLOW, from, to)
/** The findings with their places, in the words of a person. */
const problems = (...changes: Parameters<typeof swap>[]) => {
  const [first, ...more] = changes.map((change) => swap(...change))
  return checkPackage(changed(BASE, first!, ...more)).findings.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
const modelOf = (...changes: ReturnType<typeof swap>[]) => {
  const read = readPackage(changes.length === 0 ? good(BASE) : changed(BASE, changes[0]!, ...changes.slice(1)))
  if (!read.ok) throw new Error(read.problems.map(({ message }) => message).join('\n'))
  return read.package.model as Parameters<typeof oneAgentOf>[0]
}

describe('what it reaches', () => {
  test('a wide name of the connection holds the narrow ones of the package, and not the other way round', () => {
    const wide = swap('connections.yaml', SITES, 'sites: ["*.example.test"]')
    const at = `WORKBENCH_SITE_UNKNOWN ${FLOW} steps[0].workbench.network.sites[1]`
    const to = (sites: string) => step(PACKAGES, `sites: ${sites}\n        ${PACKAGES}`)
    expect(codes(BASE, wide, to('[files.example.test, "*.files.example.test", "*.example.test"]'))).toEqual([])
    expect(codes(BASE, wide, to('[files.example.test, example.test]'))).toEqual([at])
    expect(codes(BASE, to('[files.example.test, "*.files.example.test"]'))).toEqual([at])
    // without sites, the connection leaves them to the settings of the area
    expect(codes(BASE, swap('connections.yaml', `    ${SITES}\n`, ''), to('[files.example.test, other.example.test]'))).toEqual([])
  })

  test('its connection leads to the web, in a step and for an agent', () => {
    const http = swap('connections.yaml', `    kind: web\n    ${SITES}\n`, '    kind: http\n')
    const forAgent = swap(COUNTER, 'image: general, ', 'image: general, network: { connection: computers, packages: { npm: [prettier] } }, ')
    expect(codes(BASE, forAgent)).toEqual([])
    expect(codes(BASE, http, forAgent)).toEqual([`WRONG_CONNECTION ${COUNTER} workbench.network.connection`, `WRONG_CONNECTION ${FLOW} steps[0].workbench.network.connection`])
    expect(codes(BASE, step('connection: computers', 'connection: computer'))).toContain(`UNKNOWN_NAME ${FLOW} steps[0].workbench.network.connection`)
  })

  test('sites are for an agent that may change something: a command can send as well as load', () => {
    const reads = swap(CLERK, 'mode: act', 'mode: read')
    expect(codes(BASE, reads)).toEqual([])
    const [can] = found(BASE, reads, step(PACKAGES, SITES), step(ASK, ''))
    expect(can).toMatchObject({ code: 'WORKBENCH_CAN_SEND', path: ['steps', 0, 'workbench', 'network', 'sites'] })
    expect(can!.message).toBe('The agent "data-clerk" may only read, and from its workbench a command can send something to "files.example.test". Nobody can see from outside whether it loads or sends.')
  })

  test('the file says where something is missing', () => {
    const NETWORK: Parameters<typeof swap> = [FLOW, `      network:\n        connection: computers\n        ${PACKAGES}\n`, '']
    expect(problems(NETWORK)).toEqual(['steps.0.workbench.ask: People are asked about packages that are not named, and this workbench loads none at all. Name "packages" in "network" too, or take this out.'])
    expect(problems([FLOW, `        ${PACKAGES}\n`, ''])).toEqual([expect.stringContaining('steps.0.workbench.network: Say what it may reach: "sites", "packages", or both.'), expect.stringContaining('steps.0.workbench.ask: ')])
    expect(problems([FLOW, PACKAGES, 'packages: {}'])[0]).toContain('steps.0.workbench.network.packages: Name at least one of "npm", "pypi" and "maven"')
    expect(problems([FLOW, 'Unpack the delivery,', 'Unpack ${input.archive},'])[0]).toContain('The goal is a fixed text.')
    expect(problems([FLOW, 'deadline: 4h, stand_in: role:data-head', 'deadline: 4h, stand_in: role:data-head, give_up: 4h'])[0]).toContain('steps.0.workbench.ask.give_up: This has to be longer than the deadline (4h).')
  })
})

describe('the names of packages', () => {
  const RIGHT: Record<PackagesFrom, string[]> = {
    npm: ['*', 'left-pad', '@acme/*', '@acme/tools', 'lodash.merge', '7zip-bin', 'a'],
    pypi: ['*', 'pandas', 'ruamel.yaml', 'zope_interface', 'uvicorn[standard]', 'requests[socks, use_chardet]', 'Pillow', 'q'],
    maven: ['*', 'org.apache.commons:commons-lang3', 'org.apache.commons:*', 'junit:junit'],
  }
  const WRONG: Record<PackagesFrom, string[]> = {
    npm: ['', 'left-pad@1.3.0', 'Left-Pad', '../x', '@acme', 'a b', 'https://registry.npmjs.org/x', '*x', '@acme/x@^1', '**', '@*/x'],
    pypi: ['', 'pandas==2.3.1', 'pandas>=2', '-r', 'pandas*', 'git+https://example.test/x', './x', 'a b'],
    maven: ['', 'commons-lang3', 'org.apache.commons:commons-lang3:3.20.0', 'org apache:x', '*:x', 'org.*:x', '/a:b'],
  }
  test.each([...PACKAGES_FROM])('%s: a name is a name, without a version, an address or an option', (from) => {
    for (const name of RIGHT[from]) expect([name, packageNameProblem(from, name)]).toEqual([name, null])
    for (const name of WRONG[from]) expect([name, packageNameProblem(from, name) !== null]).toEqual([name, true])
  })
  test('one with a version hears why it does not stand here', () => {
    expect(packageNameProblem('npm', 'typescript@7.0.2')).toBe('Write only the name of the package, such as "typescript". Which version is taken, the agent says or a file of the project. The record holds what was loaded.')
    expect(packageNameProblem('pypi', 'pandas==2.3.1')).toContain('Write only the name of the package')
    expect(packageNameProblem('maven', 'commons-lang3')).toBe('A package of maven is written as "org.apache.commons:commons-lang3", or "org.apache.commons:*" for all of them. "*" is every package that the area allows.')
  })
  test('a long name takes no time', () => {
    const begun = performance.now()
    for (const from of PACKAGES_FROM) for (const sign of ['a', '.', '-', 'a.', '@', ',', ' ']) packageNameProblem(from, `a[${sign.repeat(100_000)}`)
    expect(performance.now() - begun).toBeLessThan(500)
  })
})

test('exactly each limit is taken, and one more is refused with the place and the limit', () => {
  const least = { image: 'node', keep: '1d' }
  const network = { connection: 'web' }
  const list = (count: number, of: (index: number) => string) => Array.from({ length: count }, (_, index) => of(index))
  const taken = (value: object) => WorkbenchSchema.safeParse({ ...least, ...value }).success
  const LIMITS: Array<[name: string, most: number, of: (value: number) => object, least?: number]> = [
    ['commands', PACKAGE_LIMITS.commandsOfWorkbench, (commands) => ({ commands }), 1],
    ['command_seconds', PACKAGE_LIMITS.commandSeconds, (command_seconds) => ({ command_seconds }), 1],
    ['processors', PACKAGE_LIMITS.workbenchProcessors, (processors) => ({ processors }), 1],
    ['memory_mb', PACKAGE_LIMITS.workbenchMemoryMb, (memory_mb) => ({ memory_mb }), PACKAGE_LIMITS.workbenchLeastMb],
    ['disk_mb', PACKAGE_LIMITS.workbenchDiskMb, (disk_mb) => ({ disk_mb }), PACKAGE_LIMITS.workbenchLeastMb],
    ['sites', PACKAGE_LIMITS.sitesOfWorkbench, (count) => ({ network: { ...network, sites: list(count, (index) => `s${index}.example.test`) } }), 1],
    ['packages', PACKAGE_LIMITS.packagesOfWorkbench, (count) => ({ network: { ...network, packages: { npm: list(count, (index) => `p${index}`) } } }), 1],
    ['name', PACKAGE_LIMITS.nameOfPackage, (length) => ({ network: { ...network, packages: { npm: ['a'.repeat(length)] } } }), 1],
  ]
  for (const [name, most, of, fewest] of LIMITS) expect([name, taken(of(most)), taken(of(most + 1)), taken(of(fewest!)), taken(of(fewest! - 1))]).toEqual([name, true, false, true, false])
  const [problem] = found(BASE, step('commands: 200', `commands: ${PACKAGE_LIMITS.commandsOfWorkbench + 1}`))
  expect(problem).toMatchObject({ file: FLOW, path: ['steps', 0, 'workbench', 'commands'], line: 27 })
  expect(problem!.message).toBe('At most 1000 is possible, not the number 1001.')
  // the same name twice, and a field that nobody knows
  expect(problems([FLOW, '[charset-normalizer]', '[charset-normalizer, charset-normalizer]'])[0]).toContain('"charset-normalizer" stands here twice.')
  expect(problems([FLOW, 'commands: 200', 'command: 200'])[0]).toContain('command')
})

describe('where a workbench cannot be', () => {
  test('an agent that people talk with, and steps in which several work', () => {
    const chat = swap(COUNTER, 'max_model_calls: 15\n', 'max_model_calls: 15\nchat: { open_to: [role:data-team], time_zone: Europe/Berlin, keep: 30d, max_turns: 20, budget: { money: { amount: "1.00", currency: USD } } }\n')
    expect(codes(BASE, chat)).toEqual([`WORKBENCH_NOT_THERE ${COUNTER} workbench`])
    const improve = step('kind: agent\n    agent: counter\n', 'kind: improve\n    agent: counter\n    score: { rule: x, with: {}, field: y }\n    good_from: "4"\n    at_once: 1\n    max: 3\n    budget: { money: { amount: "0.50", currency: USD } }\n')
    expect(codes(BASE, improve)).toContain(`WORKBENCH_NOT_THERE ${FLOW} steps[1].agent`)
  })
  test('the workbench of the agent and that of the step are never both there', () => {
    const [twice] = found(BASE, step('agent: data-clerk', 'agent: counter')).filter(({ code }) => code === 'WORKBENCH_TWICE')
    expect(twice).toMatchObject({ path: ['steps', 0, 'workbench'], message: 'The step "repair" says what its workbench is like, and so does the agent "counter". One of them would not hold.' })
  })
})

test('a question that comes after the end of the case is found, in the step and in the file of an agent', () => {
  const [late] = found(BASE, step('deadline: 4h, stand_in: role:data-head', 'deadline: 3d, stand_in: role:data-head'))
  expect(late).toMatchObject({ code: 'NO_TIME_LEFT', path: ['steps', 0, 'workbench', 'ask', 'deadline'] })
  expect(late!.message).toStartWith('The step "repair" asks a person when it needs a package that is not named. It asks "role:data-head" when nobody has answered after 3d')
  const [ofAgent] = found(BASE, swap(COUNTER, 'keep: 1d }', 'keep: 1d, network: { connection: computers, packages: { npm: [prettier] } }, ask: { to: role:data-team, deadline: 3d, stand_in: role:data-head } }'))
  expect(ofAgent).toMatchObject({ code: 'NO_TIME_LEFT', path: ['steps', 1, 'agent'] })
  expect(ofAgent!.fix).toContain('Write a shorter "deadline" into "workbench" in agents/counter.yaml')
})

test('what comes from a workbench is no amount that a rule or a system has said', () => {
  // the action of "refund" moves money, and its amount comes from an agent with a workbench
  const at = 'ACTS_ON_CALCULATION workflows/refund.yaml steps[3].branches[0].steps[0].with.amount'
  expect(codes('refund', swap('agents/letter-reader.yaml', 'output:\n', 'workbench: { image: python, keep: 1d }\noutput:\n'))).toEqual([at])
})

test('one agent alone gets a workbench of an agent, and none of a step', () => {
  const pkg = modelOf()
  expect(oneAgentOf(pkg)).toMatchObject({ ok: false, message: expect.stringContaining('In the step "repair" an agent works on a workbench of this step, and one agent alone has none.') })
  // the same work as a step of the kind "agent"
  const [repair, ...rest] = pkg.workflows['check-delivery']!.steps
  const flow = JSON.parse(JSON.stringify({ ...pkg.workflows['check-delivery'], steps: [{ id: 'repair', title: 'Repair', kind: 'agent', agent: 'data-clerk', with: (repair as { with: unknown }).with }, ...rest] }).replaceAll('steps.repair.output.result.', 'steps.repair.output.'))
  const both = { ...pkg, workflows: { 'check-delivery': flow } }
  const one = oneAgentOf(both)
  if (!one.ok) throw new Error(one.message)
  const added = Object.entries(one.package.agents).filter(([id]) => !Object.hasOwn(both.agents, id))
  expect(added.map(([, { workbench }]) => workbench)).toEqual([both.agents.counter!.workbench])
  const other = { ...both, agents: { ...both.agents, 'data-clerk': { ...both.agents['data-clerk']!, workbench: { image: 'python' as const, keep: '2d' } } } }
  expect(oneAgentOf(other)).toMatchObject({ ok: false, message: 'More than one of them has a workbench, and they are not alike.' })
})

test('a trial says that commands of an agent do not run there', () => {
  const pkg = modelOf()
  expect(trialOf(pkg).obstacles).toContain('code')
  const { workbench: _workbench, ...counter } = pkg.agents.counter!
  // the one of the step is enough
  expect(trialOf({ ...pkg, agents: { ...pkg.agents, counter } }).obstacles).toContain('code')
  expect(trialOf({ ...pkg, agents: { ...pkg.agents, counter }, workflows: {} }).obstacles).not.toContain('code')
})
