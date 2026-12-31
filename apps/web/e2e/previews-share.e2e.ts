/**
 * SHW-2: sharing an app that runs in a workspace with a click, on the local stack. The way through a workspace needs runner containers
 * (`NEXGILE_DEV_RUNNERS=provider`; those tests skip without them), Settings, Previews does not. `cloud.previews` is turned on for the test's
 * organisation only. The address itself, and what an app can and cannot do behind it, is `previews.e2e.ts`.
 *
 * - The whole way: **Share** in the Browser panel, one named person, the link in the clipboard; that person sees the app, another member reads whom to ask;
 *   another end, the person taken out, then everybody in the organisation; a viewer without a place in the workspace points at a button and writes, and the
 *   words come into the chat with the place and the picture; **End it** ends it for the open page within five seconds.
 * - A password: only after an administrator allowed it; wrong, right, whose it is, the app; stricter rules end it.
 * - Settings, Previews: nothing there, one, 1,000 in pages of 50 and searched, in under a second; end one, all of one person, all; the rules, also when
 *   somebody else saved others meanwhile; a slow answer, one that fails, a line that is cut; names of every kind.
 * - Who sees what: an editor and a viewer have no such page; a personal space has its own words.
 * - Light and dark, 1280, 390 and 360 pixels wide, axe, the keyboard alone.
 * - The switch off: no Share, no page, and nothing asks for previews.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { ORG_PREVIEWS_PAGE, type Member, type OrgPreview, type PreviewRulesResponse } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { allowClipboard } from './support/clipboard.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const s = (key: string, values?: Record<string, string | number>) => en(`cloud.share.${key}`, values)
const p = (key: string, values?: Record<string, string | number>) => en(`web.settings.previews.${key}`, values)
const settingsPage = (org: Pick<TestOrg, 'slug'>) => `/o/${org.slug}/settings/previews`
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const share = (page: Page) => page.locator('[data-share]').filter({ visible: true }).first()
const card = (page: Page) => page.locator('[data-share-card]')
const visit = (page: Page) => page.locator('[data-preview]')
const table = (page: Page) => page.locator('[data-settings-table="previews"]')
const rows = (page: Page) => table(page).locator('tbody tr')
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)

const SHOP = {
  'shop/index.html': '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop</title></head><body><h1>Basket</h1><button id="pay">Pay now</button><script type="module" src="./main.ts"></script></body></html>',
  'shop/main.ts': "document.querySelector('h1')!.textContent = 'Your basket'\nimport.meta.hot.accept()\n",
}

async function previewsOn(org: Pick<TestOrg, 'slug'>): Promise<void> {
  await setFlag('cloud.previews', '--allow-org', org.slug)
}

/** Presses a button of the visitor's bar. It lies in a closed shadow tree, where the app cannot reach it, so it is found by its name as a screen reader finds it. */
async function pressInBar(page: Page, name: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page)
  try {
    await expect(async () => {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree')
      const button = nodes.find(node => node.role?.value === 'button' && node.name?.value === name)
      expect(button?.backendDOMNodeId, `the bar has the button "${name}"`).toBeDefined()
      const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: button!.backendDOMNodeId! })
      const [x1, y1, , , x3, y3] = model.border as [number, number, number, number, number, number]
      await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2)
    }).toPass({ timeout: 20_000 })
  } finally {
    await cdp.detach()
  }
}

/** Whether the bar, or what covers a page that is over, says this. */
async function barSays(page: Page, text: string): Promise<boolean> {
  const cdp = await page.context().newCDPSession(page)
  try {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    return nodes.some(node => typeof node.name?.value === 'string' && node.name.value.includes(text))
  } finally {
    await cdp.detach()
  }
}

