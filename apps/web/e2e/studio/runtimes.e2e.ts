/**
 * The connected Runtimes of Studio (STU-12) on the local stack, with a made-up Runtime that signs its requests as the real one does:
 *
 * - From the start page to a code; the dialog notices that the Runtime used it; what the Runtime says is on the page: its areas, its version,
 *   a wrong clock, what operators have to repair, the numbers of its days.
 * - Its key taken back: the Runtime is refused at once. A new code brings it back, and somebody else's hand is seen in the open dialog.
 * - An editor and a viewer see all of it and no button, and the service refuses them too; another organisation sees nothing.
 * - The list of everything that a Runtime sends here (FIN-3), for everybody of the organisation, and only with its switch.
 * - A double click, a removed Runtime, a request that fails, Studio turned off meanwhile; the keyboard, axe in both themes, and 320 px.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { REAL_AREA, TryRuntime } from './support/tries.ts'
import { closeStudio, leaveStudio, expectNoSidewaysScroll, openStudio, setGaps, studioPaths, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const runtimesPath = (org: StudioOrg) => `${studioPaths.home(org.slug)}/runtimes`
const card = (page: Page, name: string) => page.locator('[data-runtime]').filter({ has: page.getByRole('heading', { name, exact: true }) })
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const press = (page: Page, name: string, action: string) => card(page, name).locator(`[data-runtime-action="${action}"]`).click()
/** The page reads its list every 15 seconds, and at once when the person comes back to it. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

function madeUpRuntime(): MadeUpRuntime {
  const clock = { get now() { return Date.now() } }
  return new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, clock)
}
const make = (request: APIRequestContext, org: StudioOrg, name: string) => platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
/** What is told on the dialog under a label. */
const told = (page: Page, name: string) => page.locator(`[data-told="${name}"] dd`).first()

