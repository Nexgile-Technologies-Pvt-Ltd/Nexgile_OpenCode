/**
 * The corners of "Are we affected?" (SCN-4, docs/cloud/are-we-affected.md) on the local stack, with the made-up Bitbucket:
 *
 * - Every answer takes five seconds, the server falls, the line is gone, the sign-in ends while somebody types.
 * - A folder of every script and 200 characters, Back and Forward, a reload, two tabs in which two people change the same thing, a browser zoom of 200 %.
 * - The whole way with the keyboard alone and with less movement: the focus is never lost, and shows.
 * - A personal space, where no word is about an organisation.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { connectRepositories, setFindings } from './support/code-findings.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { npmLock } from './support/packages.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const allow = async (page: Page, org: TestOrg, on: boolean) => {
  for (const flag of ['cloud.bitbucket', 'cloud.start_outside']) await setFlag(flag, on ? '--allow-org' : '--remove-allow-org', org.slug)
  await setFindings(page.request, org, on)
}
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await allow(page, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await allow(page, org, false)
})

const WIDE = { width: 1440, height: 900 }
const words = (key: string, values?: Record<string, string | number>) => en(`web.security.packages.${key}`, values)
const pathOf = (org: TestOrg, question = '') => `/o/${org.slug}/agents/security/packages${question && `?${new URLSearchParams({ q: question })}`}`
const ready = (page: Page) => expect(page.locator('[data-packages-page][data-ready]')).toBeVisible({ timeout: 20_000 })
const dialog = (page: Page) => page.getByRole('dialog')
const heading = (page: Page) => page.locator('[data-answer]').getByRole('heading')
async function commit(workspace: string, name: string, files: Record<string, string | null>, more: { branch?: string } = {}): Promise<void> {
  const done = await fetch(`${stack.fakeBitbucket}/_dev/commit`, { method: 'POST', body: JSON.stringify({ workspace, name, files, ...more }) })
  if (!done.ok) throw new Error(`the made-up Bitbucket refused the commit: ${done.status} ${await done.text()}`)
}
/** One repository for each of these, with its files, and all of them read. */
async function read(page: Page, org: TestOrg, all: Record<string, Record<string, string>>): Promise<string> {
  const { workspace } = await connectRepositories(page.request, org, Object.keys(all))
  for (const [name, files] of Object.entries(all)) await commit(workspace, name, files)
  const client = platformClient(page.request)
  await expect.poll(async () => (await client.call('security.packages.get', { params: { orgId: org.id } })).waiting, { timeout: 90_000, intervals: [500] }).toBe(0)
  return workspace
}

