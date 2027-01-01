/**
 * "Runtime hosted by Nexgile" for real work (RDY-6, docs/agents/hosted-runtime.md) on the local stack, where one is a real Runtime as a program of this machine, with a database and a gateway of its own
 * (STUDIO_HOSTED_* of infra/.env.example; docs/cloud/local-stack.md#hosted-runtimes-for-real-work):
 *
 * - From the page of the Runtimes to an order, the sign-in service, the first administrator in its Console, and the proof of what was deleted; by the keyboard, in both themes, at 390 and 320 px.
 * - Two Owners order at the same moment, an Admin and a Viewer do what their role may, and another organisation finds nothing.
 * - Two people change it at the same moment, and nobody writes over the other one in silence.
 * - What takes too long to wait for is answered in the browser's place: regions, own keys and own names, the size, the export, what stands in the way, 200 addresses, slow and failed answers.
 *
 * With a release and a run on a business system: real-hosted-work.e2e.ts.
 */
import type { APIRequestContext, Page, Route } from '@playwright/test'
import { STUDIO_HOSTED_LIMITS, STUDIO_HOSTED_PARTS, STUDIO_HOSTED_STEPS, type StudioHosted, type StudioHostedLook, type StudioHostedOrder } from '@nexgile/platform-client'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { steady } from '../support/waits.ts'
import { answerCopies, copiesOf } from './support/hosted-copies.ts'
import { answerState, watchOf } from './support/hosted-watch.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths, type StudioOrg } from './support/studio.ts'
import { theirSignIn } from './support/their-sign-in.ts'

/** A Runtime is really started: seconds here, more on a busy machine. */
const MADE_MS = 90_000

const hostedPath = (org: StudioOrg) => `${studioPaths.home(org.slug)}/runtimes/hosted`
const inState = (page: Page, state: string) => page.locator(`[data-studio-real-hosted="${state}"]`)
const press = (page: Page, action: string) => page.locator(`[data-hosted-action="${action}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="hosted-${name}"]`)
const step = (page: Page, name: string, how: string) => page.locator(`[data-hosted-step="${name}"][data-how="${how}"]`)
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const look = (request: APIRequestContext, org: StudioOrg) => platformClient(request).call('studio.hosted.get', { params: { orgId: org.id } })
const ORDER: StudioHostedOrder = { region: 'here', size: 'small', key: { kind: 'ours' }, area: { name: 'Service', timeZone: 'Europe/Berlin' }, administrators: { groups: [], people: ['ada@acme.test'] } }
const order = (request: APIRequestContext, org: StudioOrg) => platformClient(request).call('studio.hosted.order', { params: { orgId: org.id }, body: ORDER }, { idempotencyKey: crypto.randomUUID() })
const enter = (page: Page, name: string, label: string, text: string) => dialog(page, name).getByLabel(en(label), { exact: true }).fill(text)

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'hst', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  // nothing of a test goes on running
  const { hosted } = await look(page.request, org).catch(() => ({ hosted: null }))
  if (hosted && hosted.state !== 'ended' && hosted.state !== 'ending') await platformClient(page.request).call('studio.hosted.end', { params: { orgId: org.id }, body: { hostedId: hosted.id } }).catch(() => {})
  await setGaps(page.request, org, 'hst', false)
  await leaveStudio(page, org)
})

