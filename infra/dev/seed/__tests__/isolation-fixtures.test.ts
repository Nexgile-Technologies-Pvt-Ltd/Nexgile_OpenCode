/**
 * OPS-12 step 1: the `isolation-fixtures` seed's parts that need no database. The canary is committed once on top of
 * the fixture's commit (so `github-fixtures` keeps the repository) and kept on every later run; Globex's people come
 * from `users.json` with the roles of the issue; the fake GitHub lists installation 1002 only to the Globex people.
 * The database part is `seedOrgsAndMembers`, tested by PLT-04's seed test, and the whole seed runs in the local E2E.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { loadFixtures } from '../../fake-github/fixtures.ts'
import { buildFixtureRepo, git, isAncestor, revParse } from '../../fake-github/repos.ts'
import { CANARY_FILE, canaryPath, ensureCanary, GLOBEX_DEV, GLOBEX_INSTALLATION_ID, GLOBEX_ROLES, isolationFixtures, readCanary, SECRET_REPO } from '../isolation-fixtures.ts'
import { readUsers, seedPeople } from '../orgs-and-members.ts'

const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..', '..')
const temps: string[] = []
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

function secretRepo(): { gitDir: string; fixtureCommit: string } {
  const dir = mkdtempSync(join(tmpdir(), 'isolation-fixtures-'))
  temps.push(dir)
  const repo = loadFixtures().repositories.find((r) => r.fullName === SECRET_REPO)!
  const gitDir = join(dir, 'secret-repo.git')
  buildFixtureRepo(repo, gitDir, REPO_ROOT)
  return { gitDir, fixtureCommit: revParse(gitDir, 'refs/heads/main')! }
}

describe('the canary', () => {
  it('is committed once on top of the fixture commit, then kept with the same value', () => {
    const { gitDir, fixtureCommit } = secretRepo()
    const first = ensureCanary(gitDir, 'main', () => 'canary-test-value-1')
    expect(first).toMatchObject({ state: 'added', value: 'canary-test-value-1', repository: SECRET_REPO })
    expect(revParse(gitDir, 'refs/heads/main')).toBe(first.commit)
    expect(isAncestor(gitDir, fixtureCommit, first.commit)).toBe(true)
    expect(git(['--git-dir', gitDir, 'show', `main:${CANARY_FILE}`]).stdout).toBe('canary-test-value-1\n')
    // The fixture's own files are still there
    expect(git(['--git-dir', gitDir, 'show', 'main:README.md']).code).toBe(0)
    const again = ensureCanary(gitDir, 'main', () => 'a-different-value')
    expect(again).toEqual({ ...first, state: 'kept' })
    expect(git(['--git-dir', gitDir, 'rev-list', '--count', 'main']).stdout.trim()).toBe('2')
  })

  it('is a long random value by default, and a repository without the branch is an error', () => {
    const { gitDir } = secretRepo()
    expect(ensureCanary(gitDir).value).toMatch(/^canary-[0-9a-f]{48}$/)
    expect(() => ensureCanary(gitDir, 'no-such-branch')).toThrow('has no no-such-branch branch')
  })

  it('is read back from infra/.data/isolation/canary.json, and nothing before the seed ran', () => {
    const dir = mkdtempSync(join(tmpdir(), 'isolation-data-'))
    temps.push(dir)
    expect(canaryPath(dir)).toBe(join(dir, 'isolation', 'canary.json'))
    expect(readCanary(dir)).toBeNull()
  })
})

describe('Globex Dev', () => {
  it('has the three Globex people of users.json with the issue\'s roles', () => {
    expect(GLOBEX_DEV).toEqual({ slug: 'globex-dev', name: 'Globex Dev' })
    expect(seedPeople(readUsers(REPO_ROOT), GLOBEX_ROLES).map((p) => [p.email, p.role])).toEqual([
      ['owner@globex.test', 'owner'],
      ['member@globex.test', 'editor'],
      ['viewer@globex.test', 'viewer'],
    ])
  })

  it('has installation 1002 with secret-repo in the fake GitHub, listed to the Globex people only', () => {
    const fixtures = loadFixtures()
    const inst = fixtures.installations.find((i) => i.id === GLOBEX_INSTALLATION_ID)!
    expect(inst).toMatchObject({ account: 'globex-dev', repositories: [SECRET_REPO], users: ['globex-owner', 'globex-member', 'globex-viewer'] })
    expect(fixtures.repositories.find((r) => r.fullName === SECRET_REPO)).toMatchObject({ private: true, defaultBranch: 'main' })
  })

  it('runs after the seeds it builds on, and talks to the fake GitHub', () => {
    expect(isolationFixtures).toMatchObject({ name: 'isolation-fixtures', dependsOn: ['orgs-and-members', 'github-fixtures', 'github-installation'], services: ['fake-github'] })
  })
})