test('from the start page to a connected Runtime, its key taken back, a new code, a new name, and removed', async ({ page, org }) => {
  await page.goto(studioPaths.home(org.slug))
  await page.getByRole('link', { name: en('studio.home.runtimes') }).click()
  await expect(page).toHaveURL(`${stack.web}${runtimesPath(org)}`)
  await expect(page.locator('[data-studio-runtimes="0"][data-ready]')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.runtimes.title') })).toBeFocused()
  await expectNoSeriousViolations(page)

  // By the keyboard: no name, then one in two scripts
  await page.locator('[data-connect-runtime]').focus()
  await page.keyboard.press('Enter')
  const connect = dialog(page, 'studio-connect-runtime')
  const field = connect.getByLabel(en('studio.runtimes.name'))
  await expect(field).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(connect.getByText(en('studio.runtimes.nameMissing')).first()).toBeVisible()
  await expect(field).toBeFocused()
  const name = 'Berlin 柏林 🏭'
  await field.fill(`  ${name} `)
  await page.keyboard.press('Enter')
  await expect(connect.locator('[data-pairing="waiting"]')).toBeVisible()
  await expect(connect.getByRole('heading', { name: en('studio.runtimes.connectNamed', { name }) })).toBeVisible()
  await expect(told(page, 'address')).toHaveText(stack.web)
  const command = await told(page, 'command').innerText()
  const code = /^studio pair --code (\S+)$/.exec(command)![1]!
  await expectNoSeriousViolations(page)
  await shot(page, 'code')

  // The Runtime uses the code, and the open dialog notices
  const runtime = madeUpRuntime()
  expect((await runtime.pair(code)).status).toBe(200)
  await expect(connect.locator('[data-pairing="connected"]')).toBeVisible({ timeout: 10_000 })
  await expect(connect).not.toContainText(code)
  const today = new Date().toISOString().slice(0, 10)
  expect((await runtime.ask({ clockBehindMs: 600_000, health: { ready: false, parts: ['objects'], troubles: [{ code: 'model.model_gone', count: 2 }, { code: 'release.taken_back', count: 1 }] } })).status).toBe(200)
  expect((await runtime.numbers({ day: today, started: 1_200, done: 1_100, failed: 4, costUsd: '12.5' })).status).toBeLessThan(300)
  await page.keyboard.press('Escape')
  await expect(connect).toHaveCount(0)

  await comeBack(page)
  const one = card(page, name)
  await expect(one).toHaveAttribute('data-state', 'connected')
  await expect(one).toContainText('Version 1.2.0')
  await expect(one.locator('[data-runtime-area="finance"]')).toContainText('3 open runs')
  await expect(one.locator('[data-runtime-area="finance"]')).toContainText('refunds 1.4.0')
  await expect(one.locator('[data-runtime-area="try-out"]')).toContainText(en('studio.runtimes.areas.forTests'))
  await expect(one.locator('[data-runtime-clock]')).toContainText('10 minutes behind')
  await expect(one).toContainText(en('studio.runtimes.health.parts', { parts: 'objects' }))
  await expect(one.locator('[data-trouble]')).toHaveText([`${en('studio.runtimes.trouble.model.model_gone')} (2 times)`, en('studio.runtimes.trouble.release.taken_back')])
  await one.locator('[data-runtime-numbers]').click()
  await expect(one.locator('[data-numbers-row="finance refunds"]')).toContainText('1,200')
  await expect(one.locator('[data-numbers="1"]')).toContainText('$12.50')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await shot(page, 'connected')
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, 'the Runtimes at 320 px')
  await expectNoSeriousViolations(page)
  await shot(page, 'connected-320')
  await page.setViewportSize({ width: 1280, height: 800 })

  // Its clock is right again, and it says so with its next question
  expect((await runtime.ask()).status).toBe(200)
  await comeBack(page)
  await expect(one.locator('[data-runtime-clock], [data-trouble], [role="alert"]')).toHaveCount(0)

  // The key taken back: the next request of the Runtime is refused
  await press(page, name, 'takeBack')
  const takeBack = dialog(page, 'studio-runtime-take-back')
  await expect(takeBack).toContainText(en('studio.runtimes.takeBack.text'))
  await expectNoSeriousViolations(page)
  await takeBack.getByRole('button', { name: en('studio.runtimes.takeBack.button') }).click()
  await expect(one).toHaveAttribute('data-state', 'taken_back')
  const refused = await runtime.ask()
  expect([refused.status, refused.body.error.details]).toEqual([401, expect.objectContaining({ reason: 'runtime_unknown' })])
  await expect(one.locator('[data-runtime-action="takeBack"]')).toHaveCount(0)
  // what it told stays
  await expect(one).toContainText(en('studio.runtimes.areas.titleLast'))

  // A new code brings one back
  await press(page, name, 'code')
  await dialog(page, 'studio-runtime-new-code').getByRole('button', { name: en('studio.runtimes.code.make') }).click()
  const again = dialog(page, 'studio-runtime-code')
  const second = /--code (\S+)$/.exec(await told(page, 'command').innerText())![1]!
  expect(second).not.toBe(code)
  expect((await madeUpRuntime().pair(code)).status).toBeGreaterThanOrEqual(400)
  const next = madeUpRuntime()
  expect((await next.pair(second)).status).toBe(200)
  await expect(again.locator('[data-pairing="connected"]')).toBeVisible({ timeout: 10_000 })
  await again.getByRole('button', { name: en('common.close'), exact: true }).click()
  expect((await next.ask()).status).toBe(200)
  await comeBack(page)
  await expect(one).toHaveAttribute('data-state', 'connected')

  await press(page, name, 'rename')
  const rename = dialog(page, 'studio-rename-runtime')
  await expect(rename.getByLabel(en('studio.runtimes.name'))).toHaveValue(name)
  await rename.getByLabel(en('studio.runtimes.name')).fill('القاهرة')
  await rename.getByRole('button', { name: en('studio.runtimes.rename.save') }).click()
  await expect(card(page, 'القاهرة')).toBeVisible()
  await page.reload()
  await press(page, 'القاهرة', 'remove')
  await dialog(page, 'studio-runtime-remove').getByRole('button', { name: en('studio.runtimes.remove.button') }).click()
  await expect(page.locator('[data-studio-runtimes="0"]')).toBeVisible()
  expect((await next.ask()).status).toBe(401)
})

