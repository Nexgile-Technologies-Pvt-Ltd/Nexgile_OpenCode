/**
 * SHW-3: a creation with an address that others open, on the local stack. `cloud.published_creations` is turned on for the test's organisation only.
 *
 * In a workspace (these need runner containers, `NEXGILE_DEV_RUNNERS=provider`, and skip without them):
 * - The whole way: **Publish…** in the Export menu of a page that keeps notes; the look; the address; a colleague opens it and writes a note; the workspace is
 *   deleted from under it and the page still opens; the next version comes to whoever has it open; back to the first one; **Unpublish** ends it for the open
 *   page within ten seconds.
 * - A key stops it, data about people is shown first; named people, and whom others ask; everybody with the link only after an administrator allowed it, without
 *   an account; a stranger; a viewer has no **Publish…**; the page reaches no network and nothing of the app.
 *
 * With a made-up platform for the page or the list (no containers):
 * - What a visitor sees: the page, one that is gone, ask, a failure and the way back; an offered file; a newer version; the switch off.
 * - **Published pages** with nothing, 1,000 of them, a search, one that ends, a failure; names of every kind.
 * - Light and dark, 1280, 390 and 360 pixels, axe, the keyboard alone.
 */
import { readFileSync } from 'node:fs'
import type { Browser, BrowserContext, Page, Route } from '@playwright/test'
import {
  type ListedPublication, type Publication, type PublicationDetail, type PublicationLook, type PublicationMay, PUBLISHED_PAGE_TYPE, type PublishedPage, type PublishedRow,
} from '@nexgile/platform-client'
import { savedAt } from './support/downloads.ts'
import { setFlag } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const p = (key: string, values?: Record<string, string | number>) => en(`cloud.published.${key}`, values)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const publishedOn = (org: Pick<TestOrg, 'slug'>) => setFlag('cloud.published_creations', '--allow-org', org.slug)
const listPath = (org: Pick<TestOrg, 'slug'>) => `/o/${org.slug}/agents/published`
const card = (page: Page) => page.locator('[data-publish-card]')
const look = (page: Page) => page.locator('[data-publish-look]')
const now = (page: Page) => page.locator('[data-publish-now]')
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
/** What the published page itself shows, in its closed frame. */
const inside = (page: Page) => page.frameLocator('[data-published-frame] iframe')
const none = (page: Page) => page.locator('[data-published-none]')
const fits = async (page: Page) => expect(await sideways(page)).toEqual([])

const contexts: BrowserContext[] = []
async function visitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: stack.web })
  contexts.push(context)
  return context.newPage()
}
test.afterEach(async () => { for (const context of contexts.splice(0)) await context.close() })

