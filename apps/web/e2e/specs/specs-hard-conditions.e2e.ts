/**
 * SHL-6 (#1883): the pages of a project when things do not go well.
 *
 * - Without a network: the project's menu stays beside a page that did not arrive, each place says what is wrong, and with the network
 *   the page is there without a press. The same for a page that was open before, one that falls over, and one whose question the server
 *   did not answer once.
 * - Every answer takes three seconds: a place says at once where one is and that it waits, the last press counts, and a button that makes
 *   something makes it once, however often it is pressed.
 * - A laptop changes its network while a page opens, which loses every request under way: the page comes without a word about it. What
 *   somebody opens before the page is there, a menu or the agent, stays open and keeps the focus.
 * - The network changes while a file is sent: it is sent again, and is there once.
 * - A document whose text is still on its way does not look like one that nobody wrote yet, and says it when the text cannot come.
 *   Where only the live connection does not come about, because the server takes no change at the moment or the network lets no such
 *   connection through, the text that was saved last stands there to read, until the document opens by itself.
 * - The project is full: what makes one more says of what there are too many, how many there can be and what to do, and keeps the words, so
 *   that the same press makes it once there is room.
 * - A release took the files of the page away that somebody opens in a tab from before: the app loads itself again at that page, once, and
 *   what stands in the agent's box is there again.
 * - A file of a page does not arrive although the site answers and nothing was released: the page says so, with the menu beside it, and a
 *   part of a page, as the agent, offers to reload. Where only the browser remembers that it was lost (Safari does), the app loads itself
 *   again at that page, once.
 * - The server of after a release answers a tab from before with something that it does not know: the page says that the app was updated and
 *   offers to load it again, the rest works on, and what stands in the agent's box is there again.
 * - Who was taken out of the project, or of the organisation, a minute ago sees nothing of it any more: not on the open page, not after a
 *   press or a reload, not in the list of projects.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { openStill } from './support/measure.ts'
import { clientOf, expect, isInDepth, specsPaths, test } from './support/specs-fixtures.ts'
import { tool } from './support/own-bar.ts'
import { connectModel } from './support/connect-model.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** The eight places of the menu, in its order. */
const PLACES = ['specs', 'design', 'items', 'tests', 'feedback', 'knowledge', 'automations', 'skills'] as const
const SLOW_MS = 3_000
const API = /\/api\/v1\/orgs\//

const menu = (page: Page) => page.locator('nav[data-project-menu]')
const place = (page: Page, id: string) => menu(page).locator(`[data-place="${id}"]`)
const problem = (page: Page, which: 'notLoaded' | 'broken') => page.locator(`[data-page-problem="${which}"]`)
const cannotReach = (page: Page) => page.locator('[data-specs-problem="specs.project.errors.offline"]')
const notFound = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
const dialog = (page: Page) => page.locator('[role="dialog"], dialog[open]').filter({ visible: true }).last()
/** Writes into each empty field of the dialog that opened. "Set up folders" may change its fields once: what the project has is read only when it opens. */
async function fillEmpty(page: Page, words: string): Promise<Locator> {
  const fields = dialog(page).locator('input[type="text"], input:not([type]), textarea').filter({ visible: true })
  await expect(dialog(page)).toBeVisible()
  await expect(async () => {
    for (const field of await fields.all()) if ((await field.inputValue({ timeout: 2_000 })) === '') await field.fill(words, { timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  return fields
}
/** The page of the place has its own words, and waits for nothing. */
const isThere = async (page: Page, id: string) => {
  await expect(place(page, id)).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-specs-page] :is(h1, h2)').filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-specs-page] [data-specs-skeleton]')).toHaveCount(0, { timeout: 30_000 })
  await expect(page.locator('[data-page-problem], [data-specs-problem]').filter({ visible: true })).toHaveCount(0)
}

/**
 * Whether the browser keeps that a file of the app got lost although it could be read since. Chromium did so until the HTML standard changed
 * (whatwg/html#10327, 2026), and nobody has the newest browser on the day it comes: only a new load of the page helps there, and the app makes
 * it by itself, once (`shell/new-build.ts`).
 */
async function keepsLost(page: Page): Promise<boolean> {
  const file = '/assets/lost-once.js'
  let isLost = true
  await page.route(`**${file}`, (route) => (isLost ? route.abort('failed') : route.fulfill({ contentType: 'text/javascript', body: 'export {}' })))
  // in quotes: the test's own compiler would turn an import into something else
  const arrives = () => page.evaluate<boolean>(`import('${file}').then(() => true, () => false)`)
  expect(await arrives()).toBe(false)
  isLost = false
  await page.evaluate(`fetch('${file}').then((answer) => answer.text())`)
  const isKept = !(await arrives())
  await page.unroute(`**${file}`)
  return isKept
}

/** From now on every answer to this page takes its time while `isSlow` says so. One route for all: a request that arrives while a route is taken away is never answered. */
async function slowly(page: Page, isSlow: () => boolean): Promise<void> {
  await page.route(API, async (route) => {
    if (isSlow()) await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
    await route.continue().catch(() => {})
  })
}

/** A page of the Owner in a tab of its own, whose console may say what goes wrong here on purpose. */
async function ownTab(shop: BigProject): Promise<{ context: BrowserContext; page: Page; base: string }> {
  const context = await shop.team.owner.page.context().browser()!.newContext({ storageState: await shop.team.owner.page.context().storageState(), viewport: { width: 1280, height: 900 } })
  return { context, page: await context.newPage(), base: specsPaths.project(shop.team.orgSlug, shop.project.key) }
}

test('without a network the menu stays and each place says so; with it the pages are there without a press', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { context, page, base } = await ownTab(shop)
  await openStill(page, base)
  await expect(menu(page)).toBeVisible()

  // Nobody was at these places yet: their code does not arrive either
  await context.setOffline(true)
  for (const id of PLACES) {
    await place(page, id).click()
    await expect(problem(page, 'notLoaded'), id).toContainText(en('web.shell.crash.notLoadedTitle'))
    await expect(place(page, id)).toHaveAttribute('aria-current', 'page')
  }
  await context.setOffline(false)
  await isThere(page, PLACES.at(-1)!)
  for (const id of PLACES) {
    await place(page, id).click()
    await isThere(page, id)
  }

  // The pages are known now, and what they show is not
  await context.setOffline(true)
  for (const id of PLACES) {
    await place(page, id).click()
    await expect(cannotReach(page), id).toBeVisible({ timeout: 20_000 })
    await expect(place(page, id)).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-page-problem]')).toHaveCount(0)
  }
  await context.setOffline(false)
  await isThere(page, PLACES.at(-1)!)
  await context.close()
})

