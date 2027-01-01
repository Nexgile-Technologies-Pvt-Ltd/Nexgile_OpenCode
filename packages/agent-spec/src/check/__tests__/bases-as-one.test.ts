/** Connections that search in several knowledge bases as in one (docs/agents/knowledge-bases.md), as the check says it before a release. */
import { describe, expect, test } from 'bun:test'
import { describeChanges } from '../../changes/index.ts'
import { readPackage } from '../../files/index.ts'
import { basesAsOne, ConnectionSchema, PACKAGE_LIMITS, TestBaseDocumentsSchema, testDocumentsIn } from '../../schema/index.ts'
import { swap } from '../examples/example.ts'
import { changed, codes, found, good } from './helpers.ts'

const NAME = 'service-answers'
const TEST = 'tests/two-bases.yaml'
const model = (files: ReadonlyMap<string, Uint8Array>) => {
  const read = readPackage(files)
  if (!read.ok) throw new Error('unreadable')
  return read.package.model
}
const problems = (value: object) => {
  const read = ConnectionSchema.safeParse({ access: 'itself', ...value })
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}

describe('a connection of the kind "knowledge"', () => {
  test('names one base, several, or a label', () => {
    const { connections } = model(good(NAME)).connections!
    expect(Object.values(connections).map(basesAsOne)).toEqual([{ bases: ['travel', 'it-help', 'purchasing'] }, { label: 'service' }])
    expect(basesAsOne({ kind: 'knowledge' })).toBeNull()
    expect(problems({ kind: 'knowledge', base: 'travel' })).toEqual([])
  })
  test('has documents for tests in the base that is called like them, and every other one in the first (#2211)', () => {
    const test_documents = ['help', 'goodwill', 'handbook']
    const inEach = (one: object, ids: string[]) => ids.map((id) => testDocumentsIn({ kind: 'knowledge', test_documents, ...one }, id))
    expect(inEach({ bases: ['website', 'handbook', 'goodwill', 'empty'] }, ['website', 'handbook', 'goodwill', 'empty'])).toEqual([['help'], ['handbook'], ['goodwill'], []])
    expect(inEach({ label: 'service' }, ['service', 'handbook'])).toEqual([test_documents, []])
    expect(inEach({ base: 'website' }, ['website'])).toEqual([test_documents])
    expect(testDocumentsIn({ kind: 'knowledge', bases: ['travel', 'it-help'] }, 'travel')).toEqual([])
  })
  test('says exactly one of the three', () => {
    expect(problems({ kind: 'knowledge' })).toEqual([expect.stringMatching(/^base: Say which knowledge base .*"bases: \[travel, it-help\]".*"label: service"/)])
    expect(problems({ kind: 'knowledge', base: 'travel', label: 'service' })).toEqual(['label: A connection names one base ("base"), several ("bases") or a label ("label"). Take "label" out, or "base".'])
    expect(problems({ kind: 'knowledge', bases: ['travel', 'it-help'], label: 'service' })).toEqual([expect.stringContaining('label: ')])
    expect(problems({ kind: 'knowledge', base: 'travel', bases: ['travel', 'it-help'] })).toEqual([expect.stringContaining('bases: ')])
  })
  test('names two bases or more, none of them twice, and at most fifty', () => {
    const named = (count: number) => Array.from({ length: count }, (_, at) => `base-${at}`)
    expect(problems({ kind: 'knowledge', bases: ['travel'] })).toHaveLength(1)
    expect(problems({ kind: 'knowledge', bases: [] })).toHaveLength(1)
    expect(problems({ kind: 'knowledge', bases: ['travel', 'travel'] })).toHaveLength(1)
    expect(problems({ kind: 'knowledge', bases: ['travel', 'IT help'] })).toHaveLength(1)
    expect(problems({ kind: 'knowledge', bases: named(PACKAGE_LIMITS.basesAsOne) })).toEqual([])
    expect(problems({ kind: 'knowledge', bases: named(PACKAGE_LIMITS.basesAsOne + 1) })).toHaveLength(1)
  })
  test('is the only one with bases or a label', () => {
    expect(problems({ kind: 'http', bases: ['travel', 'it-help'] })).toEqual(['bases: Only a connection of the kind "knowledge" has "bases". Take it out, or write "kind: knowledge".'])
    expect(problems({ kind: 'documents', label: 'service' })).toEqual([expect.stringContaining('label: Only a connection of the kind "knowledge" has "label".')])
  })
})

