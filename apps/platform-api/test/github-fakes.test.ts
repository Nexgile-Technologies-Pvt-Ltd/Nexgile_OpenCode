/**
 * PLT-05 step 11: one fake GitHub, OPS-01's (`infra/dev/fake-github/server.ts`). No file of apps/platform-api starts
 * another HTTP server that answers GitHub's routes; the GitHub tests start OPS-01's server with `startFakeGitHub`.
 * Unit tests may script `fetch` (no server); that is not a second fake.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const APP = join(import.meta.dir, '..')

function files(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...files(path))
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(path)
  }
  return out
}

const SERVER = /\bBun\.serve\s*\(|\bcreateServer\s*\(|\bnew\s+Hono\s*\(|\bexpress\s*\(\s*\)/
// Paths only GitHub answers (the App, installations, OAuth, repositories)
const GITHUB_ROUTES = /['"`]\/(app\/installations|installation\/repositories|login\/oauth\/access_token|user\/installations|repos\/:|apps\/:)/

/** Tests with "github" in their path that ask nothing of OPS-01's server, and why. */
const WITHOUT: Readonly<Record<string, string>> = {
  'src/trackers/github/__tests__/github.integration.ts': 'GitHub Issues as a tracker of tickets: a made-up host of its own (test/fakes/fake-github-issues.ts), as Jira has',
  'src/specs/github/__tests__/pr-sync-hosts.integration.ts': 'the pull requests of GitLab, Azure DevOps and Bitbucket, each with its own made-up host',
  'src/specs/github/__tests__/renamed.integration.ts': 'a repository that has another name, on any host: the rows are written as the services write them, and nothing is asked of a host',
}

/** The path inside the app, as the list above has it on every system. */
const within = (path: string): string => relative(APP, path).replaceAll('\\', '/')

describe('one fake GitHub', () => {
  const all = ['src', 'test', 'scripts'].flatMap((d) => files(join(APP, d))).filter((f) => !f.endsWith('github-fakes.test.ts'))

  test('no file starts a server that answers GitHub routes', () => {
    const offenders = all.filter((f) => {
      const text = readFileSync(f, 'utf8')
      return SERVER.test(text) && GITHUB_ROUTES.test(text)
    })
    expect(offenders.map((f) => within(f))).toEqual([])
  })

  test('the GitHub integration tests start OPS-01’s server through startFakeGitHub', () => {
    const helper = readFileSync(join(APP, 'test/helpers/github-world.ts'), 'utf8')
    expect(helper).toMatch(/import \{[^}]*\bstartFakeGitHub\b[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/infra\/dev\/fake-github\/server\.ts'/)
    const users = all.filter((f) => /\.integration\.ts$/.test(f) && /github/i.test(f) && !(within(f) in WITHOUT))
    expect(users.length).toBeGreaterThanOrEqual(3)
    for (const f of Object.keys(WITHOUT)) expect([f, all.some((other) => within(other) === f)]).toEqual([f, true])
    for (const f of users) expect([within(f), /githubWorld\(|startFakeGitHub\(/.test(readFileSync(f, 'utf8'))]).toEqual([within(f), true])
  })

  test('the check would catch a second fake', () => {
    const second = "Bun.serve({ fetch(req) { if (new URL(req.url).pathname.startsWith('/app/installations')) return Response.json({}) } })"
    expect(SERVER.test(second) && GITHUB_ROUTES.test(second)).toBe(true)
  })
})
