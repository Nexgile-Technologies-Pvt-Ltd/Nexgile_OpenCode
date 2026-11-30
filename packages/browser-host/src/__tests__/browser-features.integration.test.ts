/**
 * RUN-18: test accounts and saved sign-ins of the cloud browser end to end, on real Chromium, against a
 * fixture app with a sign-in form served on 127.0.0.1 three times: the project file's `staging` and
 * `production` environments, and a second site that is neither.
 *
 * The test account's value is a made-up one, kept in an in-memory store here (the runner reads RUN-04's
 * `credentials.enc`; `sign-ins.test.ts` and the runner's own test use the real store). The project
 * file's approval is the digest the test approved, as the config's approvals compare it.
 *
 * Without a Chromium for this Playwright the whole file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { readBrowserProjectFile } from '@nexgile/shared/config/browser-project-approval'
import { BROWSER_SIGN_IN_TTL_MS, type BrowserSavedSignIn } from '@nexgile/shared/config/browser-credentials'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { TypedSecretsProject } from '@nexgile/server-core/browser/typed-secrets'
import { keepBunChildPipes } from '../chromium'
import { HeadlessBrowserPaneManager } from '../manager'
import { BrowserMetrics } from '../metrics'
import { LOOPBACK_ONLY_CHROMIUM_ARGS, schemeRefusal, type BrowserNetwork } from '../network'
import type { BrowserSecretStore, SecretTypedEvent } from '../secrets'
import { productionNeverSaved, type SignInStore } from '../sign-ins'
import { NO_SITE_RULES } from '../site-policy'

keepBunChildPipes()

async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; reason?: string }> {
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
    return { available: true, sandbox: true }
  } catch {
    try {
      const browser = await chromium.launch({ headless: true, chromiumSandbox: false })
      await browser.close()
      return { available: true, sandbox: false }
    } catch (error) {
      return { available: false, sandbox: false, reason: String((error as Error).message).split('\n')[0] }
    }
  }
}

const probe = await probeChromium()
if (!probe.available) console.log(`[browser-host] RUN-18 browser features skipped: no Chromium for playwright-core here (${probe.reason})`)
const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  const browser = await chromium.launch({ ...options, chromiumSandbox: probe.sandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

/** A made-up test account value (never a real account). */
const VALUE = 'Fixture-Stg-Pass-7731'
const EMAIL = 'admin@example.com'

// -- The fixture app: a sign-in form, a cookie session and a page that echoes what it was sent --------------

const sessions = new Set<string>()
/** What each site's form received, so a refused typing can be shown to have sent nothing. */
const posted: string[] = []

function fixtureApp(site: string) {
  let lastPassword = ''
  return (request: Request): Response | Promise<Response> => {
    const url = new URL(request.url)
    const html = (body: string, init: ResponseInit = {}) => new Response(body, { ...init, headers: { 'content-type': 'text/html; charset=utf-8', ...(init.headers ?? {}) } })
    const sid = /(?:^|;\s*)sid=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1]
    if (url.pathname === '/login' && request.method === 'POST') {
      return request.formData().then((form) => {
        const password = String(form.get('password') ?? '')
        posted.push(`${site}:${form.get('email')}`)
        lastPassword = password
        if (form.get('email') !== EMAIL || password !== VALUE) return html('<title>Wrong</title><p>Wrong email or password</p>', { status: 401 })
        const token = crypto.randomUUID()
        sessions.add(token)
        return new Response(null, { status: 303, headers: { location: '/home', 'set-cookie': `sid=${token}; Path=/; HttpOnly; SameSite=Lax` } })
      })
    }
    if (url.pathname === '/login') {
      return html(`<title>Sign in (${site})</title>
        <form id="f" method="post" action="/login">
          <label>Email <input id="email" name="email" type="email"></label>
          <label>Password <input id="password" name="password" type="password"></label>
          <button id="go" type="submit">Sign in</button>
        </form>
        <script>
          window.inputLog = []
          for (const el of document.querySelectorAll('input')) el.addEventListener('input', () => window.inputLog.push(el.name + '=' + el.value))
          document.getElementById('f').addEventListener('submit', () => console.log('signing in with ' + document.getElementById('password').value))
        </script>`)
    }
    if (url.pathname === '/home') {
      if (!sid || !sessions.has(sid)) return new Response(null, { status: 302, headers: { location: '/login' } })
      // A careless app that shows what it was sent, even in its title
      return html(`<title>Home (${lastPassword || 'restored'})</title>
        <p id="who">Signed in as ${EMAIL}</p><p id="echo">Last password: ${lastPassword}</p>
        <script>window.prefs = localStorage.getItem('prefs'); if (!window.prefs) localStorage.setItem('prefs', 'dark')</script>`)
    }
    return new Response('not found', { status: 404 })
  }
}