test('from the page of the Runtimes to an order, the first administrator, an address, and the proof of its end', async ({ page, org, context, requestGuard, consoleGuard }) => {
  test.setTimeout(300_000)
  // an address that is refused
  consoleGuard.allow(/status of 400 /)
  const people = await theirSignIn({ clientSecret: 'a-made-up-secret', users: [{ email: 'ada@acme.test', name: 'Ada' }] })
  try {
    await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
    await page.locator('[data-hosted-link]').click()
    await expect(page).toHaveURL(`${stack.web}${hostedPath(org)}`)
    await expect(page.getByRole('heading', { level: 1, name: en('studio.hosted.title') })).toBeFocused()
    await expect(page.locator('[data-hosted-order]')).toContainText('This computer')
    await expectNoSeriousViolations(page)
    await shot(page, 'order')

    // what is missing is said at its field, and what was typed outlives a new start of the page
    await press(page, 'order').click()
    await expect(page.locator('[data-hosted-order]')).toContainText(en('studio.hosted.order.areaMissing'))
    await expect(page.locator('[data-hosted-order]')).toContainText(en('studio.hosted.order.nobody'))
    await expectNoSeriousViolations(page)
    const area = page.getByLabel(en('studio.hosted.order.areaName'), { exact: true })
    const administrators = page.getByLabel(en('studio.hosted.order.people'), { exact: true })
    await area.fill('Service für „Ä“ 🙂 <b>')
    await administrators.fill('ada@acme.test')
    await page.reload()
    await expect(area).toHaveValue('Service für „Ä“ 🙂 <b>')
    await expect(administrators).toHaveValue('ada@acme.test')

    // by the keyboard, and twice
    await press(page, 'order').focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    const began = Date.now()
    await expect(inState(page, 'making')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: en('studio.hosted.title') })).toBeFocused()
    await expect(page.locator('[data-hosted-step]')).toHaveCount(STUDIO_HOSTED_STEPS.length)
    await expectNoSeriousViolations(page)
    await shot(page, 'making')
    // leaving the page stops nothing
    await page.goBack()
    await page.goForward()
    await page.reload()
    await expect(step(page, 'keys', 'done')).toBeVisible({ timeout: MADE_MS })
    await expect(step(page, 'sign_in', 'yours')).toContainText(en('studio.hosted.how.yours'))

    // nobody comes in before the customer names their sign-in service
    await press(page, 'signIn').click()
    await expect(dialog(page, 'sign-in').locator('[data-told="redirect"]')).toContainText('/sign-in/callback')
    await enter(page, 'sign-in', 'studio.hosted.signIn.issuer', 'localhost:4153')
    await dialog(page, 'sign-in').getByRole('button', { name: en('common.save') }).click()
    await expect(dialog(page, 'sign-in')).toContainText(en('studio.hosted.signIn.issuerWrong'))
    await expectNoSeriousViolations(page)
    await enter(page, 'sign-in', 'studio.hosted.signIn.issuer', people.issuer)
    await enter(page, 'sign-in', 'studio.hosted.signIn.client', 'agents')
    await enter(page, 'sign-in', 'studio.hosted.signIn.secret', 'a-made-up-secret')
    await shot(page, 'sign-in')
    await page.keyboard.press('Enter')
    await expect(dialog(page, 'sign-in')).toHaveCount(0)
    await expect(step(page, 'administrator', 'yours')).toBeVisible({ timeout: MADE_MS })
    await expect(page.locator('[data-hosted-state="ready"]')).toHaveText(en('studio.hosted.state.ready'), { timeout: MADE_MS })
    const hosted = (await look(page.request, org)).hosted!
    expect(hosted.steps.filter(({ doneAt }) => doneAt !== null).map(({ step: name }) => name)).toEqual(['ordered', 'machine', 'database', 'keys', 'sign_in'])

    // its Console, in a tab of its own: the person of the customer signs in there, and nobody of Nexgile
    const its = new URL(hosted.address)
    requestGuard.allow(its.origin)
    requestGuard.allow(people.issuer)
    const [console_] = await Promise.all([context.waitForEvent('page'), press(page, 'open').click()])
    await console_.getByRole('button', { name: 'Sign in' }).or(console_.getByRole('link', { name: 'Sign in' })).click()
    await expect(console_).toHaveURL(new RegExp(`^${people.issuer}`), { timeout: 30_000 })
    await console_.getByRole('button', { name: /Ada/ }).click()
    await expect(console_).toHaveURL(new RegExp(`^${its.origin}`), { timeout: 30_000 })
    await expect(console_.getByRole('link', { name: 'Runs' }).first()).toBeVisible({ timeout: 30_000 })
    test.info().annotations.push({ type: 'measured', description: `from the order to the first sign-in: ${Math.round((Date.now() - began) / 1000)} s` })
    await console_.screenshot({ path: test.info().outputPath('console.png') })
    await console_.close()
    await expect(step(page, 'administrator', 'done')).toBeVisible({ timeout: 30_000 })
    await expect(step(page, 'release', 'yours')).toBeVisible()

    // an address: refused with a reason, then open, then closed
    await press(page, 'address').click()
    await enter(page, 'address', 'studio.hosted.reach.address', '127.0.0.1')
    await dialog(page, 'address').getByRole('button', { name: en('studio.hosted.reach.allow') }).click()
    await expect(dialog(page, 'address').locator('[aria-invalid="true"]')).toBeFocused()
    await expectNoSeriousViolations(page)
    await enter(page, 'address', 'studio.hosted.reach.address', 'ERP.acme.test:8443')
    await enter(page, 'address', 'studio.hosted.reach.note', 'Orders and stock')
    await page.keyboard.press('Enter')
    await expect(dialog(page, 'address')).toHaveCount(0)
    const chip = page.locator('[data-hosted-address="erp.acme.test:8443"]')
    await expect(chip).toBeVisible()

    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await shot(page, `works-${colorScheme}`)
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expectNoSidewaysScroll(page, `the hosted Runtime at ${width} px`)
      for (const button of await page.locator('[data-hosted-action], [data-hosted-address]').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40)
      await expectNoSeriousViolations(page)
      await shot(page, `works-${width}`)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await chip.click()
    await expect(dialog(page, 'address-of')).toContainText('Orders and stock')
    await page.keyboard.press('Escape')
    await expect(chip).toBeFocused()
    await page.keyboard.press('Enter')
    await dialog(page, 'address-of').getByRole('button', { name: en('studio.hosted.reach.close') }).click()
    await expect(page.locator('[data-hosted-reaches="0"]')).toBeVisible()

    // among the Runtimes it is marked, and what is done with it is on its own page
    await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
    const among = page.locator('[data-runtime]').filter({ has: page.locator('[data-runtime-hosted]') })
    await expect(among).toHaveAttribute('data-state', 'connected')
    await expect(among.locator('[data-runtime-action]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await shot(page, 'among-the-runtimes')
    await among.locator('[data-hosted-link]').click()

    // everything into one file, and then nothing is left. Its end asks for the name of the organisation
    await press(page, 'move').click()
    await expect(page.locator('[data-studio-hosted-move]')).toBeVisible()
    await expectNoSeriousViolations(page)
    // it works on while the file is made
    await press(page, 'make-export').click()
    await expect(page.locator('[data-hosted-export="made"]')).toBeVisible({ timeout: MADE_MS })
    const [first] = await Promise.all([page.waitForEvent('download'), press(page, 'export').click()])
    expect(first.suggestedFilename()).toMatch(/\.tar$/)
    expect((await look(page.request, org)).hosted!.state).toBe('ready')
    await shot(page, 'move')
    await press(page, 'leave').click()
    await expect(dialog(page, 'leave')).toContainText(en('studio.hosted.leave.text'))
    await expectNoSeriousViolations(page)
    await dialog(page, 'leave').getByRole('button', { name: en('studio.hosted.leave.do') }).click()
    await expect(inState(page, 'leaving')).toBeVisible()
    await expect(page.locator('[data-hosted-leaving="made"]')).toBeVisible({ timeout: MADE_MS })
    await expectNoSeriousViolations(page)
    await shot(page, 'leaving')
    const [file] = await Promise.all([page.waitForEvent('download'), press(page, 'export').click()])
    expect(file.suggestedFilename()).toMatch(/\.tar$/)
    await press(page, 'keys').click()
    await expect(dialog(page, 'keys').locator('[data-told]').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await press(page, 'end').click()
    const remove = dialog(page, 'end').getByRole('button', { name: en('studio.hosted.end.button') })
    await expect(remove).toBeDisabled()
    await dialog(page, 'end').getByRole('textbox').fill(org.slug)
    await expectNoSeriousViolations(page)
    await remove.click()
    await expect(inState(page, 'ended')).toBeVisible({ timeout: MADE_MS })
    await expect(page.locator('[data-hosted-gone]')).toHaveCount(STUDIO_HOSTED_PARTS.length)
    await expect(page.locator('[data-hosted-order]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'ended')
  } finally {
    await people.close()
  }
})

test('two Owners order at the same moment, an Admin and a Viewer do what they may, and another organisation finds nothing', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(180_000)
  // whoever came second, and what was refused
  consoleGuard.allow(/status of 4(?:00|09) /)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const params = { orgId: org.id }
  const userId = await addMember(org, 'editor@acme.test', 'editor')
  await platformClient(page.request).call('orgs.members.update', { params: { ...params, userId }, body: { role: 'owner' } })
  const contexts = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()])
  try {
    const [seconds, admins, viewers] = await Promise.all(contexts.map((one) => one.newPage())) as [Page, Page, Page]
    await signInAs(viewers, 'viewer@acme.test', hostedPath(org))
    await expect(viewers.locator('[data-hosted-who]')).toContainText('An Owner can order one.')
    await signInAs(seconds, 'editor@acme.test', hostedPath(org))
    await page.goto(hostedPath(org))
    for (const theirs of [seconds, page]) {
      await theirs.getByLabel(en('studio.hosted.order.areaName'), { exact: true }).fill('Service')
      await theirs.getByLabel(en('studio.hosted.order.people'), { exact: true }).fill('ada@acme.test')
    }
    await Promise.all([press(seconds, 'order').click(), press(page, 'order').click()])
    // there is one. Whoever came second is told, or sees it at once
    await expect(inState(page, 'making').or(page.getByText(en('studio.hosted.refused.isThere')))).toBeVisible()
    await expect(inState(seconds, 'making').or(seconds.getByText(en('studio.hosted.refused.isThere')))).toBeVisible()
    for (const theirs of [seconds, page]) await expect(inState(theirs, 'making')).toBeVisible({ timeout: 20_000 })
    const { hosted } = await look(page.request, org)

    await signInAs(admins, 'admin@acme.test', hostedPath(org))
    await expect(press(admins, 'signIn')).toBeVisible({ timeout: MADE_MS })
    for (const action of ['cancel', 'size', 'renew']) await expect(press(admins, action)).toHaveCount(0)
    await comeBack(viewers)
    await expect(inState(viewers, 'making')).toBeVisible({ timeout: 20_000 })
    await expect(viewers.locator('[data-hosted-action]')).toHaveCount(0)

    const [admin, viewer] = [platformClient(contexts[1]!.request), platformClient(contexts[2]!.request)]
    const refused = { status: 403, code: 'forbidden' }
    for (const who of [admin, viewer]) {
      await expect(who.call('studio.hosted.resize', { params, body: { was: hosted!.edits, size: 'medium' } })).rejects.toMatchObject(refused)
      await expect(who.call('studio.hosted.end', { params, body: { hostedId: hosted!.id } })).rejects.toMatchObject(refused)
    }
    await expect(viewer.call('studio.hosted.allow', { params, body: { address: 'erp.acme.test', note: '' } })).rejects.toMatchObject(refused)
    await expect(viewer.call('studio.hosted.settings', { params })).rejects.toMatchObject(refused)

    // two people change it at the same moment: the second one is told, and presses again knowingly
    await press(page, 'signIn').click()
    await enter(page, 'sign-in', 'studio.hosted.signIn.issuer', 'http://localhost:4153/first')
    await enter(page, 'sign-in', 'studio.hosted.signIn.client', 'first')
    await press(admins, 'signIn').click()
    await enter(admins, 'sign-in', 'studio.hosted.signIn.issuer', 'http://localhost:4153/second')
    await enter(admins, 'sign-in', 'studio.hosted.signIn.client', 'second')
    await dialog(admins, 'sign-in').getByRole('button', { name: en('common.save') }).click()
    await expect(dialog(admins, 'sign-in')).toHaveCount(0)
    const save = dialog(page, 'sign-in').getByRole('button', { name: en('common.save') })
    await save.click()
    await expect(dialog(page, 'sign-in')).toContainText(en('studio.hosted.refused.changed'))
    expect((await look(page.request, org)).hosted!.signIn!.clientId).toBe('second')
    await expect(dialog(page, 'sign-in').getByLabel(en('studio.hosted.signIn.client'), { exact: true })).toHaveValue('first')
    await save.click()
    await expect(dialog(page, 'sign-in')).toHaveCount(0)
    expect((await look(page.request, org)).hosted!.signIn!.clientId).toBe('first')
    // nothing answers there, so it is their turn again
    await expect(page.locator('[data-hosted-trouble="sign_in"]')).toBeVisible({ timeout: MADE_MS })
    await expect(step(page, 'sign_in', 'yours')).toContainText(en('studio.hosted.step.signInAway'))

    const outside = await signedInRequestContext('owner@globex.test')
    try {
      for (const rest of ['', '/settings', '/export', '/export/keys']) expect((await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/hosted${rest}`, { maxRedirects: 0 })).status(), rest).toBe(404)
      await expect(order(outside.request, org)).rejects.toMatchObject({ status: 404 })
    } finally {
      await outside.request.dispose()
    }

    // it is ended while its file is still being made
    await press(page, 'move').click()
    await press(page, 'leave').click()
    await dialog(page, 'leave').getByRole('button', { name: en('studio.hosted.leave.do') }).click()
    await press(page, 'end').click()
    await dialog(page, 'end').getByRole('textbox').fill(org.slug)
    await dialog(page, 'end').getByRole('button', { name: en('studio.hosted.end.button') }).click()
    for (const theirs of [page, viewers]) {
      await comeBack(theirs)
      await expect(theirs.locator('[data-hosted-ended="asked"]')).toBeVisible({ timeout: MADE_MS })
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
  }
})

/** A hosted Runtime as the service would tell it, for what a test cannot wait for. */
const NOW = Date.now()
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()
const OLIVIA = { id: '019b6000-0000-7000-8000-000000000002', name: 'Olivia Owner' }
const READY: StudioHosted = {
  id: '019b6000-0000-7000-8000-000000000001', state: 'ready', region: { code: 'eu', name: 'EU, Frankfurt' }, size: 'small', steps: STUDIO_HOSTED_STEPS.map((name) => ({ step: name, doneAt: at(-60) })), edits: 7, orderedBy: OLIVIA,
  orderedAt: at(-600), readyAt: at(-500), address: 'https://agents.acme.example', redirectAddress: 'https://agents.acme.example/sign-in/callback', key: { kind: 'own', provider: 'aws-kms', id: 'arn:aws:kms:eu-central-1:111122223333:key/one', renewedAt: at(-60) },
  signIn: { issuer: 'https://login.acme.example/main', clientId: 'agents', hasSecret: true, groupsClaim: 'groups', trustAddresses: false, formerly: [] }, goesOutFrom: ['203.0.113.14', '203.0.113.15'],
  addresses: ['api.stripe.example', 'acme.service-now.example', 'acme.sharepoint.example', 'erp.acme.example'].map((address) => ({ address, note: '', addedBy: OLIVIA, addedAt: at(-400) })),
  ownAddresses: [{ address: new URL(stack.web).host, why: 'studio' }, { address: 'login.acme.example', why: 'sign_in' }],
  domain: { name: 'agents.acme.example', state: 'used', target: 'abcdefghijabcdefghij.eu.hosted.example.net', problem: null, lookedAt: at(-5), validUntil: at(60 * 24 * 80) },
  version: '1.8.2', runtimeId: null, takesOver: false, problem: null, stopped: null, refused: [], leaving: null, ended: null, deleted: null,
}
const lookOf = (hosted: StudioHosted | null, over: Partial<StudioHostedLook> = {}): StudioHostedLook => ({
  hosted, may: { order: true, manage: true }, ...over,
  offer: {
    regions: [{ code: 'eu', name: 'EU, Frankfurt', isFull: false, goesOutFrom: ['203.0.113.14', '203.0.113.15'] }, { code: 'us', name: 'USA, East', isFull: true, goesOutFrom: ['198.51.100.7'] }],
    keyProviders: [{ provider: 'aws-kms', login: 'arn:aws:iam::111122223333:role/hosted' }, { provider: 'azure-key-vault', login: '11111111-2222-3333-4444-555555555555' }], ownDomains: true, ...over.offer,
  },
})
/** The service of `org`, answered here: `now.look` is what is true, and `asked` what was sent. */
async function answered(page: Page, org: StudioOrg, first: StudioHostedLook) {
  const now = { look: first }
  const asked: Array<{ what: string; body: unknown }> = []
  await page.route(`**/api/v1/orgs/${org.id}/studio/hosted**`, (route) => {
    const what = `${route.request().method()} ${new URL(route.request().url()).pathname.split('/studio/hosted')[1]}`
    if (route.request().method() !== 'GET') asked.push({ what, body: route.request().postDataJSON() })
    return route.fulfill({ json: now.look })
  })
  // hosted-state.e2e.ts and hosted-copies.e2e.ts are about these
  await answerState(page, org.id, { watch: watchOf(READY.id), breaks: [], doors: [] })
  await answerCopies(page, org.id, { copies: copiesOf(READY.id) })
  return { now, asked }
}

test('the regions, an own key, an own name, the size, and the search among 200 addresses', async ({ page, org }) => {
  const { now, asked } = await answered(page, org, lookOf(null))
  await page.goto(hostedPath(org))
  // one that is full is not chosen, and nothing is chosen in place of the customer
  await expect(page.getByRole('radio', { name: /USA, East/ })).toBeDisabled()
  await expect(page.locator('[data-hosted-group="region"]')).toContainText(en('studio.hosted.region.isFull'))
  await press(page, 'order').click()
  await expect(page.locator('[data-hosted-group="region"]')).toContainText(en('studio.hosted.order.regionMissing'))
  await page.getByRole('radio', { name: /EU, Frankfurt/ }).check()
  await page.getByRole('radio', { name: en('studio.hosted.key.own') }).check()
  await expect(page.locator('[data-told="login"]')).toContainText('arn:aws:iam::111122223333:role/hosted')
  await page.getByLabel(en('studio.hosted.key.cloud'), { exact: true }).selectOption('azure-key-vault')
  await expect(page.locator('[data-told="login"]')).toContainText('11111111-2222')
  await page.getByLabel(en('studio.hosted.key.name'), { exact: true }).fill('https://acme.vault.azure.net/keys/agents/1')
  await page.getByLabel(en('studio.hosted.order.areaName'), { exact: true }).fill('Service')
  await page.getByLabel(en('studio.hosted.order.groups'), { exact: true }).fill('agents-admins\nagents-admins\nit')
  await expectNoSeriousViolations(page)
  await shot(page, 'order-own-key')
  await press(page, 'order').click()
  await expect.poll(() => asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ what: 'POST ', body: { region: 'eu', key: { kind: 'own', provider: 'azure-key-vault', id: 'https://acme.vault.azure.net/keys/agents/1' }, administrators: { groups: ['agents-admins', 'it'], people: [] } } })

  now.look = lookOf(READY)
  await comeBack(page)
  await expect(inState(page, 'ready')).toBeVisible()
  await expect(page.locator('[data-hosted-tag="domain"]')).toContainText('certificate until')
  await page.locator('[data-hosted-outside] summary').click()
  await expect(page.locator('[data-hosted-outside]')).toContainText('login.acme.example')
  await expectNoSeriousViolations(page)
  await shot(page, 'as-in-the-picture')

  await press(page, 'size').click()
  await dialog(page, 'size').getByRole('radio', { name: /Medium/ }).check()
  now.look = lookOf({ ...READY, state: 'changing', size: 'medium', edits: 8 })
  await dialog(page, 'size').getByRole('button', { name: en('studio.hosted.size.change') }).click()
  await expect(page.locator('[data-hosted-trouble="changing"]')).toHaveText(en('studio.hosted.changingText'))
  expect(asked.at(-1)).toEqual({ what: 'POST /size', body: { was: 7, size: 'medium' } })
  // the page looks again by itself
  now.look = lookOf({ ...READY, size: 'medium', edits: 8 })
  await expect(page.locator('[data-hosted-state="ready"]')).toBeVisible({ timeout: 5_000 })

  // a name that leads to another place, one whose certificate ends, and one that can be used
  for (const problem of ['elsewhere', 'not_renewed'] as const) {
    now.look = lookOf({ ...READY, domain: { ...READY.domain!, state: problem === 'elsewhere' ? 'waiting' : 'used', problem } })
    await comeBack(page)
    await expect(page.locator('[data-hosted-tag="domain"]')).toHaveText(en('studio.hosted.domain.needsYou'))
    await press(page, 'domain').click()
    await expect(page.locator(`[data-hosted-domain-problem="${problem}"]`)).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')
  }
  now.look = lookOf({ ...READY, address: 'https://abcdefghijabcdefghij.eu.hosted.example.net', domain: { ...READY.domain!, state: 'ready' } })
  await comeBack(page)
  await expect(page.locator('[data-hosted-row="address"]')).toContainText('Soon agents.acme.example')
  await press(page, 'domain').click()
  await expect(dialog(page, 'domain')).toContainText(en('studio.hosted.domain.first'))
  now.look = lookOf(READY)
  await press(page, 'useDomain').click()
  await expect(press(page, 'useOurs')).toBeVisible()
  expect(asked.at(-1)).toMatchObject({ body: { use: true } })
  await page.keyboard.press('Escape')

  // 200 addresses: the whole page is there within a second, and one is found
  const addresses = Array.from({ length: STUDIO_HOSTED_LIMITS.addresses }, (_, i) => ({ address: `system-${i}.${'very-long-name-'.repeat(3)}acme.example`, note: i === 150 ? 'Sales <b>للمبيعات</b> 🙂' : '', addedBy: OLIVIA, addedAt: at(-i) }))
  now.look = lookOf({ ...READY, addresses })
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  const { value: times } = await alone(async () => {
    const each: number[] = []
    for (let i = 0; i < 10; i++) {
      await expect(page.locator('[data-hosted-link]').first()).toBeVisible()
      each.push(await pressToShown(page, '[data-hosted-link]', '[data-hosted-address]', STUDIO_HOSTED_LIMITS.addresses))
      if (i < 9) await page.goBack()
    }
    return each
  })
  test.info().annotations.push({ type: 'measured', description: `from the press to the page with ${STUDIO_HOSTED_LIMITS.addresses} addresses: ${times.join(', ')} ms` })
  expect(Math.max(...times.slice(1))).toBeLessThan(1_000)
  await page.locator('[data-hosted-find]').fill('SALES')
  await expect(page.locator('[data-hosted-address]')).toHaveCount(1)
  await page.locator('[data-hosted-address]').click()
  await expect(page.locator('[data-hosted-note]')).toHaveText('Sales <b>للمبيعات</b> 🙂')
  await page.keyboard.press('Escape')
  await page.locator('[data-hosted-find]').fill('')
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoSidewaysScroll(page, '200 addresses at 320 px')
  await expectNoSeriousViolations(page)
})

test('what stands in the way is said in words, and refused settings come back to be repaired', async ({ page, org }) => {
  const { now } = await answered(page, org, lookOf(READY))
  await page.goto(hostedPath(org))
  await expect(inState(page, 'ready')).toBeVisible()
  const away: Array<Partial<StudioHosted>> = [
    { problem: 'no_room' }, { problem: 'away' }, { problem: 'broken' }, { problem: 'slow' }, { problem: 'sign_in' }, { problem: 'settings' }, { state: 'stopped', stopped: 'key_away', problem: 'key_away' }, { state: 'stopped', stopped: 'shut' },
  ]
  for (const one of away) {
    now.look = lookOf({ ...READY, ...one })
    await comeBack(page)
    await expect(page.locator(`[data-hosted-trouble="${one.stopped ?? one.problem}"]`)).toBeVisible()
  }
  await expectNoSeriousViolations(page)
  await shot(page, 'stopped')

  now.look = lookOf({ ...READY, problem: 'settings', refused: [{ field: 'areas.service.timeZone', message: 'is no time zone' }] })
  await page.route('**/studio/hosted/settings', (route) => route.fulfill({ json: { text: 'areas: {}\n', edits: 7, secrets: ['ERP_KEY'], refusedText: 'areas:\n  service: { timeZone: Mars/Olympus }\n' } }))
  await comeBack(page)
  await press(page, 'repair').click()
  await expect(page.locator('[data-hosted-refused="1"]')).toBeVisible()
  await expect(dialog(page, 'settings').getByRole('alert')).toContainText('areas.service.timeZone is no time zone')
  await expect(dialog(page, 'settings').getByLabel(en('studio.hosted.settings.label'))).toHaveValue(/Mars\/Olympus/)
  await expect(page.locator('[data-hosted-secret-name="ERP_KEY"]')).toContainText(en('studio.hosted.settings.there'))
  await expectNoSeriousViolations(page)
  await shot(page, 'settings')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the settings at ${width} px`)
  }
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'settings')).toHaveCount(0)
})

