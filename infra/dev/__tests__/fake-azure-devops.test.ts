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
const { app, certificateApp, stakeholder, person, boards, boardsWriter } = DEV_AZURE_DEVOPS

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
    expect(Object.keys(body.commands)).toEqual(['app', 'tenant', 'user', 'sign_in', 'repository', 'project', 'token', 'commit', 'pull_request', 'comment', 'build', 'news', 'builds', 'board', 'work_item', 'service_hook', 'throttle', 'fail'].map(c => `POST /_dev/${c}`))
    const all = [...body.repositories].sort()
    expect(all).toContain('Rückgaben & Zahlung/Rückgaben')
    const signIns = [await signIn(app.clientId, { client_secret: app.secret }), await signIn(certificateApp.clientId, signedInWith(body.apps.certificateApp, certificateApp.clientId, made.azure.tenantId, Date.now())), basic(person.token)]
    for (const authorization of signIns) expect(names((await azure('/_apis/git/repositories', authorization)).body)).toEqual(all)
    // without a licence there is an organisation, and nothing in it
    expect((await azure('/_apis/git/repositories', await signIn(stakeholder.clientId, { client_secret: stakeholder.secret }))).body.value).toEqual([])
  })
})

describe('work items (JSY-4)', () => {
  const titles = async (authorization: string, project: string, organisation?: string) => {
    const at = `/${encodeURIComponent(project)}/_apis/wit/wiql?api-version=7.1`
    const found = await made.server.ask(`https://dev.azure.com/${organisation ?? DEV_AZURE_DEVOPS.organisation}${at}`, { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ query: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.Id]' }) })
    return ((await found.json()) as { workItems: Array<{ id: number }> }).workItems.map(i => i.id)
  }

  it('the made-up shop: each account sees the three projects, and a token of the one that reads cannot write', async () => {
    const { body } = await own('/_dev')
    expect([body.boards, body.boardsWriter]).toEqual([boards, boardsWriter])
    for (const authorization of [basic(boards.token), basic(boardsWriter.token), await signIn(boards.app.clientId, { client_secret: boards.app.secret }), await signIn(boardsWriter.app.clientId, { client_secret: boardsWriter.app.secret })]) {
      expect((await azure('/_apis/projects', authorization)).body.value.map((p: any) => p.name).sort()).toEqual(['Old shop, 2016 to 2024', 'Rückgaben & Zahlung', 'Shop'])
    }
    const [invoice] = (await titles(basic(boards.token), 'Shop')).slice(3)
    expect((await own('/_dev/work_item', { organisation: 'fabrikam', id: invoice })).body).toMatchObject({ title: 'Pay with an invoice', type: 'User Story', state: 'Active', assignee: 'Eddie Editor', tags: ['pay', 'invoice'] })
    const change = (token: string) => made.server.ask(`https://dev.azure.com/fabrikam/_apis/wit/workitems/${invoice}?api-version=7.1&validateOnly=true`, { method: 'PATCH', headers: { authorization: basic(token), 'content-type': 'application/json-patch+json' }, body: JSON.stringify([{ op: 'add', path: '/fields/System.Title', value: 'Another' }]) })
    expect((await change(boards.token)).status).toBe(401)
    expect((await change(boardsWriter.token)).status).toBe(200)
  })

  it('a project of its own: thousands, one more, changed, moved, deleted and restored; what a rule refuses', async () => {
    const mine = { organisation: 'e2e-boards' }
    await own('/_dev/user', { ...mine, identity: 'e2e@fabrikam.test', projects: { 'My shop': 'reader', Other: 'reader' } })
    await own('/_dev/token', { ...mine, token: 'boards', person: 'e2e@fabrikam.test', scopes: ['vso.project', 'vso.work'] })
    const { body: board } = await own('/_dev/board', { ...mine, project: 'My shop', process: 'CMMI', items: 3_000, state: { type: 'Requirement', name: 'In Test', category: 'InProgress' } })
    expect(board).toMatchObject({ made: 3_000, subscriptions: [] })
    await own('/_dev/board', { ...mine, project: 'Other', process: 'CMMI', state: { type: 'Requirement', name: 'In Test', category: 'InProgress' } })
    const { body: one } = await own('/_dev/work_item', { ...mine, project: 'My shop', title: 'Größe & "Farbe"', state: 'In Test', tags: ['a'], priority: 1, due: '2027-01-31', assignee: { name: 'Mia Member', email: 'mia@fabrikam.test' } })
    expect((await titles(basic('boards'), 'My shop', 'e2e-boards')).at(-1)).toBe(one.id)
    expect((await own('/_dev/work_item', { ...mine, id: one.id })).body).toMatchObject({ type: 'Requirement', state: 'In Test', assignee: 'Mia Member' })
    const { body: said } = await own('/_dev/work_item', { ...mine, id: one.id, comment: 'First' })
    await own('/_dev/work_item', { ...mine, id: one.id, comment: 'Second', commentId: said.id })
    await own('/_dev/board', { ...mine, project: 'My shop', areas: ['Checkout'], demand: { type: 'Requirement', field: 'Custom.CostCentre', allowed: ['4100'] } })
    expect((await own('/_dev/work_item', { ...mine, id: one.id, title: 'Size', assignee: null })).body).toMatchObject({ title: 'Size', assignee: null, comments: ['Second'] })
    await own('/_dev/work_item', { ...mine, id: one.id, removeComment: said.id })
    expect((await own('/_dev/work_item', { ...mine, id: one.id, moveTo: 'Other' })).body.comments).toEqual([])
    expect(await titles(basic('boards'), 'Other', 'e2e-boards')).toEqual([one.id])
    await own('/_dev/work_item', { ...mine, id: one.id, remove: true })
    expect(await titles(basic('boards'), 'Other', 'e2e-boards')).toEqual([])
    await own('/_dev/work_item', { ...mine, id: one.id, restore: true })
    expect(await titles(basic('boards'), 'Other', 'e2e-boards')).toEqual([one.id])
    expect((await own('/_dev/work_item', { ...mine, project: 'My shop' })).body.error).toBe('title is missing')
    expect((await own('/_dev/work_item', { ...mine, id: 999_999 })).status).toBe(400)
  })

  it('service hooks made by hand: a change comes to this machine with the header and no word of the work item, and to no other', async () => {
    const got: Array<{ secret: string | null; body: any }> = []
    const here = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => (got.push({ secret: request.headers.get('x-nexgile-secret'), body: await request.json() }), new Response(null, { status: 202 })) })
    try {
      const mine = { organisation: 'e2e-hooks', project: 'My shop' }
      await own('/_dev/board', mine)
      const url = `http://127.0.0.1:${here.port}/api/v1/webhooks/azure-boards/made-up`
      await own('/_dev/service_hook', { ...mine, url, header: 'X-Nexgile-Secret:made-up' })
      await own('/_dev/service_hook', { ...mine, url: 'https://elsewhere.fabrikam.test/hook', header: 'X-Nexgile-Secret:made-up', events: ['workitem.updated'] })
      const { body: one } = await own('/_dev/work_item', { ...mine, title: 'A secret plan' })
      await own('/_dev/work_item', { ...mine, id: one.id, state: 'Active' })
      for (let waited = 0; got.length < 2 && waited < 3_000; waited += 20) await Bun.sleep(20)
      expect(got.map(g => [g.secret, g.body.eventType])).toEqual([['made-up', 'workitem.created'], ['made-up', 'workitem.updated']])
      expect(JSON.stringify(got)).not.toContain('secret plan')
      await own('/_dev/service_hook', { ...mine, url, status: 'disabledBySystem' })
      expect((await own('/_dev/board', mine)).body.subscriptions.map((s: any) => s.status)).toEqual([...Array(5).fill('disabledBySystem'), 'enabled'])
      await own('/_dev/service_hook', { ...mine, url, remove: true })
      expect((await own('/_dev/board', mine)).body.subscriptions).toHaveLength(1)
    } finally {
      await here.stop(true)
    }
  })
})