test('the server was out of reach for a moment while a page opened: the page is there without a press, and without the network having been away', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { context, page, base } = await ownTab(shop)
  /** The one question of each page that it cannot do without. */
  let isAway: RegExp | null = null
  await page.route(API, (route) => (isAway?.test(new URL(route.request().url()).pathname) ? route.abort('timedout') : route.fallback()))
  const editor = page.locator('[data-editor-ready="true"]')
  const pages = [
    ['a requirement', `${base}/s/${shop.specs[0]!.slug}/requirements`, /\/documents\/[^/]+$/, editor],
    ['its spec', `${base}/s/${shop.specs[0]!.slug}/design`, /\/specs\/by-slug\//, editor],
    ['a feature', `${base}/features/saved-basket`, /\/documents$/, editor],
    ['a work item', `${base}/items/${shop.items[0]!}`, /\/work-items\/[^/]+$/, page.locator('[data-work-item]')],
    ['a file', `${base}/knowledge/${shop.files[0]!}`, /\/knowledge\/[^/]+$/, page.locator('[data-knowledge-file-page]')],
    ['the project', base, /\/spec-projects\/by-key\//, page.locator('[data-stages="ready"]')],
  ] as const
  for (const [name, path, question, shown] of pages) {
    isAway = question
    await page.goto(path)
    await expect(cannotReach(page).first(), name).toBeVisible({ timeout: 20_000 })
    await expect(shown, name).toHaveCount(0)
    isAway = null
    await expect(shown.first(), name).toBeVisible({ timeout: 20_000 })
    await expect(cannotReach(page), name).toHaveCount(0)
  }
  await context.close()
})

test('the network changes while a page opens: it comes without a word; a menu or the agent that was opened meanwhile stays open', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { context, page, base } = await ownTab(shop)
  /** From the first file of the app on that is asked for they are lost for so long, while the browser says that there is a network. */
  const CHANGES_MS = 300
  let changesUntil = 0
  let lost = 0
  await page.route(/\/assets\/.+\.js$/, (route) => {
    if (changesUntil === Infinity) changesUntil = Date.now() + CHANGES_MS
    if (changesUntil < Date.now()) return route.fallback()
    lost += 1
    return route.abort('failed')
  })
  let isSlow = false
  await slowly(page, () => isSlow)
  let loads = 0
  page.on('request', (request) => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loads += 1 })
  /** What the pages said of a problem, also one that is loaded again meanwhile. */
  const said = new Set<string>()
  await context.exposeBinding('saysOfProblem', (_source, words: string) => { said.add(words) })
  await context.addInitScript(() => {
    new MutationObserver(() => {
      const words = document.querySelector<HTMLElement>('[data-page-problem], [data-specs-problem]')?.innerText.trim()
      if (words) (window as unknown as { saysOfProblem(words: string): void }).saysOfProblem(words)
    }).observe(document, { childList: true, subtree: true })
  })
  await openStill(page, base)
  const isKept = await keepsLost(page)

  await test.step('each place of the menu', async () => {
    for (const id of PLACES) {
      const before = { lost, loads }
      changesUntil = Infinity
      await place(page, id).click()
      if (isKept) await expect.poll(() => loads, { message: `${id} is loaded again`, timeout: 30_000 }).toBe(before.loads + 1)
      await isThere(page, id)
      expect(lost, `files of ${id} that got lost`).toBeGreaterThan(before.lost)
      expect(loads, `loads of ${id}`).toBe(before.loads + (isKept ? 1 : 0))
    }
    // that it is still on the way is no message
    expect([...said].filter((words) => words !== en('web.shell.loading'))).toEqual([])
  })

  await test.step('the agent, opened before the page has its heading, with its own code still on the way', async () => {
    isSlow = true
    await page.goto(`${base}/feedback/${shop.feedback[0]!}`)
    changesUntil = Infinity
    await page.locator('[data-agent-drawer-toggle]').click()
    await expect(page.locator('#desk-item-title')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('[data-agent-drawer] [data-agent-setup-body], [data-agent-drawer] [data-chat-question]').first()).toBeVisible({ timeout: 20_000 })
    await holds(() => page.evaluate(() => document.activeElement?.closest('[data-agent-drawer]') != null), true, 1_000, 'the focus in the drawer')
    await page.keyboard.press('Escape')
  })

  await test.step('the menu of the person', async () => {
    await page.goto(`${base}/feedback/${shop.feedback[1]!}`)
    await page.getByRole('navigation', { name: en('web.a11y.organisations') }).getByRole('button').click()
    const own = page.getByRole('menu')
    await expect(own).toBeVisible()
    await expect(page.locator('#desk-item-title')).toBeVisible({ timeout: 20_000 })
    await holds(() => own.count(), 1, 1_000, 'the open menu')
    // where nobody opened anything the heading has the focus as before
    await page.keyboard.press('Escape')
    await page.goto(`${base}/feedback/${shop.feedback[2]!}`)
    await expect(page.locator('#desk-item-title')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused({ timeout: 20_000 })
  })
  await context.close()
})

