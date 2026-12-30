/**
 * An agent with a shell of its own, in TypeScript (./packages/data-delivery.ts), says the same as in YAML (packages/agent-spec/fixtures/v1/data-delivery),
 * and so does one that works in Git repositories (./packages/small-repair.ts).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, build, money, role, workflow, type StepBuilder } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import dataDelivery from './packages/data-delivery.ts'
import smallRepair from './packages/small-repair.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')

test.each([['whose agents work with a shell', 'data-delivery', dataDelivery], ['whose agent works in Git repositories', 'small-repair', smallRepair]] as const)('a package %s is the same in TypeScript and in YAML', (_, name, written) => {
  const YAML = join(FIXTURES, name)
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  const built = build(written)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

const MONEY = { money: money('0.05', 'EUR') } as const
const A = { role: 'You repair.', instructions: 'Look first.', model: 'main', tools: [], budget: MONEY, maxModelCalls: 2 } as const
const clerk = agent('clerk', { ...A, mode: 'act', input: { place: 'text' }, output: { text: 'text', count: 'integer' } })
const plain = agent('plain', { ...A, mode: 'read', output: { text: 'text' } })

const INPUT = { place: 'text' } as const
/** The first step of a workflow that this writes, or the first problem. */
function written(steps: (w: StepBuilder<typeof INPUT>) => void): unknown {
  const flow = workflow('flow', { timeZone: 'UTC', case: { key: ({ input }) => input.place }, input: INPUT, deadline: '1d' }, (w) => steps(w))
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {} }, connections: { code: { kind: 'git', access: 'itself' }, computers: { kind: 'web', access: 'itself' } }, contents: [flow] }))
  return built.ok ? built.package.workflows.flow!.steps[0] : built.problems[0]!.message
}
const HOW = { goal: 'It runs.', workbench: { image: 'node', keep: '3d' }, budget: MONEY, timeout: '5m' } as const

describe('what the step writes', () => {
  test('everything that it can say, and all that it gives is there with its types', () => {
    expect(written((w) => {
      const { result, files } = w.workbench('repair', clerk, { place: w.input.place }, {
        ...HOW,
        workbench: {
          image: 'java', network: { connection: 'computers', sites: ['files.example.test'], packages: { npm: ['@acme/*'], pypi: ['pandas'], maven: ['org.acme:tool'] } },
          commands: 9, commandSeconds: 8, processors: 1, memoryMb: 256, diskMb: 128, keep: '3d', ask: { to: role('head'), deadline: '4h', standIn: role('boss'), giveUp: '1d' },
        },
        budget: { ...MONEY, tokens: 500 }, onFailure: 'continue',
      }).output
      w.end('done', { when: result.count.above(1), message: `${result.text}` })
      w.end('files', { when: files.length().above(0) })
    })).toEqual({
      id: 'repair', title: 'Repair', kind: 'workbench', agent: 'clerk', goal: 'It runs.', with: { place: '${input.place}' },
      workbench: {
        image: 'java', network: { connection: 'computers', sites: ['files.example.test'], packages: { npm: ['@acme/*'], pypi: ['pandas'], maven: ['org.acme:tool'] } },
        commands: 9, command_seconds: 8, processors: 1, memory_mb: 256, disk_mb: 128, keep: '3d', ask: { to: 'role:head', deadline: '4h', stand_in: 'role:boss', give_up: '1d' },
      },
      budget: { money: { amount: '0.05', currency: 'EUR' }, tokens: 500 }, timeout: '5m', on_failure: 'continue',
    })
  })
  test('repositories by a name, from the run and from a list, and what became of each', () => {
    expect(written((w) => {
      const { repositories } = w.workbench('repair', clerk, { place: w.input.place }, {
        ...HOW,
        workbench: {
          ...HOW.workbench,
          repositories: [
            { connection: 'code', repository: 'acme/shop' },
            { connection: 'code', repository: w.input.place, from: 'release/2', branch: `agent/${w.input.place}` },
          ],
          checks: { within: '90m', tries: 2 },
        },
      }).output
      w.end('red', { when: repositories.where('checks', '==', 'red').length().above(0) })
    })).toMatchObject({
      workbench: {
        image: 'node', keep: '3d', checks: { within: '90m', tries: 2 },
        repositories: [
          { connection: 'code', repository: 'acme/shop' },
          { connection: 'code', repository: '${input.place}', from: 'release/2', branch: 'agent/${input.place}' },
        ],
      },
    })
    // without repositories, there is nothing to say about them
    expect(written((w) => {
      const step = w.workbench('repair', clerk, { place: 'a' }, HOW)
      // @ts-expect-error: a workbench without repositories does not give any
      w.end('done', { when: step.output.repositories.length().above(0) })
    })).toContain('repositories')
  })
  test('only what it has to say, with an agent that has no input', () => {
    expect(written((w) => { w.workbench('repair', plain, {}, HOW) })).toEqual({ id: 'repair', title: 'Repair', kind: 'workbench', agent: 'plain', goal: 'It runs.', workbench: { image: 'node', keep: '3d' }, budget: { money: { amount: '0.05', currency: 'EUR' } }, timeout: '5m' })
  })
})