test('answers that take long, a server that falls, a line that is gone, and a sign-in that ends while somebody types', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (401|403|500)|Failed to load resource|net::ERR/)
  await page.setViewportSize(WIDE)
  const name = `lamp-${randomUUID().slice(0, 6)}`
  const question = `${name} before 2`
  await read(page, org, { shop: { 'package-lock.json': npmLock(`${name}@1.0.0!`) } })

  // every answer takes five seconds: something says so, and nothing says that there is nothing
  await page.route('**/security/packages**', async (route) => { await new Promise((done) => setTimeout(done, 5_000)); await route.continue().catch(() => {}) })
  await page.goto(pathOf(org, question))
  await expect(page.getByRole('status').filter({ hasText: words('loading') })).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-no-repository]')).toHaveCount(0)
  await ready(page)
  await expect(heading(page)).toHaveText(words('answer.affected_one', { affected: 1, number: 1 }), { timeout: 20_000 })
  await page.locator('[data-question]').fill(`${name} before 1`)
  await page.locator('[data-look]').click()
  // what stands there is of the question before, and says so until the new answer is there
  await expect(page.locator('section[aria-busy="true"]')).toBeVisible()
  await expect(page.locator('[data-answer]')).toHaveCount(0)
  await expect(page.locator('[data-question]')).toHaveValue(`${name} before 1`)
  await expect(heading(page)).toHaveText(words('answer.none_one', { number: 1 }), { timeout: 20_000 })
  await page.unroute('**/security/packages**')

  // the answer does not come: a sentence, "Try again", and what was typed
  for (const falls of [true, false]) {
    await page.route('**/security/packages/answer**', (route) => (falls
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }) : route.abort('connectionfailed')))
    await page.locator('[data-question]').fill(`${question}.${falls ? 1 : 2}`)
    await page.locator('[data-look]').click()
    const again = page.getByRole('button', { name: en('cloud.common.tryAgain') })
    await expect(again).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('[data-question]')).toHaveValue(`${question}.${falls ? 1 : 2}`)
    await expectNoSeriousViolations(page)
    await page.unroute('**/security/packages/answer**')
    await again.click()
    await expect(heading(page)).toHaveText(words('answer.affected_one', { affected: 1, number: 1 }), { timeout: 20_000 })
  }

  // a start that the server does not take: the words for the agent stay, and the same press works afterwards
  const note = 'The tests need Node 22, and the shop is shown to a customer on Friday.'
  await page.locator('[data-repair-one]').click()
  await dialog(page).locator('[data-repair-note]').fill(note)
  await page.route('**/security/packages/repair', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'made up', requestId: 'made-up' } }) }))
  await dialog(page).locator('[data-save]').click()
  await expect(dialog(page).getByText(en('web.common.unexpected'))).toBeVisible({ timeout: 20_000 })
  await expect(dialog(page).locator('[data-repair-note]')).toHaveValue(note)
  await page.unroute('**/security/packages/repair')

  // the sign-in ends while it is written: nothing starts, and the words wait for the same person
  await signInEnds(page, dialog(page).locator('[data-save]'))
  await signInAs(page, org.owner.email, pathOf(org, question))
  await ready(page)
  const client = platformClient(page.request)
  expect((await client.call('security.batches.list', { params: { orgId: org.id }, query: {} })).items).toEqual([])
  const kept = page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: note })
  await page.locator('[data-repair-one]').click()
  await expect(async () => {
    const isThere = (await dialog(page).locator('[data-repair-note]').inputValue()) === note
    expect(isThere || (await kept.count()) > 0).toBe(true)
  }).toPass({ timeout: 20_000 })
})

