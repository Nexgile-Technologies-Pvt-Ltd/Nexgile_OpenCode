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