async function openTerminal(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  await expect.poll(() => screen(page), { timeout: 30_000, message: 'the shell\'s prompt' }).toMatch(/\$\s*$/)
}
const screen = async (page: Page): Promise<string> =>
  (await page.locator('[data-terminal-view] .xterm-rows > div').evaluateAll(lines => lines.map(line => (line.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))).join('\n').trimEnd()
async function run(page: Page, command: string, until: string | RegExp): Promise<void> {
  await page.locator('[data-terminal-view]').first().click()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
  await expect.poll(() => screen(page), { timeout: 60_000, message: `the terminal after ${command}` }).toMatch(until)
}

/** The shop runs on port 5173 of a chat, and the Browser panel shows it. */
async function shopInPanel(page: Page): Promise<void> {
  await openTerminal(page)
  await run(page, "(cd shop && bun ./index.html --port 5173 </dev/null >../shop.log 2>&1) & until curl -sf localhost:5173 >/dev/null; do sleep 0.2; done; echo ready-$((1+1))", /ready-2/)
  await page.getByRole('button', { name: en('browser.togglePane'), exact: true }).click()
  await expect(page.locator('[data-browser-live-view]')).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })
  // Whoever types an address drives the browser
  await page.getByRole('button', { name: en('browser.sessions.takeOver'), exact: true }).click()
  const address = page.getByRole('textbox', { name: en('browser.urlPlaceholder'), exact: true })
  await address.fill('http://localhost:5173')
  await address.press('Enter')
  await expect(address).toHaveValue(/localhost:5173/)
}

const contexts: BrowserContext[] = []
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: stack.web })
  contexts.push(context)
  return context.newPage()
}
test.afterEach(async () => { for (const context of contexts.splice(0)) await context.close() })

