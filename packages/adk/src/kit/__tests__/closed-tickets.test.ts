/** Documents for a knowledge base, in TypeScript (./packages/closed-tickets.ts), say the same as in YAML (packages/agent-spec/fixtures/v1/closed-tickets). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, file, list, role, workflow } from '@nexgile/adk'
import type { BooleanExpr, IntegerExpr, StepBuilder, TextExpr } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import closedTickets from './packages/closed-tickets.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/closed-tickets')

test('two workflows that keep documents, look for them and take them out are the same in TypeScript and in YAML', () => {
  const built = build(closedTickets)
  if (!built.ok) throw new Error(built.problems.map(({ file: at, path, message }) => `${at} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.workflows).toEqual(theirs.package.model.workflows)
  expect(mine.package.model.tests).toEqual(theirs.package.model.tests)
})

const INPUT = { number: 'integer', paper: file(), topics: list({ id: 'text', words: 'text', paper: file() }) } as const
type W = StepBuilder<typeof INPUT>

/** What a function that writes steps down gives: the steps of the file, or what is wrong. */
function written(describe: (w: W) => unknown): { steps?: any[]; messages: string[] } {
  const one = workflow('one', { timeZone: 'UTC', case: { key: ({ input }) => input.number }, input: INPUT, deadline: '1h' }, (w) => {
    describe(w as unknown as W)
    w.end('done')
  })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), connections: { solved: { kind: 'knowledge', base: 'solved', access: 'itself' } }, contents: [one] }))
  if (!built.ok) return { messages: built.problems.map(({ message }) => message) }
  const read = readPackage(built.files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return { steps: read.package.model.workflows.one!.steps, messages: checkPackage(built.files).findings.filter(({ severity }) => severity === 'error').map(({ message }) => message) }
}
const SOLVED = { connection: 'solved' } as const

