/**
 * RUN-18: test accounts, saved sign-ins, recordings and traces of the cloud browser end to end, on real
 * Chromium, against a fixture app with a sign-in form served on 127.0.0.1 three times: the project
 * file's `staging` and `production` environments, and a second site that is neither.
 *
 * Recordings are played back in a Chromium of their own (a GIF decoded frame by frame with WebCodecs'
 * ImageDecoder, a WebM played in a video element), and a trace's `index.html` is opened there.
 *
 * A workflow a member records with the live view's input (a click, typing, a submit) is saved as a journey
 * test and run by the journeys runner (`run_journeys`' `runJourneys`, with this repository's Playwright Test
 * linked into the project folder), which passes on the staging site and fails where the page is missing.
 *
 * The test account's value is a made-up one, kept in an in-memory store here (the runner reads RUN-04's
 * `credentials.enc`; `sign-ins.test.ts` and the runner's own test use the real store). The project
 * file's approval is the digest the test approved, as the config's approvals compare it.
 *
 * Without a Chromium for this Playwright the whole file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { readBrowserProjectFile } from '@nexgile/shared/config/browser-project-approval'
import { BROWSER_SIGN_IN_TTL_MS, type BrowserSavedSignIn } from '@nexgile/shared/config/browser-credentials'
import { RPC_CHANNELS, type BrowserPanelInput } from '@nexgile/shared/protocol'
import { runJourneys } from '@nexgile/shared/journeys'
import { saveJourneyTest, WorkflowRecorder, WORKFLOW_SIGNAL_PREFIX } from '@nexgile/server-core/browser/workflow-recorder'
import type { TypedSecretsProject } from '@nexgile/server-core/browser/typed-secrets'
import { keepBunChildPipes } from '../chromium'
import { HeadlessBrowserPaneManager } from '../manager'
import { BrowserMetrics } from '../metrics'
import { openRecorderPage, type BrowserRecordingEvent } from '../recording'
import { onRefusedWork, type RefusedWork } from '@nexgile/shared/rule-sets/refused-work'
import { LOOPBACK_ONLY_CHROMIUM_ARGS, schemeRefusal, type BrowserNetwork } from '../network'
import type { BrowserSecretStore, SecretTypedEvent } from '../secrets'
import { productionNeverSaved, type SignInStore } from '../sign-ins'
import { NO_SITE_RULES } from '../site-policy'

keepBunChildPipes()

// The playback pages' own globals (this package builds without the DOM's types)
declare const document: any
declare const OffscreenCanvas: any

async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; reason?: string }> {
  // Under Bun on Windows Playwright's Chromium launch never connects and waits out its 3-minute timeout (DSK-06)
  if (process.platform === 'win32' && typeof Bun !== 'undefined') return { available: false, sandbox: false, reason: "Playwright's Chromium launch never connects under Bun on Windows" }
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
  const tasks: string[] = []
  return (request: Request): Response | Promise<Response> => {
    const url = new URL(request.url)
    const html = (body: string, init: ResponseInit = {}) => new Response(body, { ...init, headers: { 'content-type': 'text/html; charset=utf-8', ...(init.headers ?? {}) } })
    // Tasks, on staging only: a form that creates one and the list it lands on (the recorded workflow's)
    if (site === 'staging' && url.pathname === '/tasks/new') {
      return html(`<title>New task</title>
        <form method="post" action="/tasks" style="margin: 40px">
          <label>Title <input id="title" name="title" style="width: 300px; height: 30px"></label>
          <button id="create" type="submit" style="width: 160px; height: 40px">Create task</button>
        </form>`)
    }
    if (site === 'staging' && url.pathname === '/tasks' && request.method === 'POST') {
      return request.formData().then((form) => {
        tasks.push(String(form.get('title') ?? ''))
        return new Response(null, { status: 303, headers: { location: '/tasks' } })
      })
    }
    if (site === 'staging' && url.pathname === '/tasks') {
      return html(`<title>Tasks</title><h1>Tasks</h1><ul>${tasks.map(task => `<li>${task.replace(/[<&]/g, '')}</li>`).join('')}</ul>`)
    }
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
  const recordingEvents: BrowserRecordingEvent[] = []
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
      onRecording: event => recordingEvents.push(event),
      signInStore: signIns.store,
      signInCheckDelayMs: 50,
      signInsRefusal: ({ sessionId }) => (sessionId?.startsWith('kept') ? 'You may not use saved sign-ins here.' : undefined),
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

  // The sign-in starts the describe's first Chromium: 1.6 s on the Intel Mac runner once, over bun's 5 s the next time
  // (Tests run 48886135542, DSK-12), so the two tests that may sign in get 30 s
  test('the agent types secret:staging-admin into the sign-in form and is signed in; the value is in no result, log line or panel state', () => signInAndSave(), 30_000)

  async function agentSignsInAndSaves(): Promise<void> {
    // Tests that ran before this one left their refusals: only this one's events and counts are compared
    const eventsBefore = typedEvents.length
    const typedBefore = metrics.snapshot().secretTypes.typed ?? 0
    const id = await manager.createForSessionAsync('chat-a')
    const opened = await manager.navigate(id, `${staging}/login`)
    expect(opened.notes?.[0]).toStartWith('Test accounts of this project (.nexgile/browser.json).')
    expect(opened.notes?.[0]).toContain('STAGING_ADMIN_PASSWORD')
    const refs = await refsOf(id)
    expect(await manager.fillElement(id, refs.email, 'STAGING_ADMIN_EMAIL')).toEqual({ account: 'STAGING_ADMIN_EMAIL' })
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
  }, 30_000)

  test('whoever has no right to saved sign-ins gets none, and administrators hear of each try, not of a page that is only opened (LST-3)', async () => {
    await signInAndSave()
    const told: RefusedWork[] = []
    onRefusedWork(one => { told.push(one) })
    try {
      const id = await manager.createForSessionAsync('kept-out')
      await manager.navigate(id, `${elsewhere}/login`)
      expect(told).toEqual([])
      const opened = await manager.navigate(id, `${staging}/login`)
      expect(opened.notes?.join('\n')).toContain('this browser opened without it. You may not use saved sign-ins here.')
      expect(told).toEqual([{ by: 'right', what: 'sign_ins', sessionId: 'kept-out' }])
      const refs = await refsOf(id)
      await expect(manager.fillElement(id, refs.password, 'secret:staging-admin')).rejects.toThrow('You may not use saved sign-ins here.')
      expect(told).toHaveLength(2)
      await manager.fillElement(id, refs.password, 'their own words')
      expect(told).toHaveLength(2)
    } finally {
      onRefusedWork(null)
    }
  }, 30_000)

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

  // -- Recordings and traces (RUN-18 step 5) ------------------------------------------------------------

  /** A page on the fixture's origin (a secure context, for WebCodecs) in a Chromium of its own. */
  async function playbackPage() {
    const browser = await launch({ headless: true, chromiumSandbox: true })
    const page = await (await browser.newContext()).newPage()
    await page.goto(`${elsewhere}/playback`)
    return { browser, page }
  }

  /** The GIF's frames: each one's duration (ms) and the colour at the middle of its picture. */
  async function gifFrames(file: string): Promise<{ width: number; height: number; frames: Array<{ ms: number; rgb: number[] }> }> {
    const { browser, page } = await playbackPage()
    try {
      return await page.evaluate(async (base64) => {
        const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
        const decoder = new (globalThis as any).ImageDecoder({ data: bytes, type: 'image/gif' })
        await decoder.tracks.ready
        await decoder.completed
        const count = decoder.tracks.selectedTrack.frameCount
        const frames: Array<{ ms: number; rgb: number[] }> = []
        let width = 0
        let height = 0
        for (let i = 0; i < count; i++) {
          const { image } = await decoder.decode({ frameIndex: i })
          width = image.displayWidth
          height = image.displayHeight
          const canvas = new OffscreenCanvas(width, height)
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(image, 0, 0)
          // The middle of the picture, above the caption bar
          const pixel = ctx.getImageData(Math.floor(width / 2), Math.floor((height - 36) / 2), 1, 1).data
          frames.push({ ms: (image.duration ?? 0) / 1000, rgb: [pixel[0]!, pixel[1]!, pixel[2]!] })
          image.close()
        }
        return { width, height, frames }
      }, readFileSync(file).toString('base64'))
    } finally {
      await browser.close()
    }
  }

  /** Plays the WebM: whether it plays for a second, its picture's size and how long it lasts. */
  async function playWebm(file: string): Promise<{ played: boolean; width: number; height: number; seconds: number }> {
    const { browser, page } = await playbackPage()
    try {
      return await page.evaluate(async (base64) => {
        const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
        const video = document.createElement('video')
        video.muted = true
        video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }))
        document.body.appendChild(video)
        await new Promise<void>((resolve, reject) => { video.onloadeddata = () => resolve(); video.onerror = () => reject(new Error(`cannot play: ${video.error?.message}`)) })
        await video.play()
        const until = Date.now() + 5_000
        while (video.currentTime < 1 && Date.now() < until) await new Promise(r => setTimeout(r, 50))
        const played = video.currentTime >= 1
        video.pause()
        // MediaRecorder's files name no duration: seeking past the end makes Chromium read it
        await new Promise<void>((resolve) => { video.onseeked = () => resolve(); video.currentTime = 1e9 })
        return { played, width: video.videoWidth, height: video.videoHeight, seconds: video.duration }
      }, readFileSync(file).toString('base64'))
    } finally {
      await browser.close()
    }
  }

  /** One agent command with its step, as the runtime reports them. */
  async function command<T>(sessionId: string, browserSession: string | undefined, words: string[], run: () => Promise<T>): Promise<T> {
    const started = await manager.browserStepAsync(sessionId, browserSession, { op: 'start', command: words })
    const startedAt = Date.now()
    try {
      const result = await run()
      await manager.browserStepAsync(sessionId, browserSession, { op: 'finish', ...(started ? { id: started.id } : {}), command: words, startedAt, ok: true })
      return result
    } catch (error) {
      await manager.browserStepAsync(sessionId, browserSession, { op: 'finish', ...(started ? { id: started.id } : {}), command: words, startedAt, ok: false, error: error instanceof Error ? error.message : String(error) })
      throw error
    }
  }

  test('a GIF and a WebM of a browse play in Chromium; stop-video\'s step links each file, kept under the chat\'s step files', async () => {
    const before = recordingEvents.length
    const browse = async (name: string, format: 'gif' | 'webm') => {
      const started = await command('chat-rec', name, ['start-video', format], () => manager.browserRecordingAsync('chat-rec', name, { op: 'start', format }))
      expect(started.text).toStartWith(format === 'gif' ? `GIF recording started in session "${name}"` : `Video recording started in session "${name}"`)
      const id = (await manager.createForSessionAsync('chat-rec', { browserSession: name }))
      expect(manager.listInstances().find(i => i.id === id)!.recording).toMatchObject({ format, by: 'agent', paused: false })
      await command('chat-rec', name, ['open', `${staging}/login`], () => manager.navigate(id, `${staging}/login`))
      await Bun.sleep(700)
      const refs = await refsOf(id)
      await command('chat-rec', name, ['fill', refs.email, EMAIL], () => manager.fillElement(id, refs.email, EMAIL))
      await Bun.sleep(700)
      if (format === 'webm') await command('chat-rec', name, ['video-chapter', 'Elsewhere'], () => manager.browserRecordingAsync('chat-rec', name, { op: 'chapter', title: 'Elsewhere', description: 'a second site', durationMs: 800 }))
      await command('chat-rec', name, ['open', `${elsewhere}/login`], () => manager.navigate(id, `${elsewhere}/login`))
      // A still page at the end: 3 s, so a video without it is shorter by more than the tolerance below
      await Bun.sleep(3_000)
      const stopped = await command('chat-rec', name, ['stop-video'], () => manager.browserRecordingAsync('chat-rec', name, { op: 'stop' }))
      expect(stopped.artifact?.kind).toBe('recording')
      const step = manager.getSteps(id).find(s => s.command === 'stop-video')!
      expect(step.artifact).toEqual(stopped.artifact)
      expect(manager.listInstances().find(i => i.id === id)!.recording).toBeUndefined()
      return { path: stopped.artifact!.path, text: stopped.text }
    }
    const [gif, webm] = await Promise.all([browse('gif', 'gif'), browse('webm', 'webm')])
    for (const [made, extension] of [[gif, 'gif'], [webm, 'webm']] as const) {
      expect(made.path.startsWith(join(configDir, 'browser', 'artifacts', 'chat-rec', 'recordings'))).toBe(true)
      expect(made.path.endsWith(`.${extension}`)).toBe(true)
      expect(existsSync(`${made.path}.json`)).toBe(true)
      expect(made.text).toContain(`Recording saved: ${made.path}`)
    }
    expect(readFileSync(gif.path).subarray(0, 6).toString()).toBe('GIF89a')
    expect(readFileSync(webm.path).subarray(0, 4).toString('hex')).toBe('1a45dfa3')
    const decoded = await gifFrames(gif.path)
    expect(decoded.frames.length).toBeGreaterThanOrEqual(2)
    expect(decoded.width).toBeGreaterThan(100)
    const total = decoded.frames.reduce((sum, frame) => sum + frame.ms, 0)
    expect(total).toBeGreaterThan(2_000)
    const played = await playWebm(webm.path)
    expect(played).toMatchObject({ played: true })
    expect(played.width).toBeGreaterThan(100)
    const sidecar = JSON.parse(readFileSync(`${webm.path}.json`, 'utf8'))
    // The video lasts as long as the recording, the 3 s still page at its end included. Within 1.5 s: Chromium's
    // MediaRecorder ended 0.6 to 1.2 s early in 3 of 10 runs on the macOS runner and 0.7 s early on a Linux one (DSK-12)
    expect(played.seconds).toBeGreaterThan(sidecar.durationMs / 1000 - 1.5)
    expect(sidecar.chapters).toEqual([expect.objectContaining({ title: 'Elsewhere', description: 'a second site', durationMs: 800 })])
    expect(recordingEvents.slice(before).map(e => [e.format, e.by, e.result]).sort()).toEqual([['gif', 'agent', 'saved'], ['webm', 'agent', 'saved']])
    expect(metrics.snapshot().recordings).toMatchObject({ gif: { saved: 1 }, webm: { saved: 1 } })
  }, 60_000)

  test('nothing is recorded while a person has the browser: no frame of the takeover, and its time is cut', async () => {
    const id = await manager.createForSessionAsync('chat-takeover')
    await manager.navigate(id, `${elsewhere}/login`)
    const page = manager.inspect(id)!.live!.page
    const paint = (color: string) => page.evaluate((c) => { document.body.innerHTML = ''; document.body.style.margin = '0'; document.documentElement.style.background = c; document.body.style.background = c; document.body.style.height = '100vh' }, color)
    await paint('rgb(0, 160, 0)')
    const startedAt = Date.now()
    await manager.browserRecordingAsync('chat-takeover', undefined, { op: 'start', format: 'gif' })
    await Bun.sleep(1_200)
    manager.takeoverPanelAction(id, 'take-over', { clientId: 'c-a', sub: 'member-a', name: 'Member A', role: 'editor' })
    expect(manager.listInstances().find(i => i.id === id)!.recording?.paused).toBe(true)
    // What the member does while they have it: a red page, then green again before they give it back
    await paint('rgb(220, 0, 0)')
    await Bun.sleep(1_500)
    await paint('rgb(0, 160, 0)')
    await Bun.sleep(500)
    const pausedFor = 2_000
    manager.takeoverPanelAction(id, 'give-back', { clientId: 'c-a', sub: 'member-a', name: 'Member A', role: 'editor' })
    expect(manager.listInstances().find(i => i.id === id)!.recording?.paused).toBe(false)
    await paint('rgb(0, 0, 200)')
    await Bun.sleep(1_200)
    const stopped = await manager.browserRecordingAsync('chat-takeover', undefined, { op: 'stop' })
    const wall = Date.now() - startedAt
    const decoded = await gifFrames(stopped.artifact!.path)
    const red = decoded.frames.filter(frame => frame.rgb[0]! > 150 && frame.rgb[1]! < 90)
    expect(red).toEqual([])
    // Green before, blue after: both recorded
    expect(decoded.frames.some(frame => frame.rgb[1]! > 120 && frame.rgb[0]! < 90)).toBe(true)
    expect(decoded.frames.some(frame => frame.rgb[2]! > 150 && frame.rgb[0]! < 90)).toBe(true)
    const total = decoded.frames.reduce((sum, frame) => sum + frame.ms, 0)
    expect(total).toBeLessThan(wall - pausedFor + 500)
    expect(manager.getSteps(id).map(step => step.label)).toContain('Member A took over the session')
  }, 60_000)

  test('a trace keeps the steps with pictures, the requests of both sites and the console, with no typed value; its index.html replays them', async () => {
    const sessionId = 'chat-trace'
    const started = await command(sessionId, undefined, ['start-tracing'], () => manager.browserRecordingAsync(sessionId, undefined, { op: 'start-trace' }))
    expect(started.text).toStartWith('Tracing started in session "main"')
    const id = await manager.createForSessionAsync(sessionId)
    await command(sessionId, undefined, ['open', `${staging}/login`], () => manager.navigate(id, `${staging}/login`))
    const refs = await refsOf(id)
    await command(sessionId, undefined, ['fill', refs.email, 'STAGING_ADMIN_EMAIL'], () => manager.fillElement(id, refs.email, 'STAGING_ADMIN_EMAIL'))
    await command(sessionId, undefined, ['fill', refs.password, 'secret:staging-admin'], () => manager.fillElement(id, refs.password, 'secret:staging-admin'))
    await command(sessionId, undefined, ['click', refs.go], () => manager.clickElement(id, refs.go, { waitFor: 'navigation' }))
    await waitFor(async () => (await manager.evaluate(id, `document.getElementById('who')?.textContent ?? ''`)) === `Signed in as ${EMAIL}`)
    // A failed command: its error is kept, redacted
    await expect(command(sessionId, undefined, ['click', '@e999'], () => Promise.reject(new Error(`no element near ${VALUE}`)))).rejects.toThrow()
    // Another site: the browser's own lists start again, the trace keeps both
    await command(sessionId, undefined, ['open', `${elsewhere}/login`], () => manager.navigate(id, `${elsewhere}/login`))
    expect(manager.getNetworkLogs(id).some(entry => entry.url.startsWith(staging))).toBe(false)
    const stopped = await command(sessionId, undefined, ['stop-tracing'], () => manager.browserRecordingAsync(sessionId, undefined, { op: 'stop-trace' }))
    expect(stopped.artifact?.kind).toBe('trace')
    const viewer = stopped.artifact!.path
    const dir = join(viewer, '..')
    expect(dir.startsWith(join(configDir, 'browser', 'artifacts', sessionId, 'traces', 'trace-'))).toBe(true)
    expect(manager.getSteps(id).find(step => step.command === 'stop-tracing')!.artifact).toEqual(stopped.artifact)

    // Every text file: no value, the names instead
    const texts = ['index.html', 'steps.json', 'trace.har', 'console.json'].map(name => readFileSync(join(dir, name), 'utf8'))
    for (const text of texts) expect(text).not.toContain(VALUE)
    const consoleLog = JSON.parse(texts[3]!) as Array<{ message: string }>
    expect(consoleLog.map(entry => entry.message)).toContain('signing in with [STAGING_ADMIN_PASSWORD]')
    const har = JSON.parse(texts[2]!) as { log: { entries: Array<{ request: { method: string; url: string } }> } }
    expect(har.log.entries.some(entry => entry.request.method === 'POST' && entry.request.url === `${staging}/login`)).toBe(true)
    expect(har.log.entries.some(entry => entry.request.url === `${elsewhere}/login`)).toBe(true)
    const steps = JSON.parse(texts[1]!) as { steps: Array<{ label: string; status: string; summary?: string; screenshot?: string }> }
    // start-tracing, open, fill, fill, click, the failed click, open (a note, such as a restored sign-in, may come between)
    expect(steps.steps.filter(step => step.status !== 'note').map(step => step.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'error', 'ok'])
    expect(steps.steps.find(step => step.status === 'error')!.summary).toContain('[STAGING_ADMIN_PASSWORD]')
    const pictures = steps.steps.filter(step => step.screenshot).map(step => step.screenshot!)
    // Each step taken on a page has its picture, the failed one too (start-tracing came before the page)
    expect(steps.steps.filter(step => step.status !== 'note').map(step => !!step.screenshot)).toEqual([false, true, true, true, true, true, true])
    expect(readdirSync(join(dir, 'screenshots')).length).toBe(pictures.length)

    // The viewer replays them: each step with its picture loaded
    const { browser, page } = await playbackPage()
    try {
      await page.goto(pathToFileURL(viewer).href)
      // The pictures load lazily: each is loaded now and must decode
      const shown = await page.evaluate(async () => ({
        steps: document.querySelectorAll('li.step').length,
        pictures: (await Promise.all([...document.images].map(async (img: any) => {
          img.loading = 'eager'
          return img.decode().then(() => img.naturalWidth > 0, () => false)
        }))).filter(Boolean).length,
        text: document.body.innerText,
      }))
      expect(shown.steps).toBe(steps.steps.length)
      expect(shown.pictures).toBe(pictures.length)
      expect(shown.text).toContain('Browser trace')
      expect(shown.text).not.toContain(VALUE)
    } finally {
      await browser.close()
    }
    // Stopped twice: nothing more
    expect(await manager.browserRecordingAsync(sessionId, undefined, { op: 'stop-trace' })).toEqual({ text: 'Tracing is not on in session "main". Nothing was saved.' })
  }, 60_000)

  test('the recorder page has no network: a request from it is refused and reaches no server', async () => {
    const browser = await launch({ headless: true, chromiumSandbox: true })
    const recorder = await openRecorderPage(browser, { info: () => {}, warn: () => {}, error: () => {} })
    try {
      const hits = posted.length
      const outcome = await recorder.evaluateForTest(`fetch(${JSON.stringify(`${staging}/login`)}, { method: 'POST', body: 'email=x' }).then(r => 'reached ' + r.status, e => 'refused: ' + e.message)`)
      expect(String(outcome)).toStartWith('refused')
      expect(await recorder.evaluateForTest('navigator.onLine')).toBe(false)
      expect(posted.length).toBe(hits)
    } finally {
      await recorder.close()
      await browser.close()
    }
  }, 60_000)

  test('a workflow a member records with the live view (click, type, submit) is saved as a journey test that the journeys runner passes', async () => {
    const memberA = { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' as const }
    // A browser the member opened: their input reaches it without taking it over
    const id = manager.createInstance(undefined, undefined, memberA)
    await manager.navigate(id, `${staging}/tasks/new`)
    const recorder = new WorkflowRecorder()
    const started = recorder.start(id, await manager.workflowContents(id, memberA), 'test')
    expect(started.steps).toEqual([{ type: 'navigate', url: `${staging}/tasks/new`, at: 0 }])
    // The recorder's script is in its own world: the page's scripts do not see it
    await waitFor(async () => recorder.status().recording)
    expect(await manager.evaluate(id, 'typeof window.__nexgileWorkflowRecorder')).toBe('undefined')

    const centre = async (selector: string) => await manager.evaluate(id, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] })()`) as [number, number]
    const click = ([x, y]: [number, number]): BrowserPanelInput[] => [
      { kind: 'mouse', action: 'move', x, y },
      { kind: 'mouse', action: 'down', x, y },
      { kind: 'mouse', action: 'up', x, y },
    ]
    // A click on an empty spot of the page is no step: there is nothing the agent or the test could find again
    expect(await manager.panelInput(id, click(await manager.evaluate(id, '[innerWidth - 5, innerHeight - 5]') as [number, number]), memberA)).toEqual({ accepted: true, applied: 3 })
    expect(await manager.panelInput(id, click(await centre('#title')), memberA)).toEqual({ accepted: true, applied: 3 })
    expect(await manager.panelInput(id, { kind: 'text', text: 'Buy milk' }, memberA)).toEqual({ accepted: true, applied: 1 })
    expect(await manager.panelInput(id, click(await centre('#create')), memberA)).toEqual({ accepted: true, applied: 3 })
    await waitFor(async () => recorder.status().steps.some(step => step.type === 'navigate' && step.url === `${staging}/tasks`))
    const steps = recorder.stop()
    expect(steps.map(step => step.type === 'navigate' ? `navigate ${step.url.replace(staging, '')}` : step.type === 'fill' ? `fill ${step.target.name}=${step.value}` : step.type === 'click' ? `click ${step.target.role} ${step.target.name}` : step.type)).toEqual([
      // The click into the field is part of its typing (the desktop's merge)
      'navigate /tasks/new',
      'fill Title=Buy milk',
      'click button Create task',
      'navigate /tasks',
    ])
    // The recorder sees the navigation when it commits, before the list page has its body
    expect(await waitFor(async () => await manager.evaluate(id, `document.querySelector('li')?.textContent`))).toBe('Buy milk')
    // The recorder's messages are not the page's console for the agent
    expect(manager.getConsoleLogs(id).some(entry => entry.message.startsWith(WORKFLOW_SIGNAL_PREFIX))).toBe(false)

    // Saved as a journey test in a project folder with Playwright Test (this repository's, linked)
    const project = mkdtempSync(join(tmpdir(), 'browser-features-journey-'))
    try {
      const repo = join(import.meta.dir, '..', '..', '..', '..')
      mkdirSync(join(project, 'node_modules', '@playwright'), { recursive: true })
      symlinkSync(join(repo, 'node_modules', '@playwright', 'test'), join(project, 'node_modules', '@playwright', 'test'))
      for (const dep of ['playwright', 'playwright-core']) symlinkSync(join(repo, 'node_modules', dep), join(project, 'node_modules', dep))
      const saved = saveJourneyTest(project, { name: 'Create a task', steps })
      expect(saved.relative).toBe('e2e/create-a-task.spec.ts')
      const code = readFileSync(saved.path, 'utf8')
      expect(code).toContain(`await page.goto('/tasks/new')`)
      expect(code).toContain(`.fill('Buy milk')`)
      expect(code).toContain(`await expect(page).toHaveURL('/tasks')`)
      expect(code).not.toContain('127.0.0.1')

      // The journeys runner passes it on staging, and fails it where the page is missing
      const runsDir = mkdtempSync(join(tmpdir(), 'browser-features-runs-'))
      try {
        const passed = await runJourneys({ files: [saved.relative], base_url: staging }, { cwd: project, runsDir })
        if (!passed.ok) throw new Error(passed.error)
        const cell = passed.result.journeys[0]!.cells.local!
        expect(cell.status, cell.message).toBe('pass')
        const failed = await runJourneys({ files: [saved.relative], base_url: elsewhere }, { cwd: project, runsDir })
        if (!failed.ok) throw new Error(failed.error)
        expect(failed.result.journeys[0]!.cells.local!.status).toBe('fail')
      } finally {
        rmSync(runsDir, { recursive: true, force: true })
      }
    } finally {
      rmSync(project, { recursive: true, force: true })
      await manager.destroyInstance(id)
    }
  }, 180_000)
})