test('the network changes while files are sent: they are sent again, and each is there once', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { context, page, base } = await ownTab(shop)
  /** How often bytes were sent; the first time those of both files are lost. The page asks for new addresses then. */
  let sent = 0
  await page.route((url) => !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/assets/'), (route) => {
    const request = route.request()
    if (request.method() !== 'PUT') return route.fallback()
    return ++sent <= 2 ? route.abort('connectionreset') : route.fallback()
  })
  await openStill(page, `${base}/knowledge`)
  const names = ['prices of the shop.md', 'opening hours.md']
  await page.locator('[data-knowledge-file-input]').setInputFiles(names.map((name) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(`# ${name}\n\nWhat a customer reads.\n`) })))
  await expect(page.locator('[data-knowledge-added]')).toHaveAttribute('data-knowledge-added', '2', { timeout: 60_000 })
  await expect(page.locator('[data-knowledge-added-reading]')).toHaveCount(0, { timeout: 60_000 })
  await expect(page.locator('[data-specs-problem]').filter({ visible: true })).toHaveCount(0)
  expect(sent).toBe(4)
  await context.close()
})

test('the text of a document is on its way: the page shows that it waits, says when there is no connection, and then stands with its text', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { context, page, base } = await ownTab(shop)
  let line: 'slow' | 'gone' | 'takes no change' | 'no socket' | 'fine' = 'slow'
  let onward = () => {}
  await page.route(/\/collab-ticket$/, async (route) => {
    if (line === 'slow') await new Promise<void>((resolve) => { onward = resolve })
    if (line === 'gone') return route.abort('timedout')
    if (line === 'takes no change') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Nothing can be changed or saved at the moment.', requestId: 'made-up', details: { reason: 'no_changes' } } }) })
    await route.fallback().catch(() => {})
  })
  await page.route(/\/documents\/[0-9a-f-]{36}\/markdown$/, (route) => (line === 'gone' ? route.abort('timedout') : route.fallback()))
  await page.routeWebSocket(/\/collab\b/, (ws) => {
    if (line === 'no socket') void ws.close()
    else ws.connectToServer()
  })
  const area = page.locator('[data-editor-ready]')
  const waits = area.locator('[data-editor-loading]')
  const notHere = area.locator('[data-editor-not-here]')
  /** What stands for the text begins under the line of facts, where the text will begin. */
  const isUnderFacts = async (what: Locator) => {
    const facts = area.locator('[data-under-title]')
    // in full depth the page begins with its text, and the facts stand beside it (EAS-1): nothing stands in the line
    if (await isInDepth(shop.team)) await expect(facts).toBeAttached()
    else await expect(facts).toContainText(/\S/)
    await expect.poll(async () => {
      const [above, line, own] = [await facts.boundingBox(), await area.locator('[data-under-title] ~ p').first().boundingBox(), await what.boundingBox()]
      return above && line && own ? own.y >= above.y + above.height && Math.abs(own.y - line.y) <= 3 : 'not drawn'
    }).toBe(true)
  }

  await test.step('it takes long', async () => {
    await page.goto(`${base}/s/${shop.specs[0]!.slug}/requirements`)
    await expect(waits).toBeVisible({ timeout: 20_000 })
    await expect(area).toHaveAttribute('aria-busy', 'true')
    await holds(() => waits.count(), 1, 1_000, 'the lines that stand for the text')
    await expect(notHere).toHaveCount(0)
    await isUnderFacts(waits)
    line = 'fine'
    onward()
    await expect(area).toHaveAttribute('data-editor-ready', 'true', { timeout: 20_000 })
    await expect(waits).toHaveCount(0)
    await expect(area).not.toHaveAttribute('aria-busy', 'true')
    await expect(area.getByRole('heading').first()).toBeVisible()
  })

  await test.step('there is no connection, and this device has no copy', async () => {
    line = 'gone'
    await page.goto(`${base}/features/saved-basket`)
    await expect(notHere).toHaveText(en('specs.editor.status.notHere'), { timeout: 20_000 })
    await isUnderFacts(notHere)
    await page.setViewportSize({ width: 390, height: 844 })
    await isUnderFacts(notHere)
    line = 'fine'
    // it asks by itself
    await expect(area).toHaveAttribute('data-editor-ready', 'true', { timeout: 40_000 })
    await expect(notHere).toHaveCount(0)
  })

  const stored = area.locator('[data-stored-text]')
  /** What was saved last stands there to read, under one sentence of its own, and no second text beside it. */
  const isToRead = async (words: string, status: string) => {
    await expect(stored.getByRole('note')).toHaveText(en('specs.editor.status.storedText'), { timeout: 30_000 })
    const text = area.getByRole('textbox')
    await expect(text).toHaveCount(1)
    await expect(text).toContainText(words)
    await expect(text).toHaveAttribute('aria-readonly', 'true')
    await expect(waits).toHaveCount(0)
    await expect(page.locator('[data-collab-status]').getByRole('status')).toHaveText(en(status))
    await expectNoSeriousViolations(page)
    expect(await sideways(page)).toEqual([])
  }
  /** It asks by itself, and the live text takes the place of the other. */
  const opensByItself = async () => {
    line = 'fine'
    await expect(area).toHaveAttribute('data-editor-ready', 'true', { timeout: 40_000 })
    await expect(stored).toHaveCount(0)
    await expect(area.getByRole('textbox')).toHaveCount(1)
    await expect(page.locator('[data-collab-status]')).toHaveAttribute('data-collab-status', 'synced')
  }
  await test.step('the server takes no change, and this device has no copy', async () => {
    line = 'takes no change'
    await page.goto(`${base}/design/checkout-service`)
    await isToRead('The checkout service serves the web shop and the app.', 'specs.editor.status.noChangesReading')
    // the next tries do not take the text away
    await holds(() => stored.count(), 1, 5_000, 'the stored text')
    await page.setViewportSize({ width: 1280, height: 800 })
    await isToRead('The checkout service serves the web shop and the app.', 'specs.editor.status.noChangesReading')
    await opensByItself()
  })
  await test.step('the network lets no live connection through, and this device has no copy', async () => {
    line = 'no socket'
    await page.goto(`${base}/product/who-buys-here`)
    await isToRead('What the shop does today for who buys here', 'specs.editor.status.offlineReading')
    await opensByItself()
  })

  await test.step('there is no connection, and this device has a copy', async () => {
    line = 'gone'
    await page.goto(`${base}/s/${shop.specs[0]!.slug}/requirements`)
    await expect(area.getByRole('heading').first()).toBeVisible({ timeout: 20_000 })
    await expect(notHere).toHaveCount(0)
    await expect(waits).toHaveCount(0)
  })
  await context.close()
})

