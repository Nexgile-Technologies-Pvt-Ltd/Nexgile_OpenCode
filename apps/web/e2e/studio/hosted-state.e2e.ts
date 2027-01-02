/**
 * How often a hosted Runtime was there, what it takes, and who of Nexgile looks inside (RDY-8, docs/agents/hosted-runtime.md#uptime and #support):
 *
 * - On a real Runtime of the local stack: an Owner gives a key, an administrator says yes in its Console, the person of the support reads numbers, the log and the runs, each look stands with the customer, and the
 *   Owner ends it. The operators announce work, and the customer reads it. Who may not does not even learn that there is something.
 * - What takes months is answered in the browser's place (`support/hosted-watch.ts`): the numbers of a month, a break, a thousand of them, times in two zones, and slow, failed and refused answers.
 *
 * The rule itself, and a break from its first minute to its messages: apps/platform-api/src/studio/hosted/watch/__tests__.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { STUDIO_HOSTED_STEPS, type StudioHosted, type StudioHostedLook, type StudioHostedOrder } from '@nexgile/platform-client'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { answerCopies, copiesOf } from './support/hosted-copies.ts'
import { answerState, type AnsweredState, breakOf, doorOf, manyBreaks, watchOf } from './support/hosted-watch.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths, type StudioOrg } from './support/studio.ts'
import { theirSignIn } from './support/their-sign-in.ts'

/** Named by STUDIO_HOSTED_OPERATORS and STUDIO_HOSTED_SUPPORT of infra/.env.example. */
const [OPERATOR, SUPPORT] = ['operator@nexgile.test', 'support@nexgile.test']
const MADE_MS = 90_000

const hostedPath = (org: StudioOrg) => `${studioPaths.home(org.slug)}/runtimes/hosted`
const statePath = (org: StudioOrg) => `${hostedPath(org)}/state`
const press = (page: Page, action: string) => page.locator(`[data-hosted-action="${action}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="hosted-${name}"]`)
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const look = (request: APIRequestContext, org: StudioOrg) => platformClient(request).call('studio.hosted.get', { params: { orgId: org.id } })
const ORDER: StudioHostedOrder = { region: 'here', size: 'small', key: { kind: 'ours' }, area: { name: 'Service', timeZone: 'Europe/Berlin' }, administrators: { groups: [], people: ['ada@acme.test'] } }

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'hst', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  const { hosted } = await look(page.request, org).catch(() => ({ hosted: null }))
  if (hosted && hosted.state !== 'ended' && hosted.state !== 'ending') await platformClient(page.request).call('studio.hosted.end', { params: { orgId: org.id }, body: { hostedId: hosted.id } }).catch(() => {})
  await setGaps(page.request, org, 'hst', false)
  await leaveStudio(page, org)
})