/** A page that keeps notes and gives a file, and tries what a page must not be able to do. */
const notesPage = (title: string, body = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<meta name="nexgile-capabilities" content="db downloads"><style>:root{color-scheme:light dark}body{font:16px system-ui;margin:24px;color:light-dark(#111,#eee);background:light-dark(#fff,#111)}input,button{font:inherit}</style></head>
<body><main><h1>${title}</h1>${body}
<form><label>Note <input name="note"></label> <button>Add</button></form><ul></ul><button type="button" id="save">Save as a table</button><p id="said" role="status"></p><p id="tried"></p></main>
<script>
const list = document.querySelector('ul'), said = document.querySelector('#said'), db = window.nexgile && window.nexgile.db
const show = (rows) => {
  list.replaceChildren(...rows.map(({ data, person }) => { const one = document.createElement('li'); one.textContent = data.text + (person ? ' (' + person.name + ')' : ''); return one }))
}
document.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  try { await db.add('notes', { text: event.target.note.value }); event.target.reset(); said.textContent = 'Added' } catch (error) { said.textContent = 'Refused: ' + error.code }
})
document.querySelector('#save').addEventListener('click', async () => {
  try { await window.nexgile.downloads.offer({ name: 'notes.csv', mime: 'text/csv', bytes: 'note' }); said.textContent = 'Saved' } catch (error) { said.textContent = 'Not saved: ' + error.code }
})
if (db) db.watch('notes', show)
const tried = []
const attempt = async (name, work) => { try { await work(); tried.push(name + ' worked') } catch { tried.push(name + ' refused') } }
Promise.all([
  attempt('network', () => fetch('${stack.web}/api/v1/me', { credentials: 'include' })),
  attempt('parent', () => { if (parent.document.title !== undefined) return }),
  attempt('storage', () => localStorage.setItem('a', 'b')),
  attempt('cookie', () => { document.cookie = 'a=b'; if (!document.cookie) throw new Error('none') }),
]).then(() => { document.querySelector('#tried').textContent = tried.sort().join(', ') })
</script></body></html>`

// ── in a workspace ──────────────────────────────────────────────────────

type HostApi = { getWindowWorkspace(): Promise<string | null>; createArtifact(ws: string, input: unknown): Promise<{ id: string }>; updateArtifact(ws: string, id: string, input: unknown): Promise<unknown> }
/** A creation made as an agent's tool makes it. */
const create = (page: Page, name: string, content: string, type = 'html'): Promise<string> =>
  page.evaluate(async (input) => {
    const api = (globalThis as unknown as { electronAPI: HostApi }).electronAPI
    return (await api.createArtifact((await api.getWindowWorkspace())!, { ...input, description: 'A creation of a test.', icon: 'chart' })).id
  }, { name, content, type })
const change = (page: Page, id: string, base: number, content: string): Promise<unknown> =>
  page.evaluate(async (input) => {
    const api = (globalThis as unknown as { electronAPI: HostApi }).electronAPI
    return api.updateArtifact((await api.getWindowWorkspace())!, input.id, { content: input.content, base: input.base })
  }, { id, content, base })

/** Opens the creation in the workspace's app, and its Export menu. */
async function exportMenu(page: Page, id: string): Promise<void> {
  await page.evaluate((route) => { globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route }, bubbles: true })) }, `artifacts/${id}`)
  await expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 30_000 })
  await page.getByRole('button', { name: en('artifacts.viewer.export'), exact: true }).first().click()
  await expect(page.getByRole('menuitem').first()).toBeVisible()
}

/** The page of these tests tries to reach the network, which the browser refuses and says so. */
const TRIES = /Content.Security.Policy/
const publishPage = (org: TestOrg, workspaceId: string, id: string) => `${listPath(org)}/of/${workspaceId}/${id}`

test.describe('in a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.afterEach(async ({ org }) => { await deleteWorkspaces(org) })

  test('published from the Export menu: a colleague reads it and writes a note, also when the workspace is gone; the next version, back, and the end', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow(TRIES)
    await publishedOn(org)
    await addMember(org, 'viewer@acme.test', 'viewer')
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
    const id = await create(page, 'Orders and visitors', notesPage('Orders and visitors'))
    await exportMenu(page, id)
    await shot(page, 'export-menu')
    await page.getByTestId('artifact-put-online').click()

    await expect(card(page)).toHaveAttribute('data-publish-card', 'new')
    await expect(look(page)).toHaveAttribute('data-publish-look', 'ready', { timeout: 60_000 })
    await expect(look(page)).toContainText(p('found.noKeys'))
    await expect(card(page).locator('[data-publish-for="org"]')).toBeChecked()
    await expect(card(page).locator('[data-publish-refused="link"]')).toBeVisible()
    await page.getByRole('switch', { name: p('write.label') }).click()
    await expectNoSeriousViolations(page)
    await shot(page, 'publish-new')
    // Pressed twice, one page comes of it
    await now(page).dblclick()
    await expect(card(page)).toHaveAttribute('data-publish-card', 'published', { timeout: 60_000 })
    await expect(page.locator('[data-published-badge]')).toHaveText(p('badge', { version: 1 }))
    await expect(page.locator('[data-publish-said]')).toHaveText(p('said.published', { version: 1 }))
    await expect(inside(page).getByRole('heading', { level: 1 })).toHaveText('Orders and visitors')
    const link = await page.locator('[data-published-address]').inputValue()
    expect(link).toMatch(/\/p\/[A-Za-z0-9_-]{22}$/)
    await expect(page).toHaveURL(new RegExp(`${listPath(org)}/[0-9a-f-]{36}$`))
    await expectNoSeriousViolations(page)
    await shot(page, 'published')

    const victor = await visitor(browser)
    await signInAs(victor, 'viewer@acme.test', '/account')
    await victor.goto(link)
    await expect(victor.locator('[data-published]')).toHaveAttribute('data-published', '1')
    await expect(victor).toHaveTitle(/^Orders and visitors/)
    // It reaches no network, no cookie, no store of the browser and nothing of the app
    await expect(inside(victor).locator('#tried')).toHaveText('cookie refused, network refused, parent refused, storage refused')
    await inside(victor).getByLabel('Note').fill('The market was on Saturday.')
    await inside(victor).getByRole('button', { name: 'Add' }).click()
    await expect(inside(victor).getByRole('listitem')).toHaveText('The market was on Saturday. (Victor Viewer)')
    await expect(victor.locator('[data-published-manage]')).toHaveCount(0)
    await expectNoSeriousViolations(victor)
    await shot(victor, 'visitor')
    // Whoever looks after it sees the note without a reload, and who was here after one
    await expect(inside(page).getByRole('listitem')).toHaveText('The market was on Saturday. (Victor Viewer)', { timeout: 15_000 })
    await page.reload()
    await expect(page.locator('[data-published-visits]')).toContainText('Opened by 1 person')

    // The next version: whoever has the page open is told, and decides when it changes under their hands
    await gotoReady(page, `/o/${org.slug}/agents/w/${workspace.id}?route=artifacts/${id}`, () => expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 120_000 }))
    await change(page, id, 1, notesPage('Orders of February'))
    await gotoReady(page, publishPage(org, workspace.id, id), () => expect(now(page)).toHaveText(p('publish.version', { version: 2 }), { timeout: 60_000 }))
    await now(page).click()
    await expect(page.locator('[data-published-badge]')).toHaveText(p('badge', { version: 2 }), { timeout: 60_000 })
    expect(await page.locator('[data-published-address]').inputValue()).toBe(link)
    await expect(victor.locator('[data-published-newer]')).toBeVisible({ timeout: 15_000 })
    await expect(inside(victor).getByRole('heading', { level: 1 })).toHaveText('Orders and visitors')
    await victor.locator('[data-published-newer]').getByRole('button').click()
    await expect(inside(victor).getByRole('heading', { level: 1 })).toHaveText('Orders of February')
    // What was written stays with the page
    await expect(inside(victor).getByRole('listitem')).toHaveText('The market was on Saturday. (Victor Viewer)')

    // Without its workspace it opens as before, and goes back to the version before
    await deleteWorkspaces(org)
    await victor.reload()
    await expect(inside(victor).getByRole('heading', { level: 1 })).toHaveText('Orders of February')
    await page.reload()
    await expect(card(page)).toContainText(p('publish.noWorkspace'))
    await expect(now(page)).toHaveCount(0)
    await page.locator('[data-version-back="1"]').click()
    await expect(page.locator('[data-published-badge]')).toHaveText(p('badge', { version: 1 }))
    await expect(inside(page).getByRole('heading', { level: 1 })).toHaveText('Orders and visitors')

    // The end holds for the open page, too
    await expect(victor.locator('[data-published-newer]')).toBeVisible({ timeout: 15_000 })
    await page.locator('[data-unpublish]').click()
    await expect(dialog(page, 'unpublish')).toBeVisible()
    await expectNoSeriousViolations(page)
    const pressed = Date.now()
    await dialog(page, 'unpublish').getByRole('button', { name: p('end.button'), exact: true }).click()
    await expect(none(victor)).toHaveAttribute('data-published-none', 'gone', { timeout: 10_000 })
    const took = Date.now() - pressed
    expect(took).toBeLessThan(10_000)
    await test.info().attach('measured', { body: `The open page went ${took} ms after Unpublish`, contentType: 'text/plain' })
    await expect(victor.locator('iframe')).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`${listPath(org)}$`))
    await expect(page.getByText(p('list.empty'))).toBeVisible()
    await victor.reload()
    await expect(none(victor)).toHaveAttribute('data-published-none', 'gone')
  })

  test('a key stops it, data about people is shown first; named people, everybody with the link, strangers and viewers', async ({ page, browser, org, fakeGithub, fakeModel, addMember, signInAs, consoleGuard }) => {
    test.setTimeout(300_000)
    consoleGuard.allow(/status of 40[349]/)
    consoleGuard.allow(TRIES)
    await publishedOn(org)
    const viewerId = await addMember(org, 'viewer@acme.test', 'viewer')
    await addMember(org, 'editor@acme.test', 'editor')
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard })
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: viewerId }, body: { role: 'viewer' } }))

    const key = ['ghp', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('_')
    const id = await create(page, 'Contacts', notesPage('Contacts', '<p>Ask anna.berg@posteo-mail.de</p>'))
    await gotoReady(page, publishPage(org, workspace.id, id), () => expect(look(page)).toHaveAttribute('data-publish-look', 'ready', { timeout: 60_000 }))
    await expect(page.locator('[data-publish-personal]')).toContainText('1 email address')
    await card(page).locator('[data-publish-for="people"]').check()
    await expect(now(page)).toBeDisabled()
    await card(page).locator('[data-person-input]').fill('Eddie')
    await card(page).locator('[data-person-option]').first().click()
    await now(page).click()
    await expect(dialog(page, 'personal-data').locator('[data-personal-list]')).toContainText('1 email address')
    expect(await dialog(page, 'personal-data').textContent()).not.toContain('anna.berg')
    await expectNoSeriousViolations(page)
    await shot(page, 'personal-data')
    await dialog(page, 'personal-data').getByRole('button', { name: p('personal.publish', { version: 1 }) }).click()
    await expect(card(page)).toHaveAttribute('data-publish-card', 'published', { timeout: 60_000 })
    const link = await page.locator('[data-published-address]').inputValue()

    const [eddie, victor, grace, nobody] = [await visitor(browser), await visitor(browser), await visitor(browser), await visitor(browser)]
    await signInAs(eddie, 'editor@acme.test', '/account')
    await signInAs(victor, 'viewer@acme.test', '/account')
    await signInAs(grace, 'owner@globex.test', '/account')
    await eddie.goto(link)
    await expect(inside(eddie).getByRole('heading', { level: 1 })).toHaveText('Contacts')
    // Visitors do not write unless the author says so
    await inside(eddie).getByLabel('Note').fill('x')
    await inside(eddie).getByRole('button', { name: 'Add' }).click()
    await expect(inside(eddie).locator('#said')).toHaveText('Refused: read_only')
    await victor.goto(link)
    await expect(none(victor)).toHaveAttribute('data-published-none', 'ask')
    await expect(none(victor)).toContainText(p('ask.title', { name: 'Olivia Owner' }))
    await expectNoSeriousViolations(victor)
    await grace.goto(link)
    await expect(none(grace)).toHaveAttribute('data-published-none', 'gone')
    await expect(none(grace)).not.toContainText(/Olivia|Contacts|Acme/)
    await nobody.goto(link)
    await expect(none(nobody)).toHaveAttribute('data-published-none', 'signedOut')
    await expect(none(nobody)).not.toContainText(/Olivia|Contacts|Acme/)
    await expectNoSeriousViolations(nobody)

    // A viewer of the workspace has no such entry, and no page to publish on
    await gotoReady(victor, `/o/${org.slug}/agents/w/${workspace.id}?route=artifacts/${id}`, () => expect(victor.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 120_000 }))
    await expect(victor.getByRole('button', { name: en('artifacts.viewer.export'), exact: true })).toHaveCount(0)
    await expect(victor.getByTestId('artifact-put-online')).toHaveCount(0)
    await gotoReady(victor, publishPage(org, workspace.id, id), () => expect(victor.locator('[data-published-one]')).toHaveAttribute('data-published-one', 'gone'))
    await expect(card(victor)).toHaveCount(0)
    // Their own list is empty, and does not tell them to publish something
    await victor.goto(`/o/${org.slug}/agents/published`)
    await expect(victor.getByText(en('cloud.published.list.emptyHintReader'), { exact: true })).toBeVisible()
    await expect(victor.getByText(en('cloud.published.list.emptyHint'), { exact: true })).toHaveCount(0)

    // Everybody with the link: an administrator allows it, here the owner themselves
    await card(page).locator('[data-publish-refused="link"] a').click()
    await expect(page.getByRole('heading', { level: 1, name: en('web.settings.publishedPages.title') })).toBeVisible()
    await page.locator('[data-publication-rule="reach"]').selectOption('link')
    await page.getByRole('button', { name: en('web.settings.publishedPages.save'), exact: true }).click()
    await expect(page.getByText(en('web.settings.publishedPages.saved'))).toBeVisible()
    await gotoReady(page, publishPage(org, workspace.id, id), () => expect(card(page)).toBeVisible())
    await card(page).locator('[data-publish-for="link"]').check()
    await page.locator('[data-publish-save]').click()
    await expect(page.locator('[data-publish-said]')).toHaveText(p('said.saved'))
    await nobody.reload()
    await expect(inside(nobody).getByRole('heading', { level: 1 })).toHaveText('Contacts')
    await expect(nobody.locator('[data-published-stranger]')).toBeVisible()
    await expect(nobody.locator('[data-published]')).not.toContainText('Olivia')
    await expect(nobody.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
    await expectNoSeriousViolations(nobody)
    await shot(nobody, 'without-an-account')

    // A new address: the old one opens nothing
    await page.locator('[data-published-move]').click()
    await dialog(page, 'new-address').getByRole('button', { name: p('move.button'), exact: true }).click()
    await expect(page.locator('[data-publish-said]')).toHaveText(p('said.moved'))
    await expect.poll(() => page.locator('[data-published-address]').inputValue()).not.toBe(link)
    await nobody.goto(link)
    await expect(none(nobody)).toHaveAttribute('data-published-none', 'signedOut')

    // The next version has a key in it
    await gotoReady(page, `/o/${org.slug}/agents/w/${workspace.id}?route=artifacts/${id}`, () => expect(page.getByTestId('artifact-view')).toHaveAttribute('data-artifact-id', id, { timeout: 120_000 }))
    // The workspace refuses it already; if it did not, the platform would find it (publications.integration.ts)
    expect(await change(page, id, 1, notesPage('Contacts', `<p>${key}</p>`)).then(() => 'written', () => 'refused')).toBe('refused')
  })
})

// ── what a visitor sees, without a workspace ────────────────────────────

const NAME = 'AbCdEfGhIjKlMnOpQrSt_-'
const PAGE: PublishedPage = {
  title: 'Orders and visitors', type: 'html', version: 3, publishedAt: '2027-01-07T10:00:00.000Z', by: 'Mia Member', organization: 'Acme Dev', declares: ['db', 'downloads'], mayWrite: true, asksModel: false, rowsRev: 1, manage: null,
}
interface World { page: PublishedPage; html: string; rows: PublishedRow[]; rev: number; answer: 'open' | 'gone' | 'ask' | 'fails'; opened: number }

/** The platform's answers about one published page, of the routes with an account and of those without. */
async function world(page: Page, start: Partial<World> = {}): Promise<World> {
  const w: World = { page: PAGE, html: notesPage('Orders and visitors'), rows: [], rev: 1, answer: 'open', opened: 0, ...start }
  await page.route(url => /^\/api\/v1\/(me\/)?publications\/(open|page|rows|write)$/.test(url.pathname), (route) => {
    const what = new URL(route.request().url()).pathname.split('/').at(-1)
    const body = route.request().postDataJSON() as { name: string; version?: number; rev?: number; writes?: Array<{ op: string; data: PublishedRow['data'] }> }
    expect(body.name).toBe(NAME)
    if (w.answer === 'fails') return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } })
    if (w.answer === 'gone') return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'x', requestId: 'r' } } })
    if (w.answer === 'ask') return route.fulfill({ json: { state: 'ask', person: 'Mia Member', organization: 'Acme Dev' } })
    if (what === 'open') { w.opened += 1; return route.fulfill({ json: { state: 'open', page: { ...w.page, rowsRev: w.rev } } }) }
    if (what === 'page') return body.version === w.page.version ? route.fulfill({ contentType: PUBLISHED_PAGE_TYPE, body: w.html }) : route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'x', requestId: 'r', details: { reason: 'other_version' } } } })
    if (what === 'rows') return route.fulfill({ json: { rev: w.rev, collections: body.rev === w.rev ? null : [{ name: 'notes', rows: w.rows }] } })
    w.rev += 1
    for (const [i, one] of body.writes!.entries()) w.rows.push({ id: `r${w.rev}-${i}`, data: one.data, updatedAt: '2027-01-07T10:00:00.000Z', by: 'user', person: { name: 'Olivia Owner' } })
    return route.fulfill({ json: { rev: w.rev, ids: body.writes!.map((_, i) => `r${w.rev}-${i}`) } })
  })
  return w
}

test.describe('what a visitor sees', () => {
  test('the page, a note, a file only when they want it, the next version when they want it; light, dark, narrow, with the keyboard', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(TRIES)
    consoleGuard.allow(/status of 404/)
    test.setTimeout(120_000)
    await publishedOn(org)
    const w = await world(page, { rows: [{ id: 'a', data: { text: 'The market.' }, updatedAt: '2027-01-07T10:00:00.000Z', by: 'agent', person: null }] })
    await gotoReady(page, `/p/${NAME}`, () => expect(inside(page).getByRole('listitem')).toHaveText('The market.'))
    await expect(inside(page).locator('#tried')).toHaveText('cookie refused, network refused, parent refused, storage refused')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [1280, 390, 360]) {
        await page.setViewportSize({ width, height: 844 })
        await expect(inside(page).getByRole('listitem')).toHaveText('The market.')
        await fits(page)
        await expectNoSeriousViolations(page)
        await shot(page, `visitor-${colorScheme}-${width}`)
      }
    }
    await page.setViewportSize({ width: 1280, height: 844 })

    // A file: the bar has the focus on the button that saves nothing, and Escape is that button
    await inside(page).getByRole('button', { name: 'Save as a table' }).click()
    const offer = page.locator('[data-published-offer]')
    await expect(offer).toContainText('notes.csv')
    await expect(offer.getByRole('button', { name: p('offer.no') })).toBeFocused()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
    await expect(offer).toHaveCount(0)
    await expect(inside(page).locator('#said')).toHaveText('Not saved: cancelled')
    await inside(page).getByRole('button', { name: 'Save as a table' }).click()
    const download = page.waitForEvent('download')
    await offer.locator('[data-published-save]').click()
    const file = await download
    expect([file.suggestedFilename(), readFileSync(await savedAt(file), 'utf8')]).toEqual(['notes.csv', 'note'])
    await expect(inside(page).locator('#said')).toHaveText('Saved')

    // What somebody types stays under their hands when the next version comes
    await inside(page).getByLabel('Note').fill('half a sentence')
    w.page = { ...PAGE, version: 4 }
    w.html = notesPage('Orders of February')
    await expect(page.locator('[data-published-newer]')).toBeVisible({ timeout: 15_000 })
    await expect(inside(page).getByLabel('Note')).toHaveValue('half a sentence')
    await expectNoSeriousViolations(page)
    await page.locator('[data-published-newer]').getByRole('button').press('Enter')
    await expect(inside(page).getByRole('heading', { level: 1 })).toHaveText('Orders of February')

    // It ends while it is open. The page's own script can be told so a moment before it is taken away, and this one does not catch it
    consoleGuard.allow('This page is not published any more.')
    w.answer = 'gone'
    await expect(none(page)).toHaveAttribute('data-published-none', 'gone', { timeout: 10_000 })
    await expect(page.locator('iframe')).toHaveCount(0)
  })

  test('no such page, not for them, a failure and the way back, no answer while it is open', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of (404|503)/)
    consoleGuard.allow(TRIES)
    await publishedOn(org)
    const w = await world(page, { answer: 'gone', rows: [{ id: 'a', data: { text: 'The market.' }, updatedAt: '2027-01-07T10:00:00.000Z', by: 'agent', person: null }] })
    await gotoReady(page, `/p/${NAME}`, () => expect(none(page)).toHaveAttribute('data-published-none', 'gone'))
    await expect(page.getByRole('heading', { level: 1, name: p('gone.title') })).toBeFocused()
    await expectNoSeriousViolations(page)
    // A name that no page can have is not even asked for
    const { opened } = w
    await gotoReady(page, '/p/short', () => expect(none(page)).toHaveAttribute('data-published-none', 'gone'))
    expect(w.opened).toBe(opened)
    w.answer = 'ask'
    await gotoReady(page, `/p/${NAME}`, () => expect(none(page)).toContainText(p('ask.title', { name: 'Mia Member' })))
    await expectNoSeriousViolations(page)
    w.answer = 'fails'
    await page.reload()
    await expect(none(page)).toHaveAttribute('data-published-none', 'failed')
    w.answer = 'open'
    await none(page).getByRole('button', { name: en('web.shell.retry') }).click()
    await expect(inside(page).getByRole('heading', { level: 1 })).toHaveText('Orders and visitors')
    // its rows come after it, and a page that never had them would say so itself
    await expect(inside(page).getByRole('listitem')).toHaveText('The market.')
    // The connection breaks: that says nothing about the page, which stays
    w.answer = 'fails'
    await page.waitForResponse(answer => answer.status() === 503 && answer.url().endsWith('/open'), { timeout: 15_000 })
    await expect(inside(page).getByRole('heading', { level: 1 })).toHaveText('Orders and visitors')
  })

  test('@speed it is there within 1.5 seconds', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(TRIES)
    test.setTimeout(120_000)
    await publishedOn(org)
    // The answers come from inside the page: `page.route` would take every file of the app through the test, and none from the browser's cache
    await page.addInitScript(({ name, published, html, type }) => {
      const real = window.fetch.bind(window)
      window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const what = /\/publications\/(open|page|rows)$/.exec(new URL(input instanceof Request ? input.url : input, location.href).pathname)?.[1]
        if (!what || !location.pathname.endsWith(name)) return real(input, init)
        const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
        return Promise.resolve(what === 'open' ? json({ state: 'open', page: published }) : what === 'rows' ? json({ rev: 1, collections: [] }) : new Response(html, { headers: { 'content-type': type } }))
      }) as typeof fetch
    }, { name: NAME, published: PAGE, html: notesPage('Orders and visitors'), type: PUBLISHED_PAGE_TYPE })
    await gotoReady(page, `/p/${NAME}`, () => expect(inside(page).getByRole('heading', { level: 1 })).toBeVisible())
    const { value: samples } = await alone(async () => {
      const took: number[] = []
      for (let i = 0; i < 10; i++) {
        const from = Date.now()
        await page.goto(`/p/${NAME}`, { waitUntil: 'commit' })
        await inside(page).getByRole('heading', { level: 1 }).waitFor()
        took.push(Date.now() - from)
      }
      return took
    })
    await test.info().attach('measured', { body: samples.join(' ms, '), contentType: 'text/plain' })
    if (await budgetCounts(page)) expect(percentile(samples, 0.95)).toBeLessThan(1_500)
  })

  test('with the switch off there is no such address, no entry and nothing is asked', async ({ page, org }) => {
    const asked: string[] = []
    page.on('request', (request) => { if (/^\/api\/.*\/publications?(\/|$|-)/.test(new URL(request.url()).pathname)) asked.push(request.url()) })
    await setFlag('cloud.published_creations', '--deny-org', org.slug)
    await gotoReady(page, `/o/${org.slug}/agents`, () => expect(page.locator('[data-open-published]')).toHaveCount(0))
    await gotoReady(page, listPath(org), () => expect(page.locator('[data-published-area]')).toHaveCount(0))
    expect(asked).toEqual([])
  })
})

// ── the list ────────────────────────────────────────────────────────────

const ID = '01a2c000-0000-7000-9000-000000000001', WS = '01a2c000-0000-7000-a000-000000000001'
const person = (n: number, displayName: string) => ({ userId: `01a2c000-0000-7000-b000-00000000000${n}`, displayName })
const looked = (version: number, more: Partial<PublicationLook> = {}): PublicationLook => ({
  creationId: 'orders', version, sha256: String(version % 10).repeat(64), name: 'Orders and visitors', type: 'html', sizeBytes: 40_000, keepsData: true, needs: [], keys: [], personal: [], isOut: false, ...more,
})
const detailOf = (more: Partial<Publication> = {}, may: Partial<PublicationMay> = {}): PublicationDetail => ({
  publication: {
    id: ID, workspaceId: WS, creationId: 'orders', title: 'Orders and visitors', type: 'html', url: `${stack.web}/p/${NAME}`, audience: 'org', opensTo: 'org', people: [], keepsData: true, visitorsWrite: true, needs: [], asksModel: false,
    version: 3, visitors: 4, linkVisits: 0, openedAt: '2027-01-07T10:00:00.000Z', createdBy: person(1, 'Mia Member'), createdAt: '2027-01-02T10:00:00.000Z', publishedAt: '2027-01-07T10:00:00.000Z', expiresAt: '2027-04-07T10:00:00.000Z',
    revision: 5, ...more,
  },
  versions: [3, 2, 1].map(n => ({ n, sizeBytes: 40_000, publishedBy: person(1, 'Mia Member'), publishedAt: `2027-01-0${n + 3}T10:00:00.000Z` })),
  may: { audiences: ['people', 'org'], days: 365, asksModel: false, change: true, end: true, ...may },
})
type Asked = 'publish' | 'save'
interface Kept { detail: PublicationDetail; look: PublicationLook | 'asleep' | 'fails'; asked: Array<{ what: Asked; body: Record<string, unknown> }>; next: { status: number; error: Record<string, unknown> } | null; slow: number; fails: boolean }

/** The platform's answers for who looks after a published page. `next`: how the next change is refused, once. */
async function keeper(page: Page, orgId: string, start: Partial<Kept> = {}): Promise<Kept> {
  const w: Kept = { detail: detailOf(), look: looked(4), asked: [], next: null, slow: 0, fails: false, ...start }
  const down = { status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } }
  const change = async (route: Route, what: Asked, apply: (body: Record<string, unknown>) => Partial<Publication>) => {
    const { revision, ...body } = route.request().postDataJSON() as Record<string, unknown>
    w.asked.push({ what, body })
    if (w.slow) await new Promise(resolve => setTimeout(resolve, w.slow))
    if (w.next) {
      const { status, error } = w.next
      w.next = null
      return route.fulfill({ status, json: { error: { message: 'x', requestId: 'r', ...error } } })
    }
    const was = w.detail.publication
    if (revision !== was.revision) return route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'x', requestId: 'r', details: { reason: 'changed_meanwhile' } } } })
    w.detail = { ...w.detail, publication: { ...was, ...apply(body), revision: was.revision + 1 } }
    return route.fulfill({ json: what === 'publish' ? { state: 'published', ...w.detail } : w.detail })
  }
  await page.route(url => url.pathname === `/api/v1/orgs/${orgId}/publications/${ID}`, (route) => {
    if (w.fails) return route.fulfill(down)
    if (route.request().method() === 'GET') return route.fulfill({ json: w.detail })
    return change(route, 'save', ({ audience, version, visitorsWrite }) => ({ ...(audience !== undefined && { audience: audience as 'people', opensTo: audience as 'people' }), ...(version !== undefined && { version: version as number }), ...(visitorsWrite !== undefined && { visitorsWrite: visitorsWrite as boolean }) }))
  })
  await page.route(url => url.pathname === `/api/v1/orgs/${orgId}/workspaces/${WS}/publications/look`, (route) => {
    if (w.look === 'fails') return route.fulfill(down)
    return route.fulfill({ json: w.look === 'asleep' ? { state: 'asleep' } : { state: 'ready', look: { ...w.look, isOut: w.look.version === w.detail.publication.version } } })
  })
  await page.route(url => url.pathname === `/api/v1/orgs/${orgId}/workspaces/${WS}/publications`, route => change(route, 'publish', ({ version }) => {
    w.detail = { ...w.detail, versions: [{ ...w.detail.versions[0]!, n: version as number }, ...w.detail.versions] }
    return { version: version as number }
  }))
  return w
}
const managePath = (org: Pick<TestOrg, 'slug'>) => `${listPath(org)}/${ID}`
const said = (page: Page) => page.locator('[data-publish-said]')
const problem = (page: Page) => page.locator('[data-publish-problem]')

test.describe('who looks after it', () => {
  test('the page and its cards in light and dark, wide and narrow; pressed twice, a slow answer, a refusal, somebody else was faster', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(TRIES)
    consoleGuard.allow(/status of (409|503)/)
    test.setTimeout(120_000)
    await publishedOn(org)
    await world(page, { page: { ...PAGE, version: 3 } })
    const w = await keeper(page, org.id, { look: looked(4, { personal: [{ kind: 'email', count: 2, lines: [4, 9] }] }) })
    await gotoReady(page, managePath(org), () => expect(now(page)).toHaveText(p('publish.version', { version: 4 })))
    await expect(inside(page).getByRole('heading', { level: 1 })).toHaveText('Orders and visitors')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      // (640: 1280 at 200 %)
      for (const width of [1440, 1280, 640, 390, 360]) {
        await page.setViewportSize({ width, height: 900 })
        await expect(now(page)).toBeVisible()
        await fits(page)
        await expectNoSeriousViolations(page)
        await shot(page, `keeper-${colorScheme}-${width}`)
      }
    }
    // What a thumb presses is large enough
    const small = await page.locator('[data-publish-card], [data-versions-card]').locator('button:visible, a:visible, select:visible, label:has(input):visible').evaluateAll(all => all.filter(one => one.getBoundingClientRect().height < 40).map(one => one.outerHTML.slice(0, 160)))
    expect(small).toEqual([])
    await page.setViewportSize({ width: 1280, height: 900 })

    // Pressed twice while the answer is on its way: it goes out once, and the card says that it is going out
    w.slow = 1_500
    await now(page).click()
    await dialog(page, 'personal-data').getByRole('button', { name: p('personal.publish', { version: 4 }) }).click()
    await expect(card(page).getByRole('button', { name: p('publish.busy') })).toBeDisabled()
    await expect(card(page).locator('[data-unpublish]')).toBeDisabled()
    await page.keyboard.press('Enter')
    await expect(said(page)).toHaveText(p('said.published', { version: 4 }))
    expect(w.asked.map(({ what }) => what)).toEqual(['publish'])
    w.slow = 0

    // A failure: one sentence, and the choice stands until it works
    const forPeople = card(page).locator('[data-publish-for="org"]'), write = card(page).getByRole('switch')
    await expect(forPeople).toBeChecked()
    await write.click()
    w.next = { status: 503, error: { code: 'unavailable' } }
    await card(page).locator('[data-publish-save]').click()
    await expect(problem(page)).toHaveText(p('problem.noAnswer'))
    await expect(write).not.toBeChecked()
    // Somebody else goes back to version 2 meanwhile: that is said and shown, nothing of theirs is written over, and the choice made here still stands
    w.detail = { ...w.detail, publication: { ...w.detail.publication, version: 2, revision: w.detail.publication.revision + 1 } }
    await card(page).locator('[data-publish-save]').click()
    await expect(problem(page)).toHaveText(p('problem.changed'))
    await expect(page.locator('[data-published-badge]')).toHaveText(p('badge', { version: 2 }))
    await expect(write).not.toBeChecked()
    await expectNoSeriousViolations(page)
    await card(page).locator('[data-publish-save]').click()
    await expect(said(page)).toHaveText(p('said.saved'))
    expect(w.asked.at(-1)).toEqual({ what: 'save', body: { visitorsWrite: false } })
    expect(w.detail.publication).toMatchObject({ version: 2, visitorsWrite: false })
    // Read once more, and in a second tab: the same
    await page.reload()
    await expect(write).not.toBeChecked()
    await expect(page.locator('[data-published-badge]')).toHaveText(p('badge', { version: 2 }))
  })

  test('a page that stood open shows what a colleague did meanwhile to whoever comes back to it, takes no choice away, and says when it was unpublished', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(TRIES)
    consoleGuard.allow(/status of 404/)
    await publishedOn(org)
    await world(page)
    const w = await keeper(page, org.id)
    let isEnded = false, reads = 0
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/publications/${ID}`, (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      reads++
      return isEnded ? route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'x', requestId: 'r' } } }) : route.fallback()
    })
    // They come back from another window after `ms`
    const back = async (ms: number) => {
      await page.clock.fastForward(ms)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    }
    const theirs = (more: Partial<Publication>) => {
      const was = w.detail
      w.detail = { ...was, versions: [{ ...was.versions[0]!, n: 4 }, ...was.versions.filter(({ n }) => n !== 4)], publication: { ...was.publication, ...more, revision: was.publication.revision + 1 } }
    }
    const badge = page.locator('[data-published-badge]'), write = card(page).getByRole('switch')
    await page.clock.install()
    await gotoReady(page, managePath(org), () => expect(now(page)).toHaveText(p('publish.version', { version: 4 })))
    await expect(badge).toHaveText(p('badge', { version: 3 }))

    // A moment later nothing is asked; after a while the colleague's version is there, and is not offered once more
    theirs({ version: 4 })
    const before = reads
    await back(5_000)
    await expect(badge).toHaveText(p('badge', { version: 3 }))
    expect(reads).toBe(before)
    await back(31_000)
    await expect(badge).toHaveText(p('badge', { version: 4 }))
    await expect(look(page)).toContainText(p('look.isOut', { version: 4 }))
    await expect(page.locator('[data-version-back="3"]')).toBeVisible()

    // Who is choosing just now keeps the choice, and nothing moves under their hands
    await expect(write).toBeChecked()
    await write.click()
    theirs({ version: 2 })
    const asked = reads
    await back(31_000)
    await expect(write).not.toBeChecked()
    await expect(badge).toHaveText(p('badge', { version: 4 }))
    expect(reads).toBe(asked)
    await write.click()
    await back(31_000)
    await expect(badge).toHaveText(p('badge', { version: 2 }))

    // No answer: what stands there stays
    w.fails = true
    consoleGuard.allow(/status of 503/)
    await back(31_000)
    await expect.poll(() => reads).toBe(asked + 2)
    await expect(badge).toHaveText(p('badge', { version: 2 }))
    w.fails = false
    isEnded = true
    await back(31_000)
    await expect(page.locator('[data-published-one="gone"]')).toBeVisible()
    await expect(page.getByText(p('gone.manage'))).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  test('the workspace sleeps, does not answer or is gone; the page cannot be read, and the way back; who may only end it', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(TRIES)
    consoleGuard.allow(/status of 503/)
    await publishedOn(org)
    await world(page)
    const w = await keeper(page, org.id, { fails: true })
    await gotoReady(page, managePath(org), () => expect(page.locator('[data-published-one="failed"]')).toBeVisible())
    await expectNoSeriousViolations(page)
    w.fails = false
    w.look = 'asleep'
    await page.getByRole('button', { name: en('web.shell.retry') }).click()
    await expect(look(page)).toHaveText(p('look.asleep'))
    await expect(now(page)).toHaveCount(0)
    w.look = 'fails'
    await card(page).locator('[data-publish-wake]').click()
    await expect(look(page)).toHaveText(p('problem.noAnswer'))
    await expectNoSeriousViolations(page)
    w.look = looked(4)
    await card(page).locator('[data-publish-again]').click()
    await expect(now(page)).toHaveText(p('publish.version', { version: 4 }))
    await expect(card(page).locator('[data-publish-again]')).toHaveCount(0)

    // The workspace is gone: the page can still be changed and ended, and nothing newer is looked for
    w.detail = detailOf({ workspaceId: null })
    await page.reload()
    await expect(card(page)).toContainText(p('publish.noWorkspace'))
    await expect(now(page)).toHaveCount(0)
    await expect(look(page)).toHaveCount(0)
    await expect(card(page).locator('[data-unpublish]')).toBeEnabled()

    // An administrator who does not work in that workspace ends it, and nothing else
    w.detail = detailOf({}, { change: false, audiences: [] })
    await page.reload()
    await expect(card(page).locator('[data-unpublish]')).toBeEnabled()
    await expect(card(page).getByRole('radio')).toHaveCount(0)
    await expect(card(page).locator('[data-published-move]')).toHaveCount(0)
    await expect(page.locator('[data-versions-card]').getByRole('button', { name: p('versions.back') })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  test('a personal space has its own words: it is for its person alone or for everybody with the link', async ({ signInAs, browser, org }) => {
    void org // the person of this test is another one
    const context = await browser.newContext()
    contexts.push(context)
    const own = await context.newPage()
    await signInAs(own, 'member@acme.test')
    const { org: space } = await platformClient(own.request).call('me.personalSpace.create', {})
    await publishedOn(space)
    await world(own, { page: { ...PAGE, organization: null } })
    await keeper(own, space.id, { detail: detailOf({}, { audiences: ['people', 'org', 'link'] }) })
    await gotoReady(own, managePath(space), () => expect(now(own)).toBeVisible())
    await expect(card(own).getByRole('radio')).toHaveCount(2)
    await expect(card(own).getByRole('radio', { name: p('who.org_personalSpace') })).toBeChecked()
    await expect(card(own).getByRole('radio', { name: p('who.link') })).toBeEnabled()
    await fits(own)
    await expectNoSeriousViolations(own)
  })
})