test('somebody else saves the settings while my words wait for a new sign-in: both texts are shown, and my press says which one I saw', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 401/)
  let there = { text: 'areas: {}\n', edits: 7, secrets: [] as string[], refusedText: null as string | null }
  const sent: unknown[] = []
  const answers = async () => {
    await answered(page, org, lookOf(READY))
    await page.route('**/studio/hosted/settings', (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: there })
      const body = route.request().postDataJSON() as { text: string }
      sent.push(body)
      there = { ...there, text: body.text, edits: there.edits + 1 }
      return route.fulfill({ json: there })
    })
  }
  await answers()
  await page.goto(hostedPath(org))
  await press(page, 'settings').click()
  const text = dialog(page, 'settings').getByLabel(en('studio.hosted.settings.label'))
  await text.fill('areas:\n  mine: {}\n')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await signInEnds(page, dialog(page, 'settings').getByRole('button', { name: en('common.save') }))

  there = { ...there, text: 'areas:\n  theirs: {}\n', edits: 8 }
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
  await answers()
  await page.goto(hostedPath(org))
  await press(page, 'settings').click()
  await expect(text).toHaveValue('areas:\n  mine: {}\n')
  await expect(page.locator('[data-hosted-theirs]')).toContainText('theirs: {}')
  await expectNoSeriousViolations(page)
  // it stays so after a reload, until the person has decided
  await page.reload()
  await press(page, 'settings').click()
  await expect(page.locator('[data-hosted-theirs]')).toBeVisible()
  await dialog(page, 'settings').getByRole('button', { name: en('common.save') }).click()
  await expect(dialog(page, 'settings')).toHaveCount(0)
  expect(sent).toEqual([{ was: 8, text: 'areas:\n  mine: {}\n', secrets: {} }])
  await press(page, 'settings').click()
  await expect(text).toHaveValue('areas:\n  mine: {}\n')
  await expect(page.locator('[data-hosted-theirs]'), 'nothing of theirs waits any more').toHaveCount(0)
})

