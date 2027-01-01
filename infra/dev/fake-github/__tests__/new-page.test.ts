/**
 * SCP-9: the fake GitHub's page to create a repository. `GET /new` fills its form in from the parameters GitHub
 * documents, `POST /new` makes the repository from the template (its files, its default branch, `template_repository`),
 * lets an installation of chosen repositories see it when asked, and refuses as GitHub does.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signAppJwt } from '../keys.ts'
import { git, gitEnv } from '../repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

const TEMPLATE = 'acme-dev/specs-demo'
let gh: FakeGitHub

const dev = (path: string, body: unknown) => fetch(`${gh.apiUrl}/_dev/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const create = (fields: Record<string, string>) => fetch(`${gh.webUrl}/new`, { method: 'POST', body: new URLSearchParams(fields) })
async function installationToken() {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  return (await (await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' } })).json()) as { token: string }
}
async function repository(name: string) {
  const token = await installationToken()
  const get = async (path: string) => {
    const res = await fetch(`${gh.apiUrl}/repos/${name}${path}`, { headers: { authorization: `token ${token.token}`, accept: 'application/vnd.github+json' } })
    return { status: res.status, body: (await res.json()) as any }
  }
  return get
}

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0 })
  expect((await dev(`repos/${TEMPLATE}/template`, { template: true })).status).toBe(200)
})
afterAll(() => gh.stop())

describe('GET /new', () => {
  it('fills the form in, private unless asked, and escapes every value', async () => {
    const res = await fetch(`${gh.webUrl}/new?${new URLSearchParams({ template_owner: 'acme-dev', template_name: 'specs-demo', owner: 'acme-dev', name: 'orders', description: '"><script>x</script>', visibility: 'private' })}`)
    const html = await res.text()
    expect(res.status).toBe(200)
    expect(html).toContain(`<option value="${TEMPLATE}" selected>`)
    expect(html).toContain('name="owner" value="acme-dev"')
    expect(html).toContain('name="name" value="orders"')
    expect(html).toContain('<option value="private" selected>')
    expect(html).not.toContain('<script>')
    expect(res.headers.get('content-security-policy')).toBeTruthy()
  })
})

describe('POST /new', () => {
  it('makes the repository with the files of its template, and the App’s installation sees it', async () => {
    const res = await create({ template: TEMPLATE, owner: 'acme-dev', name: 'orders', description: 'Orders', visibility: 'private', grant: 'on' })
    expect([res.status, await res.text()]).toEqual([201, expect.stringContaining('Created acme-dev/orders.')])
    const made = await (await repository('acme-dev/orders'))('')
    expect(made.status).toBe(200)
    expect(made.body).toMatchObject({ full_name: 'acme-dev/orders', private: true, is_template: false, template_repository: { full_name: TEMPLATE } })
    const files = (name: string) => git(['ls-tree', '-r', '--name-only', made.body.default_branch], { cwd: `${gh.gitRoot}/${name}.git` })
    const own = files(TEMPLATE)
    expect([own.code, own.stdout.length > 0]).toEqual([0, true])
    expect(files('acme-dev/orders')).toEqual(own)
  })

  it('a taken name, no template, an unknown account and a missing right are said on the page', async () => {
    const refused = async (fields: Record<string, string>) => {
      const res = await create({ template: TEMPLATE, owner: 'acme-dev', name: 'refused', visibility: 'private', ...fields })
      return [res.status, /<p class="error" role="alert">([^<]*)<\/p>/.exec(await res.text())?.[1]]
    }
    expect(await refused({ name: 'specs-demo' })).toEqual([422, 'The repository specs-demo already exists on this account.'])
    expect(await refused({ template: 'acme-dev/hello-world' })).toEqual([422, 'acme-dev/hello-world is not a template repository.'])
    expect(await refused({ owner: 'nobody-here' })).toEqual([404, 'There is no account nobody-here.'])
    expect((await refused({ name: 'a b' }))[0]).toBe(422)
    expect((await dev('accounts/acme-dev/repository-creation', { allowed: false })).status).toBe(200)
    expect((await refused({}))[0]).toBe(403)
    expect((await dev('accounts/acme-dev/repository-creation', { allowed: true })).status).toBe(200)
    expect((await create({ template: '', owner: 'acme-dev', name: 'bare', visibility: 'private', grant: 'on' })).status).toBe(201)
  })
})

describe('the development routes', () => {
  it('protect branches and refuse what they cannot read', async () => {
    expect((await dev(`repos/${TEMPLATE}/protected-branches`, { branches: ['main'] })).status).toBe(200)
    expect((await (await repository(TEMPLATE))('/branches/main')).body.protected).toBe(true)
    expect((await dev(`repos/${TEMPLATE}/protected-branches`, { branches: 'main' })).status).toBe(400)
    expect((await dev(`repos/${TEMPLATE}/template`, { template: 'yes' })).status).toBe(400)
    expect((await dev('repos/acme-dev/not-there/template', { template: true })).status).toBe(404)
    expect((await dev('accounts/acme-dev/repository-creation', {})).status).toBe(400)
  })

  it('nothing is pushed to a protected branch, and any other branch takes it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-github-protected-'))
    try {
      const url = new URL(`/${TEMPLATE}.git`, gh.webUrl)
      Object.assign(url, { username: 'x-access-token', password: (await installationToken()).token })
      // the server runs in this process: a push that waits for its end would never have an answer
      const inClone = async (...args: string[]) => {
        const run = Bun.spawn(['git', '-c', 'user.name=Ann', '-c', 'user.email=ann@example.test', ...args], { cwd: dir, env: gitEnv(), stdout: 'pipe', stderr: 'pipe' })
        const said = await new Response(run.stderr).text()
        return { code: await run.exited, said }
      }
      expect((await inClone('clone', '-q', url.href, '.')).code).toBe(0)
      expect((await inClone('commit', '-q', '--allow-empty', '-m', 'More')).code).toBe(0)
      expect((await dev(`repos/${TEMPLATE}/protected-branches`, { branches: ['main', 'release/1'] })).status).toBe(200)
      for (const to of ['main', 'release/1']) {
        const { code, said } = await inClone('push', 'origin', `HEAD:refs/heads/${to}`)
        expect([code, said]).toEqual([1, expect.stringContaining(`GH006: Protected branch update failed for refs/heads/${to}.`)])
      }
      for (const to of ['main-2', 'release']) expect((await inClone('push', 'origin', `HEAD:refs/heads/${to}`)).code).toBe(0)
      expect((await dev(`repos/${TEMPLATE}/protected-branches`, { branches: [] })).status).toBe(200)
      expect((await inClone('push', 'origin', 'HEAD:main')).code).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
