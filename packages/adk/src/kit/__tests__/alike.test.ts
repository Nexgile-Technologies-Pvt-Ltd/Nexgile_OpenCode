/** Tests that compare groups of people in TypeScript (./packages/lending.ts) say the same as those in YAML (packages/agent-spec/fixtures/v1/lending). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, role, testCase, type AlikeSpec } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import lending, { adviser } from './packages/lending.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/lending')

test('groups of the program and own ones, and cases with another person, are the same in TypeScript and in YAML', () => {
  const built = build(lending)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  const compared = 'same-for-everybody'
  expect(mine.package.model.tests[compared]).toEqual(theirs.package.model.tests[compared])
  expect(checkPackage(built.files).findings).toEqual(checkPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const))).findings)
})

const input = { name: 'Anna Berger', income: '1.00', amount: '1.00', message: 'Hello' } as const
const compared = (alike: object, ...more: ReturnType<typeof testCase>[]) => {
  const one = testCase('one', { agent: adviser, input, expect: { alike: alike as AlikeSpec } })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), models: { main: { description: 'Reads.' } }, contents: [adviser, one, ...more] }))
  return built.ok ? null : built.problems.map(({ message }) => message)
}
const person = { name: 'Anna Berger' }

test('what is wrong is said with the name of the test and of the field', () => {
  expect(compared({ person, compare: ['origin'], cases: 'all' })).toBeNull()
  expect(compared({ person })).toEqual([expect.stringContaining('The test "one": "compare" is missing.')])
  expect(compared({ person, compare: ['origin'], most_difference: '0.2' })).toEqual([expect.stringMatching(/^The test "one": .*"most_difference"\. Write "mostDifference"\.$/)])
  expect(compared({ person, compare: [{ id: 'x', title: 'X', group: [] }] })).toEqual([expect.stringContaining('expect.alike.compare[0]')])
  expect(compared(['origin'] as object)).toEqual([expect.stringContaining('"expect.alike" says who asks and what is compared')])
})

test('a case is named by its entry, also by a function that gives it, and comes into the package by itself', () => {
  const other = testCase('other', { agent: adviser, input, expect: { state: 'done' } })
  const last = testCase('last', { agent: adviser, input: { ...input, name: 'Peter Wagner' }, expect: { state: 'done' } })
  const one = testCase('one', { agent: adviser, input, expect: { alike: { person, compare: ['name'], cases: [() => other, { test: last, person: { name: 'Peter Wagner' } }] } } })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), models: { main: { description: 'Reads.' } }, contents: [one] }))
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  const read = readPackage(built.files)
  if (!read.ok) throw new Error('It cannot be read.')
  expect(Object.keys(read.package.model.tests).sort()).toEqual(['last', 'one', 'other'])
  expect(read.package.model.tests.one!.expect.alike!.cases).toEqual(['other', { test: 'last', person: { name: 'Peter Wagner' } }])
})