test('what cannot be written is said with a sentence that shows how it is right', () => {
  const bench = (how: unknown) => written((w) => w.workbench('repair', clerk, { place: 'a' }, how as never))
  const its = (more: object) => bench({ ...HOW, workbench: { ...HOW.workbench, ...more } })
  const step = 'The workflow "flow": The step "repair"'
  expect(bench(undefined)).toStartWith(`${step} says what has to be done and at which computer: w.workbench('repair', clerk,`)
  for (const field of ['goal', 'workbench', 'budget', 'timeout']) expect(bench({ ...HOW, [field]: undefined })).toStartWith(`The workflow "flow": "${field}" is missing.`)
  expect(bench({ ...HOW, retry: { attempts: 2, wait: '1s' } })).toStartWith(`${step} (workbench) has no field "retry".`)
  expect(bench({ ...HOW, workbench: 'python' })).toContain(`"workbench" of the step "repair" says what the computer of the agent is like: { image: 'python', keep: '14d' }. This is the text "python".`)
  for (const field of ['image', 'keep']) expect(its({ [field]: undefined })).toContain(`"${field}" is missing.`)
  expect(its({ memory_mb: 5 })).toContain('"workbench" of the step "repair" has no field "memory_mb".')
  expect(its({ network: 'files.example.test' })).toContain('"network" in "workbench" of the step "repair" says what its commands may reach')
  expect(its({ network: { sites: ['a.example.test'] } })).toContain('"connection" is missing.')
  expect(its({ network: { connection: 'computers', packages: ['pandas'] } })).toContain('names what may be installed')
  expect(its({ network: { connection: 'computers', packages: { cargo: ['x'] } } })).toContain('has no field "cargo"')
  expect(its({ repositories: 'acme/shop' })).toContain(`"repositories" in "workbench" of the step "repair" is a list: [{ connection: 'code', repository: 'acme/shop' }]. This is the text "acme/shop".`)
  expect(its({ repositories: ['acme/shop'] })).toContain(`"repositories[0]" in "workbench" of the step "repair" says which repository it is`)
  expect(its({ repositories: [{ connection: 'code', repository: 'a/b' }, { repository: 'a/c' }] })).toContain('"connection" is missing.')
  expect(its({ repositories: [{ connection: 'code', repository: 'a/b', key: 'x' }] })).toContain('has no field "key"')
  expect(its({ repositories: [{ connection: 'code', repository: 'a/b' }], checks: '2h' })).toContain('says how long the agent waits for the checks of the server')
  expect(its({ repositories: [{ connection: 'code', repository: 'a/b' }], checks: { tries: 2 } })).toContain('"within" is missing.')
  expect(its({ ask: role('head') })).toContain('"ask" in "workbench" of the step "repair" says who allows one more package')
  expect(its({ ask: { to: role('head') } })).toContain('"deadline" is missing.')
})

test('an agent has the same field, and its mistakes name it', () => {
  const spec = (workbench: unknown) => ({ ...A, mode: 'read' as const, output: { text: 'text' as const }, workbench: workbench as never })
  const builtWith = (workbench: unknown) => {
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {} }, connections: {}, contents: [agent('one', spec(workbench))] }))
    return built.ok ? built.package.agents.one!.workbench : built.problems[0]!.message
  }
  expect(builtWith({ image: 'python', diskMb: 200, keep: '1d' })).toEqual({ image: 'python', disk_mb: 200, keep: '1d' })
  expect(builtWith(true)).toContain('"workbench" says what the computer of the agent is like')
  expect(builtWith({ image: 'python' })).toContain('"keep" is missing.')
})