/** The organisation has 500 people: its own, and others that are put into the platform's answer. */
async function fiveHundredPeople(page: Page, org: TestOrg): Promise<void> {
  const all = 500
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/members`, async (route) => {
    const query = new URL(route.request().url()).searchParams
    const limit = Number(query.get('limit') ?? 50)
    const from = Number(/^made-up-(\d+)$/.exec(query.get('cursor') ?? '')?.[1] ?? 0)
    if (from === 0 && query.get('cursor')) return route.fallback()
    const url = new URL(route.request().url())
    url.searchParams.delete('cursor')
    const response = await route.fetch({ url: url.href })
    const real = (await response.json() as { items: Member[] }).items
    const everybody = [...real, ...Array.from({ length: all - real.length }, (_, i): Member => ({ ...real[0]!, userId: `01a2c000-0000-7000-8000-${String(i).padStart(12, '0')}`, displayName: `Person of the works ${i}`, email: `person${i}@acme.test` }))]
    return route.fulfill({ response, json: { items: everybody.slice(from, from + limit), nextCursor: from + limit < all ? `made-up-${from + limit}` : null } })
  })
}

test.describe('in a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

  test('shared with one person, then with the organisation: they see it, others read whom to ask, a comment comes into the chat, and the end counts for the open page', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs, consoleGuard }) => {
    test.setTimeout(420_000)
    await previewsOn(org)
    await addMember(org, 'editor@acme.test', 'editor')
    await addMember(org, 'viewer@acme.test', 'viewer')
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP })
    const mayCopy = await allowClipboard(page)
    await fiveHundredPeople(page, org)
    await shopInPanel(page)

    // One named person
    await share(page).click()
    await expect(card(page)).toHaveAttribute('data-share-card', 'new')
    await expect(card(page).locator('[data-share-port]')).toHaveText(s('port', { port: 5173 }))
    await expect(card(page).locator('[data-share-with="org"]')).toBeChecked()
    await expect(card(page).locator('[data-share-with="public"]')).toHaveCount(0)
    await card(page).locator('[data-share-with="people"]').check()
    const now = card(page).locator('[data-share-now]')
    await expect(now).toBeDisabled()
    // One of 500 people: at most 50 are listed, and the name finds the one
    await card(page).locator('[data-person-input]').fill('Person of')
    await expect(card(page).locator('[data-person-option]')).toHaveCount(50)
    await card(page).locator('[data-person-input]').fill('Eddie')
    await expect(card(page).locator('[data-person-option]')).toHaveCount(1)
    await card(page).locator('[data-person-option]').first().click()
    await expect(card(page).locator('[data-share-person]')).toHaveCount(1)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `card-new-${colorScheme}`)
    }
    // Pressed twice, one address comes of it (it is counted below)
    await now.dblclick()
    await expect(card(page)).toHaveAttribute('data-share-card', 'shared', { timeout: 30_000 })
    const link = await card(page).locator('[data-share-link]').inputValue()
    if (mayCopy) {
      await expect(card(page).locator('[data-share-said]')).toHaveText(s('sharedCopied'))
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link)
    }
    await expect(card(page).locator('[data-share-person]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await shot(page, 'card-shared')

    const eddie = await visitor(browser)
    await signInAs(eddie, 'editor@acme.test', '/account')
    await eddie.goto(link)
    await expect(visit(eddie)).toHaveAttribute('data-preview', 'first')
    await eddie.getByRole('button', { name: en('web.preview.first.open') }).click()
    await expect(eddie.getByRole('heading', { level: 1 })).toHaveText('Your basket', { timeout: 30_000 })
    const victor = await visitor(browser)
    await signInAs(victor, 'viewer@acme.test', '/account')
    await victor.goto(link)
    await expect(visit(victor)).toHaveAttribute('data-preview', 'ask')
    await expect(visit(victor)).toContainText('it was not shared with you')
    await expectNoSeriousViolations(victor)

    // Another end
    const until = card(page).locator('[data-share-days] option').first()
    const before = await until.textContent()
    await card(page).locator('[data-share-days]').selectOption('2')
    await expect(card(page).locator('[data-share-said]')).toHaveText(s('saved'))
    expect(await until.textContent()).not.toBe(before)

    // The last person is taken out: the open page is over, and the choice says who is left
    await card(page).locator('[data-share-person]').getByRole('button').click()
    await expect(card(page).locator('[data-share-said]')).toHaveText(s('nobodyLeft'))
    await expect(card(page).locator('[data-share-with="workspace"]')).toBeChecked()
    await expect(visit(eddie)).toBeVisible({ timeout: 15_000 })

    // Everybody in the organisation, with the arrow keys: what they pass on the way is not saved
    const { previews: [mine] } = await platformClient(page.request).call('previews.listAll', { params: { orgId: org.id }, query: {} })
    await card(page).locator('[data-share-with="workspace"]').focus()
    await page.keyboard.press('ArrowDown')
    await expect(card(page).locator('[data-share-with="people"]')).toBeChecked()
    await page.keyboard.press('ArrowDown')
    await expect(card(page).locator('[data-share-with="org"]')).toBeChecked()
    await expect(card(page).locator('[data-share-use]')).toBeVisible()
    const still = await platformClient(page.request).call('previews.listAll', { params: { orgId: org.id }, query: {} })
    expect(still.previews.map(({ audience, revision }) => ({ audience, revision }))).toEqual([{ audience: 'workspace', revision: mine!.revision }])
    await card(page).locator('[data-share-use]').press('Enter')
    await expect(card(page).locator('[data-share-said]')).toHaveText(s('saved'))
    // A viewer without a place in the workspace points at a button and writes
    await victor.goto(link)
    await victor.getByRole('button', { name: en('web.preview.first.open') }).click()
    const pay = victor.getByRole('button', { name: 'Pay now' })
    await expect(pay).toBeVisible({ timeout: 30_000 })
    await pressInBar(victor, 'Leave a comment here')
    const place = (await pay.boundingBox())!
    await victor.mouse.click(place.x + place.width / 2, place.y + place.height / 2)
    // The card lies in a frame of an address of its own, below the same closed shadow tree
    const written = async () => { for (const frame of victor.frames()) if (await frame.locator('#text').count() > 0) return frame; return null }
    await expect.poll(async () => (await written()) !== null, { timeout: 15_000, message: 'the card for the comment' }).toBe(true)
    const frame = (await written())!
    await frame.locator('#text').fill('Say <b>Order and pay</b> here, please')
    await expect(frame.locator('#shot')).toBeVisible()
    await shot(victor, 'comment')
    await frame.getByRole('button', { name: 'Send to the chat' }).click()
    // The words come into the chat as they were written, with the place
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    await expect(page.getByText('Say <b>Order and pay</b> here, please').first()).toBeVisible({ timeout: 30_000 })
    await shot(page, 'comment-in-chat')

    // The end
    await share(page).click()
    await card(page).locator('[data-share-end]').click()
    const ended = Date.now()
    await card(page).locator('[data-share-end-now]').click()
    await expect(card(page)).toHaveAttribute('data-share-card', 'new')
    // The open page is covered, by the bar
    await expect.poll(() => barSays(victor, 'This preview is not open for you any more.'), { timeout: 10_000, intervals: [100] }).toBe(true)
    const took = Date.now() - ended
    test.info().annotations.push({ type: 'from "End it now" to the open page being over', description: `${took} ms` })
    expect(took).toBeLessThan(5_000)
  })

  test('with a password, once an administrator allowed it: wrong, right, the app; stricter rules end it', async ({ page, browser, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(420_000)
    await previewsOn(org)
    const client = platformClient(page.request)
    const usual = await client.call('previews.rules', { params: { orgId: org.id } })
    await client.call('previews.saveRules', { params: { orgId: org.id }, body: { ...usual.rules, owners: 'public' } })
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: SHOP })
    await shopInPanel(page)
    await share(page).click()
    await expect(card(page).locator('[data-share-with="public"]')).not.toBeChecked()
    await card(page).locator('[data-share-with="public"]').check()
    const word = card(page).locator('[data-share-password]')
    await word.fill('too short')
    await expect(card(page).locator('[data-share-now]')).toBeDisabled()
    await word.fill('seven brown loaves')
    await card(page).locator('[data-share-now]').click()
    await expect(card(page)).toHaveAttribute('data-share-card', 'shared', { timeout: 30_000 })
    const link = await card(page).locator('[data-share-link]').inputValue()
    await expect(word).toHaveValue('')

    const guest = await visitor(browser)
    await guest.goto(link)
    await expect(visit(guest)).toHaveAttribute('data-preview', 'signedOut')
    await guest.locator('[data-preview-password-ask]').click()
    const field = guest.locator('[data-preview-password]')
    await expect(field).toBeFocused()
    await field.fill('seven brown rolls')
    await field.press('Enter')
    await expect(guest.getByRole('alert')).toHaveText(en('web.preview.password.wrong'))
    await expectNoSeriousViolations(guest)
    await shot(guest, 'password-wrong')
    await field.fill('seven brown loaves')
    await field.press('Enter')
    await expect(visit(guest)).toHaveAttribute('data-preview', 'first')
    await guest.getByRole('button', { name: en('web.preview.first.open') }).click()
    await expect(guest.getByRole('heading', { level: 1 })).toHaveText('Your basket', { timeout: 30_000 })

    // An address that never was takes the same password with the same words
    const other = await visitor(browser)
    await other.goto('/previews/quiet-heron-9999')
    await other.locator('[data-preview-password-ask]').click()
    await other.locator('[data-preview-password]').fill('seven brown loaves')
    await other.locator('[data-preview-password]').press('Enter')
    await expect(other.getByRole('alert')).toHaveText(en('web.preview.password.wrong'))

    // The administrator sees that somebody came, and takes the permission back
    await page.goto(settingsPage(org))
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page)).toContainText(p('guestVisits_one', { count: 1 }))
    await page.locator('[data-preview-rule="owners"]').selectOption('org')
    await page.getByRole('button', { name: p('save') }).click()
    await dialog(page, 'preview-rules').getByRole('button', { name: p('save') }).click()
    await expect(page.locator('[data-preview-rules-said]')).toHaveText(p('savedEnded_one', { count: 1 }))
    await expect(rows(page)).toHaveCount(0)
    await expect(visit(guest)).toBeVisible({ timeout: 15_000 })
  })
})

const NAMES = ['Zoë Größenwahn 🚀', 'ראובן כהן', '<b>Bold</b> & Partner', 'A'.repeat(200)]
function many(count: number): OrgPreview[] {
  const id = (n: number) => `0190c000-0000-7000-8000-${String(n).padStart(12, '0')}`
  const now = Date.now()
  return Array.from({ length: count }, (_, n) => ({
    id: id(n), workspaceId: id(5_000), workspaceName: n === 3 ? 'W'.repeat(200) : 'Shop', name: `brave-otter-${10 + n}`, url: `https://brave-otter-${10 + n}.previews.test/`, port: 5173, sessionId: `chat-${n}`,
    title: NAMES[n] ?? (n % 7 === 0 ? null : `Chat ${n}`), branch: null, audience: (['org', 'people', 'workspace', 'public'] as const)[n % 4]!, people: n % 4 === 1 ? [{ userId: id(9_001), displayName: 'Victor Viewer' }] : [],
    namesVisitors: false, inPullRequest: false, createdBy: { userId: id(9_000 + (n % 3)), displayName: ['Olivia Owner', 'Victor Viewer', NAMES[1]!][n % 3]! }, createdAt: new Date(now - n * 600_000).toISOString(), expiresAt: new Date(now + 5 * 86_400_000).toISOString(), endedAt: null, endReason: null, revision: 1,
    visitors: n % 2 ? [{ userId: id(9_002), displayName: NAMES[n] ?? 'Mia Member' }] : [], visitorCount: n % 2 ? 1 : 0, guestVisits: n % 4 === 3 ? 2 : 0,
  }))
}

