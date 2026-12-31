/** Knowledge bases of the area in TypeScript (./packages/knowledge.ts) say the same as in YAML (packages/agent-spec/fixtures/v1/knowledge). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, document, read, role, text } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import knowledge from './packages/knowledge.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/knowledge')

test('the connections, their searches and the tests are the same in TypeScript and in YAML', () => {
  const built = build(knowledge)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  // the two documents came with the connections: nothing else names them
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model).toEqual(theirs.package.model)
})

describe('what is wrong is said by the kit or by the check', () => {
  const rules = document('rules', { title: 'Rules', body: '# Late\n\nTwenty percent.\n' })
  const find = read('find', {
    connection: 'rules', call: ({ input }) => ({ search: input.question, limit: 5 }), input: { question: text({ minLength: 1, maxLength: 100 }) }, output: { text: 'text' },
    state: 'approved', source: { kind: 'person', ref: 'Mia' }, owner: role('head'), valid: { from: '2027-01-01', until: null },
  })
  const messages = (connection: object) => {
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { rules: { kind: 'knowledge', access: 'itself', ...connection } }, contents: [find] }))
    return built.ok ? checkPackage(built.files).findings.map(({ message }) => message) : built.problems.map(({ message }) => message)
  }
  test('a good one says nothing', () => expect(messages({ base: 'rules', testDocuments: [rules] })).toEqual([]))
  test('a base without its name', () => expect(messages({})).toEqual(['Say which knowledge base of the area it is: "base: refund-rules". Several are searched as one with "bases: [travel, it-help]", or with "label: service".']))
  test('something that is no document', () => {
    expect(messages({ base: 'rules', testDocuments: [find] })).toEqual(['"connections.rules.testDocuments[0]" needs a document, and "find" is a read.'])
    expect(messages({ base: 'rules', testDocuments: ['rules'] })[0]).toStartWith('"connections.rules.testDocuments[0]" names an entry of the package, and this is the text "rules".')
    expect(messages({ base: 'rules', testDocuments: rules })[0]).toStartWith('"testDocuments" of the connection "rules" is a list of documents')
  })
})
