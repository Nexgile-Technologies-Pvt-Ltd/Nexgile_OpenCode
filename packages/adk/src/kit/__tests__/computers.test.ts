/** An agent on a computer of its own, in TypeScript (./packages/supplier-portal.ts), says the same as in YAML (packages/agent-spec/fixtures/v1/supplier-portal). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, build, money, role, workflow, type StepBuilder } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import supplierPortal from './packages/supplier-portal.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/supplier-portal')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()

test('a package whose agent works on a computer is the same in TypeScript and in YAML', () => {
  const built = build(supplierPortal)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

const MONEY = { money: money('0.05', 'EUR') } as const
const buyer = agent('buyer', { role: 'You buy.', instructions: 'Look.', model: 'main', mode: 'act', tools: [], input: { article: 'text' }, output: { text: 'text', pieces: 'integer' }, budget: MONEY, maxModelCalls: 2 })
const plain = agent('plain', { role: 'You look.', instructions: 'Look.', model: 'main', mode: 'read', tools: [], output: { text: 'text' }, budget: MONEY, maxModelCalls: 2 })

const INPUT = { article: 'text' } as const
/** The first step of a workflow that this writes, or the first problem. */
function written(steps: (w: StepBuilder<typeof INPUT>) => void): unknown {
  const flow = workflow('flow', { timeZone: 'UTC', case: { key: ({ input }) => input.article }, input: INPUT, deadline: '1d' }, (w) => steps(w))
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {} }, connections: { portal: { kind: 'web', access: 'itself' } }, contents: [flow] }))
  return built.ok ? built.package.workflows.flow!.steps[0] : built.problems[0]!.message
}
const BROWSER = { connection: 'portal', sites: ['portal.example.test'] } as const
const HOW = { goal: 'One price.', browser: BROWSER, budget: MONEY, timeout: '5m' } as const

describe('what the step writes', () => {
  test('everything that it can say, and all that it gives is there with its types', () => {
    expect(written((w) => {
      const { result, files } = w.computer('look', buyer, { article: w.input.article }, {
        ...HOW, browser: { ...BROWSER, start: `https://portal.example.test/${w.input.article}`, signIn: 'person', withoutAsking: ['Search'] }, files: true, commands: { seconds: 30, memoryMb: 256 },
        ask: { to: role('head'), deadline: '4h', standIn: role('boss'), giveUp: '1d' }, budget: { ...MONEY, tokens: 500 }, onFailure: 'continue',
      }).output
      w.end('done', { when: result.pieces.above(1), message: `${result.text}` })
      w.end('files', { when: files.length().above(0) })
    })).toEqual({
      id: 'look', title: 'Look', kind: 'computer', agent: 'buyer', goal: 'One price.', with: { article: '${input.article}' },
      browser: { connection: 'portal', sites: ['portal.example.test'], start: 'https://portal.example.test/${input.article}', sign_in: 'person', without_asking: ['Search'] }, files: true, commands: { seconds: 30, memory_mb: 256 },
      ask: { to: 'role:head', deadline: '4h', stand_in: 'role:boss', give_up: '1d' }, budget: { money: { amount: '0.05', currency: 'EUR' }, tokens: 500 }, timeout: '5m', on_failure: 'continue',
    })
  })
  test('only what it has to say, with an agent that has no input', () => {
    expect(written((w) => { w.computer('look', plain, {}, HOW) })).toEqual({ id: 'look', title: 'Look', kind: 'computer', agent: 'plain', goal: 'One price.', browser: BROWSER, budget: { money: { amount: '0.05', currency: 'EUR' } }, timeout: '5m' } as never)
  })
})

test('what cannot be written is said with a sentence that shows how it is right', () => {
  const computer = (how: unknown) => written((w) => w.computer('look', buyer, { article: 'a' }, how as never))
  const step = 'The workflow "flow": The step "look"'
  expect(computer(undefined)).toStartWith(`${step} says what has to be done and where: w.computer('look', buyer,`)
  for (const field of ['goal', 'browser', 'budget', 'timeout']) expect(computer({ ...HOW, [field]: undefined })).toStartWith(`The workflow "flow": "${field}" is missing.`)
  expect(computer({ ...HOW, retry: { attempts: 2, wait: '1s' } })).toStartWith(`${step} (computer) has no field "retry".`)
  expect(computer({ ...HOW, browser: 'portal' })).toContain(`"browser" of the step "look" says where it may go: { connection: 'portal', sites: ['portal.example.com'] }. This is the text "portal".`)
  expect(computer({ ...HOW, browser: { ...BROWSER, sign_in: 'vault' } })).toContain('"browser" of the step "look" has no field "sign_in".')
  expect(computer({ ...HOW, browser: { connection: 'portal' } })).toContain('"sites" is missing.')
  expect(computer({ ...HOW, commands: 60 })).toContain('"commands" of the step "look" says how long a program of the agent may take')
  expect(computer({ ...HOW, ask: role('head') })).toContain('"ask" of the step "look" says who sees the page and says yes')
  expect(computer({ ...HOW, ask: { to: role('head') } })).toContain('"deadline" is missing.')
})