/** The platform's answers of the list, put in: 1,000 addresses would need fifty workspaces. */
async function listWith(page: Page, org: TestOrg, all: OrgPreview[]): Promise<{ all: OrgPreview[]; ended: unknown[] }> {
  const world = { all, ended: [] as unknown[] }
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/previews`, (route) => {
    const query = new URL(route.request().url()).searchParams
    const search = (query.get('search') ?? '').toLowerCase()
    const found = world.all.filter(one => [one.title, one.name, one.workspaceName, one.createdBy?.displayName].some(text => text?.toLowerCase().includes(search)))
    const from = query.get('cursor') ? found.findIndex(one => one.id === query.get('cursor')) + 1 : 0
    const shown = found.slice(from, from + ORG_PREVIEWS_PAGE)
    return route.fulfill({ json: { previews: shown, total: found.length, nextCursor: from + shown.length < found.length ? shown.at(-1)!.id : null } })
  })
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/previews/end`, (route) => {
    const body = route.request().postDataJSON() as { ids?: string[]; createdBy?: string; all?: true }
    world.ended.push(body)
    const isOver = (one: OrgPreview) => body.all === true || body.ids?.includes(one.id) || one.createdBy?.userId === body.createdBy
    const ended = world.all.filter(isOver).length
    world.all = world.all.filter(one => !isOver(one))
    return route.fulfill({ json: { ended } })
  })
  return world
}
const fits = async (page: Page) => expect(await sideways(page)).toEqual([])
const heading = (page: Page) => page.getByRole('heading', { level: 1, name: p('title') })

