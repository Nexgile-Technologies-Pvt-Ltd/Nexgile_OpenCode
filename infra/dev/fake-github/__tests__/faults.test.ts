/**
 * WEB-04 step 10: the fake GitHub's repository fault switch. `POST /_dev/faults` `{ kind: 'git', repository, status }`
 * makes Git smart HTTP for that repository answer the status; `DELETE /_dev/faults` clears every fault.
 * `startFakeGitHub` exposes the same as `setFault()` and `clearFaults()`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { signAppJwt } from '../keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

const hasGit = spawnSync('git', ['--version']).status === 0
let gh: FakeGitHub
let token: string

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0 })
  const res = await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${signAppJwt(gh.privateKeyPem, { iss: gh.appId })}` }, body: '{}' })
  token = ((await res.json()) as { token: string }).token
  // Building the fixture repositories runs git about 25 times: over 5 s on Windows
}, 60_000)
afterAll(async () => { await gh.stop() })
afterEach(async () => { await fetch(`${gh.apiUrl}/_dev/faults`, { method: 'DELETE' }) })

const faults = (init: RequestInit = {}) => fetch(`${gh.apiUrl}/_dev/faults`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string> ?? {}) } })
const setFault = (body: unknown) => faults({ method: 'POST', body: JSON.stringify(body) })
async function lsRemote(repo: string): Promise<{ code: number; err: string }> {
  // async: the server answering runs in this process
  const p = Bun.spawn(['git', 'ls-remote', `${gh.webUrl.replace('://', `://x-access-token:${token}@`)}/${repo}.git`], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, stdout: 'pipe', stderr: 'pipe' })
  const [code, err] = await Promise.all([p.exited, new Response(p.stderr).text()])
  return { code, err }
}
const infoRefs = (repo: string) => fetch(`${gh.webUrl}/${repo}.git/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` } })

describe('POST /_dev/faults', () => {
  it.skipIf(!hasGit)('`git ls-remote` fails with the fault and passes after clearing it', async () => {
    expect((await lsRemote('acme-dev/hello-world')).code).toBe(0)
    const res = await setFault({ kind: 'git', repository: 'acme-dev/hello-world', status: 503 })
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ faults: [{ kind: 'git', repository: 'acme-dev/hello-world', status: 503 }] })
    const failed = await lsRemote('acme-dev/hello-world')
    expect(failed.code).not.toBe(0)
    expect(failed.err).toContain('503')
    // another repository of the same installation is not touched
    expect((await lsRemote('acme-dev/specs-demo')).code).toBe(0)

    const cleared = await faults({ method: 'DELETE' })
    expect(await cleared.json()).toEqual({ cleared: 1 })
    expect((await lsRemote('acme-dev/hello-world')).code).toBe(0)
    // Four `git ls-remote` runs: over 5 s on Windows
  }, 30_000)

  it('answers the status on every Git path, before authentication, without case; the API of the repository is not touched', async () => {
    await setFault({ kind: 'git', repository: 'ACME-DEV/Hello-World', status: 500 })
    const res = await infoRefs('acme-dev/hello-world')
    expect(res.status).toBe(500)
    expect(await res.text()).toContain('fault 500 for ACME-DEV/Hello-World')
    expect((await fetch(`${gh.webUrl}/git/acme-dev/hello-world.git/info/refs?service=git-upload-pack`)).status).toBe(500)
    expect((await fetch(`${gh.webUrl}/acme-dev/hello-world.git/git-upload-pack`, { method: 'POST' })).status).toBe(500)
    expect((await fetch(`${gh.apiUrl}/repos/acme-dev/hello-world`, { headers: { authorization: `token ${token}` } })).status).toBe(200)
  })

  it('a second fault for the same repository replaces the first; GET lists them', async () => {
    await setFault({ kind: 'git', repository: 'acme-dev/hello-world', status: 503 })
    await setFault({ kind: 'git', repository: 'acme-dev/hello-world', status: 404 })
    await setFault({ kind: 'git', repository: 'acme-dev/specs-demo', status: 429 })
    expect(await (await faults()).json()).toEqual({ faults: [{ kind: 'git', repository: 'acme-dev/hello-world', status: 404 }, { kind: 'git', repository: 'acme-dev/specs-demo', status: 429 }] })
    expect((await infoRefs('acme-dev/hello-world')).status).toBe(404)
    expect((await infoRefs('acme-dev/specs-demo')).status).toBe(429)
  })

  it('DELETE with a repository clears the fault of that one only', async () => {
    await setFault({ kind: 'git', repository: 'acme-dev/hello-world', status: 503 })
    await setFault({ kind: 'git', repository: 'acme-dev/specs-demo', status: 429 })
    const cleared = async (repository: string) => (await (await fetch(`${gh.apiUrl}/_dev/faults?repository=${encodeURIComponent(repository)}`, { method: 'DELETE' })).json()) as { cleared: number }
    expect(await cleared('Acme-Dev/hello-world')).toEqual({ cleared: 1 })
    expect(await cleared('acme-dev/hello-world')).toEqual({ cleared: 0 })
    expect((await infoRefs('acme-dev/hello-world')).status).toBe(200)
    expect((await infoRefs('acme-dev/specs-demo')).status).toBe(429)
  })

  it('with a delay, Git answers later: as usual with status 0, and the other repositories at once', async () => {
    const took = async (repo: string) => {
      const t0 = performance.now()
      const res = await infoRefs(repo)
      return { status: res.status, ms: performance.now() - t0 }
    }
    const set = await setFault({ kind: 'git', repository: 'acme-dev/hello-world', status: 0, delayMs: 400 })
    expect(await set.json()).toEqual({ faults: [{ kind: 'git', repository: 'acme-dev/hello-world', status: 0, delayMs: 400 }] })
    const [slow, other] = await Promise.all([took('acme-dev/hello-world'), took('acme-dev/specs-demo')])
    expect(slow.status).toBe(200)
    expect(slow.ms).toBeGreaterThan(390)
    expect(other.status).toBe(200)
    expect(other.ms).toBeLessThan(slow.ms)
    await setFault({ kind: 'git', repository: 'acme-dev/hello-world', status: 503, delayMs: 300 })
    const failed = await took('acme-dev/hello-world')
    expect(failed.status).toBe(503)
    expect(failed.ms).toBeGreaterThan(290)
  })

  it('refuses a body that is not a repository fault (400) and changes nothing', async () => {
    for (const body of [null, 'text', {}, { kind: 'api', repository: 'acme-dev/hello-world', status: 503 }, { kind: 'git', repository: 'hello-world', status: 503 }, { kind: 'git', repository: '../x/y', status: 503 },
      { kind: 'git', repository: 'acme-dev/hello-world', status: 200 }, { kind: 'git', repository: 'acme-dev/hello-world', status: 600 }, { kind: 'git', repository: 'acme-dev/hello-world', status: 503.5 }, { kind: 'git', repository: 'acme-dev/hello-world', status: '503' },
      { kind: 'git', repository: 'acme-dev/hello-world', status: 0 }, { kind: 'git', repository: 'acme-dev/hello-world', status: 0, delayMs: 0 }, { kind: 'git', repository: 'acme-dev/hello-world', status: 0, delayMs: 600_001 }]) {
      const res = await setFault(body)
      expect(res.status).toBe(400)
      expect(((await res.json()) as { message: string }).message).toBeString()
    }
    expect(await (await faults()).json()).toEqual({ faults: [] })
    expect((await faults({ method: 'PUT' })).status).toBe(405)
  })
})

describe('setFault() and clearFaults()', () => {
  it('do the same from a test, and clearFaults() also removes the faults of fault()', async () => {
    gh.setFault({ kind: 'git', repository: 'acme-dev/specs-demo', status: 502 })
    gh.fault({ path: '/app', status: 500 })
    expect((await infoRefs('acme-dev/specs-demo')).status).toBe(502)
    expect((await fetch(`${gh.apiUrl}/app`)).status).toBe(500)
    gh.clearFaults()
    expect((await infoRefs('acme-dev/specs-demo')).status).toBe(200)
    expect((await fetch(`${gh.apiUrl}/app`, { headers: { authorization: `Bearer ${signAppJwt(gh.privateKeyPem, { iss: gh.appId })}` } })).status).toBe(200)
  })

  it('setFault() throws on a bad fault', () => {
    expect(() => gh.setFault({ kind: 'git', repository: 'nope', status: 503 })).toThrow('repository must be <owner>/<repo>')
    expect(() => gh.setFault({ kind: 'git', repository: 'a/b', status: 302 })).toThrow('status must be')
  })
})