test('an editor and a viewer see everything and no button, and the service refuses them; another organisation sees nothing', async ({ page, org, addMember, signInAs, browser }) => {
  const { runtime, pairing } = await make(page.request, org, 'Berlin')
  const madeUp = madeUpRuntime()
  await madeUp.pair(pairing.code)
  await madeUp.ask()
  for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
    await addMember(org, email, role)
    const context = await browser.newContext()
    try {
      const theirs = await context.newPage()
      await signInAs(theirs, email, runtimesPath(org))
      await expect(card(theirs, 'Berlin')).toContainText('refunds 1.4.0')
      await expect(theirs.locator('[data-runtime-numbers]')).toBeVisible()
      await expect(theirs.locator('[data-runtime-action], [data-connect-runtime]')).toHaveCount(0)
      const client = platformClient(context.request)
      const params = { orgId: org.id, runtimeId: runtime.id }
      for (const call of [
        () => client.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name: 'x' } }), () => client.call('studio.runtimes.takeBack', { params }), () => client.call('studio.runtimes.newCode', { params }),
        () => client.call('studio.runtimes.rename', { params, body: { name: 'x' } }), () => client.call('studio.runtimes.delete', { params }),
      ]) await expect(call()).rejects.toMatchObject({ status: 403 })
    } finally {
      await context.close()
    }
  }
  const outside = await signedInRequestContext('owner@globex.test')
  try {
    expect((await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/runtimes`)).status()).toBe(404)
  } finally {
    await outside.request.dispose()
  }
  expect((await madeUp.ask()).status).toBe(200)
})

test('a double click, somebody else at the same time, a request that fails, and Studio turned off', async ({ page, org, consoleGuard }) => {
  const client = platformClient(page.request)
  const list = async () => (await client.call('studio.runtimes.list', { params: { orgId: org.id } })).runtimes
  await page.goto(runtimesPath(org))
  await page.locator('[data-connect-runtime]').click()
  const connect = dialog(page, 'studio-connect-runtime')
  // The longest name, and no letter more
  await connect.getByLabel(en('studio.runtimes.name')).pressSequentially('x'.repeat(101), { delay: 0 })
  await connect.getByRole('button', { name: en('studio.runtimes.code.make') }).dblclick()
  await expect(connect.locator('[data-pairing="waiting"]')).toBeVisible()
  const [only, ...more] = await list()
  expect([only?.name, more]).toEqual(['x'.repeat(100), []])

  // Somebody takes the code back while it is on the page
  await client.call('studio.runtimes.takeBack', { params: { orgId: org.id, runtimeId: only!.id } })
  await expect(connect.locator('[data-pairing="over"]')).toBeVisible({ timeout: 10_000 })
  await connect.getByRole('button', { name: en('common.close'), exact: true }).click()

  // Somebody removes it while the question is open: the answer says so, and the list is right again
  consoleGuard.allow(/status of 404/)
  await press(page, 'x'.repeat(100), 'rename')
  await client.call('studio.runtimes.delete', { params: { orgId: org.id, runtimeId: only!.id } })
  const rename = dialog(page, 'studio-rename-runtime')
  await rename.getByLabel(en('studio.runtimes.name')).fill('Munich')
  await rename.getByRole('button', { name: en('studio.runtimes.rename.save') }).click()
  await expect(rename.getByText(en('studio.errors.gone'))).toBeVisible()
  await rename.getByRole('button', { name: en('common.cancel') }).click()
  await comeBack(page)
  await expect(page.locator('[data-studio-runtimes="0"]')).toBeVisible()

  // The list can't be read for a while: the last one stays
  await make(page.request, org, 'Hamburg')
  await comeBack(page)
  await expect(card(page, 'Hamburg')).toBeVisible()
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const address = `**/api/v1/orgs/${org.id}/studio/runtimes`
  await page.route(address, route => route.abort())
  await comeBack(page)
  await expect(page.locator('[data-studio-problem]')).toBeVisible()
  await expect(card(page, 'Hamburg')).toBeVisible()
  await page.unroute(address)
  await page.locator('[data-studio-problem]').getByRole('button', { name: en('common.retry') }).click()
  await expect(page.locator('[data-studio-problem]')).toHaveCount(0)

  consoleGuard.allow(/status of 403/)
  await closeStudio(page.request, org)
  await comeBack(page)
  await expect(page.getByRole('heading', { level: 1, name: en('web.flags.disabled') })).toBeVisible()
})

test('a Runtime that runs no tests from Studio says what it needs for them, also on a phone; one that does says nothing', async ({ page, org }) => {
  const ways = { 'Without an area for tests': { areas: [REAL_AREA] }, 'Takes no tests': { takes: ['releases', 'try'] }, 'Takes tests': {} }
  for (const [name, way] of Object.entries(ways)) await TryRuntime.connect(page.request, org, name, way)
  await page.goto(runtimesPath(org))
  for (const name of Object.keys(ways)) await expect(card(page, name)).toBeVisible()
  const note = (name: string) => card(page, name).locator('[data-runtime-no-tests]')
  for (const name of Object.keys(ways).slice(0, 2)) {
    await expect(note(name)).toContainText(en('studio.runtimes.noTests'))
    await expect(note(name).getByRole('link')).toHaveAttribute('href', /connect-studio\.md#the-tests-of-a-draft$/)
  }
  await expect(note('Takes tests')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'no-tests')
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, 'a Runtime that runs no tests, at 320 px')
  await shot(page, 'no-tests-320')
})

test('whoever answers for data protection reads on the page everything that a Runtime sends here; without the switch there is no such list', async ({ page, org, addMember, signInAs, browser }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await setGaps(page.request, org, 'org', false)
  await page.goto(runtimesPath(org))
  await expect(page.locator('[data-studio-runtimes="0"][data-ready]')).toBeVisible()
  await expect(page.locator('[data-runtimes-send]')).toHaveCount(0)

  await setGaps(page.request, org, 'org', true)
  // also before the first Runtime is connected, and for who may change nothing
  for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 700 } })
    const viewer = await context.newPage()
    await signInAs(viewer, 'viewer@acme.test', runtimesPath(org))
    const list = viewer.locator('[data-runtimes-send]')
    const summary = list.getByText(en('studio.runtimes.sent.heading'))
    await expect(summary).toBeVisible()
    await expect(list.locator('[data-sent]').first()).toBeHidden()
    await summary.focus()
    await viewer.keyboard.press('Enter')
    await expect(list.locator('[data-sent="numbers"]')).toBeVisible()
    // each kind has its line. `src/studio/runtimes/__tests__/what-is-sent.test.tsx` holds them against the messages, field by field
    expect(await list.locator('[data-sent]').evaluateAll((lines) => lines.map((line) => line.getAttribute('data-sent')))).toEqual(['itself', 'areas', 'numbers', 'use', 'now', 'console', 'programs', 'rules', 'judges', 'proofs', 'asked', 'cases', 'sources'])
    await expect(list.getByText(en('studio.runtimes.sent.never'))).toBeVisible()
    await expectNoSidewaysScroll(viewer, `what a Runtime sends, ${colorScheme}`)
    await expectNoSeriousViolations(viewer)
    await shot(viewer, `sent-${colorScheme}`)
    await context.close()
  }
  await setGaps(page.request, org, 'org', false)
})