test('after a release, a tab from before loads itself again at the page that was asked for, and keeps what stands in the box', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const shop = await buildBigProject(browser, specsTeam)
  // nobody is behind it: only the box is wanted
  await connectModel(shop.team)
  const { context, page, base } = await ownTab(shop)
  let loads = 0
  page.on('request', (request) => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loads += 1 })
  /** The release: the site begins with another script, and the file of the page is gone. `isLasting`: also for who has the new build. */
  const release = async (pageFile: RegExp, script: string, isLasting = false) => {
    const isGone = () => isLasting || loads === before
    const before = loads
    await page.route(pageFile, (route) => (isGone() ? route.fulfill({ status: 404, body: 'Not found' }) : route.fallback()))
    await page.route((url) => url.pathname === '/', async (route) => {
      if (route.request().resourceType() !== 'fetch' || !isGone()) return route.fallback()
      await route.fulfill({ contentType: 'text/html', body: `<!doctype html><script type="module" crossorigin src="/assets/${script}"></script>` })
    })
  }
  await openStill(page, base)
  await expect(menu(page)).toBeVisible()

  await test.step('nothing was written: the page is there, after one load and without a press', async () => {
    await release(/SkillsPage[-.\w]*\.(js|tsx)/, 'index-next.js')
    const before = loads
    await place(page, 'skills').click()
    await isThere(page, 'skills')
    expect(loads).toBe(before + 1)
  })

  await test.step('a question that was not sent stands in the box, and the panel is folded: it is there again after the load', async () => {
    const box = page.locator('[data-agent-chat] [data-chat-question]')
    await page.locator('[data-agent-drawer-toggle]').click()
    await box.fill('What does the shop promise about refunds?')
    await page.locator('[data-agent-drawer-close]').click()
    await expect(box).toHaveCount(0)
    await release(/FeedbackDeskPage[-.\w]*\.(js|tsx)/, 'index-after-next.js')
    const before = loads
    await place(page, 'feedback').click()
    await isThere(page, 'feedback')
    expect(loads).toBe(before + 1)
    await page.locator('[data-agent-drawer-toggle]').click()
    await expect(box).toHaveValue('What does the shop promise about refunds?')
  })

  await test.step('the site stays broken: it is loaded again once and then says so', async () => {
    await release(/KnowledgeScreen[-.\w]*\.(js|tsx)/, 'index-broken.js', true)
    const before = loads
    await place(page, 'knowledge').click()
    await expect(problem(page, 'notLoaded')).toContainText(en('web.shell.crash.newBuildTitle'), { timeout: 30_000 })
    await expect(problem(page, 'notLoaded')).toContainText(en('web.shell.crash.newBuild'))
    await expect(problem(page, 'notLoaded').getByRole('heading')).toBeFocused()
    await holds(async () => loads, before + 1, 3_000, 'the loads of the page')
    await expectNoSeriousViolations(page)
    await problem(page, 'notLoaded').getByRole('button', { name: en('web.shell.crash.reload') }).click()
    await expect.poll(() => loads).toBe(before + 2)
    await expect(problem(page, 'notLoaded')).toContainText(en('web.shell.crash.newBuildTitle'), { timeout: 30_000 })
  })
  await context.close()
})

