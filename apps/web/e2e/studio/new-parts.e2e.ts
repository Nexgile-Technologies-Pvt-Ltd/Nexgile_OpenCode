/**
 * The new parts of Studio among the settings of an organisation (RDY-1, docs/agents/new-parts.md#new-parts-of-an-organisation) on the local stack:
 *
 * - Nexgile opens a group with its own command, an Owner turns it on with a reason, and its page is there after one reload. Off again, the page is
 *   gone, says where it is turned on, and what was made with the group is kept. With axe in both themes, and the audit log.
 * - Who may: an Admin like the Owner, everybody else sees the same without a button, and another organisation finds nothing.
 * - A group that is not open: it is asked for, the words can be changed, and once Nexgile opens it there is a notice and a switch.
 * - Two people at once, a lost answer, an error, slow answers, and a sign-in that ends while the reason is written.
 * - What stops and what holds all the same is said before a group goes off.
 * - On a phone and at 320 px, at 200 % zoom, with the keyboard alone, and with texts as long as they may be.
 */
import type { Browser, Page } from '@playwright/test'
import { STUDIO_GAPS_GROUPS, type StudioGapsGroup } from '@nexgile/platform-client'
import { platformScript } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, signedInRequestContext, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { Hands } from './support/hands.ts'
import { mapPath } from './support/map.ts'
import { example, makeProject } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, noGaps, openStudio, type StudioOrg } from './support/studio.ts'

const [ADMIN, EDITOR, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'viewer@acme.test']
/** An open page asks again every 30 seconds. */
const SOON = { timeout: 45_000 }

/** Our own command, as somebody at Nexgile gives it. */
const nexgile = (what: 'open' | 'close', part: StudioGapsGroup | 'all', org: StudioOrg) => platformScript(['src/admin/cli.ts', 'studio', what, part, '--org', org.slug, '--reason', 'e2e', '--operator', 'e2e@example.test'])

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  // what turns a group on and off is tested from where each organisation begins
  await noGaps(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await nexgile('close', 'all', org)
  await leaveStudio(page, org)
})

const say = (key: Parameters<typeof en>[0], values: Record<string, string> = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), en(key))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}

const partsPath = (org: StudioOrg) => `/o/${org.slug}/settings/new-parts`
const row = (page: Page, part: StudioGapsGroup) => page.locator(`[data-studio-part="${part}"]`)
const toggle = (page: Page, part: StudioGapsGroup) => row(page, part).locator('[data-part-switch]')
const dialog = (page: Page) => page.getByRole('dialog')
const words = (page: Page) => dialog(page).locator('[data-part-text]')
const send = (page: Page) => dialog(page).locator('button[type="submit"]')
const said = (page: Page) => page.locator('[data-parts-said]')
async function openParts(page: Page, org: StudioOrg): Promise<void> {
  await page.goto(partsPath(org))
  await expect(page.locator('[data-studio-parts][data-ready]')).toHaveAttribute('data-studio-parts', String(STUDIO_GAPS_GROUPS.length))
}
async function turn(page: Page, part: StudioGapsGroup, reason: string): Promise<void> {
  await toggle(page, part).click()
  await words(page).fill(reason)
  await send(page).click()
  await expect(dialog(page)).toHaveCount(0)
}
const logOf = async (page: Page, org: StudioOrg, action: string) =>
  (await platformClient(page.request).call('audit.list', { params: { orgId: org.id }, query: { limit: 50 } })).items.filter((item) => item.action === action)

