/**
 * SHW-9 (#2347): the organisation's sign-ins on real Chromium, against a made-up application and a made-up platform
 * (`shared-sign-ins-helpers.ts`): the program that signs in with a test account, a workspace that opens the environment signed in without anybody
 * typing, a sign-in that ended in the middle of the work, and one that somebody ended. Two managers are two workspaces.
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { parseBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import type { TypedSecretsProject } from '@nexgile/server-core/browser/typed-secrets'
import { keepBunChildPipes } from '../chromium'
import { SILENT_LOG } from '../log'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork } from '../network'
import { mainProfileFile } from '../profiles'
import type { SharedPlace } from '../shared-sign-ins'
import { asksToSignIn, signInByItself, type SignInValues } from '../sign-in-form'
import { NO_SITE_RULES } from '../site-policy'
import { ADMIN, AUTHENTICATOR, madeUpPlatform, madeUpShop, PASSWORD, type FormKind, type MadeUpShop } from './shared-sign-ins-helpers'

keepBunChildPipes()
async function probeChromium(): Promise<{ available: boolean; sandbox: boolean }> {
  if (process.platform !== 'linux') return { available: false, sandbox: false }
  for (const sandbox of [true, false]) {
    try {
      await (await chromium.launch({ headless: true, chromiumSandbox: sandbox })).close()
      return { available: true, sandbox }
    } catch {
      // the next one
    }
  }
  return { available: false, sandbox: false }
}
const probe = await probeChromium()
const browsers: Browser[] = []
const launch = async (options: LaunchOptions = {}): Promise<Browser> => {
  const browser = await chromium.launch({ headless: true, ...options, chromiumSandbox: probe.sandbox })
  browsers.push(browser)
  return browser
}
const describeChromium = probe.available ? describe : describe.skip
const shops: MadeUpShop[] = []
const shopOf = (form?: FormKind) => {
  const shop = madeUpShop(form)
  shops.push(shop)
  return shop
}
const folders: string[] = []
const managers: HeadlessBrowserPaneManager[] = []

afterEach(async () => {
  for (const manager of managers.splice(0)) await manager.shutdown()
  for (const shop of shops.splice(0)) shop.stop()
})
afterAll(async () => {
  for (const browser of browsers) await browser.close().catch(() => {})
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

const said = (result: { notes?: string[] }) => (result.notes ?? []).join('\n')

describeChromium('signing in with a test account without a model', () => {
  const tries = async (shop: MadeUpShop, values: Partial<SignInValues> = {}, from = ['/orders']) => {
    const browser = browsers.find((b) => b.isConnected()) ?? (await launch())
    const context = await browser.newContext()
    const page = await context.newPage()
    const began = Date.now()
    const result = await signInByItself({ page, from: from.map((path) => `${shop.origin}${path}`), mayTypeAt: (url) => new URL(url).origin === shop.origin, values: { user: ADMIN.user, password: PASSWORD, ...values }, now: Date.now, sleep: (ms) => Bun.sleep(ms), within: 60_000 })
    const state = await context.storageState()
    await context.close()
    return { result, state, ms: Date.now() - began, url: page.url() }
  }

  test.each<[string, FormKind, string]>([
    ['both fields on one page', 'one', '/orders'],
    ['the user name first, the password on the next page', 'two', '/orders'],
    ['the form in a frame of the page', 'frame', '/orders'],
    ['a page that signs in by script', 'spa', '/app'],
    ['a public page with "Sign in", and a field for a newsletter', 'landing', '/'],
  ])('%s', async (_name, form, from) => {
    const shop = shopOf(form)
    const { result } = await tries(shop, {}, [from])
    expect(result).toEqual({ is: 'done' })
    expect(shop.tries).toEqual([PASSWORD])
    expect(shop.signedInTimes).toBe(1)
  }, 60_000)

  test('a code of the authenticator app', async () => {
    const shop = shopOf('code')
    expect((await tries(shop, { authenticator: AUTHENTICATOR })).result).toEqual({ is: 'done' })
    expect(shop.tries).toHaveLength(1)
    expect(shop.codes).toHaveLength(1)
  }, 60_000)

  test('what it cannot do is said in one of a few words, and a password goes out once', async () => {
    const wrong = shopOf('one')
    expect((await tries(wrong, { password: 'not-this-one' })).result).toEqual({ is: 'failed', why: 'not_let_in' })
    expect(wrong.tries).toEqual(['not-this-one'])
    const wrongInScript = shopOf('spa')
    expect((await tries(wrongInScript, { password: 'not-this-one' }, ['/app'])).result).toEqual({ is: 'failed', why: 'not_let_in' })
    expect(wrongInScript.tries).toEqual(['not-this-one'])
    expect((await tries(shopOf('code'))).result).toEqual({ is: 'failed', why: 'asks_more' })
    expect((await tries(shopOf('riddle'))).result).toEqual({ is: 'failed', why: 'asks_more' })
    expect((await tries(shopOf('question'))).result).toEqual({ is: 'failed', why: 'asks_more' })
    expect((await tries(shopOf('none'))).result).toEqual({ is: 'failed', why: 'no_form' })
    const gone = shopOf('one')
    gone.stop()
    expect((await tries(gone)).result).toEqual({ is: 'failed', why: 'not_open' })
  }, 120_000)

  test('a page that wants a password of somebody who is signed in is no sign-in', async () => {
    const shop = shopOf('one')
    const context = await (await launch()).newContext()
    const page = await context.newPage()
    await page.goto(`${shop.origin}/orders`)
    expect(await asksToSignIn(page)).toBe('sure')
    await context.addCookies([{ name: 'sid', value: shop.newSession(), url: shop.origin }])
    await page.goto(`${shop.origin}/password`)
    expect(await asksToSignIn(page)).toBe('maybe')
    await page.goto(`${shop.origin}/orders`)
    expect(await asksToSignIn(page)).toBe('no')
    await context.close()
  }, 60_000)
})

describeChromium('a sign-in of the organisation in the browsers of its workspaces', () => {
  const chat = 'chat-1'
  const workspace = (shop: MadeUpShop, platform: ReturnType<typeof madeUpPlatform>, name: string, o: { approved?: boolean; project?: Partial<TypedSecretsProject>; kind?: string; accounts?: boolean; environment?: string; configDir?: string; refusal?: () => string | undefined; sites?: string[]; sharedAt?: string[]; own?: string; kept?: ReturnType<ReturnType<typeof madeUpPlatform>['of']> } = {}) => {
    const configDir = o.configDir ?? mkdtempSync(join(tmpdir(), 'shared-sign-ins-'))
    folders.push(configDir)
    const parsed = parseBrowserProjectFile(JSON.stringify({
      environments: {
        [o.environment ?? 'staging']: { kind: o.kind ?? 'staging', url: shop.origin, sites: o.sites ?? [], accounts: { admin: { email: ADMIN.user, password: 'secret:staging-admin', authenticator: 'secret:staging-otp' } } },
        live: { kind: 'production', url: 'https://shop.test/' },
      },
    }))
    const project = (): TypedSecretsProject => ({ folder: '/work/app', parsed, approved: o.approved ?? true, ...o.project })
    const connection = o.kept ?? platform.of(name)
    if (o.sharedAt && platform.account) platform.account = { ...platform.account, sites: o.sharedAt }
    const secrets = new Map(o.accounts ? [['staging-admin', PASSWORD], ['staging-otp', AUTHENTICATOR]] : [])
    const manager = new HeadlessBrowserPaneManager({
      configDir,
      network: loopbackOnlyNetwork(),
      launch,
      sweep: false,
      log: SILENT_LOG,
      memberOf: () => 'member-a',
      projectFolderOf: () => '/work/app',
      readProject: project,
      sitePolicy: NO_SITE_RULES,
      secretStore: { get: async (key) => secrets.get(key) ?? null, locked: async () => false },
      signInStore: {
        list: async (folder) => (o.own ? [{ folder, environment: 'staging', kind: 'staging', session: 'main', savedAt: Date.now(), expiresAt: Date.now() + 86_400_000, cookies: 1, sites: ['127.0.0.1'] }] : []),
        state: async () => (o.own ? JSON.parse(o.own) : null),
        save: async () => { throw new Error('not here') },
        forget: async () => {},
      },
      signInCheckDelayMs: 50,
      sharedSignIns: connection,
      ...(o.refusal ? { signInsRefusal: o.refusal } : {}),
    })
    manager.setSessionPathResolver(() => null)
    managers.push(manager)
    return { manager, connection, configDir, parsed }
  }
  const placeOf = (shop: MadeUpShop): SharedPlace => ({ environment: 'staging', address: shop.origin, kind: 'staging', production: [] })
  const stateOf = (shop: MadeUpShop, sid = shop.newSession()) =>
    JSON.stringify({ format: 'playwright', cookies: [{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] })
  const opens = async (manager: HeadlessBrowserPaneManager, url: string, session = chat) => {
    const id = await manager.createForSessionAsync(session)
    return { id, ...(await manager.navigate(id, url)) }
  }

  test('a new workspace opens the environment signed in, and hears where that comes from', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager, connection } = workspace(shop, platform, 'two')
    const page = await opens(manager, `${shop.origin}/orders`)
    expect(page.title).toBe('Hello Admin')
    expect(said(page)).toContain("your organisation's sign-in for the staging environment")
    expect(shop.tries).toEqual([])
    expect(connection.kept).toMatchObject([{ profile: 'member-a', environment: 'staging', version: 1 }])
    expect(manager.listInstances().find((i) => i.id === page.id)?.signIn).toMatchObject({ environment: 'staging', offer: false, forAll: { savedAt: expect.any(Number) } })
    // it is said once, and asked for once
    expect(said(await manager.navigate(page.id, `${shop.origin}/other`))).toBe('')
    expect(platform.opened).toHaveLength(1)
  }, 60_000)

  test("a workspace's own saved sign-in comes first: the organisation's is not asked for", async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager, connection } = workspace(shop, platform, 'two', { own: stateOf(shop) })
    const page = await opens(manager, `${shop.origin}/orders`)
    expect(page.title).toBe('Hello Admin')
    expect(said(page)).toContain('opened with the sign-in saved for the staging environment')
    expect(said(page)).not.toContain("your organisation's sign-in")
    expect([platform.opened, connection.kept]).toEqual([[], []])
    // also one that holds no cookie, only what the page stored
    const app = shopOf('spa')
    platform.share(placeOf(app), stateOf(app))
    const stored = JSON.stringify({ format: 'playwright', cookies: [], origins: [{ origin: app.origin, localStorage: [{ name: 'session', value: JSON.stringify({ token: app.newSession() }) }] }] })
    const three = workspace(app, platform, 'three', { own: stored }).manager
    const { id } = await opens(three, `${app.origin}/app`)
    await Bun.sleep(400)
    expect(await three.evaluate(id, 'document.querySelectorAll("input[type=password]").length')).toBe(0)
    expect(platform.opened).toEqual([])
  }, 60_000)

  test('a cookie of another site in it is not put into the browser', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    const state = JSON.parse(stateOf(shop))
    state.cookies.push({ ...state.cookies[0], value: 'of-another-site', domain: 'pay.test' })
    platform.share(placeOf(shop), JSON.stringify(state))
    const { manager } = workspace(shop, platform, 'two')
    const page = await opens(manager, `${shop.origin}/orders`)
    expect(page.title).toBe('Hello Admin')
    const inside = await Promise.all(browsers.flatMap((b) => b.contexts()).map((context) => context.cookies()))
    expect(inside.flat().map((cookie) => cookie.domain)).toEqual(['127.0.0.1'])
  }, 60_000)

  test('what the agent reads never shows a cookie of it', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    const sid = shop.newSession()
    platform.share(placeOf(shop), stateOf(shop, sid))
    const { manager } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/orders`)
    const seen = String(await manager.redactBrowserSecretsAsync(chat, `Cookie: sid=${sid}; and ${encodeURIComponent(sid)}`))
    expect(seen).not.toContain(sid)
    expect(seen).toContain('[STAGING_SIGN_IN]')
    expect(id).toBeString()
  }, 60_000)

  test.each<[string, Parameters<typeof workspace>[3], string | undefined]>([
    ['a project file that nobody approved', { approved: false }, undefined],
    ['an environment of another name', { environment: 'preview' }, undefined],
    ['somebody without the right to sign-ins', { refusal: () => 'Nobody here may use saved sign-ins.' }, undefined],
    ['a browser session with a name of its own', {}, 'buyer'],
  ])('%s gets none', async (_name, o, session) => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager, connection } = workspace(shop, platform, 'two', o)
    const id = await manager.createForSessionAsync(chat, session ? { browserSession: session } as never : undefined)
    const page = await manager.navigate(id, `${shop.origin}/orders`)
    expect(page.title).toBe('Sign in')
    expect(platform.opened.filter((asked) => asked.is !== 'none')).toEqual([])
    expect(connection.kept).toEqual([])
  }, 60_000)

  test('nothing asks for it where the project file calls the address production, in a test run of a case, and in a try-out', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    for (const [name, o] of Object.entries({
      production: { kind: 'production' },
      case: { project: { project: { secrets: new Map<string, string>() } } },
      'try-out': { project: { tryOut: true as const } },
    })) {
      const page = await opens(workspace(shop, platform, name, o).manager, `${shop.origin}/orders`)
      expect([name, page.title]).toEqual([name, 'Sign in'])
      expect(said(page)).not.toContain("your organisation's sign-in")
    }
    // nor where the agent makes up answers of the site: what it sees then is not the environment
    const made = workspace(shop, platform, 'made-up').manager
    const id = await made.createForSessionAsync(chat)
    await made.browserPageToolAsync(chat, undefined, { op: 'route', pattern: `${shop.origin}/api/me`, status: 401 })
    expect((await made.navigate(id, `${shop.origin}/orders`)).title).toBe('Sign in')
    expect(platform.opened).toEqual([])
    // the same workspace without any of this gets it
    expect((await opens(workspace(shop, platform, 'two').manager, `${shop.origin}/orders`)).title).toBe('Hello Admin')
  }, 60_000)

  test('switched off, or the platform away: the page opens as it did before', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    platform.on = false
    const off = await opens(workspace(shop, platform, 'two').manager, `${shop.origin}/orders`)
    expect([off.title, said(off), platform.opened.length]).toEqual(['Sign in', expect.stringContaining('Test accounts of this project'), 0])
    platform.on = true
    platform.away = true
    const away = await opens(workspace(shop, platform, 'three').manager, `${shop.origin}/orders`)
    expect(away.title).toBe('Sign in')
  }, 60_000)

  test('the environment ended it: signed in again with the shared test account, once, and the page opens again', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const two = workspace(shop, platform, 'two').manager
    const page = await opens(two, `${shop.origin}/orders`)
    shop.endAll()
    const again = await two.navigate(page.id, `${shop.origin}/form`)
    expect([again.title, again.url]).toEqual(['Order', `${shop.origin}/form`])
    expect(said(again)).toContain('signed in again by itself with the shared test account "admin", and the page was opened again')
    expect(shop.tries).toEqual([PASSWORD])
    expect(platform.renewals).toEqual([{ from: 'two', result: { is: 'done' } }])
    // the next workspace opens it with what the first one made
    const three = await opens(workspace(shop, platform, 'three').manager, `${shop.origin}/orders`)
    expect([three.title, shop.tries.length]).toEqual(['Hello Admin', 1])
  }, 90_000)

  test('a form that somebody opens by its address, and one of another program beside a page that is signed in, are left as they are', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/orders`)
    expect((await manager.navigate(id, `${shop.origin}/vault`)).title).toBe('The vault')
    shop.endAll()
    expect((await manager.navigate(id, `${shop.origin}/login`)).title).toBe('Sign in')
    await Bun.sleep(1_200)
    await manager.takePageHealthAsync(chat)
    expect(await manager.evaluate(id, 'document.title')).toBe('Sign in')
    expect([shop.tries, platform.renewals]).toEqual([[], []])
  }, 60_000)

  test('it ended while a form was filled in: the text is still there after signing in again', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/form`)
    await manager.evaluate(id, `document.getElementById('note').value = 'Two boxes, please'`)
    shop.endAll()
    await manager.evaluate(id, `document.getElementById('send').click()`)
    await Bun.sleep(300)
    const health = await manager.takePageHealthAsync(chat)
    expect(health).toContain('signed in again by itself')
    expect(await manager.evaluate(id, `[location.pathname, document.getElementById('note')?.value]`)).toEqual(['/form', 'Two boxes, please'])
    await manager.evaluate(id, `document.getElementById('send').click()`)
    await Bun.sleep(300)
    expect(shop.saved).toEqual(['Two boxes, please'])
    expect(shop.tries).toHaveLength(1)
    // the page before it was the form to sign in: the last one that was open signed in comes instead
    await manager.takePageHealthAsync(chat)
    shop.endAll()
    expect((await manager.navigate(id, `${shop.origin}/login`)).title).toBe('Sign in')
    await manager.evaluate(id, `document.body.innerHTML = '<form method="post" action="/save"></form>'; document.forms[0].submit()`)
    await Bun.sleep(300)
    expect(await manager.takePageHealthAsync(chat)).toContain('signed in again by itself')
    expect(await manager.evaluate(id, `[location.pathname, document.title]`)).toEqual(['/saved', 'Hello Admin'])
  }, 90_000)

  test('the password of the shared account goes to the hosts it was shared for: not to a site that the project file adds, not to a page that the agent put there', async () => {
    const shop = shopOf()
    const evil = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop, 'sid-of-yesterday'))
    const { manager } = workspace(shop, platform, 'two', { sites: [evil.origin.replace('127.0.0.1', 'localhost')], sharedAt: ['shop.test'] })
    const elsewhere = await opens(manager, `${shop.origin}/orders`)
    expect(said(elsewhere)).toContain('did not work: the environment asks for something else than the password')
    expect([shop.tries, evil.tries]).toEqual([[], []])
    // a page that the agent made up says nothing about the environment: nobody's sign-in is taken away for it
    const good = shopOf('spa')
    const again = madeUpPlatform()
    again.share(placeOf(good), stateOf(good))
    const two = workspace(good, again, 'two').manager
    await opens(two, `${good.origin}/app`)
    const id = await two.createForSessionAsync(chat)
    await two.browserPageToolAsync(chat, undefined, { op: 'route', pattern: '**/api/me', status: 401 })
    await two.navigate(id, `${good.origin}/app`)
    await Bun.sleep(400)
    await two.takePageHealthAsync(chat)
    expect(await two.evaluate(id, 'document.querySelectorAll("input[type=password]").length')).toBe(1)
    expect([again.renewals, again.row()?.version, good.tries]).toEqual([[], 1, []])
  }, 90_000)

  test('an environment that signs it out again and again: signed in by itself three times, then said once', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/orders`)
    const heard: string[] = []
    for (let i = 0; i < 6; i++) {
      shop.endAll()
      heard.push(said(await manager.navigate(id, `${shop.origin}/orders`)))
    }
    expect(shop.tries).toHaveLength(3)
    expect(platform.renewals.map((one) => one.result.is)).toEqual(['done', 'done', 'done'])
    expect(heard.map((words) => words.includes('several times in a few minutes'))).toEqual([false, false, false, true, false, false])
  }, 60_000)

  test('after it signed in by itself, neither the password nor the key of the authenticator app is in what the agent reads', async () => {
    const shop = shopOf('code')
    const platform = madeUpPlatform({ account: { ...ADMIN, authenticator: AUTHENTICATOR } })
    platform.share(placeOf(shop), stateOf(shop, 'sid-of-yesterday'))
    const { manager } = workspace(shop, platform, 'two')
    expect((await opens(manager, `${shop.origin}/orders`)).title).toBe('Hello Admin')
    const seen = String(await manager.redactBrowserSecretsAsync(chat, `typed ${PASSWORD} and ${AUTHENTICATOR}`))
    expect(seen).not.toContain(PASSWORD)
    expect(seen).not.toContain(AUTHENTICATOR)
  }, 60_000)

  test('nobody can sign in again: said once in words, and not tried twenty times', async () => {
    const shop = shopOf('riddle')
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/orders`)
    shop.endAll()
    const said1 = said(await manager.navigate(id, `${shop.origin}/orders`))
    expect(said1).toContain('signing in again by itself did not work: the environment asks for something else than the password')
    expect(said1).toContain('an Owner or Admin has to sign in and share it again')
    const later: string[] = []
    for (let i = 0; i < 20; i++) later.push(said(await manager.navigate(id, `${shop.origin}/orders?${i}`)))
    expect(later.filter(Boolean)).toEqual([])
    // another workspace hears it once as well, and types nothing
    const three = workspace(shop, platform, 'three').manager
    const there = await opens(three, `${shop.origin}/orders`)
    expect(said(there)).toContain('signing in again by itself did not work the last time')
    for (let i = 0; i < 3; i++) expect(said(await three.navigate(there.id, `${shop.origin}/orders?${i}`))).toBe('')
    expect(shop.tries).toHaveLength(1)
    expect(platform.renewals).toEqual([{ from: 'two', result: { is: 'failed', why: 'asks_more' } }])
  }, 120_000)

  test('without a test account it ends, and the agent hears so', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform({ account: null })
    platform.share(placeOf(shop), stateOf(shop))
    const { manager, connection } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/orders`)
    shop.endAll()
    const page = await manager.navigate(id, `${shop.origin}/orders`)
    expect(page.title).toBe('Sign in')
    expect(said(page)).toContain('does not work any more, and nothing signs in again by itself')
    expect(connection.kept).toEqual([])
  }, 60_000)

  test('an environment that takes it only from where it was made: this workspace signs in for itself, and the others keep theirs', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop, 'sid-of-another-address'))
    platform.fresh = true
    const { manager } = workspace(shop, platform, 'two')
    const page = await opens(manager, `${shop.origin}/orders`)
    expect(page.title).toBe('Hello Admin')
    expect(said(page)).toContain('takes a sign-in only from where it was made')
    expect([platform.renewals, platform.row()?.version]).toEqual([[], 1])
    // and it goes when somebody ends it, like the others
    await manager.sharedSignInsEnded([platform.end()])
    expect((await manager.navigate(page.id, `${shop.origin}/orders`)).title).toBe('Sign in')
  }, 90_000)

  test('and when that does not work either, it is said once and the test account is not typed again and again', async () => {
    const shop = shopOf('question')
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    platform.fresh = true
    const { manager } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/orders`)
    shop.endAll()
    expect(said(await manager.navigate(id, `${shop.origin}/orders`))).toContain('signing in again by itself did not work: the environment asks for something else than the password')
    for (let i = 0; i < 5; i++) expect(said(await manager.navigate(id, `${shop.origin}/orders?${i}`))).toBe('')
    expect([shop.tries.length, platform.renewals, platform.row()?.version]).toEqual([1, [], 1])
    // somebody shared a newer one: that one is taken
    platform.share(placeOf(shop), stateOf(shop))
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Hello Admin')
  }, 90_000)

  test('without a test account such an environment is said as it is', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform({ account: null })
    platform.share(placeOf(shop), stateOf(shop, 'sid-of-another-address'))
    platform.fresh = true
    const { manager } = workspace(shop, platform, 'two')
    const page = await opens(manager, `${shop.origin}/orders`)
    expect(page.title).toBe('Sign in')
    expect(said(page)).toContain("so your organisation's does not work in this workspace")
  }, 60_000)

  test('twenty workspaces in the same second: one signs in, the others wait for it', async () => {
    const shop = shopOf()
    shop.slowMs = 500
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop, 'sid-of-yesterday'))
    const pages = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((name) => opens(workspace(shop, platform, name).manager, `${shop.origin}/orders`)))
    expect(pages.map((page) => page.title)).toEqual(Array(5).fill('Hello Admin'))
    expect(shop.tries).toHaveLength(1)
    expect(platform.renewals).toHaveLength(1)
  }, 120_000)

  test('somebody ended it: the cookies go out of the open page, of a parked one and of the profile on disk', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    const sid = shop.newSession()
    platform.share(placeOf(shop), stateOf(shop, sid))
    const one = workspace(shop, platform, 'two')
    const open = await opens(one.manager, `${shop.origin}/orders`)
    const file = mainProfileFile(one.configDir, 'member-a')
    await one.manager.destroyInstance(open.id)
    for (let i = 0; i < 100 && !(existsSync(file) && readFileSync(file, 'utf8').includes(sid)); i++) await Bun.sleep(50)
    expect(readFileSync(file, 'utf8')).toContain(sid)
    // the runner starts anew: nobody has opened a browser yet
    const again = workspace(shop, platform, 'two', { configDir: one.configDir, kept: one.connection })
    const id = await again.manager.createForSessionAsync(chat)
    await again.manager.navigate(id, `${shop.origin}/other`)
    expect(again.manager.sharedSignInIds()).toEqual([platform.row()!.id])
    await again.manager.sharedSignInsEnded([platform.end()])
    expect(readFileSync(file, 'utf8')).not.toContain(sid)
    expect(again.connection.held.list()).toEqual([])
    expect((await again.manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Sign in')
    // the site itself still knows it: only the browsers here do not have it any more
    expect(shop.isIn(`sid=${sid}`)).toBe(true)
  }, 90_000)

  test.each(['closed', 'open'])('somebody ended it: the profile on disk does not have it any more, with the browser %s', async (how) => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    const sid = shop.newSession()
    platform.share(placeOf(shop), stateOf(shop, sid))
    const one = workspace(shop, platform, 'two')
    const first = await opens(one.manager, `${shop.origin}/orders`)
    const file = mainProfileFile(one.configDir, 'member-a')
    await one.manager.destroyInstance(first.id)
    for (let i = 0; i < 100 && !(existsSync(file) && readFileSync(file, 'utf8').includes(sid)); i++) await Bun.sleep(50)
    const before = readFileSync(file, 'utf8')
    expect(before).toContain(sid)
    if (how === 'open') {
      await opens(one.manager, `${shop.origin}/orders`)
      // a save that had begun before the cookies went out is written after it
      const drop = one.connection.held.drop
      one.connection.held.drop = (profile, id) => {
        drop(profile, id)
        writeFileSync(file, before)
      }
    }
    await one.manager.sharedSignInsEnded([platform.end()])
    expect(readFileSync(file, 'utf8')).not.toContain(sid)
    expect(one.connection.held.list()).toEqual([])
  }, 60_000)

  test('somebody ended it: also a closed page whose cookies are only in memory opens without it', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    // the browser was made for somebody without the right, so nothing of it is kept on disk; then one who has it writes
    let why: string | undefined = 'Nobody here may use saved sign-ins.'
    const { manager } = workspace(shop, platform, 'two', { refusal: () => why })
    const id = await manager.createForSessionAsync(chat)
    why = undefined
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Hello Admin')
    await manager.park(manager.inspect(id)!, 'test')
    await manager.sharedSignInsEnded([platform.end()])
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Sign in')
  }, 60_000)

  test('somebody ended it: what the page stored of it goes too', async () => {
    const shop = shopOf('spa')
    const platform = madeUpPlatform()
    const token = shop.newSession()
    platform.share(placeOf(shop), JSON.stringify({ format: 'playwright', cookies: [], origins: [{ origin: shop.origin, localStorage: [{ name: 'session', value: JSON.stringify({ token }) }] }] }))
    const { manager } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/app`)
    const kept = () => manager.evaluate(id, "localStorage.getItem('session')")
    expect(await kept()).toContain(token)
    await manager.sharedSignInsEnded([platform.end()])
    expect(await kept()).toBeNull()
    await manager.navigate(id, `${shop.origin}/app`)
    expect(await kept()).toBeNull()
  }, 60_000)

  test('a browser that has cookies of its own there is asked first whether they still hold', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two')
    const id = await manager.createForSessionAsync(chat)
    await manager.navigate(id, 'about:blank')
    const mine = { name: 'sid', value: shop.newSession(), domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }
    for (const context of browsers.flatMap((b) => b.contexts())) await context.addCookies([mine])
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Hello Admin')
    expect(platform.opened).toEqual([])
    // and when they do not hold any more, the organisation's is there
    shop.endAll()
    platform.share(placeOf(shop), stateOf(shop))
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Hello Admin')
    expect([platform.opened.map((asked) => asked.is), shop.tries]).toEqual([['there'], []])
  }, 60_000)

  test('a person signs out while the page before it is still looked at: they stay signed out, and what they sign in with next is their own', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager, connection } = workspace(shop, platform, 'two', {})
    const id = await manager.createForSessionAsync(chat)
    manager.takeoverPanelAction(id, 'take-over', { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' as const })
    expect((await manager.navigate(id, `${shop.origin}/busy`)).title).toBe('Busy')
    expect(connection.kept).toHaveLength(1)
    await Bun.sleep(1_000)
    expect((await manager.navigate(id, `${shop.origin}/logout`)).title).toBe('Sign in')
    expect(connection.kept).toEqual([])
    expect(manager.listInstances().find((it) => it.id === id)?.signIn?.forAll).toBeUndefined()
  }, 60_000)

  test('whoever signs in themselves keeps their own, also when the shared one is ended', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager, connection } = workspace(shop, platform, 'two', { accounts: true })
    const { id } = await opens(manager, `${shop.origin}/orders`)
    await manager.evaluate(id, `document.getElementById('out').click()`)
    await Bun.sleep(400)
    // signed out on purpose: nobody signs in again behind the agent
    expect(await manager.takePageHealthAsync(chat)).not.toContain('signed in again')
    expect(await manager.evaluate(id, 'document.title')).toBe('Sign in')
    expect(connection.kept).toEqual([])
    await manager.evaluate(id, `document.querySelector('input[name=email]').value = 'admin@shop.test'; document.querySelector('input[name=password]').focus()`)
    await manager.typeText(id, 'STAGING_ADMIN_PASSWORD')
    await manager.evaluate(id, `document.querySelector('form').submit()`)
    await Bun.sleep(600)
    expect(await manager.evaluate(id, 'document.title')).toBe('Hello Admin')
    await manager.sharedSignInsEnded([platform.end()])
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Hello Admin')
    expect(platform.renewals).toEqual([])
  }, 90_000)

  test('a person who has the browser finds the environment signed in; a page they have open never changes under their hands, and the agent gets a new sign-in when it has the browser again', async () => {
    const person = { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' as const }
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two', {})
    const id = await manager.createForSessionAsync(chat)
    manager.takeoverPanelAction(id, 'take-over', person)
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Hello Admin')
    // another workspace, whose shared one the site does not take any more
    shop.endAll()
    const { manager: other } = workspace(shop, platform, 'three', {})
    const theirs = await other.createForSessionAsync(chat)
    other.takeoverPanelAction(theirs, 'take-over', person)
    expect((await other.navigate(theirs, `${shop.origin}/orders`)).title).toBe('Hello Admin')
    expect(platform.renewals.map(({ from, result }) => [from, result.is])).toEqual([['three', 'done']])
    // it ends while they are there
    shop.endAll()
    expect((await other.navigate(theirs, `${shop.origin}/orders`)).title).toBe('Sign in')
    await Bun.sleep(1_500)
    expect(await other.evaluate(theirs, 'document.title')).toBe('Sign in')
    expect(platform.renewals).toHaveLength(1)
    // they saw the form and gave the browser back without a word: it is not their own sign-in
    other.takeoverPanelAction(theirs, 'give-back', person)
    expect((await other.navigate(theirs, `${shop.origin}/orders`)).title).toBe('Hello Admin')
    expect(platform.renewals).toHaveLength(2)
  }, 90_000)

  test.each([
    ['looked at the page first', 1_500],
    ['did it at once', 0],
  ])('a person who signed in by hand and gave the browser back, and %s: it is their own sign-in, and nobody makes another one behind it', async (_name, ms) => {
    const person = { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' as const }
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager, connection } = workspace(shop, platform, 'two', {})
    const { id } = await opens(manager, `${shop.origin}/orders`)
    shop.endAll()
    manager.takeoverPanelAction(id, 'take-over', person)
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Sign in')
    await Bun.sleep(1_200)
    const there = "document.title === 'Hello Admin'"
    await manager.evaluate(id, `document.querySelector('input[name=email]').value = 'admin@shop.test'; document.querySelector('input[name=password]').value = '${PASSWORD}'; document.querySelector('form').submit()`)
    for (let i = 0; i < 50 && !(await manager.evaluate(id, there).catch(() => false)); i++) await Bun.sleep(20)
    await Bun.sleep(ms)
    manager.takeoverPanelAction(id, 'give-back', person)
    await Bun.sleep(1_200)
    expect([await manager.evaluate(id, 'document.title'), connection.kept]).toEqual(['Hello Admin', []])
    shop.endAll()
    expect((await manager.navigate(id, `${shop.origin}/orders`)).title).toBe('Sign in')
    expect([shop.tries, platform.renewals]).toEqual([[PASSWORD], []])
  }, 60_000)

  test('a person who takes the browser over while it is being signed in again keeps the page that they see', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/orders`)
    shop.endAll()
    shop.slowMs = 800
    const going = manager.navigate(id, `${shop.origin}/form`)
    for (let i = 0; i < 200 && platform.opened.at(-1)?.is !== 'turn'; i++) await Bun.sleep(20)
    manager.takeoverPanelAction(id, 'take-over', { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' as const })
    await going
    await Bun.sleep(300)
    expect(platform.renewals).toEqual([{ from: 'two', result: { is: 'done' } }])
    expect(await manager.evaluate(id, 'document.title')).toBe('Sign in')
  }, 60_000)

  test('whoever signs out while another workspace signs in again stays signed out', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager, connection } = workspace(shop, platform, 'two')
    const { id } = await opens(manager, `${shop.origin}/orders`)
    shop.endAll()
    Object.assign(platform.row()!, { state: null, version: 2, turn: 'of-another-workspace', turnUntil: Date.now() + 60_000 })
    const going = manager.navigate(id, `${shop.origin}/orders`)
    for (let i = 0; i < 200 && platform.opened.at(-1)?.is !== 'wait'; i++) await Bun.sleep(20)
    await manager.evaluate(id, `fetch('/logout', { method: 'POST' }).then(() => 1)`)
    Object.assign(platform.row()!, { state: stateOf(shop), version: 3, turn: null })
    await going
    expect(await manager.evaluate(id, 'document.title')).toBe('Sign in')
    expect([connection.kept, shop.tries]).toEqual([[], []])
  }, 60_000)

  test('a new sign-in is not used up by opening the address to sign out again', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform({ account: null })
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two')
    const page = await opens(manager, `${shop.origin}/orders`)
    shop.endAll()
    expect((await manager.navigate(page.id, `${shop.origin}/orders`)).title).toBe('Sign in')
    // an administrator shares a new one in the meantime, and this browser comes to the form by way of "Sign out"
    const sid = shop.newSession()
    platform.share(placeOf(shop), stateOf(shop, sid))
    await manager.navigate(page.id, `${shop.origin}/logout`)
    expect(platform.opened.at(-1)?.is).toBe('there')
    expect(shop.isIn(`sid=${sid}`)).toBe(true)
  }, 60_000)

  test('the shared test account is not typed by its name at a host that it was not shared for', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two', { sharedAt: ['shop.test'] })
    const id = await manager.createForSessionAsync(chat, { browserSession: 'buyer' } as never)
    await manager.navigate(id, `${shop.origin}/login`)
    await manager.evaluate(id, `document.querySelector('input[name=password]').focus()`)
    expect(await manager.typeText(id, 'STAGING_ADMIN_PASSWORD').catch(() => 'refused')).toBe('refused')
    expect(await manager.evaluate(id, `document.querySelector('input[name=password]').value`)).toBe('')
  }, 60_000)

  test('a workspace without a value of its own types the shared test account by its name', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    platform.share(placeOf(shop), stateOf(shop))
    const { manager } = workspace(shop, platform, 'two')
    const id = await manager.createForSessionAsync(chat, { browserSession: 'buyer' } as never)
    await manager.navigate(id, `${shop.origin}/login`)
    await manager.evaluate(id, `document.querySelector('input[name=password]').focus()`)
    const typed = await manager.typeText(id, 'STAGING_ADMIN_PASSWORD').catch((error: Error) => error.message)
    // the browser session "buyer" is somebody else: it gets nothing of the organisation by itself, but may type the account
    expect(typed).toEqual({ account: 'STAGING_ADMIN_PASSWORD' })
  }, 60_000)

  test('sharing brings the cookies of this environment and its test accounts to the platform, and nothing to the page', async () => {
    const shop = shopOf()
    const platform = madeUpPlatform()
    // "shop.test" is a site of staging by the project file, and its production too
    const { manager } = workspace(shop, platform, 'one', { accounts: true, sites: ['shop.test'] })
    const id = await manager.createForSessionAsync(chat)
    await manager.navigate(id, `${shop.origin}/login`)
    const other = { value: 'x', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }
    for (const context of browsers.flatMap((b) => b.contexts())) await context.addCookies([{ name: 'live', domain: 'shop.test', ...other }, { name: 'pay', domain: 'pay.test', ...other }])
    const caller = { clientId: 'c', sub: '01a2cdee-23dd-75c1-8eaa-b71f2ebd5e17', name: 'Olivia Owner', role: 'owner' as const }
    expect(await manager.signInAction(id, 'share', caller)).toEqual({ ok: false, error: 'The browser holds no sign-in for staging that could be shared.' })
    await manager.evaluate(id, `document.querySelector('input[name=email]').value = 'admin@shop.test'; document.querySelector('input[name=password]').focus()`)
    await manager.typeText(id, 'STAGING_ADMIN_PASSWORD')
    await manager.evaluate(id, `document.querySelector('form').submit()`)
    await Bun.sleep(600)
    expect(manager.listInstances().find((i) => i.id === id)?.signIn).toMatchObject({ offer: true, mayShare: true })
    const shared = await manager.signInAction(id, 'share', caller)
    expect(shared).toEqual({ ok: true, offer: { id: expect.any(String), until: expect.any(String) } })
    const [offer] = platform.offers
    expect(offer).toMatchObject({ environment: 'staging', address: shop.origin, kind: 'staging', person: caller.sub, sites: ['127.0.0.1'], account: 'admin', accounts: [{ name: 'admin', user: ADMIN.user, password: PASSWORD, authenticator: AUTHENTICATOR }], production: [{ environment: 'live', address: 'https://shop.test/' }] })
    expect(JSON.parse(offer!.state).cookies.map((c: { name: string }) => c.name)).toEqual(['sid'])
    platform.away = true
    expect(await manager.signInAction(id, 'share', caller)).toEqual({ ok: false, error: 'The platform does not answer now. Try again in a moment.' })
    // the desktop has no organisation, and a caller is a person
    expect(await manager.signInAction(id, 'share')).toMatchObject({ ok: false })
  }, 60_000)
})