describe('what only one base can do', () => {
  const KEEP = '  - { id: found, kind: read, read: search-service'
  const keep = (connection: string) => swap('workflows/look-up.yaml', KEEP, `  - { id: keep, title: Is it there?, kind: keep-in-knowledge, connection: ${connection}, key: one, look: true }\n${KEEP}`)
  test('a step keeps a document in one base', () => {
    expect(found(NAME, keep('service'))).toMatchObject([{ code: 'WRONG_CONNECTION', file: 'workflows/look-up.yaml', path: ['steps', 0, 'connection'], message: 'The connection "service" searches in all knowledge bases with the label "service", and a step "keep-in-knowledge" keeps a document in one base.' }])
    expect(found(NAME, keep('company'))).toMatchObject([{ code: 'WRONG_CONNECTION', message: expect.stringContaining('searches in 3 knowledge bases as one') }])
    expect(codes(NAME, keep('one-base'), swap('connections.yaml', '  service:\n', '  one-base: { kind: knowledge, base: travel, access: itself }\n  service:\n'))).toEqual([])
  })
  test('a question over facts goes to one base', () => {
    const READ = 'ontology/reads/search-company.yaml'
    const [output] = /output:[\s\S]*?(?=state:)/.exec(new TextDecoder().decode(good(NAME).get(READ)))!
    const facts = [swap(READ, 'use: explain\n', ''), swap(READ, 'search: "${input.question}"', 'ask_facts: "${input.question}"'), swap(READ, output, 'output:\n  type: array\n  maxItems: 5\n  items: { type: object, properties: { from: { type: string } }, required: [from] }\n')]
    expect(found(NAME, ...facts)).toMatchObject([{ code: 'WRONG_CONNECTION', file: READ, path: ['connection'], message: 'The connection "company" searches in 3 knowledge bases as one, and a question over facts goes to one base.' }])
  })
})

describe('a test', () => {
  const COMPANY = '  company:\n    - { base: travel, title: Journeys, text: "A night train counts as a hotel night." }\n'
  const given = (documents: string) => swap(TEST, 'start:\n', `start:\n${documents}`)
  test('says in which of the bases a document stands', () => {
    expect(codes(NAME, given(COMPANY))).toEqual([])
    expect(codes(NAME, given(COMPANY.replace('base: travel, ', '')))).toEqual([])
    expect(found(NAME, given(COMPANY.replace('travel', 'cars')))).toMatchObject([{ code: 'WRONG_CONNECTION', file: TEST, path: ['start', 'company', 0, 'base'], message: 'The connection "company" does not search in a knowledge base "cars".', fix: expect.stringContaining('travel, it-help, purchasing') }])
  })
  test('of one base does not say it', () => {
    const one = swap('connections.yaml', '    bases: [travel, it-help, purchasing]\n', '    base: travel\n')
    expect(found(NAME, one, given(COMPANY))).toMatchObject([{ code: 'WRONG_CONNECTION', path: ['start', 'company', 0, 'base'], message: expect.stringContaining('leads to one knowledge base') }])
  })
  test('may give the same key in two bases, and not twice in one', () => {
    const fits = (...bases: (string | undefined)[]) => TestBaseDocumentsSchema.safeParse(bases.map((base) => ({ title: 'A', text: 'B', key: 'ticket-1', ...(base && { base }) }))).success
    expect([fits('travel', 'cars'), fits('travel', 'travel'), fits(undefined, undefined), fits(undefined, 'cars')]).toEqual([true, false, false, true])
  })
})

describe('what a person reads of a change', () => {
  const changes = (...how: Parameters<typeof changed>[1][]) => describeChanges(readOf(good(NAME)), readOf(changed(NAME, ...how))).changes.map(({ key }) => key)
  const readOf = (files: ReadonlyMap<string, Uint8Array>) => {
    const read = readPackage(files)
    if (!read.ok) throw new Error('unreadable')
    return read.package
  }
  test('another base of the group, and another label', () => {
    expect(changes(swap('connections.yaml', 'purchasing]', 'purchasing, cars]'))).toEqual([expect.stringContaining('bases')])
    expect(changes(swap('connections.yaml', 'label: service', 'label: desk'))).toEqual([expect.stringContaining('label')])
  })
})