test('Olivia turns on the group for connections, and its page is there after one reload. Off again it is gone, and what was made stays', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Late orders', example('tasks'))
  await page.goto(mapPath(org, project))
  await expect(page.locator('[data-open-page="drafts"]')).toBeVisible()
  await expect(page.locator('[data-open-page="service"]')).toHaveCount(0)
  // Before Nexgile opened it there is nothing to turn on, and an address of the group says where it is
  await page.goto(mapPath(org, project, { page: 'service' }))
  const off = page.locator('[data-feature-flag="studio.gaps.cnx"]')
  await expect(off).toContainText(en('web.flags.newPart'))
  await off.getByRole('link', { name: en('web.flags.newPartLook') }).click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.studioParts.title') })).toBeVisible()
  await expect(row(page, 'cnx')).toHaveAttribute('data-state', 'closed')
  await expect(page.locator('[data-parts-no-runtime]')).toBeVisible()

  expect(await nexgile('open', 'cnx', org)).toContain('Settings, New parts of Studio')
  await openParts(page, org)
  await expect(row(page, 'cnx')).toHaveAttribute('data-state', 'open')
  await expect(page.locator('[data-settings-nav="new-parts"]')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-parts-count]')).toHaveText(say('studio.parts.count', { on: '0', open: '1', closed: '16' }))
  await row(page, 'cnx').locator('summary').click()
  await expectAccessible(page)
  await shot(page, 'parts-open')

  // Without a reason nothing is sent
  await toggle(page, 'cnx').click()
  await expect(words(page)).toBeFocused()
  await send(page).click()
  await expect(dialog(page).locator('[data-part-text-missing]')).toHaveText(en('studio.parts.reasonMissing'))
  await expectAccessible(page)
  await shot(page, 'parts-turn-on')
  await words(page).fill('The support team connects Todoist')
  const pressed = Date.now()
  await send(page).click()
  await expect(said(page)).toHaveText(say('studio.parts.isOn', { name: 'Connect systems' }))
  await expect(toggle(page, 'cnx')).toBeChecked()
  await expect(toggle(page, 'cnx')).toBeFocused()
  await expect(row(page, 'cnx').locator('[data-part-turned]')).toContainText('“The support team connects Todoist”')

  await page.goto(mapPath(org, project))
  await page.locator('[data-open-page="service"]').click()
  await expect(page.locator('[data-studio-service]')).toBeVisible()
  expect(Date.now() - pressed, 'from the press to its page').toBeLessThan(15_000)
  const [log] = await logOf(page, org, 'studio.part.turned')
  expect(log?.details).toMatchObject({ part: 'cnx', isOn: true, reason: 'The support team connects Todoist' })
  expect(log?.actor.displayName).toBe('Olivia Owner')

  await openParts(page, org)
  await toggle(page, 'cnx').click()
  await expect(dialog(page)).toContainText(en('studio.parts.turnOff.kept'))
  await expectAccessible(page)
  await shot(page, 'parts-turn-off')
  await words(page).fill('Not before March')
  await send(page).click()
  await expect(said(page)).toHaveText(say('studio.parts.isOff', { name: 'Connect systems' }))
  await expect(toggle(page, 'cnx')).not.toBeChecked()
  await page.goto(mapPath(org, project, { page: 'service' }))
  await expect(off).toBeVisible()
  await page.goto(mapPath(org, project))
  await expect(page.locator('[data-open-page="drafts"]')).toBeVisible()
  await expect(page.locator('[data-open-page="service"]')).toHaveCount(0)
})

test('an Admin turns parts like the Owner, everybody else sees them without a button, and another organisation finds nothing', async ({ page, org, addMember, browser }) => {
  await Promise.all([addMember(org, ADMIN, 'admin'), addMember(org, EDITOR, 'editor'), addMember(org, VIEWER, 'viewer')])
  await nexgile('open', 'fil', org)
  await as(browser, ADMIN, async (theirs) => {
    await openParts(theirs, org)
    await turn(theirs, 'fil', 'Scans of invoices')
    await expect(toggle(theirs, 'fil')).toBeChecked()
    await expect(row(theirs, 'mem').locator('[data-part-ask]')).toBeVisible()
  })
  for (const email of [EDITOR, VIEWER]) {
    await as(browser, email, async (theirs) => {
      await openParts(theirs, org)
      await expect(row(theirs, 'fil')).toHaveAttribute('data-state', 'on')
      await expect(row(theirs, 'fil').locator('[data-part-turned]')).toContainText('Adam Admin')
      await expect(theirs.locator('[data-studio-part] :is(button, input)')).toHaveCount(0)
      const client = platformClient(theirs.request)
      client.setCsrfToken((await client.call('me.get', {})).csrfToken)
      const refused = await client.call('studio.parts.turn', { params: { orgId: org.id, part: 'fil' }, body: { isOn: false, reason: 'x', number: 1 } }).catch((error) => error.status)
      expect(refused).toBe(403)
    })
  }
  const { request: grace } = await signedInRequestContext('owner@globex.test')
  try {
    const client = platformClient(grace)
    client.setCsrfToken((await client.call('me.get', {})).csrfToken)
    const params = { orgId: org.id, part: 'fil' as const }
    const answers = await Promise.all([
      client.call('studio.parts.list', { params: { orgId: org.id } }), client.call('studio.parts.stops', { params }),
      client.call('studio.parts.turn', { params, body: { isOn: false, reason: 'x', number: 1 } }), client.call('studio.parts.ask', { params, body: { for: 'x' } }),
    ].map((call: Promise<unknown>) => call.then(() => 200, (error) => error.status)))
    expect(answers).toEqual([404, 404, 404, 404])
  } finally {
    await grace.dispose()
  }
})