const NAMES = ['Orders and visitors', '売上と来店者数の一覧', 'قائمة الطلبات', '<img src=x onerror=alert(1)>', `Quarter ${'of a very long name '.repeat(8)}`.trim(), 'Sales 📈']
const many = (n: number): ListedPublication[] => Array.from({ length: n }, (_, i) => ({
  id: `01a2c000-0000-7000-9000-${String(i).padStart(12, '0')}`, workspaceId: i % 7 === 6 ? null : '01a2c000-0000-7000-a000-000000000001', creationId: `c-${i}`, title: i < NAMES.length ? NAMES[i]! : `Report ${i}`, type: 'html',
  url: `${stack.web}/p/${String(i).padStart(22, 'a')}`, audience: (['org', 'people', 'link'] as const)[i % 3]!, opensTo: i % 3 === 2 ? 'org' : (['org', 'people'] as const)[i % 3]!,
  people: i % 3 === 1 ? [{ userId: '01a2c000-0000-7000-b000-000000000001', displayName: 'Victor Viewer' }] : [], keepsData: false, visitorsWrite: false, needs: [], asksModel: false, version: 1 + (i % 9),
  visitors: i % 5, linkVisits: 0, openedAt: i % 5 === 0 ? null : '2027-01-07T10:00:00.000Z', createdBy: { userId: '01a2c000-0000-7000-b000-000000000002', displayName: i % 2 ? 'Mia Member' : 'Olivia Owner' },
  createdAt: '2027-01-02T10:00:00.000Z', publishedAt: '2027-01-07T10:00:00.000Z', expiresAt: '2027-04-07T10:00:00.000Z', revision: 1, workspaceName: i % 7 === 6 ? null : 'Shop',
}))
const LISTED = 50

