/**
 * The Azure DevOps of the local stack (RPO-3.1, #970): what it starts with, the commands that change it over HTTP, and that
 * the server runs alone, on 127.0.0.1, without the network. What it answers is tested with the platform's own code in
 * `apps/platform-api/test/azure-devops.integration.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { signedInWith } from '../../../apps/platform-api/test/fakes/certificate.ts'
import { DEV_AZURE_DEVOPS, FAKE_AZURE_DEVOPS_PORT, parseArgs, startFakeAzureDevOps, type FakeAzureDevOpsServer } from '../fake-azure-devops.ts'

const ROOT = join(import.meta.dir, '..', '..', '..')
const { app, certificateApp, stakeholder, person } = DEV_AZURE_DEVOPS

let made: FakeAzureDevOpsServer
beforeAll(async () => { made = await startFakeAzureDevOps({ port: 0 }) })
afterAll(() => made.server.stop())

const own = async (path: string, body?: object, url = made.server.url): Promise<{ status: number; body: any }> => {
  const answer = await fetch(`${url}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  return { status: answer.status, body: await answer.json() }
}
async function signIn(clientId: string, credential: Record<string, string>): Promise<string> {
  const answer = await made.server.ask(`https://login.microsoftonline.com/${made.azure.tenantName}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, scope: 'https://app.vssps.visualstudio.com/.default', ...credential }) })
  const body = (await answer.json()) as { access_token?: string; error_description?: string }
  if (!body.access_token) throw new Error(body.error_description)
  return `Bearer ${body.access_token}`
}
const basic = (token: string) => `Basic ${Buffer.from(`:${token}`).toString('base64')}`
async function azure(path: string, authorization: string, organisation: string = DEV_AZURE_DEVOPS.organisation): Promise<{ status: number; body: any }> {
  const answer = await made.server.ask(`https://dev.azure.com/${organisation}${path}`, { headers: { authorization } })
  return { status: answer.status, body: await answer.json() }
}
const names = (list: { value: Array<{ name: string; project: { name: string } }> }) => list.value.map(r => `${r.project.name}/${r.name}`).sort()

describe('what it starts with', () => {
  it('says what to enter in Nexgile, and each way to sign in works', async () => {
    const { body } = await own('/_dev')
    expect(body).toMatchObject({ organisation: 'https://dev.azure.com/fabrikam', tenant: made.azure.tenantName, tenantId: made.azure.tenantId, apps: { app, stakeholder }, person })
    expect(Object.keys(body.commands)).toEqual(['app', 'tenant', 'user', 'repository', 'project', 'token', 'commit', 'pull_request', 'throttle', 'fail'].map(c => `POST /_dev/${c}`))
    const all = [...body.repositories].sort()
    expect(all).toContain('Rückgaben & Zahlung/Rückgaben')
    const signIns = [await signIn(app.clientId, { client_secret: app.secret }), await signIn(certificateApp.clientId, signedInWith(body.apps.certificateApp, certificateApp.clientId, made.azure.tenantId, Date.now())), basic(person.token)]
    for (const authorization of signIns) expect(names((await azure('/_apis/git/repositories', authorization)).body)).toEqual(all)
    // without a licence there is an organisation, and nothing in it
    expect((await azure('/_apis/git/repositories', await signIn(stakeholder.clientId, { client_secret: stakeholder.secret }))).body.value).toEqual([])
  })
})

describe('commands', () => {
  it('an organisation, app and repositories of its own: renamed, disabled, removed', async () => {
    const mine = { organisation: 'e2e-one' }
    await own('/_dev/app', { clientId: 'e2e-app', secret: 'made-up' })
    await own('/_dev/user', { ...mine, identity: 'e2e-app', projects: { 'My shop': 'reader' } })
    const { body: made1 } = await own('/_dev/repository', { ...mine, project: 'My shop', name: 'web', branches: ['main', 'feature/a'] })
    await own('/_dev/repository', { ...mine, project: 'My shop', repositories: 2_000 })
    const token = await signIn('e2e-app', { client_secret: 'made-up' })
    const list = async () => (await azure('/_apis/git/repositories', token, 'e2e-one')).body
    expect((await list()).value).toHaveLength(2_001)
    expect((await azure(`/_apis/git/repositories/${made1.id}/refs?filter=heads/`, token, 'e2e-one')).body.value.map((r: any) => r.name)).toEqual(['refs/heads/feature/a', 'refs/heads/main'])
    await own('/_dev/repository', { ...mine, project: 'My shop', name: 'web', rename: 'web shop', disabled: true })
    await own('/_dev/project', { ...mine, project: 'My shop', rename: 'Our shop' })
    expect((await list()).value.find((r: any) => r.id === made1.id)).toMatchObject({ name: 'web shop', isDisabled: true, project: { name: 'Our shop' } })
    await own('/_dev/repository', { ...mine, project: 'Our shop', name: 'web shop', remove: true })
    expect((await list()).value).toHaveLength(2_000)
    await own('/_dev/project', { ...mine, project: 'Our shop', remove: true })
    expect((await list()).value).toEqual([])
    await own('/_dev/user', { ...mine, identity: 'e2e-app', remove: true })
    expect((await azure('/_apis/git/repositories', token, 'e2e-one')).status).toBe(401)
    await own('/_dev/app', { clientId: 'e2e-app', remove: true })
    expect(signIn('e2e-app', { client_secret: 'made-up' })).rejects.toThrow('AADSTS700016')
  })

  it('an app of another tenant; a personal token, taken back', async () => {
    const { body: tenant } = await own('/_dev/tenant', { name: 'contoso.onmicrosoft.com' })
    await own('/_dev/app', { clientId: 'e2e-other', tenant: 'contoso.onmicrosoft.com', secret: 'made-up' })
    expect(tenant.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(signIn('e2e-other', { client_secret: 'made-up' })).rejects.toThrow('AADSTS700016')
    const mine = { organisation: 'e2e-two', token: 'mine' }
    await own('/_dev/user', { organisation: 'e2e-two', identity: 'e2e@fabrikam.test', projects: { A: 'contributor' } })
    await own('/_dev/token', { ...mine, person: 'e2e@fabrikam.test' })
    expect((await azure('/_apis/projects', basic('mine'), 'e2e-two')).body.value.map((p: any) => p.name)).toEqual(['A'])
    await own('/_dev/token', { ...mine, revoke: true })
    expect((await azure('/_apis/projects', basic('mine'), 'e2e-two')).status).toBe(401)
  })

  it('commits on branches; a pull request, completed or abandoned, with its statuses and comments', async () => {
    const at = { organisation: 'e2e-three', project: 'My shop', name: 'web & shop' }
    await own('/_dev/user', { organisation: at.organisation, identity: 'e2e@fabrikam.test', projects: { [at.project]: 'contributor' } })
    await own('/_dev/token', { organisation: at.organisation, token: 'three', person: 'e2e@fabrikam.test' })
    const { body: first } = await own('/_dev/commit', { ...at, files: { 'README.md': '# Shop\n', 'src/a.ts': 'one\n' } })
    const { body: second } = await own('/_dev/commit', { ...at, branch: 'feature/a', files: { 'src/a.ts': null, 'src/b.ts': 'one\n' }, message: 'Move it' })
    const { body: list } = await azure('/_apis/git/repositories', basic('three'), at.organisation)
    const inRepository = async (path: string) => (await azure(`/_apis/git/repositories/${list.value[0].id}${path}`, basic('three'), at.organisation)).body
    expect((await inRepository('/refs?filter=heads/')).value.map((r: any) => [r.name, r.objectId])).toEqual([['refs/heads/feature/a', second.commit], ['refs/heads/main', first.commit]])
    const { body: opened } = await own('/_dev/pull_request', { ...at, source: 'feature/a', title: 'Move a file', labels: ['urgent-fix'] })
    expect(opened.pullRequests).toEqual([expect.objectContaining({ id: opened.opened, status: 'active', source: 'feature/a', target: 'main', labels: ['urgent-fix'], statuses: [], threads: [] })])
    expect((await own('/_dev/pull_request', { ...at, complete: opened.opened })).body.pullRequests[0].status).toBe('completed')
    expect((await inRepository('/items?path=/src/b.ts&versionDescriptor.version=main&$format=json')).path).toBe('/src/b.ts')
    await own('/_dev/commit', { ...at, branch: 'feature/b', files: { 'src/c.ts': 'three\n' } })
    const { body: other } = await own('/_dev/pull_request', { ...at, source: 'feature/b' })
    expect((await own('/_dev/pull_request', { ...at, abandon: other.opened })).body.pullRequests.map((pr: any) => pr.status)).toEqual(['completed', 'abandoned'])
    expect((await own('/_dev/pull_request', { ...at, complete: 99_999 })).body.error).toBe('the pull request 99999 is missing')
    expect((await own('/_dev/commit', at)).body.error).toBe('files is missing')
  })

  it('a failure, once, and taken back; slowed down with status 200; the requests are listed without a credential', async () => {
    const list = () => azure('/_apis/git/repositories', basic(person.token))
    await own('/_dev/fail', { match: { path: '/repositories' }, fault: { kind: 'status', status: 429, retryAfter: 7 } })
    expect((await list()).status).toBe(429)
    expect((await list()).status).toBe(200)
    await own('/_dev/fail', { match: { path: '/repositories', times: 5 }, fault: { kind: 'status', status: 503 } })
    await own('/_dev/fail', { clear: true })
    expect((await list()).status).toBe(200)
    await own('/_dev/throttle', { retryAfter: 3 })
    const slow = await made.server.ask('https://dev.azure.com/fabrikam/_apis/projects', { headers: { authorization: basic(person.token) } })
    expect([slow.status, slow.headers.get('retry-after')]).toEqual([200, '3'])
    const { body } = await own('/_dev/requests')
    expect(body.last.at(-1)).toMatchObject({ host: 'dev.azure.com', signIn: 'basic', status: 200 })
    expect(JSON.stringify(body)).not.toContain(person.token)
  })

  it('says what is wrong with a command', async () => {
    expect((await own('/_dev/nothing', {})).status).toBe(404)
    expect((await own('/_dev/repository')).status).toBe(405)
    const { status, body } = await own('/_dev/repository', { project: 'A' })
    expect(status).toBe(400)
    expect(body.error).toBe('organisation is missing')
    expect((await own('/_dev/fail', { fault: { kind: 'burn' } })).body.error).toBe('fault.kind is status, slow or cut')
  })
})

describe('the process', () => {
  it('takes its port from the option, then from the environment', () => {
    expect(FAKE_AZURE_DEVOPS_PORT).toBe(4141)
    expect(parseArgs([], {})).toEqual({ port: 4141 })
    expect(parseArgs([], { NEXGILE_DEV_AZURE_DEVOPS_PORT: '4151' })).toEqual({ port: 4151 })
    expect(parseArgs(['--port', '4152'], { NEXGILE_DEV_AZURE_DEVOPS_PORT: '4151' })).toEqual({ port: 4152 })
    expect(() => parseArgs(['--port', 'x'], {})).toThrow('not a port number')
    expect(() => parseArgs(['--host', '0.0.0.0'], {})).toThrow('unknown option --host')
  })

  it('runs alone, with every way out closed, and not on staging', async () => {
    const run = (env: Record<string, string>) => Bun.spawn([process.execPath, 'infra/dev/fake-azure-devops.ts', '--port', '0'], { cwd: ROOT, env: { ...process.env, HTTPS_PROXY: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', NO_PROXY: '', ...env }, stdout: 'pipe', stderr: 'pipe' })
    const refused = run({ NEXGILE_ENV: 'staging' })
    expect(await refused.exited).toBe(1)
    expect(await new Response(refused.stderr).text()).toContain('fake-azure-devops is for development and test only')

    const alone = run({ NEXGILE_ENV: 'development' })
    try {
      let line = ''
      for await (const part of alone.stdout as unknown as AsyncIterable<Uint8Array>) {
        line += new TextDecoder().decode(part)
        if (line.includes('\n')) break
      }
      const url = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(line)![1]!
      expect((await own('/healthz', undefined, url)).body).toEqual({ ok: true })
      expect((await own('/_dev', undefined, url)).body.tenant).toBe(made.azure.tenantName)
    } finally {
      alone.kill()
      await alone.exited
    }
  })
})
