/**
 * staging-sign-in.ts (OPS-03 step 4.7): the secret's rules, the files and variables it hands on, that it never prints a
 * password or a cookie value, and `signIn` through a real browser against a stand-in web app and account server
 * (one-step, two-step and passwordless sign-in pages, a wrong password, the legal documents of a first sign-in).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { checkBaseUrl, main, parseTestUsers, phase4People, redact, signIn, SignInError, WAITS, type StorageState } from '../staging-sign-in.ts'

const PASSWORD = 'pw-Zq8!never-printed'
const COOKIE_VALUE = 'cookie-value-never-printed'
const users = (extra: object[] = []) => JSON.stringify([
  { name: 'e2e-owner', email: 'e2e-owner@staff.test', password: PASSWORD },
  { name: 'specs-asha', email: 'specs-asha@staff.test', password: `${PASSWORD}-a` },
  { name: 'specs-ben', email: 'specs-ben@staff.test', password: `${PASSWORD}-b` },
  { name: 'specs-chen', email: 'specs-chen@staff.test', password: `${PASSWORD}-c` },
  { name: 'specs-vik', email: 'specs-vik@staff.test', password: `${PASSWORD}-v` },
  { name: 'docs-review', email: 'docs-review@staff.test', password: `${PASSWORD}-d` },
  ...extra,
])

describe('parseTestUsers', () => {
  test('takes the list and keeps each entry', () => {
    const parsed = parseTestUsers(users())
    expect(parsed.map(u => u.name)).toEqual(['e2e-owner', 'specs-asha', 'specs-ben', 'specs-chen', 'specs-vik', 'docs-review'])
  })

  test("refuses an entry whose name is not the part of its email before @, without printing its password", () => {
    const bad = JSON.stringify([{ name: 'asha', email: 'specs-asha@staff.test', password: PASSWORD }])
    expect(() => parseTestUsers(bad)).toThrow('"name" must equal the part of the email before @')
    try {
      parseTestUsers(bad)
    } catch (err) {
      expect(String(err)).not.toContain(PASSWORD)
    }
  })

  test('refuses what is not a list of complete entries', () => {
    expect(() => parseTestUsers('not json')).toThrow('is not JSON')
    expect(() => parseTestUsers('[]')).toThrow('non-empty JSON list')
    expect(() => parseTestUsers('{"name":"a"}')).toThrow('non-empty JSON list')
    expect(() => parseTestUsers(JSON.stringify([{ name: 'a', email: 'a@x.test' }]))).toThrow('"password" is missing')
    expect(() => parseTestUsers(JSON.stringify([{ name: 'a', email: 'not-an-email', password: 'x' }]))).toThrow('"email" is not an email address')
    expect(() => parseTestUsers(JSON.stringify([{ name: '../a', email: '../a@x.test', password: 'x' }]))).toThrow('"name" must be the part of the email before @')
    expect(() => parseTestUsers(JSON.stringify([{ name: 'a', email: 'a@x.test', password: 'x', totp: '1' }]))).toThrow('keys other than name, email and password: totp')
    expect(() => parseTestUsers(JSON.stringify([{ name: 'a', email: 'a@x.test', password: 'x' }, { name: 'A', email: 'A@y.test', password: 'y' }]))).toThrow('listed twice')
  })
})

describe('checkBaseUrl, redact, phase4People', () => {
  test('the cookies go to an https origin, or http on this machine', () => {
    expect(checkBaseUrl('https://app.staging.example/some/path').origin).toBe('https://app.staging.example')
    expect(checkBaseUrl('http://127.0.0.1:5173').origin).toBe('http://127.0.0.1:5173')
    expect(() => checkBaseUrl('http://app.staging.example')).toThrow('must be https')
    expect(() => checkBaseUrl('https://u:p@app.staging.example')).toThrow('user name or password')
    expect(() => checkBaseUrl('nope')).toThrow('is not a URL')
  })

  test("redact takes every password out and cuts Playwright's call log", () => {
    expect(redact(`fill failed for ${PASSWORD}\nCall log:\n  - fill("${PASSWORD}")`, [PASSWORD])).toBe('fill failed for ***')
    // a password that holds another one is taken out whole
    expect(redact(`typed ${PASSWORD}-b`, [PASSWORD, `${PASSWORD}-b`])).toBe('typed ***')
  })

  test('E2E_PHASE4_PEOPLE holds the four specs-* emails, or nothing when one is missing', () => {
    expect(phase4People(parseTestUsers(users()))).toEqual({ asha: 'specs-asha@staff.test', ben: 'specs-ben@staff.test', chen: 'specs-chen@staff.test', vik: 'specs-vik@staff.test' })
    expect(phase4People(parseTestUsers(users()).filter(u => u.name !== 'specs-vik'))).toBeNull()
  })
})

describe('main', () => {
  const fakeBrowser = { close: async () => {} } as unknown as Browser
  const state = (email: string): StorageState => ({ cookies: [{ name: 'nx_session', value: `${COOKIE_VALUE}-${email}`, domain: 'app.staging.example', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }], origins: [] })
  function run(argv: string[], env: Record<string, string | undefined>, signInImpl?: typeof signIn) {
    const lines: string[] = []
    const signedIn: string[] = []
    const deps = {
      launch: async () => fakeBrowser,
      log: (line: string) => lines.push(line),
      error: (line: string) => lines.push(line),
      signIn: signInImpl ?? (async (_base: string, user: { email: string }) => {
        signedIn.push(user.email)
        return state(user.email)
      }) as typeof signIn,
    }
    return main(argv, env, deps).then(code => ({ code, out: lines.join('\n'), signedIn }))
  }

  test('without the secret it waits, writes ready=false and exits 0', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sign-in-'))
    try {
      const { code, out } = await run(['--base-url', 'https://app.staging.example', '--out', join(dir, 'people'), '--github-output', join(dir, 'out')], {})
      expect(code).toBe(0)
      expect(out).toContain(WAITS)
      expect(readFileSync(join(dir, 'out'), 'utf8')).toBe('ready=false\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("writes each person's storage state (0600 in a 0700 folder) and the variables for the @phase4 run, never a password or cookie", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sign-in-'))
    const people = join(dir, 'people')
    try {
      const { code, out, signedIn } = await run(['--base-url', 'https://app.staging.example', '--out', people, '--github-env', join(dir, 'env'), '--github-output', join(dir, 'out')], { NEXGILE_STAGING_TEST_USERS: users() })
      expect(code).toBe(0)
      // docs-review is never signed in (OPS-09's review)
      expect(signedIn).toEqual(['e2e-owner@staff.test', 'specs-asha@staff.test', 'specs-ben@staff.test', 'specs-chen@staff.test', 'specs-vik@staff.test'])
      expect(out).toContain('docs-review left signed out for OPS-09')
      // Windows keeps no POSIX modes (a folder reads 0o666 there), as in the cloud runner's tests
      if (process.platform !== 'win32') {
        expect(statSync(people).mode & 0o777).toBe(0o700)
        expect(statSync(join(people, 'specs-asha.json')).mode & 0o777).toBe(0o600)
      }
      expect(JSON.parse(readFileSync(join(people, 'specs-asha.json'), 'utf8'))).toEqual(state('specs-asha@staff.test'))
      const env = readFileSync(join(dir, 'env'), 'utf8')
      expect(env).toContain(`E2E_STORAGE_STATE_DIR=${people}\n`)
      expect(env).toContain('E2E_PHASE4_PEOPLE={"asha":"specs-asha@staff.test","ben":"specs-ben@staff.test","chen":"specs-chen@staff.test","vik":"specs-vik@staff.test"}\n')
      expect(env).not.toContain(PASSWORD)
      expect(readFileSync(join(dir, 'out'), 'utf8')).toBe('ready=true\n')
      expect(out).not.toContain(PASSWORD)
      expect(out).not.toContain(COOKIE_VALUE)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('under GitHub Actions each password appears only in its ::add-mask:: line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sign-in-'))
    try {
      const { code, out } = await run(['--base-url', 'https://app.staging.example', '--out', join(dir, 'people')], { NEXGILE_STAGING_TEST_USERS: users(), GITHUB_ACTIONS: 'true' })
      expect(code).toBe(0)
      const withPassword = out.split('\n').filter(line => line.includes(PASSWORD))
      expect(withPassword.length).toBe(6)
      for (const line of withPassword) expect(line.startsWith('::add-mask::')).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a failed sign-in exits 1 with ready=false, its error without the password', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sign-in-'))
    try {
      const failing = (async (_b: string, user: { email: string; password: string }) => {
        if (user.email.startsWith('specs-ben')) throw new Error(`typed ${user.password} and the page said no\nCall log:\n  - fill("${user.password}")`)
        return state(user.email)
      }) as typeof signIn
      const { code, out } = await run(['--base-url', 'https://app.staging.example', '--out', join(dir, 'people'), '--github-output', join(dir, 'out'), '--only', 'specs-asha,specs-ben'], { NEXGILE_STAGING_TEST_USERS: users() }, failing)
      expect(code).toBe(1)
      expect(out).toContain('specs-ben: not signed in: typed *** and the page said no')
      expect(out).toContain('1 of 2 people were not signed in (specs-ben)')
      expect(out).not.toContain(PASSWORD)
      expect(readFileSync(join(dir, 'out'), 'utf8')).toBe('ready=false\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('refuses bad options and unknown --only names', async () => {
    expect((await run(['--out', '/tmp/x'], {})).code).toBe(2)
    expect((await run(['--base-url', 'http://app.staging.example', '--out', '/tmp/x'], {})).code).toBe(2)
    const dir = mkdtempSync(join(tmpdir(), 'sign-in-'))
    try {
      const r = await run(['--base-url', 'https://app.staging.example', '--out', join(dir, 'p'), '--only', 'nobody'], { NEXGILE_STAGING_TEST_USERS: users() })
      expect(r.code).toBe(2)
      expect(r.out).toContain('--only names entries that NEXGILE_STAGING_TEST_USERS does not have: nobody')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// signIn through Chromium: a stand-in web app on 127.0.0.1 and account server on localhost (two origins)
async function chromiumProblem(): Promise<string | null> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    const probe = await chromium.launch()
    await Promise.race([probe.close().catch(() => {}), Bun.sleep(15_000)])
    return null
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}
const launchProblem = await chromiumProblem()
if (launchProblem) console.warn(`[staging-sign-in.test] signIn tests skipped: no Chromium (${launchProblem}); npx playwright install chromium`)

type Mode = 'one-step' | 'two-step' | 'passwordless'

function standIns() {
  const sessions = new Map<string, { email: string; legal: boolean }>()
  const codes = new Map<string, string>()
  const state = { mode: 'one-step' as Mode, seen: [] as string[] }
  const accounts: Record<string, string> = { 'specs-asha@staff.test': PASSWORD }
  const page = (body: string) => new Response(`<!doctype html><html><body>${body}</body></html>`, { headers: { 'content-type': 'text/html' } })
  let webOrigin = ''
  const provider = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const form = req.method === 'POST' ? new URLSearchParams(await req.text()) : null
      const back = (email: string) => {
        const code = crypto.randomUUID()
        codes.set(code, email)
        return Response.redirect(`${webOrigin}/callback?code=${code}`, 302)
      }
      if (url.pathname === '/login' && req.method === 'GET') {
        if (state.mode === 'one-step') return page('<h1>Account server</h1><form method="post" action="/login"><label>Email <input type="email" name="email"></label><label>Password <input type="password" name="password"></label><button>Sign in</button></form>')
        return page('<h1>Account server</h1><form method="post" action="/login/email"><label>Email <input type="email" name="email"></label><button>Next</button></form>')
      }
      if (url.pathname === '/login/email' && form) {
        const email = form.get('email') ?? ''
        if (state.mode === 'passwordless') return back(email)
        return page(`<form method="post" action="/login"><input type="hidden" name="email" value="${email}"><label>Password <input type="password" name="password"></label><button>Sign in</button></form>`)
      }
      if (url.pathname === '/login' && form) {
        const email = form.get('email') ?? ''
        state.seen.push(email)
        if (accounts[email] !== form.get('password')) return page('<p role="alert">That email and password do not match.</p><form method="post" action="/login"><input type="email" name="email"><input type="password" name="password"><button>Sign in</button></form>')
        return back(email)
      }
      return new Response('not found', { status: 404 })
    },
  })
  const web = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const sid = /nx_session=([\w-]+)/.exec(req.headers.get('cookie') ?? '')?.[1]
      const session = sid ? sessions.get(sid) : undefined
      if (url.pathname === '/api/v1/auth/sign-in') return Response.redirect(`http://localhost:${provider.port}/login`, 302)
      if (url.pathname === '/callback') {
        const email = codes.get(url.searchParams.get('code') ?? '')
        if (!email) return new Response('bad code', { status: 400 })
        const id = crypto.randomUUID()
        sessions.set(id, { email, legal: false })
        return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': `nx_session=${id}; Path=/; HttpOnly; SameSite=Lax` } })
      }
      if (url.pathname === '/') return page('<h1>Nexgile</h1>')
      if (url.pathname === '/api/v1/me') {
        if (!session) return Response.json({ error: { code: 'unauthenticated' } }, { status: 401 })
        if (!session.legal) return Response.json({ error: { code: 'legal_not_accepted' } }, { status: 403 })
        return Response.json({ user: { id: '1', email: session.email }, csrfToken: 'csrf' })
      }
      if (url.pathname === '/api/v1/legal/required') return Response.json({ required: session?.legal ? [] : [{ document: 'terms', version: '2026-11' }], csrfToken: 'legal-csrf' })
      if (url.pathname === '/api/v1/legal/accept' && req.method === 'POST' && session && req.headers.get('x-csrf-token') === 'legal-csrf' && req.headers.get('origin') === webOrigin) {
        session.legal = true
        return Response.json({ accepted: true })
      }
      return new Response('not found', { status: 404 })
    },
  })
  webOrigin = `http://127.0.0.1:${web.port}`
  return { web: webOrigin, state, stop: () => { web.stop(true); provider.stop(true) } }
}

describe.skipIf(launchProblem !== null)('signIn through the real sign-in page (Chromium)', () => {
  let browser: Browser
  let stand: ReturnType<typeof standIns>
  beforeAll(async () => {
    const { chromium } = await import('@playwright/test')
    browser = await chromium.launch()
    stand = standIns()
  })
  afterAll(async () => {
    stand?.stop()
    await Promise.race([browser?.close().catch(() => {}), Bun.sleep(15_000)])
  })

  for (const mode of ['one-step', 'two-step', 'passwordless'] as const) {
    test(`${mode} page: the person is signed in, the legal documents accepted, and only the web origin's cookie kept`, async () => {
      stand.state.mode = mode
      const state = await signIn(stand.web, { email: 'specs-asha@staff.test', password: PASSWORD }, { browser, timeoutMs: 20_000 })
      expect(state.origins).toEqual([])
      expect(state.cookies.map(c => [c.name, c.domain])).toEqual([['nx_session', '127.0.0.1']])
    }, 60_000)
  }

  test('a wrong password ends in an error that names what happened, without the password', async () => {
    stand.state.mode = 'one-step'
    const wrong = 'wrong-Pw-typed-here'
    let message = ''
    try {
      await signIn(stand.web, { email: 'specs-asha@staff.test', password: wrong }, { browser, timeoutMs: 5_000 })
    } catch (err) {
      expect(err).toBeInstanceOf(SignInError)
      message = (err as Error).message
    }
    expect(message).toContain('the account server did not send the browser back')
    expect(message).toContain('a wrong password')
    expect(message).not.toContain(wrong)
  }, 60_000)
})
