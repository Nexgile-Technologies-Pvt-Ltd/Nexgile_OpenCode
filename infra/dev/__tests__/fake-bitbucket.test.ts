/**
 * The Bitbucket of the local stack (RPO-4, #973): what it starts with, the commands that change it over HTTP, and that the
 * server runs alone, on 127.0.0.1, without the network. What it answers is tested with the platform's own code in
 * `apps/platform-api/test/bitbucket.integration.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { DEV_BITBUCKET, FAKE_BITBUCKET_PORT, parseArgs, startFakeBitbucket, type FakeBitbucketServer } from '../fake-bitbucket.ts'

const ROOT = join(import.meta.dir, '..', '..', '..')
const { tokens } = DEV_BITBUCKET

let made: FakeBitbucketServer
beforeAll(async () => { made = await startFakeBitbucket({ port: 0 }) })
afterAll(() => made.server.stop())

const own = async (path: string, body?: object, url = made.server.url): Promise<{ status: number; body: any }> => {
  const answer = await fetch(`${url}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  return { status: answer.status, body: await answer.json() }
}
async function api(path: string, token: string): Promise<{ status: number; body: any }> {
  const answer = await made.server.ask(`https://api.bitbucket.org/2.0${path}`, { headers: { authorization: `Bearer ${token}` } })
  return { status: answer.status, body: await answer.json() }
}
const names = async (workspace: string, token: string) => ((await api(`/repositories/${workspace}?pagelen=100`, token)).body.values as Array<{ full_name: string }>).map(r => r.full_name).sort()

describe('what it starts with', () => {
  it('says what to enter in Nexgile, and each token sees what it is for', async () => {
    const { body } = await own('/_dev')
    expect(body).toMatchObject({ workspace: 'https://bitbucket.org/fabrikam', tokens })
    expect(Object.keys(body.commands)).toEqual(['repository', 'token', 'commit', 'pull_request', 'near_limit', 'fail'].map(c => `POST /_dev/${c}`))
    const all = [...body.repositories].sort()
    expect(all).toEqual(['fabrikam/empty', 'fabrikam/infrastructure', 'fabrikam/order-service', 'fabrikam/web'])
    expect(await names('fabrikam', tokens.workspace)).toEqual(all)
    expect(await names('fabrikam', tokens.readOnly)).toEqual(all)
    expect(await names('fabrikam', tokens.project)).toEqual(['fabrikam/order-service', 'fabrikam/web'])
    expect((await api('/repositories/fabrikam/web', tokens.repository)).body.full_name).toBe('fabrikam/web')
    expect((await api('/repositories/fabrikam/infrastructure', tokens.repository)).status).toBe(404)
  })
})

describe('commands', () => {
  it('a workspace, a token and repositories of its own: renamed, removed, the token taken back', async () => {
    const at = { workspace: 'e2e-one' }
    await own('/_dev/token', { token: 'one', target: 'e2e-one' })
    const { body: web } = await own('/_dev/repository', { ...at, name: 'web', project: 'SHOP', branches: ['feature/a'] })
    expect(web.fullName).toBe('e2e-one/web')
    await own('/_dev/repository', { ...at, repositories: 120, project: 'OPS' })
    expect(await names('e2e-one', 'one')).toHaveLength(100)
    expect(made.bitbucket.workspace('e2e-one').repository('web').git.branches()).toEqual({ main: expect.any(String), 'feature/a': expect.any(String) })
    expect((await own('/_dev/repository', { ...at, name: 'web', rename: 'web-shop' })).body).toEqual({ id: web.id, fullName: 'e2e-one/web-shop' })
    expect((await api('/repositories/e2e-one/web-shop', 'one')).body.uuid).toBe(`{${web.id}}`)
    await own('/_dev/repository', { ...at, name: 'web-shop', remove: true })
    expect((await api('/repositories/e2e-one/web-shop', 'one')).status).toBe(404)
    await own('/_dev/token', { token: 'one', revoke: true })
    expect((await api('/repositories/e2e-one', 'one')).status).toBe(401)
  })

  it('commits on branches; a pull request, merged or declined', async () => {
    const at = { workspace: 'e2e-two', name: 'web' }
    await own('/_dev/token', { token: 'two', kind: 'repository', target: 'e2e-two/web' })
    const { body: first } = await own('/_dev/commit', { ...at, files: { 'README.md': '# Shop\n', 'src/a.ts': 'one\n' } })
    const { body: second } = await own('/_dev/commit', { ...at, branch: 'feature/a', files: { 'src/a.ts': null, 'src/b.ts': 'one\n' }, message: 'Move it' })
    expect((await api(`/repositories/e2e-two/web/commit/${second.commit}`, 'two')).body.parents[0].hash).toBe(first.commit)
    const { body: opened } = await own('/_dev/pull_request', { ...at, source: 'feature/a', title: 'Move a file' })
    expect(opened.pullRequests).toEqual([expect.objectContaining({ id: opened.opened, state: 'OPEN', source: 'feature/a', destination: 'main', comments: [], statuses: [] })])
    expect((await own('/_dev/pull_request', { ...at, merge: opened.opened })).body.pullRequests[0].state).toBe('MERGED')
    await own('/_dev/commit', { ...at, branch: 'feature/b', files: { 'src/c.ts': 'three\n' } })
    const { body: other } = await own('/_dev/pull_request', { ...at, source: 'feature/b' })
    expect((await own('/_dev/pull_request', { ...at, decline: other.opened })).body.pullRequests.map((pr: any) => pr.state)).toEqual(['MERGED', 'DECLINED'])
    expect((await own('/_dev/pull_request', { ...at, merge: 99_999 })).body.error).toBe('the pull request 99999 is missing')
    expect((await own('/_dev/commit', at)).body.error).toBe('files is missing')
  })

  it('a failure, once, and taken back; near the limit; the requests are listed without a credential', async () => {
    const list = () => api('/repositories/fabrikam', tokens.workspace)
    await own('/_dev/fail', { match: { path: '/repositories' }, fault: { kind: 'status', status: 429 } })
    expect((await list()).status).toBe(429)
    expect((await list()).status).toBe(200)
    await own('/_dev/fail', { match: { path: '/repositories', times: 5 }, fault: { kind: 'status', status: 503 } })
    await own('/_dev/fail', { clear: true })
    expect((await list()).status).toBe(200)
    await own('/_dev/near_limit', { limit: 1000 })
    const near = await made.server.ask('https://api.bitbucket.org/2.0/repositories/fabrikam', { headers: { authorization: `Bearer ${tokens.workspace}` } })
    expect(near.headers.get('x-ratelimit-nearlimit')).toBe('true')
    await own('/_dev/near_limit', { limit: null })
    const { body } = await own('/_dev/requests')
    expect(body.last.at(-1)).toMatchObject({ host: 'api.bitbucket.org', signIn: 'bearer', status: 200 })
    expect(JSON.stringify(body)).not.toContain(tokens.workspace)
  })

  it('says what is wrong with a command', async () => {
    expect((await own('/_dev/nothing', {})).status).toBe(404)
    expect((await own('/_dev/repository')).status).toBe(405)
    const { status, body } = await own('/_dev/repository', { name: 'a' })
    expect([status, body.error]).toEqual([400, 'workspace is missing'])
    expect((await own('/_dev/token', { token: 'x', kind: 'robot', target: 'a' })).body.error).toBe('kind is workspace, project, repository or person')
  })
})

describe('the process', () => {
  it('takes its port from the option, then from the environment', () => {
    expect(FAKE_BITBUCKET_PORT).toBe(4142)
    expect(parseArgs([], {})).toEqual({ port: 4142 })
    expect(parseArgs([], { NEXGILE_DEV_BITBUCKET_PORT: '4152' })).toEqual({ port: 4152 })
    expect(parseArgs(['--port', '4153'], { NEXGILE_DEV_BITBUCKET_PORT: '4152' })).toEqual({ port: 4153 })
    expect(() => parseArgs(['--port', 'x'], {})).toThrow('not a port number')
  })

  it('runs alone, with every way out closed, and not on staging', async () => {
    const run = (env: Record<string, string>) => Bun.spawn([process.execPath, 'infra/dev/fake-bitbucket.ts', '--port', '0'], { cwd: ROOT, env: { ...process.env, HTTPS_PROXY: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', NO_PROXY: '', ...env }, stdout: 'pipe', stderr: 'pipe' })
    const refused = run({ NEXGILE_ENV: 'staging' })
    expect(await refused.exited).toBe(1)
    expect(await new Response(refused.stderr).text()).toContain('fake-bitbucket is for development and test only')

    const alone = run({ NEXGILE_ENV: 'development' })
    try {
      let line = ''
      for await (const part of alone.stdout as unknown as AsyncIterable<Uint8Array>) {
        line += new TextDecoder().decode(part)
        if (line.includes('\n')) break
      }
      const url = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(line)![1]!
      expect((await own('/healthz', undefined, url)).body).toEqual({ ok: true })
      expect((await own('/_dev', undefined, url)).body.workspace).toBe('https://bitbucket.org/fabrikam')
    } finally {
      alone.kill()
      await alone.exited
    }
  })
})
