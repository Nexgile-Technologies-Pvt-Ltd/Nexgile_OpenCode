/**
 * The page "Personal data that is found" (GRD-7) on the local stack:
 *
 * - From the card of the rules to one switch for each kind, how a date and a link are hidden, the same with a rule for each place, and a text whose signs change
 *   with each switch. Studio looks at it with its own small models. With axe in both themes, on phones and at 200 %.
 * - What the services of a cloud find beside our own check, by a made-up Runtime: both numbers and what holds, a service that is away, a Runtime of before, none.
 * - Which services of clouds may read texts, and a check by Azure AI Language for every area.
 * - Who may do what, two people at the same time, and all of it with the keyboard alone.
 */
import type { Browser, Page } from '@playwright/test'
import type { Comparison, OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { rulesNow, rulesPath, signedRules, writeRules } from './support/content-rules.ts'
import { makeProject } from './support/projects.ts'
import { ADMIN, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { TextRuntime } from './support/text-runtime.ts'

const VIEWER = 'viewer@acme.test'
const PACKAGE = [{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refund\nversion: "1.0.0"\n' }]

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

/** The whole of it: the page scrolls inside the window, so the window gets as long as the page. */
async function shot(page: Page, name: string): Promise<void> {
  const size = page.viewportSize()!
  await page.setViewportSize({ ...size, height: await page.locator('[data-personal-page]').evaluate((it) => Math.ceil(it.getBoundingClientRect().height)) + 260 })
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  await page.setViewportSize(size)
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as<T>(browser: Browser, email: string, path: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    return await use(page)
  } finally {
    await context.close()
  }
}
const personalPath = (org: StudioOrg) => rulesPath(org, '?view=personal')
const open = async (page: Page, org: StudioOrg) => {
  await page.goto(personalPath(org))
  await expect(page.locator('[data-personal-page]')).toBeVisible()
}
const card = (page: Page, name: string) => page.locator(`[data-rules-card="${name}"]`)
const choice = (page: Page, name: string) => page.locator(`[data-rules-choice="${name}"]`)
const line = (page: Page, kind: string) => page.locator(`[data-personal-kind="${kind}"]`)
const flip = (page: Page, kind: string) => line(page, kind).getByRole('switch').click()
const saved = (page: Page) => expect(page.locator('[data-content-rules]:not([data-saving])')).toBeVisible()
const signs = (page: Page) => card(page, 'try-personal').locator('[data-rules-sign]')
const draftOf = async (page: Page, org: StudioOrg): Promise<OrganizationRules> => ((await rulesNow(page.request, org)).draft?.rules ?? {}) as OrganizationRules

const AZURE: Comparison = {
  isAnswered: true,
  compared: {
    name: 'Azure AI Language', service: 'azure-ai-language', region: 'West Europe', hasNoKey: true, least: 0.6, text: 'Kim Berg lives in Essen and works for Northwind Lamps. The order came from 203.0.113.14.', tookMs: 120,
    rows: [
      { kind: 'name', as: 'Person', words: 'Kim Berg', ours: 0.91, theirs: { sure: 0.97, counts: true }, then: 'hide' },
      { kind: 'town', as: 'City', words: 'Essen', ours: 0.88, theirs: { sure: 0.52, counts: false }, then: 'hide' },
      { kind: 'organisation', as: 'Organization', words: 'Northwind Lamps', ours: 0.64, theirs: { sure: 0.9, counts: true }, then: 'hide' },
      { kind: 'ip_address', as: 'IPAddress', words: '203.0.113.14', ours: 1, theirs: { sure: 1, counts: true }, then: 'let_through' },
    ],
  },
}

test('one switch for each kind: the text beside it shows at once what a model still reads, and the version holds exactly that', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await page.goto(rulesPath(org))
  await expect(card(page, 'personal')).toContainText('29 kinds')
  await page.locator('[data-rules-to-kinds]').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Personal data that is found')
  await expect(page.locator('[data-personal-kind]')).toHaveCount(29)
  await expect(page.locator('[data-personal-kind][data-on="true"]')).toHaveCount(0)
  await expectAccessible(page)

  // Nothing is on yet, so a model reads all of it
  await page.locator('[data-personal-check]').click()
  await expect(page.locator('[data-personal-nothing]')).toBeVisible({ timeout: 60_000 })
  await expect(signs(page)).toHaveCount(0)

  // The sentence decides what is a town, and the same town has the same sign
  await flip(page, 'town')
  await expect(line(page, 'town')).toHaveAttribute('data-on', 'true')
  await expect(signs(page)).toHaveText(['town 1', 'town 2'], { timeout: 30_000 })
  expect(await draftOf(page, org)).toEqual({ content: { places: { to_model: { town: 'hide' } } } })
  await expect(page.locator('[data-rules-note="draft"]')).toContainText('It works nowhere until somebody else approves it.')

  // A hidden date is a sign, then only its year, then another day with the same distance
  await flip(page, 'date')
  await expect(choice(page, 'hidden-date')).toHaveValue('whole')
  await expect(signs(page)).toHaveText(['town 1', 'town 2', 'date 1', 'date 2'], { timeout: 30_000 })
  await choice(page, 'hidden-date').selectOption('moved')
  await expect(card(page, 'try-personal')).toContainText('seven days stay seven days', { timeout: 30_000 })
  const days = (await signs(page).allInnerTexts()).slice(2).map((day) => Date.parse(`${day} 2026 UTC`))
  expect(days[1]! - days[0]!).toBe(7 * 86_400_000)
  expect(days[0]).not.toBe(Date.parse('3 May 2026 UTC'))

  await flip(page, 'link')
  await choice(page, 'hidden-link').selectOption('person')
  await saved(page)
  await page.locator('[data-personal-text]').fill('See https://shop.example/u/kim?page=2 in Essen.')
  await page.locator('[data-personal-text]').press('Control+Enter')
  await expect(signs(page)).toHaveText(['link 1', 'town 1'], { timeout: 30_000 })
  await expect(card(page, 'try-personal').locator('[data-rules-reads]')).toContainText('https://shop.example/u/')
  expect(await draftOf(page, org)).toEqual({ content: { places: { to_model: { link: 'hide', date: 'hide', town: 'hide' } }, hiddenAs: { date: 'moved', link: 'person' } } })

  // A rule for each place, for the kinds of this card alone
  await page.locator('[data-rules-change="kinds-small"]').click()
  await expect(page.getByRole('dialog').locator('[data-rules-kind]')).toHaveCount(13)
  await page.getByRole('dialog').locator('[data-rules-choice="job"]').selectOption('refuse')
  await expectAccessible(page)
  await page.getByRole('dialog').locator('[data-rules-save]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(line(page, 'job')).toContainText('Refused')

  // Off again, the kind and how it was hidden are gone
  await flip(page, 'link')
  await saved(page)
  await expect(choice(page, 'hidden-link')).toHaveCount(0)
  const wanted = await draftOf(page, org)
  expect(wanted.content!.hiddenAs).toEqual({ date: 'moved' })
  for (const [name, size] of [['page', { width: 1440, height: 900 }], ['zoomed', { width: 640, height: 400 }], ['390', { width: 390, height: 844 }], ['320', { width: 320, height: 700 }]] as const) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, name)
    await shot(page, name)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // Once another person has approved it, everybody reads the same, and whoever may not write has nothing to press
  const { id, revision } = (await rulesNow(page.request, org)).draft!.version
  await platformClient(page.request).call('studio.contentRules.discard', { params: { orgId: org.id }, body: { id, revision } })
  await signedRules(page, org, wanted)
  await addMember(org, VIEWER, 'viewer')
  await as(browser, VIEWER, personalPath(org), async (hers) => {
    await expect(line(hers, 'date')).toContainText('Shift all dates of a case')
    await expect(line(hers, 'date').getByRole('switch')).toHaveAttribute('aria-disabled', 'true')
    await line(hers, 'date').getByRole('switch').click({ force: true })
    await expect(line(hers, 'date')).toHaveAttribute('data-on', 'true')
    await expect(hers.locator('[data-rules-change]')).toHaveCount(0)
    await hers.locator('[data-personal-check]').click()
    await expect(signs(hers).first()).toHaveText('town 1', { timeout: 60_000 })
    await expect(hers.locator('[data-beside-lacks]')).toBeVisible()
    await expectAccessible(hers)
  })
})

test('the services of a cloud beside our own check: both numbers and what holds, and each reason why there are none', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  await makeProject(page.request, org, 'Refunds', PACKAGE)
  await open(page, org)
  await expect(page.locator('[data-beside-lacks="place"]')).toBeVisible()
  await expect(page.locator('[data-beside-compare]')).toHaveCount(0)
  const there = await TextRuntime.connect(page, org, 'Kiel')
  await writeRules(page.request, org, { content: { places: { to_model: { name: 'hide' } } } })
  await open(page, org)
  await page.locator('[data-beside-compare]').click()
  await there.answers({ compared: [AZURE, { isAnswered: false, name: 'Armor', service: 'model-armor', why: 'It did not answer in time.' }] })
  const azure = page.locator('[data-beside="azure-ai-language"]')
  await expect(azure).toContainText('Region West Europe, no key')
  await expect(azure.locator('[data-beside-kind="name"]')).toHaveText('Names of people Kim Berg 0.91 0.97 Hidden', { useInnerText: true })
  await expect(azure.locator('[data-beside-kind="town"]')).toContainText('0.52, too unsure')
  await expect(azure.locator('[data-beside-kind="ip_address"]')).toHaveText('IP addresses 203.0.113.14 1.00 1.00 Nothing', { useInnerText: true })
  await expect(page.locator('[data-beside-failed="model-armor"]')).toHaveText('Armor could not be compared. It did not answer in time.')
  // no text of a person went there, and the rules of the draft did
  expect(there.asked[0]).toEqual({ text: '', place: 'input', organization: { content: { places: { to_model: { name: 'hide' } } } }, ofPackage: null, compare: { language: 'en' } })
  await expectAccessible(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot(page, 'beside')
  await page.setViewportSize({ width: 320, height: 700 })
  await expectNoSidewaysScroll(page, '320')
  // on a phone the page alone scrolls, and no row is cut off
  expect(await azure.getByRole('region').evaluate((it) => it.scrollHeight - it.clientHeight)).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 1280, height: 800 })

  // Another language, or another rule: what stands there is about something else
  await choice(page, 'beside-language').selectOption('de')
  await expect(card(page, 'beside-ours').locator('[data-rules-is-old]')).toBeVisible()
  await page.locator('[data-beside-compare]').click()
  await there.answers({ compared: [] })
  await expect(page.locator('[data-beside-none]')).toBeVisible()
  expect(there.asked[1]!.compare).toEqual({ language: 'de' })
  // a Runtime of before looks at the empty text, and says nothing about the services
  await page.locator('[data-beside-compare]').click()
  await there.answers({})
  await expect(card(page, 'beside-ours').locator('[data-rules-refused]')).toHaveText(/newer version|too old/i)
})

test('which services of clouds may read texts, and Azure AI Language for every area', async ({ page, org }) => {
  await page.goto(rulesPath(org))
  await expect(choice(page, 'clouds')).toHaveValue('areas')
  await choice(page, 'clouds').selectOption('some')
  const services = page.locator('[data-rules-clouds]')
  await expect(services).toHaveCount(5)
  for (const id of ['azure-content-safety', 'bedrock-guardrail', 'model-armor', 'nemo-guardrails']) await page.locator(`[data-rules-clouds="${id}"]`).uncheck()
  await saved(page)
  expect(await draftOf(page, org)).toEqual({ clouds: { services: ['azure-ai-language'] } })
  // its finds follow the rule of each kind, so nobody chooses for the service what follows
  const azure = page.locator('[data-rules-check="azure-ai-language"]')
  await azure.getByRole('switch').click()
  await expect(azure).toContainText('the rule of that kind says what follows')
  await azure.locator('[data-rules-change]').click()
  await expect(choice(page, 'check-found')).toHaveCount(0)
  await page.getByRole('dialog').locator('[data-rules-save]').click()
  await saved(page)
  expect((await draftOf(page, org)).checks).toEqual({ 'azure-ai-language': { places: ['input', 'from_outside', 'to_system'], away: 'stop' } })
  await page.locator('[data-rules-clouds="azure-ai-language"]').uncheck()
  await expect(choice(page, 'clouds')).toHaveValue('nowhere')
  await saved(page)
  expect((await draftOf(page, org)).clouds).toEqual({ services: [] })
  await expectAccessible(page)
})

test('two people switch different kinds at the same time, and both stay; the keyboard alone is enough', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 409/)
  await addMember(org, ADMIN, 'admin')
  await writeRules(page.request, org, { content: { places: { to_model: { name: 'hide' } } } })
  await open(page, org)
  await as(browser, ADMIN, personalPath(org), async (his) => {
    await flip(his, 'country')
    await saved(his)
  })
  // this page has not heard of the other change yet
  await line(page, 'job').getByRole('switch').focus()
  await page.keyboard.press('Space')
  await saved(page)
  await expect.poll(async () => Object.keys((await draftOf(page, org)).content?.places?.to_model ?? {}).sort()).toContain('country')
  if (!('job' in ((await draftOf(page, org)).content!.places!.to_model as object))) {
    // the page said that somebody else was faster, and shows what holds now
    await expect(line(page, 'country')).toHaveAttribute('data-on', 'true')
    await line(page, 'job').getByRole('switch').press('Space')
    await saved(page)
  }
  await expect(line(page, 'job')).toHaveAttribute('data-on', 'true')
  await expect.poll(async () => Object.keys((await draftOf(page, org)).content!.places!.to_model!).sort()).toEqual(['country', 'job', 'name'])
  // from the switch on, the next stops are the switches below it
  await line(page, 'job').getByRole('switch').focus()
  await page.keyboard.press('Tab')
  await expect(line(page, 'ip_address').getByRole('switch')).toBeFocused()
  expect(en('studio.contentRules.personal.title')).toBe('Personal data that is found')
})