test('a file that does not arrive although the site answers: the page says so, and loads itself again where only the browser remembers it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { context, page, base } = await ownTab(shop)
  let loads = 0
  page.on('request', (request) => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loads += 1 })
  // the agent from the first load on: a file that was here once, WebKit shows again without a word to the network
  let isLost = (_type: string, file: string) => file.includes('AskAgentPanel')
  await page.route(/\/(?:SkillsPage|KnowledgeScreen|AskAgentPanel)[-.\w]*\.(?:js|tsx)/, (route) => (isLost(route.request().resourceType(), route.request().url()) ? route.abort('failed') : route.fallback()))
  await openStill(page, base)

  await test.step('the agent does not arrive: its place says so, and the page beside it stays', async () => {
    await page.locator('[data-agent-drawer-toggle]').click()
    const part = page.locator('[data-agent-drawer] [data-part-new-build]')
    await expect(part).toContainText(en('specs.project.errors.partNotLoaded'), { timeout: 30_000 })
    await expectNoSeriousViolations(page)
    isLost = () => false
    await part.getByRole('button', { name: en('web.shell.crash.reload') }).click()
    await expect(page.locator('[data-agent-drawer] [data-agent-setup-body], [data-agent-drawer] [data-chat-question]').first()).toBeVisible({ timeout: 20_000 })
    await expect(menu(page)).toBeVisible()
    await page.locator('[data-agent-drawer-close]').click()
  })

  await test.step('it does not arrive at all: the page says so, with the menu beside it, and is not loaded again and again', async () => {
    const before = loads
    isLost = () => true
    await place(page, 'knowledge').click()
    await expect(problem(page, 'notLoaded')).toContainText(en('web.shell.crash.notLoadedTitle'), { timeout: 30_000 })
    await expect(problem(page, 'notLoaded').getByRole('heading')).toBeFocused()
    await expect(place(page, 'knowledge')).toHaveAttribute('aria-current', 'page')
    await holds(async () => loads, before, 3_000, 'the loads of the page')
    isLost = () => false
    await problem(page, 'notLoaded').getByRole('button', { name: en('web.shell.crash.reload') }).click()
    await isThere(page, 'knowledge')
  })

  await test.step('it arrives, and only the browser says that it did not: after one load the page is there, without a press', async () => {
    const before = loads
    isLost = (type) => type !== 'fetch' && loads === before
    await place(page, 'skills').click()
    await expect.poll(() => loads, { timeout: 30_000 }).toBe(before + 1)
    await isThere(page, 'skills')
    await holds(async () => loads, before + 1, 2_000, 'the loads of the page')
  })
  await context.close()
})

