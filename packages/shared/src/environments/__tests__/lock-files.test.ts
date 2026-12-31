import { expect, test } from 'bun:test'
import { isDescriptionFile, matchesPattern, reasonToBuild } from '../lock-files.ts'

test('the files of a description, for the top and for a folder', () => {
  expect(isDescriptionFile('.nexgile/environment.yaml', '')).toBe(true)
  expect(isDescriptionFile('.devcontainer/post-create.sh', '')).toBe(true)
  expect(isDescriptionFile('.devcontainer.json', '')).toBe(true)
  expect(isDescriptionFile('web/.nexgile/environment.yaml', '')).toBe(false)
  expect(isDescriptionFile('web/.nexgile/environment.yaml', 'web')).toBe(true)
  expect(isDescriptionFile('website/.nexgile/environment.yaml', 'web')).toBe(false)
  expect(isDescriptionFile('.nexgile/environment.yaml', 'web')).toBe(false)
})

test('patterns', () => {
  expect(matchesPattern('requirements/dev.txt', 'requirements/*.txt')).toBe(true)
  expect(matchesPattern('requirements/a/dev.txt', 'requirements/*.txt')).toBe(false)
  expect(matchesPattern('a/b/schema.prisma', '**/schema.prisma')).toBe(true)
  expect(matchesPattern('schema.prisma', '**/schema.prisma')).toBe(true)
  expect(matchesPattern('db/a/b.sql', 'db/**')).toBe(true)
  expect(matchesPattern('axb', 'a.b')).toBe(false)
  expect(matchesPattern('a+b(1).txt', 'a+b(?).txt')).toBe(true)
})

test('why a push starts a build', () => {
  expect(reasonToBuild(['README.md', 'src/a.ts'], '', [])).toBeNull()
  expect(reasonToBuild(['src/a.ts', 'package-lock.json'], '', [])).toEqual({ reason: 'lock_file', path: 'package-lock.json' })
  expect(reasonToBuild(['Cargo.lock'], '', [])?.reason).toBe('lock_file')
  expect(reasonToBuild(['package-lock.json', '.nexgile/environment.yaml'], '', [])?.reason).toBe('description')
  expect(reasonToBuild(['db/schema.sql'], '', ['db/*.sql'])).toEqual({ reason: 'watched', path: 'db/schema.sql' })
  // A folder of a repository with several projects: its own and those above it, not the one beside it
  expect(reasonToBuild(['web/bun.lock'], 'web', [])?.reason).toBe('lock_file')
  expect(reasonToBuild(['bun.lock'], 'web', [])?.reason).toBe('lock_file')
  expect(reasonToBuild(['apps/yarn.lock'], 'apps/web', [])?.reason).toBe('lock_file')
  expect(reasonToBuild(['api/go.sum'], 'web', [])).toBeNull()
  expect(reasonToBuild(['web/db/x.sql'], 'web', ['db/*.sql'])?.reason).toBe('watched')
})

test('patterns: the same answers as the regular expression that they stand for, for 20,000 pairs', () => {
  const asExpression = (pattern: string) => {
    const parts = pattern.split(/(\*\*\/|\*\*|\*|\?)/).map((part) => ({ '**/': '(?:[^/]+/)*', '**': '.*', '*': '[^/]*', '?': '[^/]' })[part] ?? part.replace(/[\\^$.|+()[\]{}]/g, '\\$&'))
    return new RegExp(`^${parts.join('')}$`)
  }
  let seed = 7
  const any = (list: readonly string[]) => list[(seed = (seed * 48_271) % 2_147_483_647) % list.length]!
  const text = (list: readonly string[], n: number) => Array.from({ length: n }, () => any(list)).join('')
  let yes = 0
  for (let i = 0; i < 20_000; i++) {
    const pattern = text(['a', 'b', '/', '*', '**/', '**', '?', '.'], 1 + (i % 6))
    const path = text(['a', 'b', '/', '.', 'ab'], 1 + (i % 7))
    const wanted = asExpression(pattern).test(path)
    if (wanted) yes++
    expect([pattern, path, matchesPattern(path, pattern)]).toEqual([pattern, path, wanted])
  }
  expect(yes).toBeGreaterThan(1_000)
})

test('a pattern that is made to take long takes no longer than any other', () => {
  const started = performance.now()
  for (let i = 0; i < 200; i++) expect(matchesPattern(`${'a/'.repeat(150)}c`, `${'**/a'.repeat(7)}b`)).toBe(false)
  expect(performance.now() - started).toBeLessThan(2_000)
})