test('what is not open is asked for, and once Nexgile opens it there is a notice and a switch', async ({ page, org }) => {
  test.slow()
  await openParts(page, org)
  await row(page, 'mem').locator('[data-part-ask]').click()
  await send(page).click()
  await expect(dialog(page).locator('[data-part-text-missing]')).toHaveText(en('studio.parts.askFor.missing'))
  await words(page).fill('Remember which plant a caller belongs to')
  await expectAccessible(page)
  await shot(page, 'parts-ask')
  await send(page).click()
  await expect(said(page)).toHaveText(say('studio.parts.isAsked', { name: 'Memory' }))
  await expect(row(page, 'mem').locator('[data-part-asked]')).toContainText('Remember which plant a caller belongs to')
  // The words can be changed, and stand there when it is opened again
  await row(page, 'mem').locator('[data-part-ask]').click()
  await expect(words(page)).toHaveValue('Remember which plant a caller belongs to')
  await words(page).fill('Remember the plant and the language of a caller')
  await send(page).click()
  await expect(row(page, 'mem').locator('[data-part-asked]')).toContainText('the plant and the language')

  // Nexgile sees who asks, and opens it. The page that is open shows it by itself
  expect(await platformScript(['src/admin/cli.ts', 'studio', 'parts', '--part', 'mem'])).toContain(org.slug)
  await nexgile('open', 'mem', org)
  await expect(toggle(page, 'mem')).toBeVisible(SOON)
  await expect(row(page, 'mem').locator('[data-part-asked]')).toHaveCount(0)
  const client = platformClient(page.request)
const opened = async () => (await client.call('me.notifications.list', { query: { orgId: org.id, limit: 20 } })).items.find((item) => item.type === 'studio.part.opened')
  await expect.poll(async () => (await opened())?.id, { timeout: 30_000 }).toBeTruthy()
  // The notice leads to the page
  await page.goto(`/o/${org.slug}/studio`)
  await page.locator('button:has([data-notification-badge])').click()
  await page.locator(`[data-notification-item="${(await opened())!.id}"]`).click()
  await expect(page).toHaveURL(new RegExp(`${partsPath(org)}$`))
  await expect(toggle(page, 'mem')).toBeVisible()
})

test('two people at once, a lost answer, an error, slow answers, and a sign-in that ends while the reason is written', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/ERR_FAILED|status of (?:401|409|500)/)
  await addMember(org, ADMIN, 'admin')
  await nexgile('open', 'fil', org)
  await nexgile('open', 'mdl', org)
  const LIST = `**/orgs/${org.id}/studio/parts`
  await page.route(LIST, async (route) => { await new Promise((resolve) => setTimeout(resolve, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(partsPath(org))
  await expect(page.getByText(en('studio.parts.reading'))).toBeAttached()
  await expect(row(page, 'fil')).toBeVisible({ timeout: 15_000 })
  await page.unroute(LIST)
  await page.route(LIST, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'a word of the service', requestId: 'r-1' } } }))
  await page.reload()
  const retry = page.locator('main').getByRole('button', { name: en('common.retry') }).first()
  await expect(retry).toBeVisible()
  await expect(page.locator('main')).not.toContainText('a word of the service')
  await page.unroute(LIST)
  await retry.click()
  await expect(row(page, 'fil')).toBeVisible()

  await as(browser, ADMIN, async (theirs) => {
    await openParts(theirs, org)
    // Both want it on. Whoever is second sees that it is on, and nothing happens twice
    await toggle(page, 'fil').click()
    await words(page).fill('Mine')
    await turn(theirs, 'fil', 'Adam was first')
    await send(page).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(row(page, 'fil').locator('[data-part-turned]')).toContainText('Adam was first')
    expect(await logOf(page, org, 'studio.part.turned')).toHaveLength(1)
    // One wants it off, and the other turned it off and on again meanwhile: the second press is for whoever has read that
    await toggle(page, 'fil').click()
    await words(page).fill('Too early')
    await theirs.reload()
    await turn(theirs, 'fil', 'A break')
    await turn(theirs, 'fil', 'It is needed today')
    await send(page).click()
    await expect(dialog(page).getByRole('alert')).toContainText('Adam Admin turned it on meanwhile: “It is needed today”')
    await expect(words(page)).toHaveValue('Too early')
    await send(page).click()
    await expect(toggle(page, 'fil')).not.toBeChecked()
  })

  // The line is gone: nothing happens, and the reason stays. Then the answer is lost: the next press finds it done
  const ONE = `**/orgs/${org.id}/studio/parts/mdl`
  await toggle(page, 'mdl').click()
  await words(page).fill('Models of our cloud')
  await page.route(ONE, (route) => route.abort())
  await send(page).click()
  await expect(dialog(page).getByText(en('cloud.common.offline'))).toBeVisible()
  await expect(words(page)).toHaveValue('Models of our cloud')
  await page.unroute(ONE)
  await page.route(ONE, async (route) => { await route.fetch(); await route.abort() })
  await send(page).click()
  await expect(dialog(page).getByText(en('cloud.common.offline'))).toBeVisible()
  await page.unroute(ONE)
  await send(page).click()
  await expect(toggle(page, 'mdl')).toBeChecked()
  expect((await logOf(page, org, 'studio.part.turned')).filter(({ details }) => (details as { part?: string }).part === 'mdl')).toHaveLength(1)

  // The sign-in ends: what was written is there again
  await toggle(page, 'mdl').click()
  await words(page).fill('We wait for the contract')
  await signInEnds(page, send(page))
  await signInAs(page, org.owner.email)
  await openParts(page, org)
  await toggle(page, 'mdl').click()
  await expect(words(page)).toHaveValue('We wait for the contract')
})

