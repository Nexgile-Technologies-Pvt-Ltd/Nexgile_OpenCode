/** The skills of an agent of another platform in TypeScript (./packages/parcels.ts) say the same as in YAML (packages/agent-spec/fixtures/v1/parcels). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, optional, read, role, text } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import parcels from './packages/parcels.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/parcels')

test('two skills of another agent are the same in TypeScript and in YAML', () => {
  const built = build(parcels)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()]).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.reads['get-shipment']!.call).toEqual(theirs.package.model.reads['get-shipment']!.call)
})

const askedWith = (call: unknown) => {
  const one = read('ask', {
    connection: 'other', call: call as { skill: string; digest: `sha256:${string}`; message: string }, input: { what: optional(text()) }, output: { text: 'text' },
    state: 'approved', source: { kind: 'service', ref: 'other' }, owner: role('lead'), valid: { from: '2026-01-01', until: null },
  })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { other: { kind: 'a2a', access: 'itself' } }, contents: [one] }))
  return built.ok ? new TextDecoder().decode(built.files.get('ontology/reads/ask.yaml')) : built.problems.map(({ message }) => message)
}
const DIGEST = `sha256:${'0'.repeat(64)}`

test('what is told can be a text or data, and one of them has to be there', () => {
  expect(askedWith({ skill: 's', digest: DIGEST, data: { fixed: 1 } })).toContain('data: { fixed: 1 }')
  expect(askedWith({ skill: 's', digest: DIGEST, message: 'Hello', asksBack: 'nobody' })).toContain('asks_back: nobody')
  expect(askedWith({ skill: 's', digest: DIGEST })).toEqual(['Say what the other agent is told: "message", or "data" for an agent that takes data.'])
  expect(askedWith({ skill: 's', digest: DIGEST, message: 'Hello', asks_back: 'nobody' })).toEqual(['The read "ask": A call with "skill" has no field "asks_back". Write "asksBack".'])
})