test('a slow answer, a failed one, an ended sign-in while something is typed, and the switch turned off meanwhile', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const address = `**/api/v1/orgs/${org.id}/studio/hosted`
  let release = () => {}
  const waits = new Promise<void>((resolve) => { release = resolve })
  await page.route(address, async (route) => {
    await waits
    await route.continue()
  })
  await page.goto(hostedPath(org))
  await expect(page.getByText(en('studio.hosted.loading'))).toBeVisible()
  release()
  await expect(inState(page, 'none')).toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })

  const area = page.getByLabel(en('studio.hosted.order.areaName'), { exact: true })
  await area.fill('Service')
  await page.getByLabel(en('studio.hosted.order.people'), { exact: true }).fill('ada@acme.test')
  const failing = (answer: Parameters<Route['fulfill']>[0]) => page.route(address, (route) => (route.request().method() === 'POST' ? route.fulfill(answer) : route.fallback()))
  await failing({ status: 500, json: { error: { code: 'internal_error', message: 'x', requestId: 'req_e2e' } } })
  await press(page, 'order').click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.common.unexpected') })).toBeVisible()
  await expect(press(page, 'order')).toBeEnabled()
  await expect(area).toHaveValue('Service')
  await page.unrouteAll({ behavior: 'wait' })
  await failing({ status: 422, json: { error: { code: 'limit_reached', message: 'x', requestId: 'req_e2e', details: { limit: 'studio_hosted', max: 20 } } } })
  await press(page, 'order').click()
  await expect(page.locator('[data-hosted-order]')).toContainText(en('studio.errors.hostedPlaces'))
  await expectNoSeriousViolations(page)
  await page.unrouteAll({ behavior: 'wait' })
  // reading it again fails: what was there stays, and it can be tried again
  await page.route(address, (route) => route.abort())
  await comeBack(page)
  await expect(page.getByRole('button', { name: en('common.retry') })).toBeVisible()
  await expect(area).toHaveValue('Service')
  await page.unrouteAll({ behavior: 'wait' })
  await page.getByRole('button', { name: en('common.retry') }).click()
  await expect(page.getByRole('button', { name: en('common.retry') })).toHaveCount(0)

  // whoever signs in again finds what was typed
  await signInEnds(page, press(page, 'order'))
  await signInAs(page, org.owner.email, hostedPath(org), { fresh: true })
  await expect(area).toHaveValue('Service')

  await setGaps(page.request, org, 'hst', false)
  await comeBack(page)
  await expect(page.getByRole('heading', { level: 1, name: en('web.flags.disabled') })).toBeVisible()
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  await expect(page.locator('[data-studio-runtimes][data-ready]')).toBeVisible()
  await steady(() => page.locator('[data-hosted-link]').count(), 500)
  await expect(page.locator('[data-hosted-link]')).toHaveCount(0)
  await expect(order(page.request, org)).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
})