test('after a release, a tab from before that cannot read an answer says that the app was updated; the rest works on', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const shop = await buildBigProject(browser, specsTeam)
  await connectModel(shop.team)
  const { context, page, base } = await ownTab(shop)
  const notice = page.locator('[data-newer-app]')
  const [reload, close] = ['web.shell.crash.reload', 'common.close'].map((name) => notice.getByRole('button', { name: en(name), exact: true })) as [Locator, Locator]
  /** The release: the server knows more kinds than this tab, and the site begins with another script. */
  let [isServerNew, isSiteNew] = [true, false]
  await page.route(/\/api\/.*\/(?:recommended-automations|templates)(?:\?|$)/, async (route) => {
    if (!isServerNew || route.request().method() !== 'GET') return route.fallback()
    const answer = await route.fetch()
    const body = await answer.json() as { items: Array<Record<string, unknown>> }
    await route.fulfill({ response: answer, json: { ...body, items: body.items.map((item, at) => (at === 0 ? { ...item, ...(item.trigger ? { trigger: { type: 'full_moon' } } : { type: 'song' }) } : item)) } })
  })
  await page.route((url) => url.pathname === '/', async (route) => {
    if (route.request().resourceType() !== 'fetch' || !isSiteNew) return route.fallback()
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" crossorigin src="/assets/index-next.js"></script>' })
  })

  await test.step('without a release it is a fault like any other: nobody is told of an update', async () => {
    const asked = page.waitForRequest((request) => new URL(request.url()).pathname === '/' && request.resourceType() === 'fetch')
    await page.goto(`${base}/automations`)
    await asked
    await expect(page.locator('[data-specs-page]').getByText(en('specs.project.errors.unexpected')).first()).toBeVisible()
    await holds(() => notice.count(), 0, 2_000, 'the notices')
  })

  await test.step('after one it is said, also on a phone, and the other places work', async () => {
    isSiteNew = true
    await page.goto(`${base}/automations`)
    await expect(notice).toContainText(en('web.shell.crash.newBuildTitle'))
    await expect(notice).toContainText(en('web.shell.newer.text'))
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await sideways(page)).toEqual([])
    await expect(reload).toBeInViewport({ ratio: 1 })
    await page.setViewportSize({ width: 1280, height: 900 })
    await place(page, 'items').click()
    await isThere(page, 'items')
    await expect(notice).toBeVisible()
  })

  await test.step('closed, it does not come back for that page, and comes for the next that cannot be read', async () => {
    await close.focus()
    await page.keyboard.press('Enter')
    await expect(notice).toHaveCount(0)
    await place(page, 'automations').click()
    await expect(page.locator('[data-specs-page]').getByText(en('specs.project.errors.unexpected')).first()).toBeVisible()
    await holds(() => notice.count(), 0, 2_000, 'the notices')
    await page.goto(`${base}/settings/templates`)
    await expect(notice).toContainText(en('web.shell.newer.text'))
  })

  await test.step('loaded again, the page is there, and so is the question that was not sent', async () => {
    const box = page.locator('[data-agent-chat] [data-chat-question]')
    await page.locator('[data-agent-drawer-toggle]').click()
    await box.fill('What does the shop promise about refunds?')
    await expect(notice).toContainText(en('web.shell.newer.words'))
    ;[isServerNew, isSiteNew] = [false, false]
    await reload.click()
    await expect(notice).toHaveCount(0)
    await expect(page.locator('[data-specs-page]').getByText(en('specs.project.errors.unexpected'))).toHaveCount(0)
    // the panel is open as it was
    await expect(box).toHaveValue('What does the shop promise about refunds?')
  })
  await context.close()
})