test('an Owner gives a key, an administrator says yes in the Runtime, the support looks, and the Owner ends it', async ({ page, org, addMember, browser, requestGuard, consoleGuard }) => {
  test.setTimeout(300_000)
  // a look that is refused, and pages that are not there for somebody
  consoleGuard.allow(/status of 4(00|03|04|09) /)
  const params = { orgId: org.id }
  const client = platformClient(page.request)
  const people = await theirSignIn({ clientSecret: 'a-made-up-secret', users: [{ email: 'ada@acme.test', name: 'Ada' }] })
  const contexts = await Promise.all([1, 2, 3, 4].map(() => browser.newContext({ baseURL: stack.web, reducedMotion: 'reduce' })))
  try {
    const [console_, support, operator, viewer] = await Promise.all(contexts.map((context) => context.newPage())) as [Page, Page, Page, Page]
    // a press that nothing takes says so at once, with a picture of each of the five
    for (const one of [page, console_, support, operator, viewer]) one.setDefaultTimeout(20_000)
    await client.call('studio.hosted.order', { params, body: ORDER }, { idempotencyKey: crypto.randomUUID() })
    const { hosted: ordered } = await look(page.request, org)
    await client.call('studio.hosted.setSignIn', { params, body: { was: ordered!.edits, issuer: people.issuer, clientId: 'agents', clientSecret: 'a-made-up-secret', groupsClaim: 'groups' } })
    await expect.poll(async () => (await look(page.request, org)).hosted?.state, { timeout: MADE_MS, intervals: [1_000] }).toBe('ready')
    const hosted = (await look(page.request, org)).hosted!

    // the administrator of the customer, in the Console of the Runtime
    requestGuard.allow(new URL(hosted.address).origin)
    requestGuard.allow(people.issuer)
    await console_.goto(hosted.address)
    await console_.getByRole('button', { name: 'Sign in' }).or(console_.getByRole('link', { name: 'Sign in' })).click()
    await console_.getByRole('button', { name: /Ada/ }).click()
    await expect(console_).toHaveURL(new RegExp(`^${new URL(hosted.address).origin}`), { timeout: 30_000 })
    await console_.getByRole('link', { name: 'Help from Nexgile', exact: true }).click()
    await expect(console_.getByRole('main')).toContainText('Nobody of Nexgile can look inside, and nobody asks to.')

    // the Owner: what is missing is said at its field, and the texts of an area are asked for by its name
    const { request: made } = await signedInRequestContext(SUPPORT)
    await made.dispose()
    // the Runtime says by itself which areas it has, some seconds after it is connected
    await expect.poll(async () => (await client.call('studio.hosted.state', { params })).areas.map(({ id }) => id), { timeout: 60_000 }).toEqual(['service'])
    await page.goto(hostedPath(org))
    const card = page.locator('[data-hosted-help]')
    await expect(card).toContainText(en('studio.hosted.help.about'))
    await expect(page.locator('[data-hosted-uptime]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await press(page, 'giveHelp').click()
    const give = dialog(page, 'give-help')
    await give.getByRole('button', { name: en('studio.hosted.help.giveButton') }).click()
    await expect(give).toContainText(en('studio.hosted.help.personWrong'))
    await expect(give).toContainText(en('studio.hosted.help.reasonMissing'))
    await expect(give.locator('[data-connection-field="person"]')).toBeFocused()
    await give.locator('[data-connection-field="person"]').fill('nobody@nexgile.test')
    await give.locator('[data-connection-field="reason"]').fill('Case 1182: runs wait <b>„since noon“</b>')
    await give.getByLabel(en('studio.hosted.help.withTexts'), { exact: true }).check()
    await give.getByRole('button', { name: en('studio.hosted.help.giveButton') }).click()
    await expect(give).toContainText(en('studio.hosted.help.areasMissing'))
    await give.locator('[data-hosted-area]').first().check()
    await expectNoSeriousViolations(page)
    await give.getByRole('button', { name: en('studio.hosted.help.giveButton') }).click()
    // somebody who is not of our support is refused at the field
    await expect(give.locator('[data-connection-field="person"]')).toHaveAttribute('aria-invalid', 'true')
    await expect(give).toContainText('is nobody of our support')
    await give.locator('[data-connection-field="person"]').fill(SUPPORT)
    await shot(page, 'give')
    await page.keyboard.press('Enter')
    await expect(give).toHaveCount(0)
    await expect(card.locator('[data-door-state="asked"]')).toBeVisible()
    await expect(card.locator('[data-hosted-waits-for-yes]')).toContainText(en('studio.hosted.help.sayYes'))

    // before the yes there is nothing to see
    await signInAs(support, SUPPORT, '/hosted-runtimes')
    const mine = support.locator('[data-hosted-my-key]').filter({ hasText: org.name })
    await expect(mine).toHaveAttribute('data-door-state', 'asked')
    // the operators' part is not for them
    await expect(support.locator('[data-hosted-all]')).toHaveCount(0)
    await mine.getByRole('link').click()
    const lookAt = (what: string) => support.locator(`[data-hosted-look="${what}"]`)
    await lookAt('numbers').click()
    await expect(support.getByRole('alert').or(support.getByRole('status')).filter({ hasText: en('studio.hosted.operators.refused.closed') })).toBeVisible()
    await expect(support.locator('[data-hosted-text]')).toHaveCount(0)
    await expectNoSeriousViolations(support)

    // the yes, in the Runtime
    const asked = console_.getByRole('main').getByRole('listitem').first()
    await expect(asked).toContainText('Case 1182: runs wait <b>„since noon“</b>', { timeout: 30_000 })
    await asked.getByRole('button', { name: /^Let in/ }).click()
    await console_.getByRole('dialog').getByRole('button', { name: /^Let in for 2 hours/ }).click()
    await expect(asked).toContainText('Can look inside', { timeout: 15_000 })

    // three looks: numbers, the log, and the runs of the area
    await lookAt('numbers').click()
    await expect(support.locator('[data-hosted-seen="numbers"]')).toBeVisible({ timeout: 20_000 })
    await expect(support.locator('[data-hosted-text]')).toContainText('"runsWithinADay"')
    await shot(support, 'inside')
    // the page has heard meanwhile that it is open
    await expect(support.locator('[data-hosted-inside] [data-door-state="open"]')).toBeVisible()
    await lookAt('log').click()
    await expect(support.locator('[data-hosted-seen="log"]')).toBeVisible()
    await expect(support.locator('[data-hosted-text]')).toContainText('"event"')
    await lookAt('runs').click()
    await expect(support.locator('[data-hosted-seen="runs"]')).toBeVisible()
    for (const colorScheme of ['dark', 'light'] as const) {
      await support.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(support)
    }
    for (const width of [640, 390, 320]) {
      await support.setViewportSize({ width, height: 800 })
      await expectNoSidewaysScroll(support, `a look inside at ${width} px`)
    }

    // the customer reads each of them, in the Runtime and in Studio
    await expect(asked).toContainText('Looked 3 times', { timeout: 30_000 })
    await comeBack(page)
    await expect(card.locator('[data-door-state="open"]')).toContainText('Health, logs, and the texts of service', { timeout: 20_000 })
    await shot(page, 'open')
    await page.locator('[data-hosted-link="keys"]').click()
    await expect(page).toHaveURL(`${stack.web}${statePath(org)}#keys`)
    const key = page.locator('[data-hosted-key]')
    await expect(key).toHaveAttribute('data-looks', '3')
    await expect(page.locator('#keys')).toBeFocused()
    const { items } = await client.call('audit.list', { params, query: { action: 'studio.hosted.help_looked', limit: 20 } })
    expect(items.map(({ details }) => details.what).sort()).toEqual(['log', 'numbers', 'runs'])

    // a Viewer reads the state, changes nothing, and is not told of the own address
    const them = await addMember(org, 'viewer@acme.test', 'viewer')
    expect(them).toBeTruthy()
    await signInAs(viewer, 'viewer@acme.test', statePath(org))
    await expect(viewer.locator('[data-studio-hosted-state][data-ready]')).toBeVisible()
    await expect(viewer.locator('[data-hosted-key]')).toHaveCount(1)
    await expect(viewer.locator('[data-hosted-action], [data-hosted-told]')).toHaveCount(0)
    const theirs = platformClient(viewer.context().request)
    const refused = { status: 403, code: 'forbidden' }
    await expect(theirs.call('studio.hosted.askHelp', { params, body: { person: SUPPORT, reason: 'Case 1', hours: 1, withTexts: false, areas: [] } })).rejects.toMatchObject(refused)
    await expect(theirs.call('studio.hosted.setTold', { params, body: { was: null, email: 'x@acme.test', url: null } })).rejects.toMatchObject(refused)
    // and there is no page of the operators for a customer
    await viewer.goto('/hosted-runtimes')
    await expect(viewer.locator('[data-hosted-operators]')).toHaveCount(0)
    await expect(viewer.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
    const outside = await signedInRequestContext('owner@globex.test')
    try {
      for (const rest of ['state', 'state/breaks', 'state/months/2026-12', 'help']) expect((await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/hosted/${rest}`)).status(), rest).toBe(404)
      for (const rest of ['hosted', `hosted/${hosted.id}`, 'hosted-doors']) expect((await outside.request.get(`${stack.web}/api/v1/me/${rest}`)).status(), rest).toBe(404)
    } finally {
      await outside.request.dispose()
    }

    // the operators see that it is there and what its numbers are, and nothing else of it. They announce work
    await signInAs(operator, OPERATOR, '/hosted-runtimes')
    await expect(operator.locator('[data-hosted-my-keys]')).toHaveCount(0)
    await operator.locator('[data-hosted-find-runtime]').fill(org.name)
    const one = operator.locator(`[data-hosted-one="${hosted.id}"]`)
    await expect(one).toContainText('This computer')
    await expect(operator.locator('[data-hosted-one]')).toHaveCount(1)
    await expectNoSeriousViolations(operator)
    await one.getByRole('link').click()
    await press(operator, 'announce').click()
    const announce = dialog(operator, 'announce')
    const local = (hours: number) => operator.evaluate((at) => {
      const date = new Date(at)
      return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    }, Date.now() + hours * 3_600_000)
    await announce.locator('[data-connection-field="from"]').fill(await local(70))
    await announce.locator('[data-connection-field="until"]').fill(await local(76))
    await announce.locator('[data-connection-field="note"]').fill('A new version of the database')
    await announce.getByRole('button', { name: en('studio.hosted.operators.announceButton') }).click()
    await expect(announce).toContainText(en('studio.hosted.operators.fromWrong_other', { count: 72 }))
    await expectNoSeriousViolations(operator)
    await announce.locator('[data-connection-field="from"]').fill(await local(74))
    await shot(operator, 'announce')
    await announce.getByRole('button', { name: en('studio.hosted.operators.announceButton') }).click()
    await expect(announce).toHaveCount(0)
    await expect(operator.locator('[data-hosted-window]')).toContainText('A new version of the database')
    await comeBack(page)
    await expect(page.locator('[data-hosted-window]')).toContainText('A new version of the database', { timeout: 40_000 })
    await press(operator, 'withdraw').click()
    await dialog(operator, 'withdraw').getByRole('button', { name: en('studio.hosted.operators.withdraw'), exact: true }).click()
    await expect(operator.locator('[data-hosted-window]')).toHaveCount(0)

    // the Owner ends it, and the next look finds nothing
    await page.goto(hostedPath(org))
    await press(page, 'endHelp').click()
    await dialog(page, 'end-help').getByRole('button', { name: en('studio.hosted.help.end') }).click()
    await expect(card.locator('[data-hosted-door]')).toHaveCount(0)
    await lookAt('log').click()
    // and what they had on their screen goes with it
    await expect(support.locator('[data-hosted-inside-over]')).toHaveText(en('studio.hosted.inside.over'))
    await expect(support.locator('[data-hosted-text]')).toHaveCount(0)
    await support.reload()
    await expect(support.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
    await expect(asked).toContainText('It was closed in Studio', { timeout: 30_000 })
    await page.goto(`${statePath(org)}#keys`)
    await expect(key).toContainText(en('studio.hosted.help.ended.owner'))
  } catch (error) {
    await Promise.all(contexts.flatMap((context, i) => context.pages().map((one) => one.screenshot({ path: test.info().outputPath(`person-${i + 1}.png`), fullPage: true }).catch(() => {}))))
    throw error
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
    await people.close()
  }
})

// ── answered in the browser's place ──────────────────────────────────────────

const AT = '2026-10-05T08:00:00.000Z'
const OLIVIA = { id: '019b6000-0000-7000-8000-000000000002', name: 'Olivia Owner' }
const READY: StudioHosted = {
  id: '019b6000-0000-7000-8000-000000000001', state: 'ready', region: { code: 'eu', name: 'EU, Frankfurt' }, size: 'small', steps: STUDIO_HOSTED_STEPS.map((name) => ({ step: name, doneAt: AT })), edits: 7, orderedBy: OLIVIA, orderedAt: AT, readyAt: AT,
  address: 'https://agents.acme.example', redirectAddress: 'https://agents.acme.example/sign-in/callback', key: { kind: 'ours', provider: null, id: null, renewedAt: AT }, signIn: { issuer: 'https://login.acme.example/main', clientId: 'agents', hasSecret: true, groupsClaim: 'groups', trustAddresses: false, formerly: [] },
  goesOutFrom: ['203.0.113.14', '203.0.113.15'], addresses: [{ address: 'erp.acme.example', note: '', addedBy: OLIVIA, addedAt: AT }], ownAddresses: [], domain: null, version: '1.8.2', runtimeId: null, takesOver: false, problem: null, stopped: null, refused: [],
  leaving: null, ended: null, deleted: null,
}
const LOOK: StudioHostedLook = { hosted: READY, may: { order: true, manage: true }, offer: { regions: [], keyProviders: [], ownDomains: false } }
async function answered(page: Page, org: StudioOrg, first: Partial<AnsweredState> = {}, may = LOOK.may) {
  await page.route(`**/api/v1/orgs/${org.id}/studio/hosted`, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { ...LOOK, may } }) : route.fallback()))
  // hosted-copies.e2e.ts is about these
  await answerCopies(page, org.id, { copies: copiesOf(READY.id) })
  return answerState(page, org.id, { watch: watchOf(READY.id), breaks: [breakOf()], doors: [], ...first })
}
const isReady = (page: Page) => page.locator('[data-studio-hosted-state][data-ready]')

test('the card with the month beside the promise, and from it to the break and what was done, with the keyboard, in both themes, on a phone, and in two zones', async ({ page, org, browser }) => {
  const { now } = await answered(page, org, { doors: [doorOf()] })
  now.watch = watchOf(READY.id, { doors: [doorOf()] })
  await page.goto(hostedPath(org))
  const card = page.locator('[data-hosted-uptime="9996"]')
  await expect(card).toContainText('99.96%')
  await expect(card).toContainText('December 2026 · promised 99.9%')
  await expect(card).toContainText('The database changed over.')
  await expect(card.locator('[data-day-look="break"]')).toHaveCount(1)
  await expect(card.getByRole('img')).toHaveAccessibleName(/1 day with a break: .*12.*2026/)
  await expect(page.locator('[data-hosted-use="runs"]')).toContainText(en('studio.hosted.use.full'))
  await expect(page.locator('[data-hosted-use="storage"]')).toContainText('16.4 GB of 20 GB')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `cards-${colorScheme}`)
  }
  const link = page.locator('[data-hosted-link="state"]')
  await expect(link).toHaveText(en('studio.hosted.uptime.read'))
  await link.focus()
  await page.keyboard.press('Enter')
  await expect(isReady(page)).toBeVisible()
  // the break itself has the focus, with its time in the zone of the person
  const one = page.locator(`#break-${breakOf().id}`)
  await expect(one).toBeFocused()
  await expect(one).toContainText('A second database now takes over by itself, in some seconds.')
  await expect(page.locator('[data-hosted-month="2026-11"]')).toContainText(en('studio.hosted.watch.missed'))
  await expect(page.locator('[data-hosted-month="2026-10"]')).toContainText(en('studio.hosted.watch.kept'))
  await expect(page.locator('[data-hosted-measurements="2026-11"]')).toHaveAttribute('href', `/api/v1/orgs/${org.id}/studio/hosted/state/months/2026-11`)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `state-${colorScheme}`)
  }
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the state at ${width} px`)
  }
  await shot(page, 'state-phone')

  // the same break is another day in Auckland, and the days and months stay those of UTC
  const said = async (timezoneId: string) => {
    const context = await browser.newContext({ baseURL: stack.web, timezoneId, locale: 'en-GB', storageState: await page.context().storageState() })
    try {
      const theirs = await context.newPage()
      await answered(theirs, org)
      await theirs.goto(statePath(org))
      await expect(isReady(theirs)).toBeVisible()
      return { when: await theirs.locator('[data-hosted-break] h3').innerText(), zone: await theirs.locator('[data-hosted-part="now"]').innerText(), day: await theirs.locator('[data-day-look="break"]').getAttribute('data-day') }
    } finally {
      await context.close()
    }
  }
  const [berlin, auckland] = [await said('Europe/Berlin'), await said('Pacific/Auckland')]
  expect(berlin).toMatchObject({ when: expect.stringMatching(/Dec 12, 2026, 11:58\sPM\s–\sDec 13, 2026, 12:12\sAM/), day: '2026-12-12', zone: expect.stringContaining('Europe/Berlin') })
  expect(auckland).toMatchObject({ when: expect.stringMatching(/Dec 13, 2026, 11:58\sAM\s–\s12:12\sPM/), day: '2026-12-12', zone: expect.stringContaining('Pacific/Auckland') })
})

test('@speed a thousand breaks are there within a second, come page by page, and are found by a word', async ({ page, org }) => {
  await answered(page, org, { breaks: manyBreaks(1_000), watch: watchOf(READY.id, { lastBreak: manyBreaks(1)[0]! }) })
  await page.goto(hostedPath(org))
  const { value: times } = await alone(async () => {
    const each: number[] = []
    for (let i = 0; i < 10; i++) {
      await expect(page.locator('[data-hosted-link="state"]')).toBeVisible()
      each.push(await pressToShown(page, '[data-hosted-link="state"]', '[data-hosted-break]', 50))
      if (i < 9) await page.goBack()
    }
    return each
  })
  test.info().annotations.push({ type: 'measured', description: `from the press to the state with 1,000 breaks: ${times.join(', ')} ms, p95 ${percentile(times, 0.95)} ms` })
  if (await budgetCounts(page)) expect(percentile(times.slice(1), 0.95)).toBeLessThan(1_000)
  await expect(page.locator('[data-hosted-found="1000"]')).toBeVisible()
  await page.locator('[data-hosted-more="breaks"]').click()
  await expect(page.locator('[data-hosted-break]')).toHaveCount(100)
  await page.locator('[data-hosted-find-break]').fill('SÜD')
  await expect(page.locator('[data-hosted-found="1"]')).toBeVisible()
  await expect(page.locator('[data-hosted-break]')).toContainText('The certificate „Süd“ <b>للمبيعات</b> 🙂 was too old.')
  await expect(page).toHaveURL(/find=S/)
  await page.reload()
  await expect(page.locator('[data-hosted-find-break]')).toHaveValue('SÜD')
  await expect(page.locator('[data-hosted-break]')).toHaveCount(1)
  await page.locator('[data-hosted-find-break]').fill('no such word')
  await expect(page.getByText(en('studio.hosted.watch.foundNone'))).toBeVisible()
  await expectNoSeriousViolations(page)
})

test('it is away now, planned work, nothing measured yet, and no Runtime at all', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404 /)
  const open = breakOf({ until: null, minutes: 3, why: null, done: null, writtenAt: null, cause: 'away' })
  const { now } = await answered(page, org, { breaks: [open], watch: watchOf(READY.id, { now: 'down', since: open.from, lastBreak: open }) })
  await page.goto(statePath(org))
  await expect(page.locator('[data-hosted-now="down"]')).toContainText(en('studio.hosted.now.down'))
  await expect(page.locator('[data-hosted-break]')).toContainText(en('studio.hosted.break.open'))
  await expect(page.locator('[data-hosted-break]')).toContainText(en('studio.hosted.cause.away'))
  await expectNoSeriousViolations(page)
  // it is over, and the page finds it by itself
  now.watch = watchOf(READY.id, { planned: [{ id: '019b7200-0000-7000-8000-000000000001', from: '2027-01-17T01:00:00.000Z', until: '2027-01-17T03:00:00.000Z', note: 'A new version of the database' }] })
  now.breaks = [breakOf()]
  await expect(page.locator('[data-hosted-now="up"]')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-hosted-break]')).toContainText('A second database now takes over by itself')
  await expect(page.locator('[data-hosted-window]')).toContainText('A new version of the database')

  now.watch = watchOf(READY.id, { now: 'off', measuredAt: null, months: [], days: [], lastBreak: null, used: null })
  now.breaks = []
  await page.reload()
  await expect(page.locator('[data-studio-hosted-state="off"]')).toContainText(en('studio.hosted.uptime.off'))
  await expect(page.locator('[data-hosted-no-breaks]')).toHaveText(en('studio.hosted.watch.none'))
  await expectNoSeriousViolations(page)

  // this organisation has none
  await page.unrouteAll({ behavior: 'wait' })
  await page.reload()
  await expect(page.locator('[data-studio-hosted-state="none"]')).toContainText(en('studio.hosted.watch.noRuntime'))
})

test('the own address: a secret that is shown once, somebody who was faster, and what was typed after a new sign-in', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_FAILED|status of 4/)
  const { now } = await answered(page, org)
  const sent: unknown[] = []
  let isSignedOut = true
  let conflict = true
  let slowBy = 0
  await page.route('**/studio/hosted/state/told', async (route) => {
    if (isSignedOut) return route.fallback()
    sent.push(route.request().postDataJSON())
    await new Promise((resolve) => setTimeout(resolve, slowBy))
    if (conflict) {
      conflict = false
      now.watch = { ...now.watch, told: { email: 'first@acme.test', url: null, changedAt: AT, last: null } }
      return route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'x', requestId: 'req_e2e', details: { reason: 'changed' } } } })
    }
    now.watch = { ...now.watch, told: { email: 'oncall@acme.test', url: 'https://hooks.acme.example/nexgile', changedAt: AT, last: { at: AT, problem: 'it answered 500', isWaiting: true } } }
    return route.fulfill({ json: { watch: now.watch, secret: 'whsec_made-up-for-a-test' } })
  })
  await page.goto(statePath(org))
  await press(page, 'told').click()
  const told = dialog(page, 'told')
  await told.locator('[data-connection-field="url"]').fill('http://user:x@hooks.acme.example')
  await told.locator('[data-connection-field="email"]').fill('oncall')
  await page.keyboard.press('Enter')
  await expect(told).toContainText(en('studio.hosted.told.emailWrong'))
  await expect(told).toContainText(en('studio.hosted.told.urlWrong'))
  expect(sent).toEqual([])
  await told.locator('[data-connection-field="email"]').fill('oncall@acme.test')
  await told.locator('[data-connection-field="url"]').fill('https://hooks.acme.example/nexgile')
  // whoever signs in again finds what was typed
  await signInEnds(page, told.getByRole('button', { name: en('common.save') }))
  await signInAs(page, org.owner.email, statePath(org), { fresh: true })
  isSignedOut = false
  await press(page, 'told').click()
  await expect(told.locator('[data-connection-field="url"]')).toHaveValue('https://hooks.acme.example/nexgile')
  await told.getByRole('button', { name: en('common.save') }).click()
  await expect(told).toContainText(en('studio.hosted.refused.changed'))
  await expect(page.locator('[data-hosted-told="set"]')).toContainText('first@acme.test')
  // pressed twice, and Enter while it works: it goes out once
  const before = sent.length
  slowBy = 500
  await told.getByRole('button', { name: en('common.save') }).dblclick()
  await page.keyboard.press('Enter')
  await expect(told).toHaveCount(0)
  expect(sent).toHaveLength(before + 1)
  expect(sent.at(-1)).toEqual({ was: AT, email: 'oncall@acme.test', url: 'https://hooks.acme.example/nexgile' })
  await expect(dialog(page, 'told-secret').locator('[data-told="secret"]')).toContainText('whsec_made-up-for-a-test')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(page.getByText('whsec_made-up-for-a-test')).toHaveCount(0)
  await expect(page.locator('[data-hosted-last-call="failed"]')).toContainText('it answered 500. It is tried again.')
})

test('slow and failed answers: a waiting state, one sentence with a way on, and what was there stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_FAILED|status of 5/)
  await answered(page, org, { doors: [doorOf({ state: 'ended', endedAt: '2026-12-30T16:00:00.000Z', endedWhy: 'left' })] })
  let release = () => {}
  const waits = new Promise<void>((resolve) => { release = resolve })
  const state = `**/api/v1/orgs/${org.id}/studio/hosted/state`
  await page.route(state, async (route) => { await waits; await route.fallback() })
  await page.goto(statePath(org))
  await expect(page.getByText(en('studio.hosted.watch.loading')).first()).toBeVisible()
  release()
  await expect(isReady(page)).toBeVisible()
  await expect(page.locator('[data-hosted-key]')).toContainText(en('studio.hosted.help.ended.left'))
  await page.route(state, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'x', requestId: 'req_e2e' } } }))
  await comeBack(page)
  const again = page.getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible()
  await expect(page.locator('[data-hosted-month="2026-12"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.unroute(state)
  await answered(page, org)
  await again.click()
  await expect(again).toHaveCount(0)

  // a card of the page of the Runtime that cannot be read leaves the rest as it is
  await page.route(state, (route) => route.abort())
  await page.goto(hostedPath(org))
  await expect(page.locator('[data-hosted-where]')).toBeVisible()
  await expect(again).toBeVisible()
})