test('before a group goes off the page says what stops, and which rules hold all the same', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED/)
  await nexgile('open', 'org', org)
  await nexgile('open', 'opn', org)
  await openParts(page, org)
  await turn(page, 'org', 'Three units')
  await turn(page, 'opn', 'The build server')
  const client = platformClient(page.request)
  const orgId = org.id
  const { unit } = await client.call('studio.units.create', { params: { orgId }, body: { name: 'Europe', parentId: null } })
  await client.call('studio.units.setRules', { params: { orgId, place: unit.id }, body: { rules: { models: null, connections: null, monthUsd: '400', approverOfUnit: false, content: [], limits: [] } as never, was: 0 } })

  await toggle(page, 'org').click()
  await expect(dialog(page).locator('[data-part-counted="holds"]')).toContainText(say('studio.parts.what.unit_rules_one', { number: '1' }))
  await expectAccessible(page)
  await words(page).fill('We are one team again')
  await send(page).click()
  await expect(toggle(page, 'org')).not.toBeChecked()
  // What cannot be counted now does not keep anybody from turning it off
  await page.route(`**/studio/parts/opn/stops`, (route) => route.abort())
  await toggle(page, 'opn').click()
  await expect(dialog(page).locator('[data-part-not-counted]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(toggle(page, 'opn')).toBeChecked()
  await expect(toggle(page, 'opn')).toBeFocused()
})

test('on a phone, at 320 px, at 200 % zoom and with the keyboard alone, with texts as long as they may be', async ({ page, org }) => {
  test.slow()
  await nexgile('open', 'all', org)
  await openParts(page, org)
  await turn(page, 'cht', 'Kundengesprächsauswertung'.repeat(8))
  // 1280 px at 200 % have the room of 640
  for (const width of [1440, 1280, 1024, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the parts at ${width}`)
    if (width !== 1280 && width !== 1024) await shot(page, `parts-${width}`)
  }
  await toggle(page, 'cht').click()
  await words(page).fill('x'.repeat(200))
  await expectNoSidewaysScroll(page, 'the dialog at 320')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 800 })

  const hands = new Hands(page, false)
  await openParts(page, org)
  await hands.reach(toggle(page, 'qua'))
  await page.keyboard.press('Space')
  await expect(words(page)).toBeFocused()
  await page.keyboard.type('Judges for the answers of the help desk')
  await hands.press(send(page))
  await expect(toggle(page, 'qua')).toBeChecked()
  await expect(toggle(page, 'qua')).toBeFocused()
  await hands.reach(row(page, 'obs').locator('summary'))
  await page.keyboard.press('Enter')
  await expect(row(page, 'obs').getByRole('link')).toBeVisible()
  await hands.reach(row(page, 'obs').getByRole('link'))
})

test('the page is there in less than a second @speed', async ({ page, org }) => {
  await nexgile('open', 'all', org)
  await openParts(page, org)
  const counts = await budgetCounts(page)
  const took: number[] = []
  // the first visit compiles the page in the development build, and does not count
  for (let look = 0; look <= (counts ? 20 : 3); look++) {
    await page.locator('[data-settings-nav="general"]').click()
    await expect(page.locator('[data-studio-parts]')).toHaveCount(0)
    const ms = await pressToShown(page, '[data-settings-nav="new-parts"]', '[data-studio-part]', STUDIO_GAPS_GROUPS.length)
    if (look > 0) took.push(ms)
  }
  test.info().annotations.push({ type: 'opened, p95', description: `${percentile(took, 0.95)} ms (${took.join(', ')})` })
  console.log(`[web-e2e] new parts opened, p95: ${percentile(took, 0.95)} ms (${took.join(', ')})`)
  if (counts) expect(percentile(took, 0.95)).toBeLessThan(1_000)
})