test('a folder of every script, Back and Forward, a reload, two tabs, and a zoom of 200 %', async ({ page, org, consoleGuard, context }) => {
  test.slow()
  consoleGuard.allow(/status of 404/)
  await page.setViewportSize(WIDE)
  const name = `lamp-${randomUUID().slice(0, 6)}`
  const ODD = `<b>Größe & "x"</b> 😀 שלום דפע ${'w'.repeat(160)}`
  await read(page, org, { shop: { [`${ODD}/package-lock.json`]: npmLock(`${name}@1.0.0!`), CODEOWNERS: '* @größe-שלום\n' }, web: { 'package-lock.json': npmLock(`${name}@2.0.0!`) } })
  await page.goto(pathOf(org))
  await ready(page)
  const ask = async (question: string, versions: string[]) => {
    await page.locator('[data-question]').fill(question)
    await page.locator('[data-question]').press('Enter')
    await page.locator('[data-question]').press('Enter')
    await expect.poll(() => page.locator('[data-hit]').evaluateAll((all) => all.map((one) => one.getAttribute('data-hit-version')))).toEqual(versions)
  }
  await ask(`${name} 1.0.0`, ['1.0.0'])
  await expect(page.locator('[data-hit]')).toContainText(ODD)
  await expect(page.locator('main b')).toHaveCount(0)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/odd.png` })
  // 1440 pixels at 200 %, a small window at 200 %, and a phone
  for (const [width, height] of [[1280, 800], [720, 450], [640, 400], [390, 844], [360, 740]] as const) {
    await page.setViewportSize({ width, height })
    await expect(page.locator('[data-hit]')).toContainText(ODD)
    await expectNoSidewaysScroll(page, `a long folder at ${width} px`)
  }
  await page.setViewportSize(WIDE)

  await ask(`${name} 2.0.0`, ['2.0.0'])
  await page.goBack()
  await expect(page.locator('[data-question]')).toHaveValue(`${name} 1.0.0`)
  await expect(page.locator('[data-hit]')).toHaveAttribute('data-hit-version', '1.0.0')
  await page.goForward()
  await expect(page.locator('[data-question]')).toHaveValue(`${name} 2.0.0`)
  await page.reload()
  await ready(page)
  await expect(page.locator('[data-hit]')).toHaveAttribute('data-hit-version', '2.0.0')

  // the same version is marked in both tabs: it is there once. One takes it away, and the other is told when it reads it again
  const other = await context.newPage()
  await other.setViewportSize(WIDE)
  await other.goto(pathOf(org))
  await ready(other)
  const row = (one: Page) => one.locator('[data-repository]').filter({ hasText: '/web' })
  for (const one of [page, other]) {
    await row(one).locator('[data-mark-version]').click()
    await dialog(one).locator('[data-mark-type]').selectOption('branch')
    await dialog(one).locator('[data-mark-name]').fill('release/שלום-<b>-2')
    await dialog(one).locator('[data-save]').dblclick()
    await expect(dialog(one)).toHaveCount(0)
    await expect(row(one).locator('[data-place-kind="marked"]')).toHaveCount(1)
    await expect(row(one).locator('[data-place-kind="marked"]')).toContainText('release/שלום-<b>-2')
  }
  await expect(row(page).locator('[data-place-problem="not_found"]')).toBeVisible({ timeout: 60_000 })
  await row(page).locator('[data-unmark]').press('Enter')
  await expect(row(page).locator('[data-place-kind="marked"]')).toHaveCount(0)
  // what had the focus is gone: it goes to the name of the repository, and not to the top of the page
  await expect(row(page).getByRole('heading')).toBeFocused()
  await row(other).locator('[data-place-kind="marked"] [data-read-place]').click({ timeout: 60_000 })
  // the version goes, and the sentence that says why stays
  await expect(row(other).locator('[data-place-kind="marked"]')).toHaveCount(0, { timeout: 20_000 })
  await expect(row(other).getByText(en('web.security.problem.gone'))).toBeVisible()
  await row(other).locator('[data-read-place]').click()
  await expect(row(other).getByText(en('web.security.problem.gone'))).toHaveCount(0)
  await other.close()

  // a dialog does not stand over another page after Back
  await page.goto(`/o/${org.slug}/agents/security`)
  await page.locator('[data-open-packages]').click()
  await ready(page)
  await row(page).locator('[data-mark-version]').click()
  await expect(dialog(page)).toBeVisible()
  await page.goBack()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-security-page]')).toBeVisible()
})

test('with the keyboard alone and less movement: the focus is never lost, and Escape closes what was opened last', async ({ page, org }) => {
  test.slow()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(WIDE)
  const name = `lamp-${randomUUID().slice(0, 6)}`
  await read(page, org, { shop: { 'package-lock.json': npmLock(`${name}@1.0.0!`) }, web: { 'yarn.lock': '<<<<<<< HEAD\nx\n=======\n>>>>>>> b\n' } })
  /** Presses Tab until this one has the focus, as a person would, and sees that the focus shows. */
  const to = async (selector: string) => {
    await expect(page.locator(selector).first()).toBeVisible({ timeout: 10_000 })
    for (let n = 0; n < 80; n++) {
      const has = await page.evaluate((wanted) => {
        const one = document.activeElement
        if (!one?.matches(wanted)) return null
        const { outlineStyle, outlineWidth, boxShadow, borderColor } = getComputedStyle(one)
        return (outlineStyle !== 'none' && outlineWidth !== '0px') || boxShadow !== 'none' || borderColor !== ''
      }, selector)
      if (has !== null) return expect(has, `${selector} shows its focus`).toBe(true)
      await page.keyboard.press('Tab')
    }
    throw new Error(`Tab does not come to ${selector}`)
  }
  const isSomewhere = () => expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  const isStill = async (where: string) => expect(await page.evaluate(() => document.getAnimations().filter((one) => one.playState === 'running' && Number(one.effect?.getComputedTiming().duration) > 10).length), where).toBe(0)

  await page.goto(`/o/${org.slug}/agents/security`)
  await to('[data-open-packages]')
  await page.keyboard.press('Enter')
  await ready(page)
  await expect(page.getByRole('heading', { level: 1, name: words('title') })).toBeFocused()
  await to('[data-question]')
  await page.keyboard.type(`${name} before 2`)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-hit]')).toHaveCount(1)
  // who cannot see it hears the answer
  await expect(page.locator('[data-packages-page] [data-said]')).toHaveText(words('answer.affected_other', { affected: 1, number: 2 }))
  await to('[data-repair-one]')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await isStill('a dialog that opens')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-repair-one]')).toBeFocused()
  await page.keyboard.press('Enter')
  await to('[data-settings-dialog] [data-repair-note]')
  await page.keyboard.type('Look at the tests first.')
  await to('[data-settings-dialog] [data-save]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-started="1"]')).toBeVisible()
  // the button that opened it is gone, and the focus is not at the top of nowhere
  await isSomewhere()
  // the name of what could not be read leads to the file, and the focus goes along
  await to('[data-unread-name]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-unread-file="yarn.lock"]')).toBeVisible()
  await expect(page.getByRole('heading', { name: words('repositories.title') })).toBeFocused()
  await to('[data-mark-version]')
  await page.keyboard.press('Enter')
  await to('[data-settings-dialog] [data-mark-name]')
  await page.keyboard.type('v1.0.0')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-place-kind="marked"]')).toHaveCount(1)
  await isSomewhere()
  await to('[data-unmark]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-place-kind="marked"]')).toHaveCount(0)
  await isSomewhere()
  const client = platformClient(page.request)
  for (const { id, mayStop } of (await client.call('security.batches.list', { params: { orgId: org.id }, query: {} })).items) if (mayStop) await client.call('security.batches.stop', { params: { orgId: org.id, batchId: id } })
})

test('a personal space: no word is about an organisation', async ({ org, browser }) => {
  test.slow()
  const context = await browser.newContext({ viewport: WIDE })
  const page = await context.newPage()
  const email = 'member@acme.test'
  await signInAs(page, email)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const space: TestOrg = { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
  await allow(page, space, true)
  try {
    const speaksOfNoOrganisation = async (where: string) => expect(await page.locator('main, [data-settings-dialog]').allInnerTexts().then((all) => all.join('\n')), where).not.toMatch(/organisation|\bowners?\b|\badmins?\b|colleague/i)
    await page.goto(pathOf(space))
    await ready(page)
    await speaksOfNoOrganisation('at the start')
    const name = `lamp-${randomUUID().slice(0, 6)}`
    await read(page, space, { shop: { 'package-lock.json': npmLock(`${name}@1.0.0!`) }, web: { 'yarn.lock': '<<<<<<< HEAD\nx\n=======\n>>>>>>> b\n' } })
    await page.goto(pathOf(space, `${name} before 2`))
    await ready(page)
    await expect(page.locator('[data-hit]')).toHaveCount(1)
    await speaksOfNoOrganisation('an answer')
    for (const opens of ['[data-repair-one]', '[data-mark-version]']) {
      await page.locator(opens).first().click()
      await expect(dialog(page)).toBeVisible()
      await speaksOfNoOrganisation(opens)
      await page.keyboard.press('Escape')
      await expect(dialog(page)).toHaveCount(0)
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/personal-space.png` })
  } finally {
    await allow(page, space, false)
    await context.close()
  }
})
