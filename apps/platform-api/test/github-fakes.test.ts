/**
 * PLT-05 step 11: one fake GitHub, OPS-01's (`infra/dev/fake-github/server.ts`). No file of apps/platform-api starts
 * another HTTP server that answers GitHub's routes; the GitHub tests start OPS-01's server with `startFakeGitHub`.
 * Unit tests may script `fetch` (no server); that is not a second fake. The tests of the trackers (JSY-4) have a made-up
 * GitHub with issues only (`test/fakes/fake-github-issues.ts`), which answers through the one server of all trackers.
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

describe('one fake GitHub', () => {
  const all = ['src', 'test', 'scripts'].flatMap((d) => files(join(APP, d))).filter((f) => !f.endsWith('github-fakes.test.ts'))

  test('no file starts a server that answers GitHub routes', () => {
    const offenders = all.filter((f) => {
      const text = readFileSync(f, 'utf8')
      return SERVER.test(text) && GITHUB_ROUTES.test(text)
    })
    expect(offenders.map((f) => relative(APP, f))).toEqual([])
  })

  test('the GitHub integration tests start OPS-01’s server through startFakeGitHub', () => {
    const helper = readFileSync(join(APP, 'test/helpers/github-world.ts'), 'utf8')
    expect(helper).toMatch(/import \{[^}]*\bstartFakeGitHub\b[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/infra\/dev\/fake-github\/server\.ts'/)
    const users = all.filter((f) => /\.integration\.ts$/.test(f) && /github/i.test(f))
    const trackers = users.filter((f) => relative(APP, f).replaceAll('\\', '/').startsWith('src/trackers/'))
    for (const f of trackers) expect(readFileSync(f, 'utf8')).toMatch(/import \{[^}]*\bopenWorld\b[^}]*\} from '[./]+\/__tests__\/trackers-world\.ts'/)
    const issues = readFileSync(join(APP, 'test/fakes/fake-github-issues.ts'), 'utf8')
    expect([SERVER.test(issues), GITHUB_ROUTES.test(issues)]).toEqual([false, false])
    // The pull requests of the other Git hosts, whose code stands beside that of GitHub: each host has a fake of its own
    const otherHosts = join(APP, 'src/specs/github/__tests__/pr-sync-hosts.integration.ts')
    expect(users).toContain(otherHosts)
    expect(readFileSync(otherHosts, 'utf8')).not.toMatch(/provider: 'github'/)
    const others = users.filter((f) => !trackers.includes(f) && f !== otherHosts)
    expect(others.length).toBeGreaterThanOrEqual(3)
    for (const f of others) expect([relative(APP, f), /githubWorld\(|startFakeGitHub\(/.test(readFileSync(f, 'utf8'))]).toEqual([relative(APP, f), true])
  })

  test('the check would catch a second fake', () => {
    const second = "Bun.serve({ fetch(req) { if (new URL(req.url).pathname.startsWith('/app/installations')) return Response.json({}) } })"
    expect(SERVER.test(second) && GITHUB_ROUTES.test(second)).toBe(true)
  })
})
