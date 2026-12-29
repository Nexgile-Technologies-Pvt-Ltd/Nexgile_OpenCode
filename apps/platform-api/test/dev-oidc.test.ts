/** PLT-03 step 12: the development identity script. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import {
  DEV_OIDC_CLIENT_ID,
  DEV_OIDC_DEFAULT_USERS,
  DEV_OIDC_PROGRAM,
  DevOidcError,
  parseDevOidcArgs,
  readDevPeople,
  startDevOidc,
} from '../scripts/dev-oidc.ts'

const ROOT = resolve(import.meta.dir, '../../..')
const SCRIPT = resolve(import.meta.dir, '../scripts/dev-oidc.ts')
const dir = mkdtempSync(join(tmpdir(), 'dev-oidc-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('dev-oidc refuses staging and production', () => {
  for (const env of ['staging', 'production']) {
    test(`NEXGILE_ENV=${env} exits 1 naming NEXGILE_ENV`, async () => {
      const proc = Bun.spawn([process.execPath, SCRIPT, '--port', '0'], { env: { ...process.env, NEXGILE_ENV: env }, stdout: 'pipe', stderr: 'pipe' })
      const [code, stdout, stderr] = await Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()])
      expect(code).toBe(1)
      expect(stderr).toContain(`NEXGILE_ENV is ${env}`)
      expect(stdout).not.toContain('PLATFORM_OIDC_')
    })
  }

  test('the same refusal in-process, before any port opens', async () => {
    await expect(startDevOidc({ env: { NEXGILE_ENV: 'production' }, argv: ['--port', '0'], cwd: ROOT })).rejects.toThrow('NEXGILE_ENV is production')
  })
})

describe('arguments', () => {
  test('defaults: port 9400, 127.0.0.1, the seeded people of the repository root wherever it runs from', () => {
    expect(DEV_OIDC_DEFAULT_USERS).toBe(join(ROOT, 'infra/dev/seed/users.json'))
    for (const cwd of [ROOT, join(ROOT, 'apps/platform-api')]) {
      expect(parseDevOidcArgs([], cwd)).toEqual({ port: 9400, host: '127.0.0.1', usersFile: join(ROOT, 'infra/dev/seed/users.json') })
    }
  })

  test('a relative --users resolves against the folder it runs in; --flag=value works too', () => {
    expect(parseDevOidcArgs(['--users', 'infra/dev/seed/users.json'], ROOT).usersFile).toBe(join(ROOT, 'infra/dev/seed/users.json'))
    expect(parseDevOidcArgs(['--users', 'people.json'], '/work').usersFile).toBe(resolve('/work/people.json'))
    expect(parseDevOidcArgs(['--users=/abs/people.json', '--port=0', '--host', '0.0.0.0', '--issuer', 'http://dev-oidc:9400/'], ROOT)).toEqual({
      port: 0,
      host: '0.0.0.0',
      usersFile: '/abs/people.json',
      issuer: 'http://dev-oidc:9400',
    })
    expect(parseDevOidcArgs(['--programs', 'nexgile-agents'], ROOT).programs).toBe('nexgile-agents')
    expect(parseDevOidcArgs([], ROOT)).not.toHaveProperty('programs')
  })

  test('bad arguments are refused with the usage', () => {
    expect(() => parseDevOidcArgs(['--port', '70000'], ROOT)).toThrow('--port must be a number')
    expect(() => parseDevOidcArgs(['--port', 'abc'], ROOT)).toThrow('--port must be a number')
    expect(() => parseDevOidcArgs(['--port'], ROOT)).toThrow('--port needs a value')
    expect(() => parseDevOidcArgs(['--verbose'], ROOT)).toThrow('Unknown option --verbose')
    expect(() => parseDevOidcArgs(['--host', 'a b'], ROOT)).toThrow('--host must be an address')
    expect(() => parseDevOidcArgs(['--issuer', 'ftp://x'], ROOT)).toThrow('--issuer must be an http or https URL')
    expect(() => parseDevOidcArgs(['--programs', 'two words'], ROOT)).toThrow('--programs is a word without a space')
    expect(() => parseDevOidcArgs(['--programs'], ROOT)).toThrow('--programs needs a value')
    expect(() => parseDevOidcArgs(['--help'], ROOT)).toThrow(DevOidcError)
  })
})

describe('people', () => {
  test('the seeded file (OPS-01) lists the acme and globex people', () => {
    const { people, warning } = readDevPeople(DEV_OIDC_DEFAULT_USERS)
    expect(warning).toBeNull()
    expect(people.map((p) => p.email)).toEqual([
      'owner@acme.test',
      'admin@acme.test',
      'editor@acme.test',
      'member@acme.test',
      'viewer@acme.test',
      'owner@globex.test',
      'member@globex.test',
      'viewer@globex.test',
    ])
  })

  test('a missing file (or an empty list) gives one person dev@acme.test with a warning', () => {
    const missing = readDevPeople(join(dir, 'nope.json'))
    expect(missing.people).toEqual([{ email: 'dev@acme.test', name: 'Dev User' }])
    expect(missing.warning).toContain('does not exist')
    writeFileSync(join(dir, 'empty.json'), '[]')
    expect(readDevPeople(join(dir, 'empty.json')).people).toEqual([{ email: 'dev@acme.test', name: 'Dev User' }])
  })

  test('a broken file is refused naming the file and the entry', () => {
    const file = (name: string, text: string) => {
      writeFileSync(join(dir, name), text)
      return join(dir, name)
    }
    expect(() => readDevPeople(file('bad.json', '{'))).toThrow('is not valid JSON')
    expect(() => readDevPeople(file('obj.json', '{"email":"a@b.test"}'))).toThrow('must hold a JSON array')
    expect(() => readDevPeople(file('noemail.json', '[{"name":"x"}]'))).toThrow('entry 0 needs an "email"')
    expect(() => readDevPeople(file('bademail.json', '[{"email":"a@b.test"},{"email":"not an email"}]'))).toThrow('entry 1 needs an "email"')
    expect(() => readDevPeople(file('dup.json', '[{"email":"a@b.test"},{"email":"A@b.test"}]'))).toThrow('listed twice')
    expect(() => readDevPeople(file('name.json', '[{"email":"a@b.test","name":5}]'))).toThrow('"name"')
  })
})

describe('the running development identity', () => {
  test('prints the three PLATFORM_OIDC_* lines, lists every person, and a login_hint signs in at once', async () => {
    const dev = await startDevOidc({ env: { NEXGILE_ENV: 'development' }, argv: ['--port', '0'], cwd: ROOT })
    try {
      expect(dev.envLines).toEqual([`PLATFORM_OIDC_ISSUER=http://127.0.0.1:${dev.server.port}`, 'PLATFORM_OIDC_CLIENT_ID=nexgile-web-dev', 'PLATFORM_OIDC_CLIENT_SECRET=dev-only'])
      const discovery = (await (await fetch(`${dev.server.issuer}/.well-known/openid-configuration`)).json()) as Record<string, unknown>
      expect(discovery.issuer).toBe(dev.server.issuer)
      expect(discovery.license_endpoint).toBeUndefined()
      const authorize = new URL(`${dev.server.issuer}/authorize`)
      for (const [k, v] of Object.entries({ client_id: DEV_OIDC_CLIENT_ID, response_type: 'code', redirect_uri: 'http://localhost:8080/api/v1/auth/callback', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 's1' })) {
        authorize.searchParams.set(k, v)
      }
      const page = await (await fetch(authorize)).text()
      for (const p of dev.people) expect(page).toContain(p.email)
      authorize.searchParams.set('login_hint', 'editor@acme.test')
      const hinted = await fetch(authorize, { redirect: 'manual' })
      expect(hinted.status).toBe(302)
      const back = new URL(hinted.headers.get('location')!)
      expect(back.origin + back.pathname).toBe('http://localhost:8080/api/v1/auth/callback')
      expect(back.searchParams.get('state')).toBe('s1')
      expect(back.searchParams.get('code')).toBeTruthy()
    } finally {
      await dev.server.close()
    }
  })

  describe('programs', () => {
    const ask = async (issuer: string, form: Record<string, string>, authorization?: string) => {
      const answer = await fetch(`${issuer}/token`, { method: 'POST', headers: { ...(authorization && { authorization }) }, body: new URLSearchParams({ grant_type: 'client_credentials', ...form }) })
      return { status: answer.status, body: (await answer.json()) as Record<string, unknown> }
    }
    const program = { client_id: DEV_OIDC_PROGRAM.id, client_secret: DEV_OIDC_PROGRAM.secret }

    test('with --programs a program gets a token for that audience, for itself or in the name of a person', async () => {
      const dev = await startDevOidc({ env: { NEXGILE_ENV: 'development' }, argv: ['--port', '0', '--programs', 'nexgile-agents'], cwd: ROOT })
      try {
        const { issuer } = dev.server
        const read = async (token: unknown) => (await jwtVerify(token as string, createRemoteJWKSet(new URL(`${issuer}/jwks`)), { issuer, audience: 'nexgile-agents' })).payload
        const own = await ask(issuer, { ...program, scope: 'agents.ask' })
        expect(own).toMatchObject({ status: 200, body: { token_type: 'Bearer', expires_in: expect.any(Number) } })
        expect(await read(own.body.access_token)).toMatchObject({ sub: DEV_OIDC_PROGRAM.id, client_id: DEV_OIDC_PROGRAM.id, scope: 'agents.ask' })
        // the same with the header, as many programs do it
        const named = await ask(issuer, { person: 'member@acme.test' }, `Basic ${Buffer.from(`${DEV_OIDC_PROGRAM.id}:${DEV_OIDC_PROGRAM.secret}`).toString('base64')}`)
        const claims = await read(named.body.access_token)
        expect(claims).toMatchObject({ sub: 'dev|member@acme.test', azp: DEV_OIDC_PROGRAM.id })
        expect(claims).not.toHaveProperty('client_id')
        expect(claims).not.toHaveProperty('scope')

        for (const wrong of [{ ...program, client_secret: 'other' }, { ...program, client_id: 'toString' }, { ...program, client_id: DEV_OIDC_CLIENT_ID }, { client_id: program.client_id }] as Array<Record<string, string>>) expect(await ask(issuer, wrong)).toEqual({ status: 401, body: { error: 'invalid_client' } })
        expect(await ask(issuer, { ...program, person: 'nobody' })).toMatchObject({ status: 400, body: { error: 'invalid_request' } })
      } finally {
        await dev.server.close()
      }
    })

    test('without --programs nobody gets one', async () => {
      const dev = await startDevOidc({ env: {}, argv: ['--port', '0'], cwd: ROOT })
      try {
        expect((await ask(dev.server.issuer, program)).status).toBe(401)
        // the web app's own client neither, with its right password
        expect((await ask(dev.server.issuer, {}, `Basic ${Buffer.from(`${DEV_OIDC_CLIENT_ID}:dev-only`).toString('base64')}`)).body).not.toHaveProperty('access_token')
      } finally {
        await dev.server.close()
      }
    })
  })

  test('a request already waiting while the script starts gets an answer, not a crash (5 starts under a tight poll)', async () => {
    for (let round = 0; round < 5; round++) {
      const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
      const port = probe.port
      await probe.stop(true)
      const proc = Bun.spawn([process.execPath, SCRIPT, '--port', String(port)], { env: { ...process.env, NEXGILE_ENV: 'development' }, stdout: 'pipe', stderr: 'pipe' })
      try {
        let discovery: Record<string, unknown> | undefined
        const deadline = Date.now() + 10_000
        while (!discovery && proc.exitCode === null && Date.now() < deadline) {
          const res = await fetch(`http://127.0.0.1:${port}/.well-known/openid-configuration`).catch(() => null)
          if (res?.status === 200) discovery = (await res.json()) as Record<string, unknown>
          else if (res) expect({ status: res.status, retryAfter: res.headers.get('retry-after') }).toEqual({ status: 503, retryAfter: '1' })
        }
        await Bun.sleep(50)
        if (proc.exitCode !== null) throw new Error(`dev-oidc exited ${proc.exitCode}: ${(await new Response(proc.stderr).text()).slice(-500)}`)
        expect(discovery?.issuer).toBe(`http://127.0.0.1:${port}`)
      } finally {
        proc.kill()
        await proc.exited
      }
    }
  }, 60_000)

  test('a busy port is refused with a hint', async () => {
    const first = await startDevOidc({ env: {}, argv: ['--port', '0'], cwd: ROOT })
    try {
      await expect(startDevOidc({ env: {}, argv: ['--port', String(first.server.port)], cwd: ROOT })).rejects.toThrow(`Port ${first.server.port} is in use`)
    } finally {
      await first.server.close()
    }
  })
})