function memorySignIns(): { store: SignInStore; kept: Map<string, BrowserSavedSignIn & { state: unknown }> } {
  const kept = new Map<string, BrowserSavedSignIn & { state: unknown }>()
  const key = (folder: string, environment: string, session: string) => `${folder}|${environment}|${session}`
  return {
    kept,
    store: {
      list: async (folder, now) => [...kept.values()].filter(s => s.folder === folder && s.expiresAt > now).map(({ state: _state, ...summary }) => summary),
      state: async (folder, environment, session, now) => {
        const record = kept.get(key(folder, environment, session))
        return record && record.expiresAt > now ? record.state : null
      },
      save: async (input, now) => {
        if (input.kind === 'production') throw new Error('Nothing is ever kept for production.')
        const record = { ...input, savedAt: now, expiresAt: now + BROWSER_SIGN_IN_TTL_MS }
        kept.set(key(input.folder, input.environment, input.session), record)
        const { state: _state, ...summary } = record
        return summary
      },
      forget: async (folder, environment, session) => { kept.delete(key(folder, environment, session)) },
    },
  }
}

/** Polls until `read` gives something, or fails after `ms`. */
async function waitFor<T>(read: () => Promise<T | null | undefined> | T | null | undefined, ms = 5_000): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() > until) throw new Error('waited too long')
    await Bun.sleep(25)
  }
}

const describeChromium = probe.available ? describe : describe.skip

