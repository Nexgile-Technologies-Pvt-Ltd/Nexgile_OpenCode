/**
 * The Bitbucket of the local stack (RPO-4, #973): what it starts with, the commands that change it over HTTP, and that the
 * server runs alone, on 127.0.0.1, without the network. What it answers is tested with the platform's own code in
 * `apps/platform-api/test/bitbucket.integration.ts`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { DEV_BITBUCKET, FAKE_BITBUCKET_PORT, parseArgs, startFakeBitbucket, type DevBitbucket } from '../fake-bitbucket.ts'

const ROOT = join(import.meta.dir, '..', '..', '..')
const { tokens } = DEV_BITBUCKET

let made: DevBitbucket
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
    expect(Object.keys(body.commands)).toEqual(['repository', 'token', 'sign_in', 'commit', 'pull_request', 'comment', 'pipeline', 'news', 'webhook', 'near_limit', 'fail', 'server_repository', 'server_token', 'server_sign_in', 'server_commit', 'server_pull_request', 'server_build', 'server_comment', 'server_webhook'].map(c => `POST /_dev/${c}`))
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

  it('PRQ-6: people sign in, in Bitbucket and at its server, with an application of their own', async () => {
    const redirect = 'http://localhost:5180/api/v1/git/people/callback'
    for (const { command, place, page, token, me } of [
      { command: 'sign_in', place: { workspace: 'e2e-people' }, page: 'https://bitbucket.org/site/oauth2/authorize', token: 'https://bitbucket.org/site/oauth2/access_token', me: 'https://api.bitbucket.org/2.0/user' },
      { command: 'server_sign_in', place: { project: 'PEOPLE' }, page: 'https://bitbucket.contoso.test/git/rest/oauth2/latest/authorize', token: 'https://bitbucket.contoso.test/git/rest/oauth2/latest/token', me: null },
    ]) {
      const app = { clientId: `app-of-${command}`, secret: 'made-up-secret' }
      expect((await own(`/_dev/${command}`, { ...app, redirect, ...place, user: 'olga', name: 'Olga Owner' })).status).toBe(200)
      const asked = (login: string) => made.server.ask(`${page}?${new URLSearchParams({ client_id: app.clientId, redirect_uri: redirect, response_type: 'code', state: 's', login })}`, { redirect: 'manual' })
      const back = new URL((await asked('olga')).headers.get('location')!)
      expect([back.origin + back.pathname, back.searchParams.get('state')]).toEqual([redirect, 's'])
      expect((await asked('nobody')).headers.get('location')).toBeNull()
      const form = new URLSearchParams({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, redirect_uri: redirect, client_id: app.clientId, client_secret: app.secret })
      const given = await made.server.ask(token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(me ? { authorization: `Basic ${btoa(`${app.clientId}:${app.secret}`)}` } : {}) }, body: form.toString() })
      const { access_token: access } = (await given.json()) as { access_token: string }
      expect([given.status, typeof access]).toEqual([200, 'string'])
      if (me) expect(((await (await made.server.ask(me, { headers: { authorization: `Bearer ${access}` } })).json()) as { nickname: string }).nickname).toBe('olga')
    }
  })

  it('AUT-3: a deployment, as its list shows it, and the message of a build that ended', async () => {
    const at = { workspace: 'e2e-news', name: 'web' }
    const got: Array<{ event: string | null; body: any }> = []
    const hook = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
      got.push({ event: req.headers.get('x-event-key'), body: await req.json() })
      return new Response(null, { status: 202 })
    } })
    try {
      await own('/_dev/token', { token: 'news', target: 'e2e-news' })
      const { body: made } = await own('/_dev/commit', { ...at, files: { 'README.md': '# Shop\n' } })
      await own('/_dev/webhook', { workspace: 'e2e-news', url: `http://127.0.0.1:${hook.port}/` })
      expect((await own('/_dev/news', { ...at, what: 'deployment', environment: 'production', result: 'failed', by: 'Mia' })).body.what).toBe('deployment')
      expect((await api('/repositories/e2e-news/web/deployments', 'news')).body.values).toMatchObject([{ state: { status: { name: 'FAILED' }, deployer: { display_name: 'Mia' } } }])
      expect((await api('/repositories/e2e-news/web/environments', 'news')).body.values).toMatchObject([{ name: 'production' }])
      expect((await own('/_dev/news', { ...at, what: 'release', tag: 'v1' })).body.error).toStartWith('Bitbucket has deployments')
      await own('/_dev/pipeline', { ...at, branch: 'main', steps: [{ name: 'Tests', state: 'failed' }] })
      for (let i = 0; i < 200 && got.length === 0; i++) await Bun.sleep(10)
      expect(got).toMatchObject([{ event: 'repo:commit_status_updated', body: { commit_status: { state: 'FAILED', links: { commit: { href: expect.stringContaining(`/commit/${made.commit}`) } } } } }])
    } finally {
      hook.stop(true)
    }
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

  it('a webhook of a workspace is told of commits and pull requests there, with a signature when it has a secret; none goes to another machine', async () => {
    const heard: Array<{ path: string; event: string; signature: string | null; body: string }> = []
    const receiver = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
      heard.push({ path: new URL(req.url).pathname, event: req.headers.get('x-event-key')!, signature: req.headers.get('x-hub-signature'), body: await req.text() })
      return new Response(null, { status: 202 })
    } })
    const untilHeard = async (count: number) => { for (let n = 0; n < 200 && heard.length < count; n++) await Bun.sleep(10) }
    try {
      const at = { workspace: 'e2e-three', name: 'web' }
      const [signed, plain] = ['signed', 'plain'].map(p => `http://127.0.0.1:${receiver.port}/${p}`) as [string, string]
      await own('/_dev/webhook', { workspace: 'e2e-three', url: signed, secret: 'shh' })
      await own('/_dev/webhook', { workspace: 'e2e-three', url: 'https://nexgile.example.test/hook' })
      expect((await own('/_dev/webhook', { workspace: 'e2e-three', url: plain })).body.webhooks).toEqual([{ url: signed, secret: true }, { url: 'https://nexgile.example.test/hook', secret: false }, { url: plain, secret: false }])
      await own('/_dev/webhook', { workspace: 'e2e-three', url: plain, remove: true })

      const { body: first } = await own('/_dev/commit', { ...at, files: { 'README.md': '# Shop\n' } })
      await untilHeard(1)
      expect(heard.map(h => [h.path, h.event])).toEqual([['/signed', 'repo:push']])
      expect(JSON.parse(heard[0]!.body)).toMatchObject({ repository: { full_name: 'e2e-three/web' }, push: { changes: [{ old: null, new: { name: 'main', target: { hash: first.commit } } }] } })
      expect(heard[0]!.signature).toBe(`sha256=${createHmac('sha256', 'shh').update(heard[0]!.body).digest('hex')}`)

      await own('/_dev/commit', { ...at, branch: 'feature/a', files: { 'src/a.ts': 'one\n' } })
      const { body: { opened } } = await own('/_dev/pull_request', { ...at, source: 'feature/a' })
      await own('/_dev/commit', { ...at, branch: 'feature/a', files: { 'src/a.ts': 'two\n' } })
      await own('/_dev/pull_request', { ...at, merge: opened })
      await own('/_dev/commit', { workspace: 'e2e-four', name: 'web', files: { 'README.md': '# Another workspace\n' } })
      await untilHeard(7)
      expect(heard.map(h => h.event).sort()).toEqual(['pullrequest:created', 'pullrequest:fulfilled', 'pullrequest:updated', 'repo:push', 'repo:push', 'repo:push', 'repo:push'])
    } finally {
      await receiver.stop(true)
    }
  })

  it('a person answers below a comment and closes the conversation, at both products; the webhook hears of the answer', async () => {
    const heard: Array<{ event: string; body: any }> = []
    const receiver = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
      heard.push({ event: req.headers.get('x-event-key')!, body: await req.json() })
      return new Response(null, { status: 202 })
    } })
    try {
      const url = `http://127.0.0.1:${receiver.port}/hook`
      for (const [prefix, at, hook, key] of [['', { workspace: 'e2e-talk', name: 'web' }, { workspace: 'e2e-talk' }, 'pullrequest:comment_created'], ['server_', { project: 'TALK', name: 'web' }, { project: 'TALK' }, 'pr:comment:added']] as const) {
        heard.length = 0
        await own(`/_dev/${prefix}commit`, { ...at, files: { 'a.txt': 'a\n' } })
        await own(`/_dev/${prefix}commit`, { ...at, branch: 'b', files: { 'a.txt': 'b\n' } })
        const { body: { opened } } = await own(`/_dev/${prefix}pull_request`, { ...at, source: 'b' })
        await own(`/_dev/${prefix}webhook`, { ...hook, url })
        const { body: first } = await own(`/_dev/${prefix}comment`, { ...at, pullRequest: opened, body: 'Wrong.' })
        const { body: answer } = await own(`/_dev/${prefix}comment`, { ...at, pullRequest: opened, answers: first.id, body: '/nexgile fix' })
        for (let n = 0; n < 200 && heard.length < 2; n++) await Bun.sleep(10)
        expect(heard.map(h => [h.event, h.body.comment.id])).toEqual([[key, first.id], [key, answer.id]])
        const closed = async () => {
          const { comments } = (await own(`/_dev/${prefix}pull_request`, at)).body.pullRequests[0]
          return comments.find((c: any) => c.id === first.id).resolved ?? false
        }
        expect(await closed()).toBe(false)
        await own(`/_dev/${prefix}comment`, { ...at, pullRequest: opened, resolve: first.id })
        expect(await closed()).toBe(true)
        await own(`/_dev/${prefix}comment`, { ...at, pullRequest: opened, resolve: first.id, open: true })
        expect(await closed()).toBe(false)
        expect((await own(`/_dev/${prefix}comment`, { ...at, pullRequest: opened, answers: 99_999, body: 'x' })).body.error).toBe('the comment 99999 is missing')
      }
    } finally {
      await receiver.stop(true)
    }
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

describe('the Data Center server', () => {
  const at = async (path: string, token: string) => {
    const answer = await made.server.ask(`https://bitbucket.contoso.test/git/rest/api/latest${path}`, { headers: { authorization: `Bearer ${token}` } })
    return { status: answer.status, body: (await answer.json()) as any }
  }

  it('has a project with a token of its own, of a person, and one that only reads', async () => {
    const { body } = await own('/_dev')
    expect(body.dataCenter).toEqual({ project: 'https://bitbucket.contoso.test/git/projects/SHOP', tokens: DEV_BITBUCKET.server.tokens })
    for (const token of Object.values(DEV_BITBUCKET.server.tokens)) expect((await at('/projects/SHOP/repos', token)).body.values.map((r: { slug: string }) => r.slug).sort()).toEqual(['order-service', 'web'])
    expect((await at('/repos?permission=REPO_WRITE', DEV_BITBUCKET.server.tokens.readOnly)).body.values).toEqual([])
    expect((await at('/projects/SHOP/repos', 'made-up-by-nobody')).status).toBe(401)
  })

  it('takes the commands, and tells the webhook of a project what happened, signed as the server signs', async () => {
    const heard: Array<{ event: string | null; signed: boolean; body: any }> = []
    const listener = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const text = await request.text()
        heard.push({ event: request.headers.get('x-event-key'), signed: request.headers.get('x-hub-signature') === `sha256=${createHmac('sha256', 'made-up-secret').update(text).digest('hex')}`, body: JSON.parse(text) })
        return new Response(null, { status: 202 })
      },
    })
    try {
      const where = { project: 'OPS', name: 'tools' }
      expect((await own('/_dev/server_repository', where)).body).toMatchObject({ fullName: 'OPS/tools' })
      expect((await own('/_dev/server_token', { token: 'made-up-ops', target: 'OPS' })).status).toBe(200)
      expect((await own('/_dev/server_webhook', { project: 'OPS', url: `http://127.0.0.1:${listener.port}/hook`, secret: 'made-up-secret' })).body.webhooks).toHaveLength(1)
      const { commit } = (await own('/_dev/server_commit', { ...where, branch: 'work', files: { 'a.md': 'a\n' } })).body
      const { opened } = (await own('/_dev/server_pull_request', { ...where, source: 'work', title: 'Work' })).body
      expect((await own('/_dev/server_build', { ...where, branch: 'work', state: 'INPROGRESS' })).body.builds).toMatchObject([{ key: 'ci', state: 'INPROGRESS', updates: 1 }])
      expect((await own('/_dev/server_build', { ...where, branch: 'work' })).body.builds).toMatchObject([{ key: 'ci', state: 'SUCCESSFUL', updates: 2 }])
      expect((await own('/_dev/server_build', { ...where, branch: 'none' })).body.error).toContain('the branch none')
      const { pullRequests } = (await own('/_dev/server_pull_request', { ...where, merge: opened })).body
      expect(pullRequests).toMatchObject([{ id: opened, state: 'MERGED', head: commit, builds: [{ key: 'ci', state: 'SUCCESSFUL' }] }])
      for (let i = 0; i < 100 && heard.length < 4; i++) await Bun.sleep(20)
      expect(heard.map(h => [h.event, h.signed]).sort()).toEqual([['pr:merged', true], ['pr:opened', true], ['repo:refs_changed', true], ['repo:refs_changed', true]])
      // a server names the whole reference, and the platform reads no other
      expect(heard.filter(h => h.event === 'repo:refs_changed').map(h => h.body.changes[0].refId).sort()).toEqual(['refs/heads/main', 'refs/heads/work'])
      expect((await at('/projects/OPS/repos/tools/pull-requests/1', 'made-up-ops')).body).toMatchObject({ state: 'MERGED', title: 'Work' })
      expect((await own('/_dev/server_token', { token: 'x', kind: 'robot', target: 'A' })).body.error).toBe('kind is project, repository or person')
      await own('/_dev/server_token', { token: 'made-up-ops', revoke: true })
      expect((await at('/projects/OPS/repos', 'made-up-ops')).status).toBe(401)
    } finally {
      await listener.stop(true)
    }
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
