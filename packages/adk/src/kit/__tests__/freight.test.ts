/** XML, SOAP and answers that are texts and tables in TypeScript (./packages/freight.ts) say the same as in YAML (packages/agent-spec/fixtures/v1/freight). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, read, role } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import freight from './packages/freight.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/freight')

test('each call and each answer is the same in TypeScript and in YAML', () => {
  const built = build(freight)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()]).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

const said = (call: unknown) => {
  const one = read('delivery', {
    connection: 'yard', call: call as { method: 'GET'; path: '/x' }, input: { no: 'text' }, output: { No: 'text' },
    state: 'approved', source: { kind: 'service', ref: 'yard' }, owner: role('lead'), valid: { from: '2026-01-01', until: null },
  })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { yard: { kind: 'http', access: 'itself' } }, contents: [one] }))
  return built.ok ? new TextDecoder().decode(built.files.get('ontology/reads/delivery.yaml')) : built.problems.map(({ message }) => message)
}

test('one value alone can be the whole text between two marks, and a text stays as it is written', () => {
  const yaml = said(({ input }: { input: { no: unknown } }) => ({ method: 'POST', path: '/x', soap: { version: '1.1', body: `<No>${input.no}</No>` } }))
  expect(yaml).toContain('<No>${input.no}</No>')
  expect(yaml).toContain('version: "1.1"')
})

test('a field that nobody knows, and XML that is not finished, are refused with a sentence', () => {
  expect(said({ method: 'POST', path: '/x', soap: { version: '1.1', envelope: '<a/>' } })).toEqual(['The read "delivery": "soap" of a call has no field "envelope". Its fields are: version, action, header, body.'])
  expect(said({ method: 'GET', path: '/x', answer: { kind: 'csv', decimal: ',' } })).toEqual(['The read "delivery": "answer" of a call has no field "decimal". Its fields are: kind, namespaces, separator, columns, decimalSign, limit, name.'])
  expect(said({ method: 'POST', path: '/x', xml: 7 })).toEqual([expect.stringContaining('call.xml is a text. Values of the case stand in it like this')])
  expect(said({ method: 'POST', path: '/x', xml: '<a>' })).toEqual([expect.stringContaining('Line 1')])
  // what is no group at all gets the sentence of the format
  expect(said({ method: 'POST', path: '/x', soap: '<a/>' })).toEqual([expect.stringContaining('it has to be a group of fields')])
  expect(said({ method: 'GET', path: '/x', answer: 'text' })).toEqual([expect.stringContaining('Say how the system answers')])
})
