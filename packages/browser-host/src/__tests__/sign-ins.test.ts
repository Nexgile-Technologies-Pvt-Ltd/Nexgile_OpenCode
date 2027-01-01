/**
 * RUN-18 step 4: saved sign-ins of the runner's browsers (`sign-ins.ts`), without Chromium: when a sign-in
 * is offered, what Save keeps (only the environment's cookies and site storage), that production is never
 * kept, that a new browser session gets it once and an expired one never (a fake clock, against the real
 * credential store in a process of its own), and Not now and Forget.
 */

import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserContext, Cookie } from 'playwright-core'
import { parseBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { BROWSER_SIGN_IN_TTL_MS, type BrowserSavedSignIn } from '@nexgile/shared/config/browser-credentials'
import type { TypedSecretsProject } from '@nexgile/server-core/browser/typed-secrets'
import { BrowserMetrics } from '../metrics'
import { SILENT_LOG } from '../log'
import {
  exportSignIn,
  FILE_NOT_APPROVED,
  NOT_ON_ENVIRONMENT,
  nothingToSave,
  productionNeverSaved,
  RESTORED_STORAGE_MARK,
  restoreStorageScript,
  SignIns,
  type SignInBrowser,
  type SignInStore,
} from '../sign-ins'

const STAGING = 'https://staging.example.com'
const PRODUCTION = 'https://app.example.com'
const DAY = 24 * 60 * 60 * 1000

const FILE = {
  environments: {
    staging: { kind: 'staging', url: STAGING, accounts: { admin: { email: 'admin@example.com', password: 'secret:staging-admin' } } },
    production: { kind: 'production', url: PRODUCTION, accounts: { admin: { email: 'admin@example.com', password: 'secret:prod-admin' } } },
  },
}

const cookie = (name: string, domain: string, value = `${name}-value`): Cookie => ({ name, value, domain, path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' })

/** A browser context with the parts the sign-ins use. */
function fakeContext(state: { cookies?: Cookie[]; origins?: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }> } = {}) {
  const added: Cookie[] = []
  const scripts: string[] = []
  const context = {
    addCookies: async (cookies: Cookie[]) => { added.push(...cookies) },
    addInitScript: async (script: { content: string }) => { scripts.push(script.content) },
    storageState: async () => ({ cookies: state.cookies ?? [], origins: state.origins ?? [] }),
  }
  return { context: context as unknown as BrowserContext, added, scripts }
}

/** The credential store's rules in memory: production refused, 30 days, expired ones gone when listed. */
function memoryStore() {
  const kept = new Map<string, BrowserSavedSignIn & { state: unknown }>()
  const key = (folder: string, environment: string, session: string) => `${folder}|${environment}|${session}`
  const calls: string[] = []
  const store: SignInStore = {
    list: async (folder, now) => {
      calls.push(`list@${now}`)
      return [...kept.values()].filter(s => s.folder === folder && s.expiresAt > now).map(({ state: _state, ...summary }) => summary)
    },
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
    forget: async (folder, environment, session) => {
      calls.push(`forget ${environment}/${session}`)
      kept.delete(key(folder, environment, session))
    },
  }
  return { store, kept, calls }
}

function setup(options: { approved?: boolean; store?: SignInStore } = {}) {
  let clock = Date.UTC(2026, 10, 30, 12)
  let approved = options.approved ?? true
  let tryOut = false
  let passwordField: boolean | null = false
  let refusal: string | undefined
  const contexts = new Map<string, BrowserContext>()
  const steps: string[] = []
  const changed: string[] = []
  const metrics = new BrowserMetrics()
  const memory = memoryStore()
  const project = (): TypedSecretsProject => ({ folder: '/work/app', parsed: parseBrowserProjectFile(JSON.stringify(FILE)), approved, ...(tryOut ? { tryOut } : {}) })
  const signIns = new SignIns({
    now: () => clock,
    log: SILENT_LOG,
    metrics,
    store: options.store ?? memory.store,
    checkDelayMs: 0,
    project,
    changed: browser => changed.push(browser.id),
    noteStep: (_browser, text) => steps.push(text),
    showsPasswordField: async () => passwordField,
    context: browser => contexts.get(browser.id) ?? null,
    refusal: () => refusal,
  })
  const browser = (id: string, url: string, browserSession = 'main'): SignInBrowser => ({ id, browserSession, url })
  return {
    signIns,
    memory,
    metrics,
    steps,
    changed,
    contexts,
    browser,
    tick: (ms: number) => { clock += ms },
    now: () => clock,
    setApproved: (value: boolean) => { approved = value },
    setRefusal: (value: string | undefined) => { refusal = value },
    setTryOut: (value: boolean) => { tryOut = value },
    setPasswordField: (value: boolean | null) => { passwordField = value },
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20))

/** Signs in on staging in browser `id`: a password typed by name, then a page without a password field. */
async function signInOnStaging(t: ReturnType<typeof setup>, id: string, state = { cookies: [cookie('sid', 'staging.example.com'), cookie('track', 'tracker.example.net')] }) {
  const { context } = fakeContext(state)
  t.contexts.set(id, context)
  const login = t.browser(id, `${STAGING}/login`)
  t.signIns.pageCommitted(login)
  t.signIns.noteTypedPassword(login)
  const home = t.browser(id, `${STAGING}/home`)
  t.signIns.pageCommitted(home)
  await settle()
  return home
}

describe('offering and saving a sign-in', () => {
  it('a password typed by name, then a page of the environment without a password field: Save keeps only the environment\'s part', async () => {
    const t = setup()
    const state = {
      cookies: [cookie('sid', 'staging.example.com'), cookie('pref', '.example.com'), cookie('track', 'tracker.example.net')],
      origins: [
        { origin: STAGING, localStorage: [{ name: 'token', value: 'stg-token' }] },
        { origin: 'https://tracker.example.net', localStorage: [{ name: 'id', value: 'x' }] },
      ],
    }
    const home = await signInOnStaging(t, 'b1', state)
    expect(t.signIns.info(home)).toEqual({ environment: 'staging', kind: 'staging', session: 'main', offer: true })
    expect(await t.signIns.action(home, 'save')).toEqual({ ok: true })
    const saved = [...t.memory.kept.values()][0]!
    expect(saved.environment).toBe('staging')
    expect(saved.cookies).toBe(2)
    expect(saved.sites).toEqual(['staging.example.com', 'example.com'])
    expect(saved.state).toEqual({
      format: 'playwright',
      cookies: [cookie('sid', 'staging.example.com'), cookie('pref', '.example.com')],
      origins: [{ origin: STAGING, localStorage: [{ name: 'token', value: 'stg-token' }] }],
    })
    expect(t.signIns.info(home)).toEqual({ environment: 'staging', kind: 'staging', session: 'main', offer: false, saved: { savedAt: t.now(), expiresAt: t.now() + BROWSER_SIGN_IN_TTL_MS } })
    expect(t.steps).toEqual(['Saved the sign-in for staging'])
  })

  it('a page that still shows a password field, or one the check cannot read, offers nothing', async () => {
    for (const shows of [true, null]) {
      const t = setup()
      t.setPasswordField(shows)
      const home = await signInOnStaging(t, 'b1')
      expect(t.signIns.info(home)).toBeUndefined()
    }
  })

  it('production: no bar, never offered, and Save answers the desktop\'s message', async () => {
    const t = setup()
    const { context } = fakeContext({ cookies: [cookie('sid', 'app.example.com')] })
    t.contexts.set('b1', context)
    const login = t.browser('b1', `${PRODUCTION}/login`)
    t.signIns.pageCommitted(login)
    t.signIns.noteTypedPassword(login)
    const home = t.browser('b1', `${PRODUCTION}/home`)
    t.signIns.pageCommitted(home)
    t.signIns.handedBack(home)
    await settle()
    expect(t.signIns.info(home)).toBeUndefined()
    expect(await t.signIns.action(home, 'save')).toEqual({ ok: false, error: productionNeverSaved('production') })
    expect(productionNeverSaved('production')).toBe('A production environment\'s sign-in is never saved: signing in to production stays your decision each time.')
    expect(t.memory.kept.size).toBe(0)
  })

  it('a page on no environment, a file no longer approved, and nothing to save are each said', async () => {
    const t = setup()
    const other = t.browser('b1', 'https://elsewhere.example.org/')
    t.signIns.pageCommitted(other)
    expect(await t.signIns.action(other, 'save')).toEqual({ ok: false, error: NOT_ON_ENVIRONMENT })
    const home = await signInOnStaging(t, 'b2', { cookies: [] })
    expect(await t.signIns.action(home, 'save')).toEqual({ ok: false, error: nothingToSave('staging') })
    t.setApproved(false)
    expect(await t.signIns.action(home, 'save')).toEqual({ ok: false, error: FILE_NOT_APPROVED })
    expect(t.memory.kept.size).toBe(0)
  })

  it('an unapproved file offers nothing', async () => {
    const t = setup({ approved: false })
    const home = await signInOnStaging(t, 'b1')
    expect(t.signIns.info(home)).toBeUndefined()
  })

  it('Not now hides the offer for this browser; Forget removes the saved one', async () => {
    const t = setup()
    const home = await signInOnStaging(t, 'b1')
    expect(await t.signIns.action(home, 'dismiss')).toEqual({ ok: true })
    expect(t.signIns.info(home)).toBeUndefined()
    // Signing in again in the same browser does not offer it again
    t.signIns.noteTypedPassword(home)
    t.signIns.pageCommitted(t.browser('b1', `${STAGING}/other`))
    await settle()
    expect(t.signIns.info(home)).toBeUndefined()

    const t2 = setup()
    const home2 = await signInOnStaging(t2, 'b1')
    await t2.signIns.action(home2, 'save')
    expect(t2.memory.kept.size).toBe(1)
    expect(await t2.signIns.action(home2, 'forget')).toEqual({ ok: true })
    expect(t2.memory.kept.size).toBe(0)
    expect(t2.memory.calls).toContain('forget staging/main')
    expect(t2.signIns.info(home2)).toBeUndefined()
    expect(t2.steps.at(-1)).toBe('Forgot the sign-in saved for staging')
  })

  it('forgotten in Settings > Browser: the open browsers of that folder stop naming the sign-in as saved', async () => {
    const t = setup()
    const main = await signInOnStaging(t, 'b1')
    await t.signIns.action(main, 'save')
    t.changed.length = 0

    t.signIns.forgotten(main, { folder: '/work/app', environment: 'staging', session: 'other' })
    t.signIns.forgotten(main, { folder: '/work/app', environment: 'day', session: 'main' })
    t.signIns.forgotten(main, { folder: '/work/another' })
    expect(t.signIns.info(main)?.saved).toBeDefined()
    expect(t.changed).toEqual([])

    t.signIns.forgotten(main, { folder: '/work/app', environment: 'staging', session: 'main' })
    expect(t.signIns.info(main)).toBeUndefined()
    expect(t.changed).toEqual(['b1'])

    // "Forget all" names the folder alone, and finds nothing left to say about a browser that kept none
    await t.signIns.action(main, 'save')
    t.changed.length = 0
    t.signIns.forgotten(main, { folder: '/work/app' })
    t.signIns.forgotten(main, { folder: '/work/app' })
    expect(t.signIns.info(main)).toBeUndefined()
    expect(t.changed).toEqual(['b1'])
  })

  it('a member who hands the browser back signed in is offered to keep it', async () => {
    const t = setup()
    const { context } = fakeContext({ cookies: [cookie('sid', 'staging.example.com')] })
    t.contexts.set('b1', context)
    const home = t.browser('b1', `${STAGING}/home`)
    t.signIns.pageCommitted(home)
    t.signIns.handedBack(home)
    await settle()
    expect(t.signIns.info(home)?.offer).toBe(true)
  })
})

describe('a new browser session opens with the saved sign-in', () => {
  async function saveOne(t: ReturnType<typeof setup>) {
    const home = await signInOnStaging(t, 'b1', {
      cookies: [cookie('sid', 'staging.example.com')],
      origins: [{ origin: STAGING, localStorage: [{ name: 'token', value: 'stg-token' }] }],
    } as never)
    await t.signIns.action(home, 'save')
  }

  it('once, before its first page of the environment: the cookies, the site storage, a note and a step', async () => {
    const t = setup()
    await saveOne(t)
    t.tick(5 * DAY)
    const fresh = fakeContext()
    t.contexts.set('b2', fresh.context)
    const b2 = t.browser('b2', 'about:blank')
    const notes = await t.signIns.prepareNavigation(b2, `${STAGING}/home`)
    expect(fresh.added).toEqual([cookie('sid', 'staging.example.com')])
    expect(fresh.scripts).toEqual([restoreStorageScript([{ origin: STAGING, localStorage: [{ name: 'token', value: 'stg-token' }] }])])
    expect(notes.some(n => n.startsWith('Test accounts of this project'))).toBe(true)
    expect(notes.some(n => n.includes('opened with the sign-in saved for the staging environment on 2026-11-30'))).toBe(true)
    expect(t.steps.at(-1)).toBe('Opened with the sign-in saved for staging on 2026-11-30')
    t.signIns.pageCommitted(t.browser('b2', `${STAGING}/home`))
    expect(t.signIns.info(t.browser('b2', `${STAGING}/home`))).toMatchObject({ environment: 'staging', offer: false, restored: { savedAt: Date.UTC(2026, 10, 30, 12) } })
    expect(t.metrics.snapshot().signInRestores).toEqual({ restored: 1 })
    // The second navigation adds nothing again
    expect(await t.signIns.prepareNavigation(b2, `${STAGING}/other`)).toEqual([])
    expect(fresh.added).toHaveLength(1)
  })

  it('whoever the browser works for has no right to saved sign-ins: said, nothing handed over, and asked again at the next page (CTL-3)', async () => {
    const t = setup()
    await saveOne(t)
    const fresh = fakeContext()
    t.contexts.set('b2', fresh.context)
    const b2 = t.browser('b2', 'about:blank')
    t.setRefusal('You may not use them.')
    const notes = await t.signIns.prepareNavigation(b2, `${STAGING}/home`)
    expect(notes.at(-1)).toBe('There is a sign-in saved for the staging environment, and this browser opened without it. You may not use them.')
    expect([fresh.added, fresh.scripts]).toEqual([[], []])
    expect(t.steps.at(-1)).toBe('Saved the sign-in for staging')
    // somebody with the right writes next
    t.setRefusal(undefined)
    await t.signIns.prepareNavigation(b2, `${STAGING}/home`)
    expect(fresh.added).toEqual([cookie('sid', 'staging.example.com')])
  })

  it('a sign-in saved for another browser session, production and an unapproved file are never handed over', async () => {
    const t = setup()
    await saveOne(t)
    const named = fakeContext()
    t.contexts.set('b2', named.context)
    await t.signIns.prepareNavigation(t.browser('b2', 'about:blank', 'checkout'), `${STAGING}/home`)
    expect(named.added).toEqual([])
    const prod = fakeContext()
    t.contexts.set('b3', prod.context)
    await t.signIns.prepareNavigation(t.browser('b3', 'about:blank'), `${PRODUCTION}/home`)
    expect(prod.added).toEqual([])
    t.setApproved(false)
    const unapproved = fakeContext()
    t.contexts.set('b4', unapproved.context)
    const notes = await t.signIns.prepareNavigation(t.browser('b4', 'about:blank'), `${STAGING}/home`)
    expect(unapproved.added).toEqual([])
    expect(notes).toEqual(['This project\'s .nexgile/browser.json has test accounts, but the user has not approved the file (or it changed since), so their names fill nothing. They approve it in Settings > Browser.\nIn the cloud, a test account whose value is a `secret:<key>` can also be typed as that `secret:<key>`.'])
  })

  it('whoever tries a change out starts signed out, hears of the accounts in its own words and is offered nothing (CWK-4)', async () => {
    const t = setup()
    await saveOne(t)
    t.setTryOut(true)
    const fresh = fakeContext()
    t.contexts.set('b2', fresh.context)
    const tried = t.browser('b2', 'about:blank')
    const notes = await t.signIns.prepareNavigation(tried, `${STAGING}/home`)
    expect(fresh.added).toEqual([])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toStartWith('Test accounts of the application.')
    expect(notes[0]).not.toMatch(/secret:|the user/)
    t.changed.length = 0
    t.signIns.noteTypedPassword(tried)
    t.signIns.pageCommitted({ ...tried, url: `${STAGING}/home` })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(t.signIns.info({ ...tried, url: `${STAGING}/home` })?.offer ?? false).toBe(false)
    expect(t.changed).toEqual([])
  })

  it('older than 30 days (the fake clock): not handed over', async () => {
    const t = setup()
    await saveOne(t)
    t.tick(BROWSER_SIGN_IN_TTL_MS + 1)
    const fresh = fakeContext()
    t.contexts.set('b2', fresh.context)
    await t.signIns.prepareNavigation(t.browser('b2', 'about:blank'), `${STAGING}/home`)
    expect(fresh.added).toEqual([])
    expect(t.memory.calls.at(-1)).toBe(`list@${t.now()}`)
  })

  it('a store that fails is counted and said in the log, and the navigation goes on', async () => {
    const failing: SignInStore = { ...memoryStore().store, list: async () => { throw new Error('store down') } }
    const t = setup({ store: failing })
    const fresh = fakeContext()
    t.contexts.set('b2', fresh.context)
    const notes = await t.signIns.prepareNavigation(t.browser('b2', 'about:blank'), `${STAGING}/home`)
    expect(notes).toHaveLength(1)
    expect(t.metrics.snapshot().signInRestores).toEqual({ failed: 1 })
  })

  it('the site storage is written once per tab, only on its own origin, before the page\'s scripts', () => {
    const script = restoreStorageScript([{ origin: STAGING, localStorage: [{ name: 'token', value: 'a"b\'c</script>' }] }])
    const run = (origin: string, session: Map<string, string>, local: Map<string, string>) => {
      const storage = (map: Map<string, string>) => ({ getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v) } })
      new Function('location', 'sessionStorage', 'localStorage', script)({ origin }, storage(session), storage(local))
    }
    const session = new Map<string, string>()
    const local = new Map<string, string>()
    run(STAGING, session, local)
    expect(local.get('token')).toBe('a"b\'c</script>')
    expect(session.get(RESTORED_STORAGE_MARK)).toBe('1')
    // The site signs out (clears it): the next page of the tab keeps that
    local.clear()
    run(STAGING, session, local)
    expect(local.size).toBe(0)
    const elsewhere = new Map<string, string>()
    run('https://tracker.example.net', new Map(), elsewhere)
    expect(elsewhere.size).toBe(0)
  })

  it('exportSignIn keeps the environment\'s cookies and the storage of its own origins only', async () => {
    const { context } = fakeContext({
      cookies: [cookie('a', 'staging.example.com'), cookie('b', 'cdn.other.net'), cookie('c', '.example.com')],
      origins: [{ origin: STAGING, localStorage: [] }, { origin: 'https://cdn.other.net', localStorage: [{ name: 'x', value: 'y' }] }],
    })
    const parsed = parseBrowserProjectFile(JSON.stringify(FILE))
    const state = await exportSignIn(context, parsed.environments.find(e => e.name === 'staging')!, parsed)
    expect(state).toEqual({ format: 'playwright', cookies: [cookie('a', 'staging.example.com'), cookie('c', '.example.com')], origins: [] })
  })
})

const configDirs: string[] = []
afterAll(() => {
  for (const dir of configDirs) rmSync(dir, { recursive: true, force: true })
})

describe('with the credential store (a process of its own, since storage reads its folder at import)', () => {
  it('saved at day 0: handed to a new browser on day 29, not on day 30 and a millisecond', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'browser-host-signins-'))
    configDirs.push(configDir)
    mkdirSync(join(configDir, 'work'), { recursive: true })
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, 'fixtures', 'sign-in-ttl.ts'), join(configDir, 'work')], {
      cwd: join(import.meta.dir, '..', '..'),
      env: { ...process.env, NEXGILE_CONFIG_DIR: configDir, HOME: configDir, USERPROFILE: configDir },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = result.stdout.toString()
    if (result.exitCode !== 0) throw new Error(`${out}\n${result.stderr.toString()}`)
    expect(out).toContain('save {"ok":true}')
    expect(out).toContain('day29 1')
    expect(out).toContain('day30 0')
    // Kept only in the encrypted store: the cookie's value is not in its bytes
    const store = readFileSync(join(configDir, 'credentials.enc'))
    expect(store.length).toBeGreaterThan(0)
    expect(store.includes('stg-session')).toBe(false)
  })
})