async function listWith(page: Page, org: TestOrg, all: ListedPublication[]) {
  const w = { all, ended: [] as string[], fails: false }
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/publications`, (route) => {
    if (w.fails) return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } })
    const query = new URL(route.request().url()).searchParams
    const search = (query.get('search') ?? '').toLowerCase()
    const found = w.all.filter(one => (query.get('whose') === 'all' || one.createdBy?.displayName === 'Olivia Owner') && one.title.toLowerCase().includes(search))
    const from = query.get('cursor') ? found.findIndex(one => one.id === query.get('cursor')) + 1 : 0
    const shown = found.slice(from, from + LISTED)
    return route.fulfill({ json: { publications: shown, total: found.length, mayAll: true, nextCursor: from + shown.length < found.length ? shown.at(-1)!.id : null } })
  })
  await page.route(url => url.pathname.startsWith(`/api/v1/orgs/${org.id}/publications/`), (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    const id = new URL(route.request().url()).pathname.split('/').at(-1)!
    w.ended.push(id)
    w.all = w.all.filter(one => one.id !== id)
    return route.fulfill({ json: { ended: true } })
  })
  return w
}
const table = (page: Page) => page.locator('[data-settings-table="published"]')
const rows = (page: Page) => table(page).locator('tbody tr')

test.describe('Published pages', () => {
  test('nothing there; 1,000 of them in pages, searched, one ends; names of every kind; light, dark, narrow; a failure', async ({ page, org, consoleGuard }) => {
    test.setTimeout(180_000)
    consoleGuard.allow(/status of 503/)
    await publishedOn(org)
    await expect(async () => {
      await page.goto(`/o/${org.slug}/agents`)
      await expect(page.locator('[data-open-published]')).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 40_000 })
    await page.locator('[data-open-published]').click()
    await expect(page.getByRole('heading', { level: 1, name: en('web.titles.published') })).toBeFocused()
    await expect(page.getByText(p('list.empty'))).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'list-empty')

    const w = await listWith(page, org, many(1_000))
    await page.reload()
    await expect(rows(page)).toHaveCount(LISTED)
    await page.locator('[data-published-whose="all"]').click()
    await expect(page.locator('[data-published-count]')).toHaveText('1,000 pages')
    for (const name of NAMES.slice(0, 4)) await expect(rows(page).getByText(name, { exact: true }).first()).toBeVisible()
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      for (const width of [1280, 640, 390, 360]) {
        await page.setViewportSize({ width, height: 844 })
        await fits(page)
        await expectNoSeriousViolations(page)
        await shot(page, `list-${colorScheme}-${width}`)
      }
    }
    await page.setViewportSize({ width: 1280, height: 844 })
    await page.getByRole('button', { name: en('web.settings.table.loadMore') }).click()
    await expect(rows(page)).toHaveCount(2 * LISTED)
    const search = page.getByRole('searchbox', { name: p('list.search') })
    await search.fill('report 778')
    await expect(rows(page)).toHaveCount(1)
    await search.fill('nobody at all')
    await expect(page.getByText(en('web.settings.table.noMatch'))).toBeVisible()
    await search.fill('')
    await expect(rows(page)).toHaveCount(LISTED)

    // One ends, with the keyboard alone
    const first = page.locator(`[data-list-unpublish="${many(1)[0]!.id}"]`)
    await expect(first).toHaveAccessibleName(p('end.of', { name: NAMES[0]! }))
    await first.press('Enter')
    await expect(dialog(page, 'unpublish')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(first).toBeFocused()
    await first.press('Enter')
    await expectNoSeriousViolations(page)
    await dialog(page, 'unpublish').getByRole('button', { name: p('end.button'), exact: true }).click()
    await expect(page.getByText(p('said.ended', { name: NAMES[0]! }))).toBeVisible()
    await expect(first).toHaveCount(0)
    expect(w.ended).toEqual([many(1)[0]!.id])

    w.fails = true
    await page.reload()
    await page.getByRole('button', { name: en('web.shell.retry') }).first().waitFor()
    w.fails = false
    await page.getByRole('button', { name: en('web.shell.retry') }).first().click()
    await expect(rows(page)).toHaveCount(LISTED)
  })

  test('@speed the first of 1,000 are there in under a second', async ({ page, org }) => {
    test.setTimeout(120_000)
    await publishedOn(org)
    await listWith(page, org, many(1_000))
    await gotoReady(page, listPath(org), () => expect(rows(page)).toHaveCount(LISTED))
    const { value: samples } = await alone(async () => {
      const took: number[] = []
      for (let i = 0; i < 10; i++) {
        await page.getByRole('link', { name: en('web.shell.products.home'), exact: true }).first().click()
        await expect(table(page)).toHaveCount(0)
        const from = Date.now()
        await page.evaluate(() => history.back())
        await rows(page).nth(LISTED - 1).waitFor()
        took.push(Date.now() - from)
      }
      return took
    })
    await test.info().attach('measured', { body: samples.join(' ms, '), contentType: 'text/plain' })
    if (await budgetCounts(page)) expect(percentile(samples, 0.95)).toBeLessThan(1_000)
  })
})
