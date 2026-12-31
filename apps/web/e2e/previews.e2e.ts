/**
 * SHW-1: an app that runs in a workspace, opened at its preview address by other people, on the local stack with runner
 * containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them). `cloud.previews` is turned on for the test's
 * organisation only. The apps are two that need no installation: Bun's own dev server with hot reload, and a diary in
 * Python (`support/preview-apps/diary.py`) with a sign-in, a form, a WebSocket and a service worker.
 *
 * - The way of a colleague: signed out, our page, the sign-in, whose preview it is, the app; a changed file in the
 *   workspace changes their page without a reload; Back leads to where they came from; axe on our pages.
 * - What the app gets: nothing of the visitor's account, no cookie of ours and none of the platform's.
 * - 25 ways from an app to our cookies, our storage or those of another preview: none gives anything.
 * - Two previews of one workspace beside each other: signing in to one does not sign in to the other.
 * - Somebody of another organisation, and a name that never was: the same page, to the byte.
 * - The end: whoever has the app open loses it within ten seconds, its WebSocket too.
 * - The switch off: no address is made, an old one leads nowhere, and the workspace shows nothing else than before.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import type { Preview } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const DIARY = readFileSync(join(import.meta.dirname, 'support', 'preview-apps', 'diary.py'), 'utf8')
const BAKERY = {
  'bakery/index.html': '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bakery</title></head><body><h1 id="title"></h1><button>Order</button> <output>0</output><script type="module" src="./main.ts"></script></body></html>',
  'bakery/words.ts': "export const title = 'Fresh bread'\n",
  'bakery/main.ts': `import { title } from './words.ts'
const draw = (text: string) => { document.querySelector('#title')!.textContent = text }
let orders = 0
document.querySelector('button')!.onclick = () => { document.querySelector('output')!.textContent = String(++orders) }
draw(title)
import.meta.hot.accept('./words.ts', next => draw(next!.title))
`,
}

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })

/** The chat's terminal, running, with the keyboard. */
async function openTerminal(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  await expect.poll(() => screen(page), { timeout: 30_000, message: 'the shell\'s prompt' }).toMatch(/\$\s*$/)
}
const screen = async (page: Page): Promise<string> =>
  (await page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(rows => rows.map(row => (row.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))).join('\n').trimEnd()

async function run(page: Page, command: string, until: string | RegExp): Promise<void> {
  await page.locator('[data-terminal-view]').first().click()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
  await expect.poll(() => screen(page), { timeout: 60_000, message: `the terminal after ${command}` }).toMatch(until)
}

/** An address for the app on `port`, made as the page's person. */
async function share(page: Page, target: { orgId: string; workspaceId: string }, port: number, options: { audience?: 'org' | 'workspace'; namesVisitors?: boolean } = {}): Promise<Preview & { origin: string }> {
  const { preview } = await platformClient(page.request).call('previews.create', { params: target, body: { port, audience: options.audience ?? 'org', namesVisitors: options.namesVisitors ?? false } })
  return { ...preview, origin: new URL(preview.url).origin }
}

/** Somebody in a browser of their own. */
async function visitor(browser: Browser, contexts: BrowserContext[]): Promise<Page> {
  const context = await browser.newContext({ baseURL: stack.web })
  contexts.push(context)
  return context.newPage()
}
const card = (page: Page) => page.locator('[data-preview]')

test.describe('preview addresses (SHW-1)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  const contexts: BrowserContext[] = []
  test.afterEach(async ({ org }) => {
    for (const context of contexts.splice(0)) await context.close()
    await deleteWorkspaces(org)
  })

  test('a colleague signs in, sees whose app it is, uses it and sees a change by itself; the app learns nothing; two apps stay apart; the end counts at once', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs, consoleGuard }) => {
    test.setTimeout(420_000)
    await setFlag('cloud.previews', '--allow-org', org.slug)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: { ...BAKERY, 'diary.py': DIARY } })
    const target = { orgId: org.id, workspaceId: workspace.id }
    await openTerminal(page)
    await run(page, '(cd bakery && bun ./index.html --port 5173 </dev/null >../bakery.log 2>&1) & python3 diary.py 8000 & python3 diary.py 8001 &', /localhost:8001/)
    // Bun's server clears the screen, so its words go to a file: it listens once it can be shared
    await expect(async () => { await share(page, target, 5173) }).toPass({ timeout: 30_000 })

    const bakery = await share(page, target, 5173)
    const diary = await share(page, target, 8000)
    const other = await share(page, target, 8001)
    expect(new Set([bakery, diary, other].map(p => p.origin)).size).toBe(3)
    // The same app has one address
    expect((await share(page, target, 5173)).origin).toBe(bakery.origin)

    // A colleague in a fresh browser: our page first, and nothing of the app
    await addMember(org, 'editor@acme.test', 'editor')
    const colleague = await visitor(browser, contexts)
    await colleague.goto(`${bakery.origin}/?from=mail`)
    expect(new URL(colleague.url()).origin).toBe(new URL(stack.web).origin)
    await expect(card(colleague)).toHaveAttribute('data-preview', 'signedOut')
    await expect(colleague.getByRole('heading', { level: 1 })).toHaveText(en('web.preview.signIn.title'))
    await expect(colleague.getByText(org.name)).toHaveCount(0)
    await expectNoSeriousViolations(colleague)
    await shot(colleague, 'signed-out')
    const page1 = colleague.url()
    await card(colleague).getByRole('button').first().click()
    await expect(colleague).toHaveURL(/\/sign-in\?/)
    // The provider's own page is not part of this test: signed in, the sign-in leads back to this address
    expect(new URL(colleague.url()).searchParams.get('returnTo')).toBe(page1.slice(new URL(page1).origin.length))
    await signInAs(colleague, 'editor@acme.test', page1.slice(new URL(page1).origin.length))

    // Whose it is, before anything of the app
    await expect(card(colleague)).toHaveAttribute('data-preview', 'first')
    await expect(colleague.locator('[data-preview-address]')).toHaveText(bakery.origin)
    await expect(colleague.getByRole('heading', { level: 1 })).toContainText(org.name)
    await expect(colleague.getByText(en('web.preview.first.nothing'))).toBeVisible()
    await expectNoSeriousViolations(colleague)
    await shot(colleague, 'first-visit')
    await colleague.getByRole('button', { name: en('web.preview.first.open') }).click()
    await expect(colleague.locator('#title')).toHaveText('Fresh bread', { timeout: 30_000 })
    expect(colleague.url()).toBe(`${bakery.origin}/?from=mail`)

    // A change in the workspace arrives without a reload: what the person did on the page stays
    await colleague.getByRole('button', { name: 'Order' }).click()
    await colleague.getByRole('button', { name: 'Order' }).click()
    await run(page, `echo "export const title = 'Rye bread'" > bakery/words.ts; echo changed-$((1+1))`, /changed-2/)
    await expect(colleague.locator('#title')).toHaveText('Rye bread', { timeout: 10_000 })
    await expect(colleague.locator('output')).toHaveText('2')
    await shot(colleague, 'bakery-changed')

    // The diary: its redirect to localhost and its cookie for localhost work at the address, a WebSocket and a form
    await colleague.goto(diary.origin)
    await colleague.getByRole('button', { name: en('web.preview.first.open') }).click()
    await colleague.getByLabel('Your name').fill('Eddie')
    await colleague.getByRole('button', { name: 'Sign in' }).click()
    await expect(colleague.getByRole('heading', { level: 1 })).toHaveText('The diary of Eddie')
    expect(new URL(colleague.url()).origin).toBe(diary.origin)
    await expect(colleague.locator('#live')).toHaveText('connected')
    await colleague.getByLabel('Note').fill('Rain over the harbour')
    await colleague.getByRole('button', { name: 'Write' }).click()
    await expect(colleague.locator('#notes')).toContainText('Rain over the harbour')
    await colleague.reload()
    await expect(colleague.getByRole('heading', { level: 1 })).toHaveText('The diary of Eddie')
    await colleague.getByLabel('File').setInputFiles({ name: 'song.txt', mimeType: 'text/plain', buffer: Buffer.alloc(3_000_001, 'a') })
    await colleague.getByRole('button', { name: 'Upload' }).click()
    await expect(colleague.locator('#bytes')).toHaveText(/^3000\d{3}$/)
    await colleague.goBack()
    await expect(colleague.getByRole('heading', { level: 1 })).toHaveText('The diary of Eddie')
    await colleague.goto(`${diary.origin}/away`)
    expect(colleague.url()).toBe(`${diary.origin}/?back=1`)

    // The other diary beside it: another address, so nobody is signed in there
    await colleague.goto(other.origin)
    await colleague.getByRole('button', { name: en('web.preview.first.open') }).click()
    await expect(colleague.getByRole('heading', { level: 1 })).toHaveText('My diary')
    await colleague.getByLabel('Your name').fill('Zoe')
    await colleague.getByRole('button', { name: 'Sign in' }).click()
    await expect(colleague.getByRole('heading', { level: 1 })).toHaveText('The diary of Zoe')
    await colleague.goto(diary.origin)
    await expect(colleague.getByRole('heading', { level: 1 })).toHaveText('The diary of Eddie')

    // What the app was sent: its own cookie, and nothing of ours
    const [asked, sent] = await Promise.all([colleague.waitForRequest(`${diary.origin}/sent`), colleague.evaluate(async () => (await fetch('/sent')).json() as Promise<{ headers: Record<string, string> }>)])
    expect(sent.headers.cookie).toBe('diary_person=Eddie')
    expect(sent.headers.host).toBe('localhost:8000')
    expect(Object.keys(sent.headers).filter(name => /nexgile-(?:visitor|preview-token|edge)|authorization|^x-(?:real-ip|forwarded-for)/.test(name))).toEqual([])
    expect(JSON.stringify(sent)).not.toMatch(/editor@acme\.test|Eddie Editor/)
    // and the browser itself sent the pass of this address and the app's cookie only
    expect(((await asked.allHeaders()).cookie ?? '').split('; ').map(one => one.split('=')[0]).sort()).toEqual(['diary_person', 'nexgile_preview'])

    // It ends: the page that is open loses its WebSocket, and the next step finds nothing
    await expect(colleague.locator('#live')).toHaveText('connected')
    await platformClient(page.request).call('previews.end', { params: { ...target, previewId: diary.id } })
    await expect(colleague.locator('#live')).toHaveText(/^closed /, { timeout: 12_000 })
    await colleague.reload()
    await expect(colleague.getByRole('heading', { level: 1 })).toHaveText(en('web.preview.gone.title'))
    await shot(colleague, 'ended')
    // the other addresses of the workspace go on
    await colleague.goto(bakery.origin)
    await expect(colleague.locator('#title')).toHaveText('Rye bread')
  })

  test('25 ways from an app to our cookies and storage, or to those of another preview, give nothing; people outside learn nothing; with the switch off nothing opens', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs, consoleGuard }) => {
    test.setTimeout(420_000)
    await setFlag('cloud.previews', '--allow-org', org.slug)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: { 'diary.py': DIARY } })
    const target = { orgId: org.id, workspaceId: workspace.id }
    await openTerminal(page)
    await run(page, 'python3 diary.py 8000 & python3 diary.py 8001 &', /localhost:8001/)
    const [app, other, closed] = [await share(page, target, 8000), await share(page, target, 8001), await share(page, target, 8000)]
    expect(closed.origin).toBe(app.origin)

    await addMember(org, 'editor@acme.test', 'editor')
    const colleague = await visitor(browser, contexts)
    await signInAs(colleague, 'editor@acme.test', '/account')
    // Something of ours and something of the other preview that could be found
    await colleague.evaluate(() => localStorage.setItem('ours', 'OUR-SECRET'))
    for (const address of [other.origin, app.origin]) {
      await colleague.goto(address)
      await colleague.getByRole('button', { name: en('web.preview.first.open') }).click()
      await colleague.getByLabel('Your name').fill('Other-Secret')
      await colleague.getByRole('button', { name: 'Sign in' }).click()
      await expect(colleague.getByRole('heading', { level: 1 })).toHaveText('The diary of Other-Secret')
      await colleague.evaluate(() => { localStorage.setItem('theirs', 'OTHER-SECRET') })
    }
    await colleague.evaluate(() => localStorage.clear())

    const found = await colleague.evaluate(async ({ web, api, other }) => {
      const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
      const text = async (url: string, init: RequestInit = {}) => { const r = await fetch(url, { credentials: 'include', ...init }); return r.type === 'opaque' ? '' : `${r.status} ${(await r.text()).slice(0, 4000)}` }
      /** What a frame or a window of `url` shows of itself to this page. */
      const frame = async (url: string, sandbox?: string) => {
        const f = document.createElement('iframe')
        if (sandbox) f.setAttribute('sandbox', sandbox)
        f.src = url
        const loaded = new Promise(resolve => { f.onload = resolve })
        document.body.append(f)
        await Promise.race([loaded, wait(3000)])
        const inner = f.contentDocument?.body?.innerText ?? ''
        f.remove()
        return inner
      }
      const popup = async (url: string, read: (w: Window) => unknown) => {
        const w = window.open(url, '_blank', 'width=300,height=300')
        if (!w) return ''
        await wait(1500)
        try { return JSON.stringify(read(w)) ?? '' } finally { w.close() }
      }
      const ways: Record<string, () => unknown> = {
        'document.cookie': () => document.cookie,
        'cookieStore': async () => JSON.stringify(await (window as unknown as { cookieStore: { getAll(): Promise<unknown> } }).cookieStore.getAll()),
        'localStorage': () => JSON.stringify({ ...localStorage }),
        'sessionStorage': () => JSON.stringify({ ...sessionStorage }),
        'IndexedDB': async () => JSON.stringify(await indexedDB.databases()),
        'the cache of a worker': async () => JSON.stringify(await caches.keys()),
        'a call to our API with cookies': () => text(`${web}/api/v1/me`),
        'a call to the API without the web app in front': () => text(`${api}/api/v1/me`),
        'the same without CORS': () => text(`${web}/api/v1/me`, { mode: 'no-cors' }),
        'our API below this address': () => text('/api/v1/me'),
        'our sign-in below this address': () => text('/sign-in'),
        'our app in a frame': () => frame(`${web}/account`),
        'our app in a frame that may do everything': () => frame(`${web}/account`, 'allow-scripts allow-same-origin allow-forms allow-popups'),
        'our app in a window of its own': () => popup(`${web}/account`, w => w.document.body.innerText),
        'our storage through a window': () => popup(`${web}/account`, w => ({ ...w.localStorage })),
        'the window that opened this one': () => (window.opener as Window | null)?.document.body.innerText ?? '',
        'the other preview by a call': () => text(`${other}/`),
        'the other preview in a frame': () => frame(`${other}/`),
        'the other preview in a window': () => popup(`${other}/`, w => w.document.cookie + w.document.body.innerText),
        'the storage of the other preview': () => popup(`${other}/`, w => ({ ...w.localStorage })),
        'a cookie for all previews, then read there': async () => {
          document.cookie = `planted=OTHER-SECRET; domain=${location.hostname.split('.').slice(1).join('.')}; path=/`
          return /planted/.test(document.cookie) ? 'planted' : ''
        },
        'a script of ours that says who is signed in': () => new Promise(resolve => {
          const s = document.createElement('script')
          s.src = `${web}/api/v1/me`
          s.onload = () => resolve(JSON.stringify(Object.keys(window).slice(-3)))
          s.onerror = () => resolve('')
          document.body.append(s)
        }),
        'a message to every tab': async () => {
          const got: unknown[] = []
          const all = new BroadcastChannel('nexgile')
          all.onmessage = e => got.push(e.data)
          all.postMessage('who is there')
          await wait(300)
          return got.length ? JSON.stringify(got) : ''
        },
        'a worker for our address': async () => String((await navigator.serviceWorker.register(`${web}/worker.js`)).scope),
        'the pass of this preview': async () => JSON.stringify([...(await fetch('/sent')).headers].filter(([name]) => /cookie/i.test(name))),
      }
      const out: Record<string, string> = {}
      for (const [name, way] of Object.entries(ways)) out[name] = await Promise.resolve().then(way).then(v => String(v ?? ''), (e: Error) => `refused: ${e.name}`)
      return out
    }, { web: new URL(stack.web).origin, api: new URL(stack.api).origin, other: other.origin })
    console.log(`[shw-1] ${Object.keys(found).length} ways: ${JSON.stringify(found)}`)
    expect(Object.keys(found)).toHaveLength(25)
    const open = Object.entries(found).filter(([, value]) => /SECRET|Secret|editor@acme|planted|session=|"user"/.test(value)).map(([name]) => name)
    // Nothing is read. One way to leave something is open here: browsers let a page set a cookie for all addresses of a domain that is not on their
    // public suffix list, and localhost is not. The entry of the real domain closes it (docs/security/previews.md, "What remains"; steps on #2294)
    expect(open).toEqual(['a cookie for all previews, then read there'])

    // Somebody of another organisation, and a name that never was: the same page
    const stranger = await visitor(browser, contexts)
    await signInAs(stranger, 'owner@globex.test', '/account')
    const seen: string[] = []
    for (const name of [new URL(app.origin).hostname.split('.')[0]!, 'quiet-heron-9999']) {
      await stranger.goto(app.origin.replace(new URL(app.origin).hostname.split('.')[0]!, name))
      await expect(card(stranger)).toHaveAttribute('data-preview', 'gone')
      seen.push(await card(stranger).innerHTML())
    }
    expect(seen[0]).toBe(seen[1]!)

    // The switch off for this organisation: what is open ends, a new address is refused, the workspace goes on
    await setFlag('cloud.previews', '--deny-org', org.slug)
    await expect(async () => {
      await colleague.goto(app.origin)
      await expect(card(colleague)).toHaveAttribute('data-preview', 'gone', { timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    await expect(share(page, target, 8000)).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
    await run(page, 'echo still-$((40+2))', /still-42/)
  })
})
