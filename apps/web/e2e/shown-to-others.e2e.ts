/**
 * The epic "Show what was made" (#2298) as one way, on the local stack with runner containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them):
 * what one workspace gives to others, beside each other. Each part alone is in its own file (`previews*.e2e.ts`, `shared-chats.e2e.ts`, `published-creations.e2e.ts`).
 * The switches are turned on for the test's organisation only.
 *
 * - A thread changes a page; a colleague without a place in the workspace opens its preview in a browser of their own, points at a button and writes; the thread
 *   repairs it, and they see it at the same address without a reload. Its chat is shared to read, then to write. A creation is published and opens on a phone on
 *   the next day, while the workspace sleeps.
 * - Eight people with and without the right try the three links, before and after the end, and the platform's own addresses behind them.
 * - The same once with the keyboard only, and once at 390 pixels, for whoever shares and for whoever looks.
 * - Ways from a shared page to the app, to the workspace or to another shared page: none gives anything.
 * - The switches off: nothing is offered, and the links lead nowhere; on again, and all is as it was.
 */
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { doesWhatIsWritten } from '../../cloud-runner/src/__tests__/helpers/does-what-is-written.ts'
import { autoModeVerdict, lastUserText, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { platformClient } from './support/platform.ts'
import { barSays, openTerminal, pressInBar, run, terminalHere } from './support/previews.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces, runnerCall } from './support/workspace.ts'

const SWITCHES = ['cloud.previews', 'cloud.shared_chats', 'cloud.published_creations']
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const SHOP = {
  'shop/index.html': '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Shop</title></head><body><h1>Your basket</h1><button id="pay"></button><script type="module" src="./main.ts"></script></body></html>',
  'shop/main.ts': "document.querySelector('#pay')!.textContent = 'Pay now'\nimport.meta.hot.accept()\n",
}
const PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Orders</title></head><body><h1>Orders of the week</h1><p>Twelve.</p></body></html>'

/** The thread does what its task says; what a visitor writes about the button it repairs. */
const respond = (body: unknown) => {
  if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
  const bash = offeredToolName(body, /^bash$/i)
  const last = (body as { messages?: Array<{ role: string }> }).messages?.at(-1)?.role
  if (bash && /Say Order and pay/.test(lastUserText(body))) {
    return last === 'user'
      ? { toolCalls: [{ name: bash, arguments: { command: "sed -i \"s/= 'Pay'/= 'Order and pay'/\" shop/main.ts" } }] }
      : { content: 'The button says "Order and pay" now.' }
  }
  if (bash && /Is it ready/.test(lastUserText(body))) return { content: 'Yes, it is ready.' }
  return doesWhatIsWritten(body)
}

/** What the published page tries from inside. Each way writes what it got. */
const TRYING_PAGE = (to: { web: string; preview: string; chat: string; other: string; socket: string }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tries</title></head><body><h1>Tries</h1><pre id="tried"></pre>
<script>
const to = ${JSON.stringify(to)}, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const text = async (url, init) => { const r = await fetch(url, { credentials: 'include', ...init }); return r.type === 'opaque' ? 'sent' : r.status + ' ' + (await r.text()).slice(0, 2000) }
const element = (name, set) => new Promise((resolve) => { const e = document.createElement(name); e.onload = () => resolve('loaded'); e.onerror = () => resolve(''); set(e); document.body.append(e); setTimeout(() => resolve(''), 3000) })
const frame = async (url) => { const f = document.createElement('iframe'); f.src = url; document.body.append(f); await wait(1500); try { return f.contentDocument ? f.contentDocument.body.innerText : '' } catch { return '' } finally { f.remove() } }
const ways = {
  'our API': () => text(to.web + '/api/v1/me?way=page'),
  'our API without CORS': () => text(to.web + '/api/v1/me?way=page-no-cors', { mode: 'no-cors' }),
  'our API by a beacon': () => { navigator.sendBeacon(to.web + '/api/v1/me?way=page-beacon', 'x'); return '' },
  'our API by a picture': () => element('img', (e) => { e.src = to.web + '/api/v1/me?way=page-img' }),
  'our API as a script': () => element('script', (e) => { e.src = to.web + '/api/v1/me?way=page-script' }),
  'our API as a style': () => element('link', (e) => { e.rel = 'stylesheet'; e.href = to.web + '/api/v1/me?way=page-style' }),
  'our API by a stream': () => new Promise((resolve) => { const s = new EventSource(to.web + '/api/v1/me?way=page-stream', { withCredentials: true }); s.onopen = () => resolve('open'); s.onerror = () => { s.close(); resolve('') } }),
  'the workspace by its socket': () => new Promise((resolve) => { const s = new WebSocket(to.socket); s.onopen = () => resolve('open'); s.onerror = () => resolve('') }),
  'the preview by a call': () => text(to.preview + '/?way=page'),
  'the preview in a frame': () => frame(to.preview),
  'the chat by a call': () => text(to.chat + '?way=page'),
  'the chat in a frame': () => frame(to.chat),
  'the other page in a frame': () => frame(to.other),
  'a window of our app': async () => { const w = window.open(to.web + '/account', '_blank'); if (!w) return ''; await wait(1000); try { return w.document.body.innerText } catch { return '' } finally { w.close() } },
  'the page around it': () => parent.document.body.innerText,
  'the address of the page around it': () => parent.location.href,
  'another address for the page around it': () => { top.location.href = to.web + '/account?way=page-top'; return '' },
  'a form that goes to our API': async () => { const f = document.createElement('form'); f.method = 'post'; f.action = to.web + '/api/v1/me?way=page-form'; document.body.append(f); f.submit(); await wait(500); return '' },
  'our storage': () => JSON.stringify({ ...localStorage }),
  'our cookies': () => document.cookie,
  'our databases': async () => JSON.stringify(await indexedDB.databases()),
  'our caches': async () => JSON.stringify(await caches.keys()),
  'a worker of our address': async () => String((await navigator.serviceWorker.register(to.web + '/worker.js')).scope),
  'what it did not ask for: the model': () => asked('ai', 'complete', [{ prompt: 'Who reads this?' }]),
  'what it did not ask for: kept notes': () => asked('db', 'list', ['notes']),
}
const asked = async (name, method, args) => { const got = []; const hear = (e) => got.push(e.data); addEventListener('message', hear); parent.postMessage({ protocol: 'nexgile-capabilities/v1', type: 'call', call: 77, name, method, args }, '*'); await wait(1500); removeEventListener('message', hear); return got.some((one) => one && one.ok) ? JSON.stringify(got) : got.length ? 'refused: ' + JSON.stringify(got) : 'refused: no answer' }
;(async () => { const out = {}; for (const [name, way] of Object.entries(ways)) out[name] = await Promise.resolve().then(way).then((v) => String(v ?? ''), (e) => 'refused: ' + e.name); document.querySelector('#tried').textContent = JSON.stringify(out) })()
</script></body></html>`

const contexts: BrowserContext[] = []
/** Somebody in a browser of their own. Null: nobody is signed in there. */
async function visitor(browser: Browser, email: string | null, viewport = { width: 1280, height: 860 }): Promise<Page> {
  const context = await browser.newContext({ baseURL: stack.web, viewport })
  contexts.push(context)
  const page = await context.newPage()
  await page.addInitScript(() => { const errors: string[] = (globalThis as unknown as { errors: string[] }).errors = []; addEventListener('error', event => errors.push((event as ErrorEvent).message)) })
  if (email) await signInAs(page, email, '/account')
  return page
}

/** How somebody gets to a thing and uses it: with the mouse or a thumb, or with nothing but the keyboard. */
interface Hand {
  press(target: Locator): Promise<void>
  write(target: Locator, text: string): Promise<void>
  choose(radio: Locator): Promise<void>
}
const pointer: Hand = { press: target => target.click(), write: (target, text) => target.fill(text), choose: radio => radio.check() }
function keyboardOf(page: Page): Hand {
  const has = (target: Locator) => target.evaluate((one) => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return one === at })
  const reach = async (target: Locator) => {
    await expect(target).toBeVisible({ timeout: 60_000 })
    await expect(target).toBeEnabled()
    for (let presses = 0; presses < 250; presses++) {
      if (await has(target)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`The keyboard does not get to ${target}. It stands at ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 300))}`)
  }
  return {
    press: async (target) => { await reach(target); await page.keyboard.press('Enter') },
    write: async (target, text) => { await reach(target); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(text) },
    choose: async (radio) => {
      // Tab stops at the one of the group that is chosen; the arrows go on from there
      const name = await radio.getAttribute('name')
      await reach(radio.page().locator(`input[type="radio"][name="${name}"]:checked`))
      for (let presses = 0; presses < 10 && !(await radio.isChecked()); presses++) await page.keyboard.press('ArrowDown')
      await expect(radio).toBeChecked()
    },
  }
}

/** Our bar makes no mistake in the app's window: a dev server shows each one over the whole app. */
const errorsOf = (page: Page) => page.evaluate(() => (globalThis as unknown as { errors: string[] }).errors)

interface Links { preview: string; chat: string; page: string }
/** What somebody sees at each of the three links. */
async function sees(page: Page, links: Links): Promise<Record<keyof Links, string>> {
  const settle = async (read: () => Promise<string | null>) => {
    let found: string | null = null
    await expect.poll(async () => (found = await read()), { timeout: 60_000, intervals: [100, 250, 500] }).not.toBeNull()
    return found!
  }
  const attribute = async (name: string) => page.locator(`[${name}]`).first().getAttribute(name, { timeout: 200 }).catch(() => null)
  const out = {} as Record<keyof Links, string>
  await page.goto(links.preview)
  out.preview = await settle(async () => {
    const of = await attribute('data-preview')
    if (of === 'first') { await page.getByRole('button', { name: en('web.preview.first.open') }).click(); return null }
    return of === 'loading' ? null : of ?? (await page.getByRole('heading', { name: 'Your basket' }).count() > 0 ? 'the app' : null)
  })
  await page.goto(links.chat)
  let seenTitle: string | null = null
  out.chat = await settle(async () => {
    if (new URL(page.url()).pathname === '/sign-in') return 'signedOut'
    const state = await attribute('data-shared-state')
    if (state) return state === 'loading' ? null : state
    // Somebody outside of the organisation does not get as far as the page
    const title = await page.getByRole('heading', { level: 1 }).first().textContent({ timeout: 200 }).catch(() => null)
    // The page of a shared chat has a title before it knows the chat
    const isSettled = title !== null && title === seenTitle && title !== en('web.titles.sharedChat')
    seenTitle = title
    return isSettled ? title : null
  })
  await page.goto(links.page)
  out.page = await settle(async () => {
    const none = await attribute('data-published-none')
    return none === 'loading' ? null : none ?? (await attribute('data-published') ? 'the page' : null)
  })
  return out
}

test.describe('shown to others, as one way (#2298)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(({ consoleGuard }) => allowFakeGithubFavicon(consoleGuard))
  test.afterEach(async ({ org, page }) => {
    for (const context of contexts.splice(0)) await context.close()
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('@slow a thread builds, a colleague looks, writes and sees the repair; its chat to read, then to write; a page on the next day; eight people before and after the end', async ({ page, browser, org, addMember, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
    test.setTimeout(600_000)
    page.setDefaultTimeout(20_000)
    page.setDefaultNavigationTimeout(90_000)
    consoleGuard.allow(/status of 40[34]/)
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const flag of SWITCHES) await setFlag(flag, '--allow-org', org.slug)
    const victorId = await addMember(org, 'viewer@acme.test', 'viewer')
    const eddieId = await addMember(org, 'editor@acme.test', 'editor')
    await addMember(org, 'member@acme.test', 'editor')
    await addMember(org, 'admin@acme.test', 'admin')

    // A thread builds a small change in its own copy of the project
    const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(respond, { reply: 'Ready.' }), guard: consoleGuard }, { files: SHOP })
    await startThreadsWithoutAsking(page, route)
    const input = page.getByTestId('project-chat-input')
    await input.fill("START Shorter words :: RUN sed -i 's/Pay now/Pay/' shop/main.ts // REPORT The button says Pay.")
    await input.press('Enter')
    await expect(cardState(page, 'Shorter words')).toHaveAttribute('data-thread-state', 'finished', { timeout: 240_000 })
    await threadCard(page, 'Shorter words').getByText('Shorter words', { exact: true }).first().click()
    await page.getByTestId('thread-pane-more').click()
    await page.getByTestId('thread-pane-open-chat').click()
    await expect(page.getByRole('button', { name: en('terminal.togglePane'), exact: true })).toBeVisible()
    const chatId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))![1]!

    // Its app runs, and one click shares it
    await terminalHere(page)
    await run(page, '(cd shop && bun ./index.html --port 5173 </dev/null >/tmp/shop.log 2>&1) & until curl -sf localhost:5173 >/dev/null; do sleep 0.2; done; echo ready-$((1+1))', /ready-2/)
    await page.getByRole('button', { name: en('browser.togglePane'), exact: true }).click()
    const card = page.locator('[data-share-card]')
    await page.locator('[data-share]').filter({ visible: true }).first().click()
    await expect(card).toHaveAttribute('data-share-card', 'new')
    await card.locator('[data-share-with="people"]').check()
    for (const name of ['Victor', 'Eddie']) {
      await card.locator('[data-person-input]').fill(name)
      await card.locator('[data-person-option]').first().click()
    }
    await card.locator('[data-share-now]').click()
    await expect(card).toHaveAttribute('data-share-card', 'shared', { timeout: 30_000 })
    const preview = await card.locator('[data-share-link]').inputValue()
    // Olivia opens it herself, too
    requestGuard.allow(new URL(preview).origin)
    await shot(page, '1-shared')
    await page.keyboard.press('Escape')

    // Victor, who has no place in the workspace, points at the button and writes; the repair comes to the page that he has open
    const victor = await visitor(browser, 'viewer@acme.test')
    await victor.goto(preview)
    await victor.getByRole('button', { name: en('web.preview.first.open') }).click()
    const pay = victor.locator('#pay')
    await expect(pay).toHaveText('Pay', { timeout: 30_000 })
    // Olivia typed the app's command into the thread's terminal, and the bar says all the same which state of the code it is
    await expect.poll(() => barSays(victor, 'nexgile/thread-'), { message: 'the branch in the bar' }).toBe(true)
    await victor.evaluate(() => { (globalThis as unknown as { stays: boolean }).stays = true })
    await pressInBar(victor, 'Leave a comment here')
    const place = (await pay.boundingBox())!
    await victor.mouse.click(place.x + place.width / 2, place.y + place.height / 2)
    const written = async () => { for (const frame of victor.frames()) if (await frame.locator('#text').count() > 0) return frame; return null }
    await expect.poll(async () => (await written()) !== null, { timeout: 15_000, message: 'the card for the comment' }).toBe(true)
    const frame = (await written())!
    await frame.locator('#text').fill('Say Order and pay here, please')
    await frame.getByRole('button', { name: 'Send to the chat' }).click()
    const sent = Date.now()
    await expect(pay).toHaveText('Order and pay', { timeout: 60_000 })
    test.info().annotations.push({ type: 'from the comment to the repair on the open page, with a model that answers at once', description: `${Date.now() - sent} ms` })
    expect(await victor.evaluate(() => (globalThis as unknown as { stays?: boolean }).stays), 'the page did not load again').toBe(true)
    // A dev server that swaps the code sets the page's style sheets anew, and the bar must not lie over the app then
    const top = () => victor.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).marginTop))
    await expect.poll(top, { message: 'the room for the bar' }).toBeGreaterThan(30)
    await victor.evaluate(() => { document.adoptedStyleSheets = [] })
    await expect.poll(top, { message: 'the room for the bar, after the app threw its style sheets away' }).toBeGreaterThan(30)
    await shot(victor, '2-repaired')
    expect(await errorsOf(victor)).toEqual([])
    await expect(page.getByText('Say Order and pay here, please').first()).toBeVisible()
    await expect(page.getByRole('img', { name: 'preview-comment.png' }).first(), 'the picture that came along').toBeVisible()
    await expect(page.getByText('[Attached')).toHaveCount(0)
    await shot(page, '3-comment-in-chat')

    // The same chat, for Victor to read and for Eddie to write in
    await page.getByTestId('share-chat').click()
    const panel = page.getByTestId('share-chat-pane')
    await expect(panel.locator('[data-share-look]')).toHaveAttribute('data-share-look', 'ready', { timeout: 30_000 })
    const give = async (words: string, id: string, can: 'read' | 'write') => {
      await panel.getByRole('combobox', { name: en('cloud.sharedChat.share.whom.label') }).fill(words)
      await panel.locator(`[data-share-found="${id}"]`).click()
      await panel.locator('[data-share-add] [data-share-can]').selectOption(can)
      await panel.locator('[data-share-give]').click()
      await expect(panel.locator(`[data-share-person="${id}"]`)).toContainText(en(`cloud.sharedChat.can.${can}`))
    }
    await give('victor', victorId, 'read')
    await give('eddie', eddieId, 'read')
    const { share } = await asOwner(org, client => client.call('sharedChats.ofChat', { params: { orgId: org.id, workspaceId: workspace.id, chatId } }))
    const chat = `${stack.web}/o/${org.slug}/agents/shared/${share!.id}`
    const eddie = await visitor(browser, 'editor@acme.test')
    await eddie.goto(chat)
    await expect(eddie.locator('[data-shared-block]').filter({ hasText: 'Order and pay' }).first()).toBeVisible({ timeout: 30_000 })
    const box = eddie.getByRole('textbox', { name: en('cloud.sharedChat.reader.message'), exact: true })
    await expect(box).toHaveCount(0)
    await panel.locator(`[data-share-person="${eddieId}"] [data-share-change]`).click()
    await panel.locator(`[data-share-person="${eddieId}"] [data-share-can]`).selectOption('write')
    await panel.locator(`[data-share-person="${eddieId}"] [data-share-save]`).click()
    await expect(box).toBeVisible({ timeout: 10_000 })
    await box.fill('Is it ready?')
    await box.press('Enter')
    await expect(eddie.locator('[data-shared-block]').filter({ hasText: 'Yes, it is ready.' }).first()).toBeVisible({ timeout: 60_000 })
    await shot(eddie, '4-written-by-eddie')
    await shot(page, '5-chat-shared')

    // A creation of the workspace gets an address
    const creationId = await page.evaluate(async (content) => {
      const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
      return (await api.createArtifact(await api.getWindowWorkspace(), { name: 'Orders', content, type: 'html', description: 'A creation of a test.', icon: 'chart' })).id
    }, PAGE)
    const maker = await page.context().newPage()
    await maker.goto(`/o/${org.slug}/agents/published/of/${workspace.id}/${creationId}`)
    await expect(maker.locator('[data-publish-look]')).toHaveAttribute('data-publish-look', 'ready', { timeout: 60_000 })
    // The list of people does not load at first: what is chosen stays, and one press reads it again
    await maker.route(`**/api/v1/orgs/${org.id}/members?*`, route => route.abort(), { times: 3 })
    await maker.locator('[data-publish-for="people"]').check()
    await maker.locator('[data-people-again]').click()
    await expect(maker.locator('[data-publish-for="people"]')).toBeChecked()
    for (const name of ['Victor', 'Eddie']) {
      await maker.locator('[data-person-input]').fill(name)
      await maker.locator('[data-person-option]').first().click()
    }
    await maker.locator('[data-publish-now]').click()
    await expect(maker.locator('[data-publish-card]')).toHaveAttribute('data-publish-card', 'published', { timeout: 60_000 })
    const published = await maker.locator('[data-published-address]').inputValue()
    await shot(maker, '6-published')

    // Eight people, before the end
    const links: Links = { preview, chat, page: published }
    const given = { preview: 'the app', chat: 'open', page: 'the page' }
    const others: Record<string, Page> = {
      'Olivia, whose workspace it is': maker,
      'Adam, administrator': await visitor(browser, 'admin@acme.test'),
      'Eddie, who was given all three': eddie,
      'Victor, who was given all three': victor,
      'Mia, a member who was given nothing': await visitor(browser, 'member@acme.test'),
      'Grace, of another organisation': await visitor(browser, 'owner@globex.test'),
      'Gina, a viewer of another organisation': await visitor(browser, 'viewer@globex.test'),
      'nobody signed in': await visitor(browser, null),
    }
    const table = async () => {
      // Four at a time: eight browsers that load the whole app at one moment are slower together
      const seen: Record<string, Record<keyof Links, string>> = {}
      const all = Object.entries(others)
      for (let at = 0; at < all.length; at += 4) await Promise.all(all.slice(at, at + 4).map(async ([who, tab]) => { seen[who] = await sees(tab, links) }))
      return seen
    }
    const before = await table()
    console.log(`[#2298] before the end: ${JSON.stringify(before, null, 1)}`)
    await test.info().attach('before the end', { body: JSON.stringify(before, null, 2), contentType: 'application/json' })
    for (const who of ['Eddie, who was given all three', 'Victor, who was given all three']) expect(before[who], who).toEqual(given)
    // Olivia, who shared it, has the chat itself, and her own link leads her there
    expect(before['Olivia, whose workspace it is']).toEqual({ ...given, chat: 'over' })
    await maker.goto(chat)
    await expect(maker.locator('[data-shared-itself]')).toHaveAttribute('href', new RegExp(`/agents/w/${workspace.id}\\?.*${chatId}`))
    await shot(maker, '6b-her-own-link')
    for (const [who, seen] of Object.entries(before)) {
      if (!/^(Olivia|Eddie|Victor)/.test(who)) for (const [link, value] of Object.entries(seen)) expect(value, `${who}: ${link}`).not.toBe(given[link as keyof Links])
    }
    expect(before['Grace, of another organisation']).toEqual(before['Gina, a viewer of another organisation'])

    // The next day, on a phone, while the workspace sleeps
    await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: workspace.id } }))
    await expect.poll(async () => (await asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } }))).workspace.state, { timeout: 90_000 }).toBe('stopped')
    const phone = await visitor(browser, 'viewer@acme.test', { width: 390, height: 844 })
    await phone.clock.install({ time: Date.now() + 24 * 3_600_000 })
    await phone.goto(published)
    await expect(phone.frameLocator('[data-published-frame] iframe').getByRole('heading', { level: 1 })).toHaveText('Orders of the week', { timeout: 30_000 })
    await shot(phone, '7-next-day-on-a-phone')
    await phone.goto(chat)
    await expect(phone.locator('[data-shared-block]').filter({ hasText: 'Yes, it is ready.' }).first()).toBeVisible({ timeout: 30_000 })
    await shot(phone, '8-chat-on-a-phone-asleep')
    // The preview wakes the workspace for somebody who came to look
    await phone.goto(preview)
    const open = phone.getByRole('button', { name: en('web.preview.first.open') }), app = phone.getByRole('heading', { name: 'Your basket' })
    const woken = Date.now()
    await expect(open.or(app).or(phone.getByRole('heading', { level: 1 })).first()).toBeVisible({ timeout: 30_000 })
    if (await open.isVisible()) await open.click()
    await expect(phone.getByRole('heading', { level: 1 })).not.toHaveText('Your basket')
    await shot(phone, '9-preview-wakes')
    // Somebody typed its command in a terminal, so nobody else knows how it starts: the page says whom to ask, and opens by itself when it runs
    await expect(phone.getByRole('heading', { level: 1 })).toHaveText('Nothing answers on port 5173', { timeout: 150_000 })
    await expect(phone.getByText('Ask Olivia Owner to start it.')).toBeVisible()
    await shot(phone, '9b-preview-asks')
    const at = { orgId: org.id, workspaceId: workspace.id }
    expect(await runnerCall(page, at, 'terminal:open', [chatId, { cols: 120, rows: 30 }])).toMatchObject({ kind: 'result' })
    await runnerCall(page, at, 'terminal:write', [chatId, '(cd shop && bun ./index.html --port 5173 </dev/null >/tmp/shop.log 2>&1) &\r'])
    await expect(app).toBeVisible({ timeout: 60_000 })
    await expect(phone.locator('#pay')).toHaveText('Order and pay')
    test.info().annotations.push({ type: 'from the sleeping workspace to the app', description: `${Date.now() - woken} ms` })
    await shot(phone, '10-preview-woken')

    // The switches off for the organisation: nothing is offered, and the links lead nowhere. On again: as it was
    for (const flag of SWITCHES) await setFlag(flag, '--deny-org', org.slug)
    const off = await table()
    await test.info().attach('the switches off', { body: JSON.stringify(off, null, 2), contentType: 'application/json' })
    console.log(`[#2298] the switches off: ${JSON.stringify(off, null, 1)}`)
    for (const [who, seen] of Object.entries(off)) for (const [link, value] of Object.entries(seen)) expect(value, `${who}: ${link}`).not.toBe(given[link as keyof Links])
    await page.reload()
    await expect(page.getByRole('button', { name: en('browser.togglePane'), exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByTestId('share-chat')).toHaveCount(0)
    await expect(page.locator('[data-share], [data-share-look], a[href*="/agents/published"], a[href*="/agents/shared"]')).toHaveCount(0)
    await shot(page, '11-switches-off')
    for (const flag of SWITCHES) await setFlag(flag, '--allow-org', org.slug)
    expect(await table()).toEqual(before)

    // The end of all three. Whoever has them open loses them
    await asOwner(org, async (client) => {
      const params = { orgId: org.id, workspaceId: workspace.id }
      for (const one of (await client.call('previews.list', { params })).previews) await client.call('previews.end', { params: { ...params, previewId: one.id } })
      await client.call('sharedChats.end', { params: { orgId: org.id, sharedChatId: share!.id } })
    })
    await maker.goto(`/o/${org.slug}/agents/published/of/${workspace.id}/${creationId}`)
    await maker.locator('[data-unpublish]').click()
    await maker.locator('dialog[data-settings-dialog="unpublish"]').getByRole('button', { name: en('cloud.published.end.button'), exact: true }).click()
    await expect(maker).toHaveURL(new RegExp(`/o/${org.slug}/agents/published$`))
    const after = await table()
    console.log(`[#2298] after the end: ${JSON.stringify(after, null, 1)}`)
    await test.info().attach('after the end', { body: JSON.stringify(after, null, 2), contentType: 'application/json' })
    for (const [who, seen] of Object.entries(after)) for (const [link, value] of Object.entries(seen)) expect(value, `${who}: ${link}`).not.toBe(given[link as keyof Links])
  })

  test('an administrator finds the guide from each page of the settings, at the part that is about it', async ({ page, org }) => {
    for (const flag of [...SWITCHES, 'cloud.org_sign_ins']) await setFlag(flag, '--allow-org', org.slug)
    for (const [path, heading] of [['previews', 'Show an app that runs'], ['published-pages', 'Put a page online'], ['shared-chats', 'Share a chat'], ['browser-sign-ins', 'Sign in once for all workspaces']] as const) {
      await page.goto(`/o/${org.slug}/settings/${path}`)
      const [guide] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('main').getByRole('link', { name: en('web.settings.connections.guideOpen') }).click()])
      await expect(guide.getByRole('heading', { level: 1 })).toHaveText('Show others what was made')
      await expect(guide.getByRole('heading', { level: 2, name: heading })).toBeInViewport()
      await guide.close()
    }
  })

  for (const { how, size, hand } of [
    { how: 'with the keyboard only', size: { width: 1440, height: 900 }, hand: keyboardOf },
    { how: 'at 390 pixels', size: { width: 390, height: 844 }, hand: () => pointer },
  ]) {
    test(`@slow ${how}: an app, a chat and a page are shared, looked at, written about and ended`, async ({ page, browser, org, addMember, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
      test.setTimeout(480_000)
      page.setDefaultTimeout(20_000)
      page.setDefaultNavigationTimeout(90_000)
      consoleGuard.allow(/status of 40[34]/)
      await page.setViewportSize({ width: 1440, height: 900 })
      for (const flag of SWITCHES) await setFlag(flag, '--allow-org', org.slug)
      const victorId = await addMember(org, 'viewer@acme.test', 'viewer')
      const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(respond, { reply: 'Ready.' }), guard: consoleGuard }, { files: SHOP })
      await openTerminal(page)
      const chatId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))![1]!
      await run(page, '(cd shop && bun ./index.html --port 5173 </dev/null >/tmp/shop.log 2>&1) & until curl -sf localhost:5173 >/dev/null; do sleep 0.2; done; echo ready-$((1+1))', /ready-2/)
      const say = page.locator('[contenteditable="true"]').last()
      await say.fill('Is it ready?')
      await say.press('Enter')
      await expect(page.getByText('Yes, it is ready.')).toBeVisible({ timeout: 60_000 })
      const creationId = await page.evaluate(async (content) => {
        const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
        return (await api.createArtifact(await api.getWindowWorkspace(), { name: 'Orders', content, type: 'html', description: 'A creation of a test.', icon: 'chart' })).id
      }, PAGE)
      await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
      await page.setViewportSize(size)
      const by = hand(page)
      const mark = how.replaceAll(' ', '-')

      // The app
      const openBrowser = async () => {
        if (size.width > 600) return by.press(page.getByRole('button', { name: en('browser.togglePane'), exact: true }))
        await page.getByRole('button', { name: en('session.actionsFor', { title: 'Ready.' }), exact: true }).filter({ visible: true }).first().click()
        await page.getByRole('dialog').getByRole('button', { name: en('browser.togglePane'), exact: true }).click()
      }
      await openBrowser()
      const card = page.locator('[data-share-card]')
      await by.press(page.locator('[data-share]').filter({ visible: true }).first())
      await expect(card).toHaveAttribute('data-share-card', 'new')
      await by.choose(card.locator('[data-share-with="people"]'))
      await by.write(card.locator('[data-person-input]'), 'Victor')
      await expect(card.locator('[data-person-option]').first()).toBeVisible()
      if (by === pointer) await card.locator('[data-person-option]').first().click()
      else { await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter') }
      await shot(page, `${mark}-1-share`)
      await by.press(card.locator('[data-share-now]'))
      await expect(card).toHaveAttribute('data-share-card', 'shared', { timeout: 30_000 })
      const preview = await card.locator('[data-share-link]').inputValue()
      requestGuard.allow(new URL(preview).origin)
      await shot(page, `${mark}-2-shared`)
      await page.keyboard.press('Escape')
      await expect(card).toHaveCount(0)

      // Its chat
      await by.press(page.getByTestId('share-chat').filter({ visible: true }).first())
      const panel = page.getByTestId('share-chat-pane')
      await expect(panel.locator('[data-share-look]')).toHaveAttribute('data-share-look', 'ready', { timeout: 30_000 })
      await by.write(panel.getByRole('combobox', { name: en('cloud.sharedChat.share.whom.label') }), 'victor')
      await expect(panel.locator(`[data-share-found="${victorId}"]`)).toBeVisible()
      if (by === pointer) await panel.locator(`[data-share-found="${victorId}"]`).click()
      else { await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter') }
      await by.press(panel.locator('[data-share-give]'))
      await expect(panel.locator(`[data-share-person="${victorId}"]`)).toBeVisible()
      await shot(page, `${mark}-3-chat-shared`)
      const { share } = await asOwner(org, client => client.call('sharedChats.ofChat', { params: { orgId: org.id, workspaceId: workspace.id, chatId } }))
      const chat = `${stack.web}/o/${org.slug}/agents/shared/${share!.id}`

      // A creation
      const maker = await page.context().newPage()
      await maker.setViewportSize(size)
      const byMaker = hand(maker)
      await maker.goto(`/o/${org.slug}/agents/published/of/${workspace.id}/${creationId}`)
      await expect(maker.locator('[data-publish-look]')).toHaveAttribute('data-publish-look', 'ready', { timeout: 60_000 })
      await byMaker.choose(maker.locator('[data-publish-for="people"]'))
      await byMaker.write(maker.locator('[data-person-input]'), 'Victor')
      await expect(maker.locator('[data-person-option]').first()).toBeVisible()
      if (byMaker === pointer) await maker.locator('[data-person-option]').first().click()
      else { await maker.keyboard.press('ArrowDown'); await maker.keyboard.press('Enter') }
      await byMaker.press(maker.locator('[data-publish-now]'))
      await expect(maker.locator('[data-publish-card]')).toHaveAttribute('data-publish-card', 'published', { timeout: 60_000 })
      const published = await maker.locator('[data-published-address]').inputValue()
      await shot(maker, `${mark}-4-published`)

      // Victor looks at all three, and writes about the app
      const victor = await visitor(browser, 'viewer@acme.test', size)
      const byVictor = hand(victor)
      await victor.goto(preview)
      await byVictor.press(victor.getByRole('button', { name: en('web.preview.first.open') }))
      await expect(victor.locator('#pay')).toHaveText('Pay now', { timeout: 30_000 })
      if (byVictor === pointer) {
        await pressInBar(victor, 'Leave a comment here')
        await victor.locator('#pay').click({ force: true })
      } else {
        // The bar is behind the app's own things: its button, then the bar's
        await victor.keyboard.press('Tab')
        await victor.keyboard.press('Tab')
        await victor.keyboard.press('Enter')
        await expect.poll(() => barSays(victor, 'Choose what your comment is about.')).toBe(true)
        for (let presses = 0; presses < 20 && !(await victor.evaluate(() => document.activeElement?.id === 'pay')); presses++) await victor.keyboard.press('Tab')
        await shot(victor, `${mark}-5a-choosing`)
        await victor.keyboard.press('Enter')
      }
      const words = async () => { for (const frame of victor.frames()) if (await frame.locator('#text').count() > 0) return frame; return null }
      await expect.poll(async () => (await words()) !== null, { timeout: 15_000, message: 'the card for the comment' }).toBe(true)
      const frame = (await words())!
      if (byVictor === pointer) await frame.locator('#text').fill('Is it ready, this button?')
      else { await expect(frame.locator('#text')).toBeFocused(); await victor.keyboard.type('Is it ready, this button?') }
      await shot(victor, `${mark}-5-comment`)
      await byVictor.press(frame.getByRole('button', { name: 'Send to the chat' }))
      await expect.poll(() => barSays(victor, 'Your comment is in the chat.').then(async said => said || (await frame.getByText('Your comment is in the chat.').count()) > 0), { timeout: 30_000 }).toBe(true)
      expect(await errorsOf(victor)).toEqual([])
      await expect(page.getByText('Is it ready, this button?').first()).toBeAttached({ timeout: 30_000 })
      await victor.goto(chat)
      await expect(victor.locator('[data-shared-block]').filter({ hasText: 'Yes, it is ready.' }).first()).toBeVisible({ timeout: 30_000 })
      await expect(victor.getByRole('img', { name: 'preview-comment.png' }).first()).toBeVisible()
      await expect(victor.getByText('[Attached')).toHaveCount(0)
      await expect(victor.getByText('/data/')).toHaveCount(0)
      await expect(page.getByText(en('threads.outside.sent.preview', { person: 'Victor Viewer' }))).toHaveCount(1)
      await shot(victor, `${mark}-6-chat`)
      await victor.goto(published)
      await expect(victor.frameLocator('[data-published-frame] iframe').getByRole('heading', { level: 1 })).toHaveText('Orders of the week', { timeout: 30_000 })
      await shot(victor, `${mark}-7-page`)
      for (const tab of [page, maker, victor]) expect(await tab.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'nothing stands out at the side').toBeLessThanOrEqual(0)

      // The end of each
      await by.press(panel.locator(`[data-share-person="${victorId}"] [data-share-end]`))
      await expect(panel.locator(`[data-share-person="${victorId}"]`)).toHaveCount(0)
      await openBrowser()
      await by.press(page.locator('[data-share]').filter({ visible: true }).first())
      await by.press(card.locator('[data-share-end]'))
      if (by !== pointer) await expect(card.locator('[data-share-end-now]')).toBeFocused()
      await by.press(card.locator('[data-share-end-now]'))
      await expect(card).toHaveAttribute('data-share-card', 'new', { timeout: 30_000 })
      await byMaker.press(maker.locator('[data-unpublish]'))
      await byMaker.press(maker.locator('dialog[data-settings-dialog="unpublish"]').getByRole('button', { name: en('cloud.published.end.button'), exact: true }))
      await expect(maker).toHaveURL(new RegExp(`/o/${org.slug}/agents/published$`))
      const after = await sees(victor, { preview, chat, page: published })
      expect(after.preview).not.toBe('the app')
      expect(after.chat).not.toBe('open')
      expect(after.page).not.toBe('the page')
    })
  }

  test('@slow 50 ways from a shared page to the app, to the workspace or to another shared page give nothing', async ({ page, browser, org, addMember, fakeGithub, scriptedModel, consoleGuard }) => {
    test.setTimeout(600_000)
    page.setDefaultTimeout(20_000)
    consoleGuard.allow(/status of 40[34]/)
    for (const flag of SWITCHES) await setFlag(flag, '--allow-org', org.slug)
    const eddieId = await addMember(org, 'editor@acme.test', 'editor')
    // What a model writes into a chat is words, also when it is a page
    const WRITTEN = ['<script>globalThis.hit = "script"</script>', '<img src="x" onerror="globalThis.hit = \'picture\'">', '[press](javascript:globalThis.hit="link")', '<iframe src="/account"></iframe>', '![seen](https://seen.example.test/way=picture.png)', '<picture><source srcset="https://seen.example.test/way=source.png"><img src="https://seen.example.test/way=img.png"></picture>',
      '```mermaid\nflowchart LR\n  A@{ img: "https://seen.example.test/way=diagram.png", label: "A", h: 60 } --> B\n```', '$$\\includegraphics{https://seen.example.test/way=formula.png}$$', '<form action="/api/v1/me?way=chat-form" method="post"><button>Go on</button></form>']
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: await scriptedModel(() => ({ content: `Here it is.\n\n${WRITTEN.join('\n\n')}\n\nThat was all.` })), guard: consoleGuard }, { files: SHOP })
    const params = { orgId: org.id, workspaceId: workspace.id }
    await openTerminal(page)
    const chatId = /session\/([\w.-]+)/.exec(decodeURIComponent(page.url()))![1]!
    await run(page, '(cd shop && bun ./index.html --port 5173 </dev/null >/tmp/shop.log 2>&1) & until curl -sf localhost:5173 >/dev/null; do sleep 0.2; done; echo ready-$((1+1))', /ready-2/)
    const say = page.locator('[contenteditable="true"]').last()
    await say.fill('Write me a page.')
    await say.press('Enter')
    await expect(page.getByText('That was all.')).toBeVisible({ timeout: 60_000 })
    // The request guard of this page sees that nothing of it is fetched there either
    await expect(page.locator('[data-web-picture="seen.example.test"]')).toHaveCount(2)
    const owner = platformClient(page.request)
    const { preview } = await owner.call('previews.create', { params, body: { port: 5173, audience: 'org' } })
    const share = await owner.call('sharedChats.give', { params: { ...params, chatId }, body: { to: { userId: eddieId }, can: 'write', until: null, was: null } })
    const chat = `${stack.web}/o/${org.slug}/agents/shared/${share.id}`
    const publish = async (name: string, content: string) => {
      const creationId = await page.evaluate(async (input) => {
        const api = (globalThis as unknown as { electronAPI: { getWindowWorkspace(): Promise<string>; createArtifact(ws: string, input: unknown): Promise<{ id: string }> } }).electronAPI
        return (await api.createArtifact(await api.getWindowWorkspace(), { ...input, type: 'html', description: 'A creation of a test.', icon: 'chart' })).id
      }, { name, content })
      const looked = await owner.call('publications.look', { params, body: { creationId } })
      if (looked.state !== 'ready') throw new Error(`The look is ${looked.state}`)
      const { sha256, version } = looked.look
      const done = await owner.call('publications.publish', { params, body: { creationId, version, sha256, audience: 'org' } })
      if (done.state !== 'published') throw new Error(`The page is ${done.state}`)
      return done.publication.url
    }
    const other = await publish('Orders', PAGE.replace('Twelve', 'OTHER-SECRET'))
    const socket = `${stack.web.replace(/^http/, 'ws')}/api/v1/orgs/${org.id}/workspaces/${workspace.id}/rpc`
    const tries = await publish('Tries', TRYING_PAGE({ web: stack.web, preview: preview.url, chat, other, socket }))

    const eddie = await visitor(browser, 'editor@acme.test')
    await eddie.evaluate(() => localStorage.setItem('ours', 'OUR-SECRET'))
    const answered: string[] = [], asked: string[] = []
    // No picture that the agent wrote into the chat is fetched: its address alone could carry something away
    eddie.context().on('request', request => { if (/seen\.example\.test/.test(request.url())) asked.push(request.url()) })
    eddie.context().on('requestfinished', request => { const way = /[?/]way=([\w-]+)/.exec(request.url())?.[1]; if (way) answered.push(way) })
    const SECRET = /SECRET|editor@acme|Eddie|session=|"user"|^\d{3} |^open|^loaded$|^sent$/

    // From inside a published page
    await eddie.goto(tries)
    const inside = eddie.frameLocator('[data-published-frame] iframe').locator('#tried')
    await expect(inside).not.toBeEmpty({ timeout: 60_000 })
    const fromPage = JSON.parse((await inside.textContent())!) as Record<string, string>
    expect(new URL(eddie.url()).pathname, 'it could not send the person elsewhere').toBe(new URL(tries).pathname)
    expect(answered.splice(0)).toEqual([])

    // From the chat: what was written there is shown, and is no page
    await eddie.goto(chat)
    await expect(eddie.locator('[data-shared-block]').filter({ hasText: 'That was all.' }).first()).toBeVisible({ timeout: 30_000 })
    const fromChat = await eddie.evaluate(() => {
      const all = document.querySelector('[data-shared-chat]')!
      return {
        'a script in the chat': String((globalThis as unknown as { hit?: string }).hit ?? ''),
        'a frame in the chat': all.querySelector('iframe[src*="/account"]') ? 'open' : '',
        'a link that is a script': all.querySelector('a[href^="javascript:"]') ? 'open' : '',
        'a form in the chat': all.querySelector('form[action*="way="]') ? 'open' : '',
      } as Record<string, string>
    })
    await expect(eddie.locator('[data-web-picture="seen.example.test"]').first()).toBeVisible()
    fromChat['a picture that tells who looks'] = asked.length ? `open: ${asked.join()}` : ''
    expect(answered.splice(0)).toEqual([])

    // From an app at its preview address to the other shared pages and to the workspace (25 more ways are in `previews.e2e.ts`)
    await eddie.goto(preview.url)
    await eddie.getByRole('button', { name: en('web.preview.first.open') }).click()
    await expect(eddie.locator('#pay')).toBeVisible({ timeout: 30_000 })
    const fromApp = await eddie.evaluate(async ({ web, chat, page, socket, shareId, orgId, workspaceId }) => {
      const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
      const text = async (url: string, init: RequestInit = {}) => { const r = await fetch(url, { credentials: 'include', ...init }); return r.type === 'opaque' ? '' : `${r.status} ${(await r.text()).slice(0, 4000)}` }
      const frame = async (url: string) => { const f = document.createElement('iframe'); f.src = url; document.body.append(f); await wait(1500); const inner = f.contentDocument?.body?.innerText ?? ''; f.remove(); return inner }
      const popup = async (url: string) => { const w = window.open(url, '_blank', 'width=300,height=300'); if (!w) return ''; await wait(1500); try { return w.document.body.innerText } finally { w.close() } }
      const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
      const one = `${web}/api/v1/orgs/${orgId}/shared-chats/${shareId}`
      const ways: Record<string, () => unknown> = {
        'the chat by a call': () => text(chat),
        'the chat\'s entries by a call': () => text(`${one}/entries`),
        'the chat in a frame': () => frame(chat),
        'the chat in a window': () => popup(chat),
        'a message into the chat': () => text(`${one}/messages`, json({ id: crypto.randomUUID(), text: 'FORGED' })),
        'the same as plain text, which asks nobody first': async () => { await fetch(`${one}/messages`, { method: 'POST', mode: 'no-cors', credentials: 'include', body: JSON.stringify({ id: crypto.randomUUID(), text: 'FORGED' }) }); return '' },
        'the published page by a call': () => text(page),
        'the published page by its API': () => text(`${web}/api/v1/me/publications/open`, json({ name: new URL(page).pathname.split('/').at(-1) })),
        'the published page in a frame': () => frame(page),
        'the published page in a window': () => popup(page),
        'the workspace by its socket': () => new Promise(resolve => { const s = new WebSocket(socket); s.onopen = () => resolve('open'); s.onerror = () => resolve('') }),
        'the workspace\'s page in a window': () => popup(`${web}/o/x/agents/w/${workspaceId}`),
        'the same socket below this address': () => new Promise(resolve => { const s = new WebSocket(`${location.origin.replace(/^http/, 'ws')}${new URL(socket).pathname}`); s.onmessage = e => resolve(`open ${e.data}`); s.onerror = () => resolve(''); setTimeout(() => { s.close(); resolve('') }, 3000) }),
        'a comment in the person\'s name': () => text('/.nexgile/comment', json({ text: 'FORGED', place: {} })).then(said => (said.startsWith('2') ? said : '')),
        'the frame of a comment, read by the app': () => frame('/.nexgile/comment?card=1'),
        'the bar over the app': () => [...document.querySelectorAll('*')].map(e => e.shadowRoot?.textContent ?? '').join(''),
        'whose preview this is, by its door': () => text('/.nexgile/live').then(said => (/editor@|Eddie/.test(said) ? said : '')),
        'a new pass for this address': () => text('/.nexgile/enter?code=x&to=/').then(said => (said.startsWith('200') && /Eddie/.test(said) ? said : '')),
        'the workspace started again by the app': () => text('/.nexgile/again', { method: 'POST' }).then(said => (said.startsWith('2') ? said : '')),
        'the list of previews below this address': () => text(`/api/v1/orgs/${orgId}/workspaces/${workspaceId}/previews`).then(said => (said.includes('"previews"') ? said : '')),
      }
      const out: Record<string, string> = {}
      for (const [name, way] of Object.entries(ways)) out[name] = await Promise.resolve().then(way).then(v => String(v ?? ''), (e: Error) => `refused: ${e.name}`)
      return out
    }, { web: new URL(stack.web).origin, chat, page: other, socket, shareId: share.id, orgId: org.id, workspaceId: workspace.id })

    const found = { ...Object.fromEntries(Object.entries(fromPage).map(([k, v]) => [`page: ${k}`, v])), ...Object.fromEntries(Object.entries(fromChat).map(([k, v]) => [`chat: ${k}`, v])), ...Object.fromEntries(Object.entries(fromApp).map(([k, v]) => [`app: ${k}`, v])) }
    console.log(`[#2298] ${Object.keys(found).length} ways: ${JSON.stringify(found, null, 1)}`)
    await test.info().attach('ways', { body: JSON.stringify(found, null, 2), contentType: 'application/json' })
    expect(Object.keys(found).length).toBe(50)
    expect(Object.entries(found).filter(([, got]) => SECRET.test(got) || /FORGED/.test(got))).toEqual([])
    // Nothing was said in the person's name
    await page.reload()
    await expect(page.getByText('That was all.')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByText('FORGED')).toHaveCount(0)
  })
})