describe('commands', () => {
  it('AUT-3: a build that ended and a deployment, as its lists show them; its issues are work items', async () => {
    const mine = { organisation: 'e2e-news', project: 'My shop', name: 'web' }
    await own('/_dev/app', { clientId: 'e2e-news-app', secret: 'made-up' })
    await own('/_dev/user', { organisation: 'e2e-news', identity: 'e2e-news-app', projects: { 'My shop': 'reader' } })
    const { body: repository } = await own('/_dev/repository', mine)
    await own('/_dev/commit', { ...mine, files: { 'README.md': '# Shop\n' } })
    const { body: run } = await own('/_dev/news', { ...mine, what: 'run', result: 'failed', by: 'mia@example.test' })
    await own('/_dev/news', { ...mine, what: 'deployment', environment: 'production', result: 'stopped' })
    const token = await signIn('e2e-news-app', { client_secret: 'made-up' })
    const { body: { build } } = await own('/_dev/build', { ...mine, branch: 'main', jobs: [{ name: 'tests', state: 'passed' }] })
    const builds = (await azure(`/My%20shop/_apis/build/builds?repositoryId=${repository.id}&repositoryType=TfsGit&minTime=2020-01-01T00:00:00Z`, token, 'e2e-news')).body.value
    expect(builds.find((one: any) => one.id === run.id)).toMatchObject({ result: 'failed', status: 'completed', sourceBranch: 'refs/heads/main', requestedFor: { uniqueName: 'mia@example.test' } })
    expect(builds.find((one: any) => one.id === build)).toMatchObject({ result: 'succeeded' })
    const [environment] = (await azure('/My%20shop/_apis/pipelines/environments', token, 'e2e-news')).body.value
    expect((await azure(`/My%20shop/_apis/pipelines/environments/${environment.id}/environmentdeploymentrecords`, token, 'e2e-news')).body.value).toMatchObject([{ result: 'canceled' }])
    // a comment on a pull request, and an answer below it
    await own('/_dev/commit', { ...mine, branch: 'receipts', files: { 'src/a.ts': 'export {}\n' } })
    const { body: { opened } } = await own('/_dev/pull_request', { ...mine, source: 'receipts', title: 'Receipts' })
    const { body: { thread } } = await own('/_dev/comment', { ...mine, pullRequest: opened, body: 'Why?', person: 'mia@example.test' })
    await own('/_dev/comment', { ...mine, pullRequest: opened, thread: thread.id, body: 'Because.', person: 'eddie@example.test' })
    const threads = (await azure(`/My%20shop/_apis/git/repositories/${repository.id}/pullRequests/${opened}/threads`, token, 'e2e-news')).body.value
    expect(threads.map((one: any) => one.comments.map((c: any) => [c.content, c.author.uniqueName, c.parentCommentId]))).toEqual([[['Why?', 'mia@example.test', 0], ['Because.', 'eddie@example.test', 1]]])
    expect((await own('/_dev/news', { ...mine, what: 'issue', title: 'x' })).body.error).toStartWith('Azure DevOps has runs and deployments')
  })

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
    await expect(signIn('e2e-app', { client_secret: 'made-up' })).rejects.toThrow('AADSTS700016')
  })

  it('an app of another tenant; a personal token, taken back', async () => {
    const { body: tenant } = await own('/_dev/tenant', { name: 'contoso.onmicrosoft.com' })
    await own('/_dev/app', { clientId: 'e2e-other', tenant: 'contoso.onmicrosoft.com', secret: 'made-up' })
    expect(tenant.id).toMatch(/^[0-9a-f-]{36}$/)
    await expect(signIn('e2e-other', { client_secret: 'made-up' })).rejects.toThrow('AADSTS700016')
    const mine = { organisation: 'e2e-two', token: 'mine' }
    await own('/_dev/user', { organisation: 'e2e-two', identity: 'e2e@fabrikam.test', projects: { A: 'contributor' } })
    await own('/_dev/token', { ...mine, person: 'e2e@fabrikam.test' })
    expect((await azure('/_apis/projects', basic('mine'), 'e2e-two')).body.value.map((p: any) => p.name)).toEqual(['A'])
    await own('/_dev/token', { ...mine, revoke: true })
    expect((await azure('/_apis/projects', basic('mine'), 'e2e-two')).status).toBe(401)
  })

  it('PRQ-6: people sign in with an application for them, and have the rights of their project', async () => {
    const [redirect, clientId, email] = ['http://localhost:5180/api/v1/git/people/callback', '7b0c0000-0000-4000-a000-00000000000a', 'olga@people.test']
    await own('/_dev/repository', { organisation: 'e2e-people', project: 'Shop', name: 'web' })
    expect((await own('/_dev/sign_in', { clientId, secret: 'made-up-secret', redirect, organisation: 'e2e-people', email, name: 'Olga Owner', projects: { Shop: 'contributor' } })).status).toBe(200)
    const at = `https://login.microsoftonline.com/${made.azure.tenantName}/oauth2/v2.0`
    const scope = '499b84ac-1321-427f-aa17-267ca6975798/vso.code_write'
    const asked = (login: string) => made.server.ask(`${at}/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code', state: 's', scope, login })}`, { redirect: 'manual' })
    const back = new URL((await asked(email)).headers.get('location')!)
    expect([back.origin + back.pathname, back.searchParams.get('state')]).toEqual([redirect, 's'])
    expect((await asked('nobody@people.test')).headers.get('location')).toBeNull()
    const given = await made.server.ask(`${at}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: redirect, client_id: clientId, client_secret: 'made-up-secret', scope }) })
    const { access_token: access } = (await given.json()) as { access_token: string }
    expect((await azure('/Shop/_apis/git/repositories?api-version=7.1', `Bearer ${access}`, 'e2e-people')).body.value.map((r: { name: string }) => r.name)).toEqual(['web'])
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