describeChromium('test accounts and saved sign-ins on Chromium (RUN-18)', () => {
  const servers: Array<ReturnType<typeof Bun.serve>> = []
  let staging = ''
  let production = ''
  let elsewhere = ''
  let configDir = ''
  let workspace = ''
  let approvedDigest = ''
  let locked = false
  const reads: string[] = []
  const logLines: string[] = []
  const typedEvents: SecretTypedEvent[] = []
  const metrics = new BrowserMetrics()
  const signIns = memorySignIns()
  let manager: HeadlessBrowserPaneManager

  const writeProjectFile = (extra: Record<string, unknown> = {}) => writeFileSync(join(workspace, '.nexgile', 'browser.json'), JSON.stringify({
    environments: {
      staging: { kind: 'staging', url: staging, accounts: { admin: { email: EMAIL, password: 'secret:staging-admin' } } },
      production: { kind: 'production', url: production, accounts: { admin: { email: EMAIL, password: 'secret:prod-admin' } } },
    },
    ...extra,
  }))

  beforeAll(() => {
    for (const site of ['staging', 'production', 'elsewhere']) {
      servers.push(Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: fixtureApp(site) }))
    }
    ;[staging, production, elsewhere] = servers.map(server => `http://127.0.0.1:${server.port}`)
    configDir = mkdtempSync(join(tmpdir(), 'browser-features-config-'))
    workspace = mkdtempSync(join(tmpdir(), 'browser-features-workspace-'))
    mkdirSync(join(workspace, '.nexgile'), { recursive: true })
    writeProjectFile()
    approvedDigest = readBrowserProjectFile(workspace).digest!
    const network: BrowserNetwork = {
      chromiumArgs: [...LOOPBACK_ONLY_CHROMIUM_ARGS],
      check: url => schemeRefusal(url) ?? (url.href === 'about:blank' || url.hostname === '127.0.0.1' ? { allowed: true } : { allowed: false, reason: 'not_allowed', message: `${url.hostname} is refused here.` }),
      describe: () => 'loopback only (tests)',
    }
    const secretStore: BrowserSecretStore = {
      get: async (key) => {
        reads.push(key)
        return key === 'staging-admin' ? VALUE : null
      },
      locked: async () => locked,
    }
    const readProject = (folder: string | null): TypedSecretsProject | null => {
      if (!folder) return null
      const read = readBrowserProjectFile(folder)
      return read.exists ? { folder: read.folder, parsed: read.parsed, approved: !!read.digest && read.digest === approvedDigest } : null
    }
    const record = (level: string) => (message: string, ...rest: unknown[]) => { logLines.push(`${level} ${message} ${rest.map(String).join(' ')}`) }
    manager = new HeadlessBrowserPaneManager({
      configDir,
      network,
      launch,
      sweep: false,
      log: { info: record('info'), warn: record('warn'), error: record('error') },
      memberOf: sessionId => (sessionId.startsWith('member-b') ? 'member-b' : 'member-a'),
      projectFolderOf: () => workspace,
      sitePolicy: NO_SITE_RULES,
      metrics,
      secretStore,
      onSecretTyped: event => typedEvents.push(event),
      signInStore: signIns.store,
      signInCheckDelayMs: 50,
      readProject,
    })
  })

  afterAll(async () => {
    await manager?.shutdown()
    for (const browser of browsers) await browser.close().catch(() => {})
    for (const server of servers) server.stop(true)
    for (const dir of [configDir, workspace]) if (dir) rmSync(dir, { recursive: true, force: true })
  })

  async function refsOf(id: string) {
    const snapshot = await manager.getAccessibilitySnapshot(id)
    const ref = (role: string, name: string) => snapshot.nodes.find(node => node.role === role && node.name === name)!.ref
    return { email: ref('textbox', 'Email'), password: ref('textbox', 'Password'), go: ref('button', 'Sign in') }
  }

  // The sign-in is saved by the first test and restored by the second: under `--randomize` the second runs the
  // first before it, once (as the runner's `storySteps`, DSK-13)
  let signedIn: Promise<void> | null = null
  const signInAndSave = () => (signedIn ??= agentSignsInAndSaves())

  test('the agent types secret:staging-admin into the sign-in form and is signed in; the value is in no result, log line or panel state', () => signInAndSave())

  async function agentSignsInAndSaves(): Promise<void> {
    // Tests that ran before this one left their refusals: only this one's events and counts are compared
    const eventsBefore = typedEvents.length
    const typedBefore = metrics.snapshot().secretTypes.typed ?? 0
    const id = await manager.createForSessionAsync('chat-a')
    const opened = await manager.navigate(id, `${staging}/login`)
    expect(opened.notes?.[0]).toStartWith('Test accounts of this project (.nexgile/browser.json).')
    expect(opened.notes?.[0]).toContain('STAGING_ADMIN_PASSWORD')
    const refs = await refsOf(id)
    await manager.fillElement(id, refs.email, 'STAGING_ADMIN_EMAIL')
    await manager.fillElement(id, refs.password, 'secret:staging-admin')
    expect(await manager.evaluate(id, `document.getElementById('email').value`)).toBe(EMAIL)
    // The page has the value; what the agent is given back does not
    expect(await manager.evaluate(id, `document.getElementById('password').value === ${JSON.stringify(VALUE)}`)).toBe(true)
    await manager.clickElement(id, refs.go, { waitFor: 'navigation' })
    await waitFor(async () => (await manager.evaluate(id, `document.getElementById('who')?.textContent ?? ''`)) === `Signed in as ${EMAIL}`)
    expect(reads).toEqual(['staging-admin'])
    expect(posted).toEqual(['staging:admin@example.com'])

    // Every result kind the agent reads, through what its tools call (`redactSecrets`)
    const redact = (text: string) => manager.redactBrowserSecretsAsync('chat-a', text)
    const snapshot = JSON.stringify(await manager.getAccessibilitySnapshot(id))
    expect(snapshot).toContain(VALUE)
    expect(await redact(snapshot)).not.toContain(VALUE)
    expect(await redact(snapshot)).toContain('Last password: [STAGING_ADMIN_PASSWORD]')
    const evaluated = String(await manager.evaluate(id, `document.getElementById('echo').textContent`))
    expect(await redact(evaluated)).toBe('Last password: [STAGING_ADMIN_PASSWORD]')
    const consoleLogs = JSON.stringify(manager.getConsoleLogs(id))
    expect(await redact(consoleLogs)).not.toContain(VALUE)
    const networkLogs = JSON.stringify(manager.getNetworkLogs(id))
    expect(await redact(networkLogs)).not.toContain(VALUE)
    // Another chat's results too: one list for the workspace
    expect(await manager.redactBrowserSecretsAsync('chat-z', `x ${VALUE} y`)).toBe('x [STAGING_ADMIN_PASSWORD] y')

    // The panel's state (what watchers get) never has it, though the page's title does
    const info = await waitFor(() => manager.listInstances().find(i => i.id === id && i.title.startsWith('Home')))
    expect(info.title).toBe('Home ([STAGING_ADMIN_PASSWORD])')
    expect(JSON.stringify(manager.listInstances())).not.toContain(VALUE)

    // The log, the events and the counters name the account, never the value
    expect(logLines.join('\n')).not.toContain(VALUE)
    expect(JSON.stringify(typedEvents)).not.toContain(VALUE)
    expect(typedEvents.slice(eventsBefore)).toEqual([
      { account: 'STAGING_ADMIN_EMAIL', environment: 'staging', result: 'typed' },
      { account: 'STAGING_ADMIN_PASSWORD', testAccount: 'staging-admin', environment: 'staging', result: 'typed' },
    ])
    expect(metrics.snapshot().secretTypes.typed).toBe(typedBefore + 2)

    // The sign-in went through (no password field now): offered, then saved
    const offered = await waitFor(() => manager.listInstances().find(i => i.id === id && i.signIn?.offer)?.signIn)
    expect(offered).toEqual({ environment: 'staging', kind: 'staging', session: 'main', offer: true })
    expect(await manager.signInAction(id, 'save')).toEqual({ ok: true })
    const saved = [...signIns.kept.values()]
    expect(saved.map(s => [s.environment, s.session, s.cookies])).toEqual([['staging', 'main', 1]])
    expect(JSON.stringify(saved[0]!.state)).toContain('"name":"sid"')
    expect(JSON.stringify(saved[0]!.state)).toContain('"name":"prefs","value":"dark"')
    expect(manager.getSteps(id).map(step => step.label)).toContain('Saved the sign-in for staging')
  }

  test('a new browser session of another member opens with the saved sign-in: signed in, site storage there before the page ran', async () => {
    await signInAndSave()
    const id = await manager.createForSessionAsync('member-b-chat')
    const opened = await manager.navigate(id, `${staging}/home`)
    expect(opened.notes?.some(note => note.includes('opened with the sign-in saved for the staging environment'))).toBe(true)
    expect(await manager.evaluate(id, `document.getElementById('who')?.textContent ?? 'not signed in'`)).toBe(`Signed in as ${EMAIL}`)
    expect(await manager.evaluate(id, 'window.prefs')).toBe('dark')
    expect(metrics.snapshot().signInRestores).toEqual({ restored: 1 })
    const info = await waitFor(() => manager.listInstances().find(i => i.id === id && i.signIn?.restored)?.signIn)
    expect(info.offer).toBe(false)
    expect(manager.getSteps(id).some(step => step.label.startsWith('Opened with the sign-in saved for staging'))).toBe(true)
  })

  test('on a second site and on production, typing by name is refused and the page\'s input log shows no value', async () => {
    const before = reads.length
    for (const [site, origin] of [['elsewhere', elsewhere], ['production', production]] as const) {
      const id = await manager.createForSessionAsync(`chat-${site}`)
      await manager.navigate(id, `${origin}/login`)
      const refs = await refsOf(id)
      await expect(manager.fillElement(id, refs.password, 'secret:staging-admin')).rejects.toThrow(`STAGING_ADMIN_PASSWORD is for the staging environment (${staging}/), and this page (${origin}) is not on it. Nothing was typed.`)
      await expect(manager.fillElement(id, refs.password, 'STAGING_ADMIN_PASSWORD')).rejects.toThrow('is not on it. Nothing was typed.')
      // `type` into the focused field: the same
      await manager.clickElement(id, refs.password)
      await expect(manager.typeText(id, 'secret:staging-admin')).rejects.toThrow('is not on it. Nothing was typed.')
      expect(await manager.evaluate(id, 'JSON.stringify(window.inputLog)')).toBe('[]')
      expect(await manager.evaluate(id, `document.getElementById('password').value`)).toBe('')
    }
    expect(reads.length).toBe(before)
    expect(metrics.snapshot().secretTypes.wrong_environment).toBe(6)
  })

  test('a sign-in is never saved for production', async () => {
    const id = await manager.createForSessionAsync('chat-prod-save')
    await manager.navigate(id, `${production}/login`)
    expect(await manager.signInAction(id, 'save')).toEqual({ ok: false, error: productionNeverSaved('production') })
    expect([...signIns.kept.values()].some(s => s.environment === 'production')).toBe(false)
  })

  test('the project file changed after approval: refused with the desktop\'s error, nothing typed', async () => {
    writeProjectFile({ sites: ['127.0.0.1'] })
    try {
      const id = await manager.createForSessionAsync('chat-changed')
      await manager.navigate(id, `${staging}/login`)
      const refs = await refsOf(id)
      await expect(manager.fillElement(id, refs.password, 'secret:staging-admin')).rejects.toThrow('STAGING_ADMIN_PASSWORD is a test account of this project\'s .nexgile/browser.json, which the user has not approved (or which changed since they did). Nothing was typed.')
      expect(await manager.evaluate(id, 'JSON.stringify(window.inputLog)')).toBe('[]')
    } finally {
      writeProjectFile()
    }
  })

  test('with RUN-04\'s store locked, typing by name says the secrets are locked and types nothing', async () => {
    locked = true
    try {
      const id = await manager.createForSessionAsync('chat-locked')
      await manager.navigate(id, `${staging}/login`)
      const refs = await refsOf(id)
      const before = reads.length
      await expect(manager.fillElement(id, refs.password, 'secret:staging-admin')).rejects.toThrow('the workspace\'s secrets are locked')
      expect(reads.length).toBe(before)
      expect(await manager.evaluate(id, 'JSON.stringify(window.inputLog)')).toBe('[]')
      expect(metrics.snapshot().secretTypes.locked).toBe(1)
    } finally {
      locked = false
    }
  })

  test('only a member who may act on the browser answers its sign-in bar', async () => {
    const id = await manager.createForSessionAsync('chat-a')
    expect(() => manager.checkPanelCall(id, RPC_CHANNELS.browserPane.SIGN_IN, { clientId: 'c-viewer', sub: 'viewer-1', name: 'Vi', role: 'viewer' })).toThrow()
    expect(() => manager.checkPanelCall(id, RPC_CHANNELS.browserPane.SIGN_IN, { clientId: 'c-editor', sub: 'editor-1', name: 'Ed', role: 'editor' })).not.toThrow()
  })
})