describe('a document for a knowledge base', () => {
  test('a file, a text, a look and a removal: the step says what was written and no more', () => {
    const { steps, messages } = written((w) => {
      w.keepInKnowledge('paper', { ...SOLVED, key: `paper-${w.input.number}`, file: w.input.paper, readers: [role('legal')], hide: ['name'], then: 'go_on' })
      w.keepInKnowledge('words', { ...SOLVED, key: 'words', text: 'So it goes.', fields: { of: w.input.number, kinds: ['a', 'b'] }, deadline: '3d', onFailure: 'continue' })
      w.keepInKnowledge('there', { ...SOLVED, key: 'words', look: true })
      w.keepInKnowledge('out', { ...SOLVED, key: 'words', takeOut: true })
    })
    expect(messages).toEqual([])
    const KIND = { kind: 'keep-in-knowledge', connection: 'solved' }
    expect(steps!.slice(0, 4)).toEqual([
      { id: 'paper', title: 'Paper', ...KIND, key: 'paper-${input.number}', file: '${input.paper}', readers: ['role:legal'], hide: ['name'], then: 'go_on' },
      { id: 'words', title: 'Words', ...KIND, key: 'words', text: 'So it goes.', fields: { of: '${input.number}', kinds: ['a', 'b'] }, deadline: '3d', on_failure: 'continue' },
      { id: 'there', title: 'There', ...KIND, key: 'words', look: true },
      { id: 'out', title: 'Out', ...KIND, key: 'words', take_out: true },
    ])
  })

  test('of a list, a function says the document of one entry', () => {
    const { steps, messages } = written((w) => {
      const all = w.keepInKnowledge('all', { ...SOLVED, items: w.input.topics, document: (topic, index) => ({ key: topic.id, name: `${index}. ${topic.id}`, file: topic.paper, fields: { words: topic.words } }) })
      w.keepInKnowledge('there', { ...SOLVED, items: w.input.topics, document: (topic) => ({ key: topic.id }), look: true })
      w.end('told', { when: all.output.documents.length().above(1) })
    })
    expect(messages).toEqual([])
    expect(steps!.slice(0, 2)).toMatchObject([
      { items: '${input.topics}', key: '${item.id}', name: '${index}. ${item.id}', file: '${item.paper}', fields: { words: '${item.words}' } },
      { items: '${input.topics}', key: '${item.id}', look: true },
    ])
  })

  test('what the step gives is known, and the format says the same', () => {
    const { messages } = written((w) => {
      const kept = w.keepInKnowledge('kept', { ...SOLVED, key: 'a', text: 'b' })
      const [key, wasThere, version, address]: [TextExpr, BooleanExpr, IntegerExpr, TextExpr] = [kept.output.key, kept.output.wasThere, kept.output.version, kept.output.address]
      w.keepInKnowledge('next', { ...SOLVED, key, text: `${wasThere} ${version} ${address}`, then: 'go_on' })
      const seen = w.keepInKnowledge('seen', { ...SOLVED, key: 'a', look: true })
      w.end('is-there', { when: seen.output.isThere, message: `${seen.output.key}` })
      const all = w.keepInKnowledge('all', { ...SOLVED, items: w.input.topics, document: (topic) => ({ key: topic.id, text: topic.words }), deadline: '2d' })
      w.each('told', all.output.documents, { atOnce: 1, max: 200 }, (b, one) => void b.end('told-one', { when: one.wasThere, message: `${one.key} ${one.version} ${one.address}` }))
      const soon = w.keepInKnowledge('soon', { ...SOLVED, key: 'a', text: 'b', then: 'go_on' })
      // @ts-expect-error a step that goes on at once does not know the version
      const nothing = () => soon.output.version
      // @ts-expect-error and there is no such field at all
      w.end('never', { message: `${nothing.length} ${soon.output.nothing}` })
    })
    expect(messages).toEqual(['The workflow "one": There is no field "nothing" in the output of the step "soon" (what it did with the knowledge base). Its fields are: key, wasThere.'])
  })

  test.each<[string, (w: W) => unknown, RegExp]>([
    ['neither a file nor a text', (w) => w.keepInKnowledge('a', { ...SOLVED, key: 'a' } as never), /does one thing with the knowledge base.*None is there\./],
    ['a file and a text', (w) => w.keepInKnowledge('a', { ...SOLVED, key: 'a', file: w.input.paper, text: 'b' } as never), /Here are "file" and "text"\./],
    ['without a key', (w) => w.keepInKnowledge('a', { ...SOLVED, text: 'b' } as never), /"key"/],
    ['without a connection', (w) => w.keepInKnowledge('a', { key: 'a', text: 'b' } as never), /"connection"/],
    ['a list without a function', (w) => w.keepInKnowledge('a', { ...SOLVED, items: w.input.topics, key: 'a', text: 'b' } as never), /goes through a list with both "items" and "document"/],
    ['a document that is no function', (w) => w.keepInKnowledge('a', { ...SOLVED, items: w.input.topics, document: { key: 'a' } } as never), /is a function that says the document of one entry/],
    ['a key beside the list', (w) => w.keepInKnowledge('a', { ...SOLVED, items: w.input.topics, key: 'a', document: () => ({ key: 'a', text: 'b' }) } as never), /"key" of the step "a" belongs to each document of the list/],
    ['a function that gives nothing back', (w) => w.keepInKnowledge('a', { ...SOLVED, items: w.input.topics, document: () => {} } as never), /gives back a document/],
    ['a look inside of a document', (w) => w.keepInKnowledge('a', { ...SOLVED, items: w.input.topics, document: () => ({ key: 'a', look: true }) } as never), /"look"/],
    ['fields that are a list', (w) => w.keepInKnowledge('a', { ...SOLVED, key: 'a', text: 'b', fields: ['c'] } as never), /holds what is known about the document by name/],
    ['a name that does not exist', (w) => w.keepInKnowledge('a', { ...SOLVED, key: 'a', text: 'b', title2: 'c' } as never), /"title2"/],
    ['no object', (w) => w.keepInKnowledge('a', 'b' as never), /says which document it keeps, and in which base/],
  ])('%s is said in one sentence', (_, describe_, message) => {
    const { messages } = written(describe_)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatch(message)
  })
})