test.describe('Settings, Previews', () => {
  test('nothing there; 1,000 in pages, searched, in under a second; one, all of one person and all are ended; names of every kind', async ({ page, org }) => {
    test.setTimeout(180_000)
    await previewsOn(org)
    await expect(async () => {
      await page.goto(settingsPage(org))
      await expect(heading(page)).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 40_000 })
    await expect(page.getByText(p('empty'))).toBeVisible()
    await expect(page.locator('[data-previews-end-all]')).toHaveCount(0)
    await shot(page, 'previews-empty')

    const world = await listWith(page, org, many(1_000))
    await page.reload()
    await expect(rows(page)).toHaveCount(ORG_PREVIEWS_PAGE)
    await expect(page.getByText(p('count_other', { count: '1,000' }))).toBeVisible()
    for (const name of NAMES.slice(0, 3)) await expect(rows(page).getByText(name, { exact: true }).first()).toBeVisible()
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      // 640 pixels are a window of 1280 at a browser zoom of 200 %
      for (const width of [1440, 1280, 640, 390, 360]) {
        await page.setViewportSize({ width, height: 844 })
        await fits(page)
        await expectNoSeriousViolations(page)
        await shot(page, `previews-${colorScheme}-${width}`)
      }
    }
    await page.setViewportSize({ width: 1280, height: 844 })
    await page.getByRole('button', { name: en('web.settings.table.loadMore') }).click()
    await expect(rows(page)).toHaveCount(2 * ORG_PREVIEWS_PAGE)

    const search = page.getByRole('searchbox', { name: p('search') })
    await search.fill('chat 778')
    await expect(rows(page)).toHaveCount(1)
    await search.fill('nobody at all')
    await expect(page.getByText(en('web.settings.table.noMatch'))).toBeVisible()
    await search.fill('')
    await expect(search).toBeFocused()
    await expect(rows(page)).toHaveCount(ORG_PREVIEWS_PAGE)

    // One, with the keyboard alone
    const first = page.locator('[data-preview-end="brave-otter-11"]')
    await first.focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page, 'end-previews')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog(page, 'end-previews')).toHaveCount(0)
    await expect(first).toBeFocused()
    await page.keyboard.press('Enter')
    await expectNoSeriousViolations(page)
    await dialog(page, 'end-previews').getByRole('button', { name: p('end'), exact: true }).click()
    await expect(page.getByText(p('ended_one', { count: 1 }))).toBeVisible()
    // All of one person
    await page.locator('[data-preview-end="brave-otter-10"]').click()
    await dialog(page, 'end-previews').locator('[data-end-which="person"]').check()
    await shot(page, 'end-of-a-person')
    await dialog(page, 'end-previews').getByRole('button', { name: p('end'), exact: true }).click()
    await expect(page.getByText(p('ended_other', { count: 334 }))).toBeVisible()
    await expect(rows(page).getByText('Olivia Owner')).toHaveCount(0)
    await page.locator('[data-previews-end-all]').click()
    await dialog(page, 'end-previews').getByRole('button', { name: p('endAll'), exact: true }).click()
    await expect(page.getByText(p('empty'))).toBeVisible()
    expect(world.ended).toEqual([{ ids: [many(2)[1]!.id] }, { createdBy: many(1)[0]!.createdBy!.userId }, { all: true }])

    // Put in inside the page: `page.route` switches the browser's store of files off, so each visit would load the whole app anew.
    // And the page itself notes when the rows are there: asked from outside, a poll adds up to a second.
    await page.unrouteAll({ behavior: 'wait' })
    await page.addInitScript(({ path, answer }) => {
      const ask = window.fetch
      window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (new URL(input instanceof Request ? input.url : String(input), location.href).pathname === path ? Response.json(answer) : ask(input, init))) as typeof fetch
      const look = (): void => {
        if (document.querySelectorAll('main tbody tr').length === answer.previews.length) (window as { __rowsAt?: number }).__rowsAt = performance.now()
        else requestAnimationFrame(look)
      }
      look()
    }, { path: `/api/v1/orgs/${org.id}/previews`, answer: { previews: many(ORG_PREVIEWS_PAGE), total: 1_000, nextCursor: many(ORG_PREVIEWS_PAGE).at(-1)!.id } })
    const { value: times } = await alone(async () => {
      const taken: number[] = []
      for (let i = 0; i < 20; i++) {
        await page.goto('about:blank')
        await gotoReady(page, settingsPage(org), () => expect(rows(page)).toHaveCount(ORG_PREVIEWS_PAGE))
        taken.push(await page.evaluate(() => (window as { __rowsAt?: number }).__rowsAt!))
      }
      return taken
    })
    const p95 = percentile(times, 95)
    test.info().annotations.push({ type: 'the page with 1,000 previews (p95)', description: `${Math.round(p95)} ms` })
    if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  })

  test('the rules: saved, asked about when they end something, and nobody writes over what somebody else chose; a slow answer, a failed one and a cut line', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/Failed to load resource|net::ERR/)
    await previewsOn(org)
    const client = platformClient(page.request)
    const params = { orgId: org.id }
    await page.goto(settingsPage(org))
    const rule = (which: 'owners' | 'editors' | 'days') => page.locator(`[data-preview-rule="${which}"]`)
    const save = page.locator('[data-preview-rules]').getByRole('button', { name: p('save') })
    await expect(rule('owners')).toHaveValue('org')
    await expect(save).toBeDisabled()
    // Further: nothing ends, so nothing is asked
    await rule('owners').selectOption('public')
    await expect(page.getByText(p('rules.publicHint'))).toBeVisible()
    await save.click()
    await expect(page.locator('[data-preview-rules-said]')).toHaveText(p('saved'))
    // Somebody else, in another window, is first
    const seen = await client.call('previews.rules', { params })
    await client.call('previews.saveRules', { params, body: { ...seen.rules, days: 5, revision: seen.revision } })
    await rule('editors').selectOption('people')
    await save.click()
    await dialog(page, 'preview-rules').getByRole('button', { name: p('save') }).click()
    await expect(page.getByText(p('changedMeanwhile'))).toBeVisible()
    await expect(rule('editors')).toHaveValue('people')
    await expect(rule('days')).toHaveValue('5')
    expect((await client.call('previews.rules', { params })).rules).toEqual({ owners: 'public', editors: 'org', days: 5 })
    await save.click()
    await dialog(page, 'preview-rules').getByRole('button', { name: p('save') }).click()
    await expect(page.locator('[data-preview-rules-said]')).toHaveText(p('saved'))
    expect((await client.call('previews.rules', { params })).rules).toEqual({ owners: 'public', editors: 'people', days: 5 })

    // An answer that fails: one sentence, and the choice stays
    const path = `/api/v1/orgs/${org.id}/preview-rules`
    await page.route(url => url.pathname === path, route => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r-1' } } }) : route.fallback()))
    await rule('editors').selectOption('org')
    await save.click()
    await expect(page.locator('[data-sonner-toast]')).toBeVisible()
    await expect(rule('editors')).toHaveValue('org')
    await page.unrouteAll()
    // The line is gone: the list says so and can be asked again
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/previews`, route => route.abort())
    await page.reload()
    const again = page.getByRole('button', { name: en('cloud.common.retry') })
    await expect(again).toBeVisible()
    await page.unrouteAll()
    await again.click()
    await expect(page.getByText(p('empty'))).toBeVisible()
    // A slow one shows that something comes
    await page.route(url => url.pathname === path, async (route) => {
      const response = await route.fetch()
      await new Promise(resolve => setTimeout(resolve, 1_500))
      await route.fulfill({ response, json: await response.json() as PreviewRulesResponse })
    })
    await page.reload()
    await expect(heading(page)).toBeVisible()
    await expect(rule('owners')).toHaveCount(0)
    await expect(rule('owners')).toHaveValue('public')
  })

  test('pressed twice, open in two tabs, left and come back to: saved once, and both tabs show the same', async ({ page, org }) => {
    await previewsOn(org)
    await page.goto(settingsPage(org))
    const rule = (tab: Page) => tab.locator('[data-preview-rule="owners"]')
    const save = (tab: Page) => tab.locator('[data-preview-rules]').getByRole('button', { name: p('save') })
    await expect(rule(page)).toBeVisible()
    const other = await page.context().newPage()
    await other.goto(settingsPage(org))
    await expect(rule(other)).toBeVisible()
    let puts = 0
    page.on('request', (request) => { if (request.method() === 'PUT') puts += 1 })
    // Further: nothing ends by it, so nothing is asked
    await rule(page).selectOption('public')
    await save(page).dblclick()
    await expect(page.locator('[data-preview-rules-said]')).toHaveText(p('saved'))
    expect(puts).toBe(1)
    // The other tab shows it once it is looked at again
    await other.reload()
    await expect(rule(other)).toHaveValue('public')
    // Away, back and forward: nothing is saved by that, and the page shows what is true
    await page.goto('/account')
    await page.goBack()
    await expect(rule(page)).toHaveValue('public')
    await page.goForward()
    await page.goBack()
    await expect(rule(page)).toHaveValue('public')
    expect(puts).toBe(1)
    await other.close()
  })

  test('an editor and a viewer have no such page; a personal space has its own words', async ({ page, browser, org, addMember, signInAs }) => {
    await previewsOn(org)
    for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
      await addMember(org, email, role)
      const other = await visitor(browser)
      await signInAs(other, email)
      await other.goto(settingsPage(org))
      await expect(other.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await expect(heading(other)).toHaveCount(0)
      await expect(other.getByRole('link', { name: p('title'), exact: true })).toHaveCount(0)
    }
    void page
    const own = await visitor(browser)
    await signInAs(own, 'member@acme.test')
    const { org: space } = await platformClient(own.request).call('me.personalSpace.create', {})
    await previewsOn(space)
    await expect(async () => {
      await own.goto(settingsPage(space))
      await expect(heading(own)).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 40_000 })
    await expect(own.locator('[data-preview-rule="editors"]')).toHaveCount(0)
    expect(await own.locator('#main').innerText()).not.toMatch(/organisation/i)
    await shot(own, 'previews-personal-space')
    await setFlag('cloud.previews', '--remove-allow-org', space.slug)
  })

  test('the switch off: no page, no link to it, and nothing asks for previews', async ({ page, org }) => {
    const asked: string[] = []
    page.on('request', (request) => { if (/^\/api\/.*preview/.test(new URL(request.url()).pathname)) asked.push(request.url()) })
    await page.goto(`/o/${org.slug}/settings/general`)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: p('title'), exact: true })).toHaveCount(0)
    await page.goto(settingsPage(org))
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(heading(page)).toHaveCount(0)
    expect(asked).toEqual([])
  })
})