test('a page that falls over leaves the menu, and the next place opens', async ({ browser, specsTeam }) => {
  const shop = await buildBigProject(browser, specsTeam)
  const { context, page, base } = await ownTab(shop)
  await page.route(/\/SkillsPage[^/]*\.(js|tsx)/, (route) => route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("made to fall over")' }))
  await openStill(page, base)
  await place(page, 'skills').click()
  await expect(problem(page, 'broken')).toContainText(en('web.shell.crash.title'))
  await expect(place(page, 'skills')).toHaveAttribute('aria-current', 'page')
  await place(page, 'items').click()
  await isThere(page, 'items')
  await context.close()
})

test('every answer takes three seconds: each place says at once where one is and that it waits, and the last press counts', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { context, page, base } = await ownTab(shop)
  await openStill(page, base)
  await slowly(page, () => true)
  for (const id of PLACES) {
    await place(page, id).click()
    await expect(place(page, id)).toHaveAttribute('aria-current', 'page', { timeout: 1_000 })
    await expect(page.locator('[data-specs-page] :is([data-specs-skeleton], [aria-busy="true"])').filter({ visible: true }).first(), `${id} waits`).toBeVisible({ timeout: 1_500 })
    await expect(page.locator('[data-place-empty]').filter({ visible: true }), `${id} is not called empty`).toHaveCount(0)
    await isThere(page, id)
  }
  const steps = await page.evaluate(() => history.length)
  for (const id of ['design', 'items', 'tests', 'feedback']) await place(page, id).click()
  await isThere(page, 'feedback')
  expect(await page.evaluate(() => history.length)).toBe(steps + 4)
  // what the others asked for came later, and changes nothing
  await expect(page.locator('[data-feedback-desk]').first()).toBeVisible()
  await expect(menu(page).locator('[aria-current="page"]')).toHaveCount(1)
  await context.close()
})

test('every answer takes three seconds: what is pressed twice, and Enter after it, is made once', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const makeOnce = async ([path, marker]: readonly [path: string, marker: string]) => {
    // a window each: the tabs of one share the six connections that a browser opens to a host, and the slow answers of the others fill them
    const { context, page, base } = await ownTab(shop)
    let isSlow = false
    await slowly(page, () => isSlow)
    await openStill(page, base + path)
    await (await tool(page, marker)).first().click()
    await fillEmpty(page, 'Made only once')
    const sent: string[] = []
    page.on('request', (request) => { if (request.method() === 'POST') sent.push(request.url()) })
    isSlow = true
    const submit = dialog(page).locator('button[type="submit"]')
    const answered = page.waitForResponse((response) => sent.includes(response.url()) && API.test(response.url()))
    await submit.dblclick()
    await submit.press('Enter')
    const answer = await answered
    expect(answer.ok(), path).toBe(true)
    await expect(submit, path).toHaveCount(0)
    // a release is checked too, once it is there
    expect(sent.filter((url) => url === answer.url()), path).toHaveLength(1)
    await context.close()
  }
  const ways = [
    ['/items', '[data-new-item-open]'],
    ['/tests', '[data-new-case-open]'],
    ['/skills', '[data-new-skill]'],
    ['/releases', '[data-release-new]'],
    ['/product', '[data-new-project-doc]'],
    ['/features', '[data-new-feature]'],
    ['/requirements', '[data-set-up-folders]'],
  ] as const
  // A person may have five live connections to a project
  await Promise.all(ways.slice(0, 4).map(makeOnce))
  await Promise.all(ways.slice(4).map(makeOnce))
})

test('a project that is full says of what, how many there can be and what to do; the words stay, and with room the same press makes it', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam)
  const NAME = 'The one that is too many'
  const isFull = async ([path, marker, limit, max, key]: readonly [path: string, marker: string, limit: string, max: number, key: string]) => {
    const { context, page, base } = await ownTab(shop)
    await openStill(page, base + path)
    await (await tool(page, marker)).first().click()
    const fields = await fillEmpty(page, NAME)
    const typed = await fields.evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value))
    await page.route(API, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 422, json: { error: { code: 'limit_reached', message: 'Too many', requestId: 'req_full', details: { limit, max } } } }) : route.fallback()))
    const submit = dialog(page).locator('button[type="submit"]')
    await submit.click()
    await expect(dialog(page).getByText(en(key, { max: max.toLocaleString('en') })), path).toBeVisible()
    expect(await fields.evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value)), path).toEqual(typed)
    await expectNoSeriousViolations(page)
    await page.unroute(API)
    const answered = page.waitForResponse((response) => response.request().method() === 'POST' && API.test(response.url()) && response.request().postData()?.includes(NAME) === true)
    await submit.click()
    expect((await answered).ok(), path).toBe(true)
    await expect(submit, path).toHaveCount(0)
    await context.close()
  }
  const ways = [
    ['/items', '[data-new-item-open]', 'work_items_per_project', 50_000, 'specs.refusals.limits.workItems'],
    // of all kinds of documents together, for one of them
    ['/product', '[data-new-project-doc]', 'documents_per_project', 5_000, 'specs.refusals.limits.documents'],
    ['/features', '[data-new-feature]', 'features_per_project', 1_000, 'specs.features.errors.tooManyFeatures'],
  ] as const
  await Promise.all(ways.map(isFull))
})

test('who was taken out a minute ago sees nothing of the project: on the open page, after a press, a reload, in another tab and in the list', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const shop = await buildBigProject(browser, specsTeam, { members: [{ email: VIEWER, orgRole: 'viewer', role: 'viewer' }] })
  const { team, project } = shop
  await clientOf(team).call('specs.projects.update', { params: { orgId: team.orgId, projectId: project.id }, body: { visibility: 'private' } })
  const base = specsPaths.project(team.orgSlug, project.key)
  const showsNothing = async (page: Page) => {
    await expect(notFound(page)).toBeVisible({ timeout: 30_000 })
    await expect(menu(page)).toHaveCount(0)
    await expect(page.locator('[data-agent-drawer]').filter({ visible: true })).toHaveCount(0)
    for (const words of [project.name, shop.specs[0]!.title]) await expect(page.getByText(words)).toHaveCount(0)
  }

  // out of the project: the page that is open learns it by itself
  const viewer = team.people[VIEWER]!
  await openStill(viewer.page, `${base}/requirements`)
  await expect(viewer.page.getByText(shop.specs[0]!.title).first()).toBeVisible()
  viewer.consoleGuard.allow(/status of 40[34]/)
  await clientOf(team).call('specs.members.remove', { params: { orgId: team.orgId, projectId: project.id, userId: viewer.userId } })
  await showsNothing(viewer.page)
  await viewer.page.reload()
  await showsNothing(viewer.page)
  for (const path of ['', '/items/board', `/items/${shop.items[0]}`, `/s/${shop.specs[0]!.slug}/requirements`, `/knowledge/${shop.files[0]}`, '/settings/general', '/new']) {
    await viewer.page.goto(base + path)
    await showsNothing(viewer.page)
  }
  await viewer.page.goto(specsPaths.home(team.orgSlug))
  await expect(viewer.page.locator('#main h1').first()).toBeVisible()
  await expect(viewer.page.getByText(project.name)).toHaveCount(0)

  // out of the organisation: the page that is open closes by itself, and one that no event reaches closes at the next press
  const editor = team.people[EDITOR]!
  editor.consoleGuard.allow(/status of 40[134]/)
  // (another browser: the tabs of one browser tell each other what the first one hears)
  const elsewhere = await browser.newContext({ storageState: await editor.context.storageState(), viewport: { width: 1280, height: 900 } })
  const unheard = await elsewhere.newPage()
  await unheard.route('**/api/v1/me/notifications/stream*', (route) => route.abort())
  for (const page of [editor.page, unheard]) await openStill(page, `${base}/items`)
  const { org } = await clientOf(team).call('orgs.get', { params: { orgId: team.orgId } })
  await clientOf(team).call('orgs.members.remove', { params: { orgId: team.orgId, userId: editor.userId } })
  await expect(editor.page.getByRole('heading', { level: 1, name: en('web.shell.notMember.title', { name: org.name }) })).toBeVisible({ timeout: 10_000 })
  await expect(menu(editor.page)).toHaveCount(0)
  await place(unheard, 'design').click()
  await expect(menu(unheard)).toHaveCount(0, { timeout: 30_000 })
  await expect(unheard.getByText(project.name)).toHaveCount(0)
  await elsewhere.close()
  await expect(editor.page.getByText(project.name)).toHaveCount(0)
  await editor.page.goto(`${base}/items`)
  await expect(editor.page.getByText(project.name)).toHaveCount(0)
  await expect(menu(editor.page)).toHaveCount(0)
})
