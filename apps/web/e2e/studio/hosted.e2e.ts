/**
 * "Try it hosted by Nexgile" (HST-1) on the local stack, where a trial is a real Runtime as a program of this machine (STUDIO_TRIALS_* of
 * infra/.env.example; docs/cloud/local-stack.md#runtimes-for-trials):
 *
 * - From the page of the Runtimes to a trial that is made, opened in its Console without another sign-in, and ended, with the proof of what was deleted;
 *   by the keyboard, in both themes, at 390 and 320 px.
 * - An editor asks and ends their own, a Viewer looks, another organisation finds nothing; two people press at the same moment and there is one.
 * - What takes too long to wait for is answered in the browser's place: sleep, the problems of the place, the limit, the end.
 * - A failed request, a slow one, the switch turned off meanwhile; and the operators' list, also with 1,000 trials.
 */
import { randomBytes } from 'node:crypto'
import { get } from 'node:http'
import type { APIRequestContext, Page, Route } from '@playwright/test'
import { STUDIO_TRIAL_PARTS, type StudioTrial, type StudioTrialLook, type TrialForOperators } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { deleteOrg, expect, signInNew, test, type TestOrg } from '../support/fixtures.ts'
import { recordOrg, signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths, type StudioOrg } from './support/studio.ts'

/** Named by STUDIO_TRIALS_OPERATORS of infra/.env.example. */
const OPERATOR = 'operator@nexgile.test'
/** A Runtime is really started: seconds here, more on a busy machine. */
const MADE_MS = 90_000

const trialPath = (org: StudioOrg) => `${studioPaths.home(org.slug)}/runtimes/trial`
const card = (page: Page) => page.locator('[data-trial]')
const inState = (page: Page, state: string) => page.locator(`[data-trial="${state}"]`)
const press = (page: Page, action: 'ask' | 'open' | 'wake' | 'end') => page.locator(`[data-trial-action="${action}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const look = (request: APIRequestContext, org: StudioOrg) => platformClient(request).call('studio.trial.get', { params: { orgId: org.id } })
const ask = (request: APIRequestContext, org: StudioOrg) => platformClient(request).call('studio.trial.create', { params: { orgId: org.id }, body: {} })

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'hst', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  // nothing of a test goes on running
  const { trial } = await look(page.request, org).catch(() => ({ trial: null }))
  if (trial && trial.state !== 'ended') await platformClient(page.request).call('studio.trial.end', { params: { orgId: org.id }, body: { trialId: trial.id } }).catch(() => {})
  await setGaps(page.request, org, 'hst', false)
  await leaveStudio(page, org)
})

test('from the page of the Runtimes to a trial, into its Console, and to its end', async ({ page, org, context, requestGuard }) => {
  test.setTimeout(240_000)
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  await page.locator('[data-trial-link]').click()
  await expect(page).toHaveURL(`${stack.web}${trialPath(org)}`)
  await expect(page.getByRole('heading', { level: 1, name: en('studio.trial.title') })).toBeFocused()
  await expect(inState(page, 'none')).toContainText('This computer')
  await expect(page.locator('[data-trial-made-up]')).toContainText(en('studio.trial.madeUp.title'))
  await expectNoSeriousViolations(page)
  await shot(page, 'none')

  // by the keyboard, and twice
  await press(page, 'ask').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(inState(page, 'making')).toBeVisible()
  // the button is gone, and whoever pressed it is at the title of the card
  await expect(page.getByRole('heading', { level: 2, name: en('studio.trial.card') })).toBeFocused()
  await expect(page.locator('[data-trial-step="space"]')).toBeVisible()
  await expect(press(page, 'open')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'making')
  // leaving the page stops nothing
  await page.goBack()
  await page.goForward()
  await page.reload()
  await expect(inState(page, 'ready')).toBeVisible({ timeout: MADE_MS })
  await expect(page.locator('[data-trial-step][data-how="done"]')).toHaveCount(4)
  await expect(page.locator('[data-trial-state]')).toHaveText(/^Ready in \d+ (sec|min)$/)
  const one = (await look(page.request, org)).trial!
  expect(Date.parse(one.readyAt!) - Date.parse(one.createdAt)).toBeLessThan(60_000)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `ready-${colorScheme}`)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the trial at ${width} px`)
    for (const button of await page.locator('[data-trial-action]').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40)
    await expectNoSeriousViolations(page)
    await shot(page, `ready-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // Its Console: a tab of its own, at its own address, and nobody signs in again
  const [console_] = await Promise.all([context.waitForEvent('page'), press(page, 'open').click()])
  await expect(console_).toHaveURL(/^http:\/\/[a-z0-9-]+\.trials\.localhost:\d+\/areas\/trial/, { timeout: 30_000 })
  await expect(console_.getByRole('link', { name: 'Runs' }).first()).toBeVisible({ timeout: 30_000 })
  await expect(console_.getByRole('button', { name: 'Sign in' })).toHaveCount(0)
  await console_.screenshot({ path: test.info().outputPath('console.png') })
  const its = new URL(console_.url())
  requestGuard.allow(its.origin)
  await console_.close()

  // Among the Runtimes it is marked, and what is done with it is on its own page
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  const among = page.locator('[data-runtime]').filter({ has: page.locator('[data-runtime-trial]') })
  await expect(among).toHaveAttribute('data-state', 'connected')
  await expect(among.locator('[data-runtime-action]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'among-the-runtimes')
  await among.locator('[data-trial-link]').click()

  // Its end: Escape changes nothing, then everything is gone, and the page says what
  await press(page, 'end').click()
  await expect(dialog(page, 'studio-trial-end')).toContainText(en('studio.trial.end.text'))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(dialog(page, 'studio-trial-end')).toHaveCount(0)
  await expect(press(page, 'end')).toBeFocused()
  await page.keyboard.press('Enter')
  await dialog(page, 'studio-trial-end').getByRole('button', { name: en('studio.trial.end.do') }).click()
  await expect(inState(page, 'ended')).toBeVisible({ timeout: MADE_MS })
  await expect(page.locator('[data-trial-deleted]')).toHaveCount(STUDIO_TRIAL_PARTS.length)
  await expect(card(page)).toContainText('ended the trial')
  await expect(press(page, 'ask')).toHaveText(en('studio.trial.offer.another'))
  await expectNoSeriousViolations(page)
  await shot(page, 'ended')
  // nothing answers at its address any more
  // browsers know every name below .localhost, and Node only the word itself
  const gone = await new Promise<number>((answered, failed) => get({ host: '127.0.0.1', port: its.port, path: '/areas/trial', headers: { host: its.host, accept: 'text/html' } }, (response) => { response.resume(); answered(response.statusCode!) }).on('error', failed))
  expect(gone).toBe(404)
})

test('an editor asks and ends their own, a Viewer looks, and another organisation finds nothing', async ({ page, org, addMember, signInAs, browser }) => {
  test.setTimeout(240_000)
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const params = { orgId: org.id }
  const contexts = await Promise.all([browser.newContext(), browser.newContext()])
  try {
    const [editors, viewers] = [await contexts[0]!.newPage(), await contexts[1]!.newPage()]
    await signInAs(viewers, 'viewer@acme.test', trialPath(org))
    await expect(viewers.locator('[data-trial-who]')).toHaveText(en('studio.trial.offer.who'))
    await expect(press(viewers, 'ask')).toHaveCount(0)

    // two people press at the same moment, each on their own page: there is one
    await signInAs(editors, 'editor@acme.test', trialPath(org))
    await page.goto(trialPath(org))
    for (const theirs of [editors, page]) await expect(press(theirs, 'ask')).toBeVisible()
    await Promise.all([press(editors, 'ask').click(), press(page, 'ask').click()])
    for (const theirs of [editors, page]) await expect(inState(theirs, 'making').or(inState(theirs, 'ready'))).toBeVisible()
    const { trial } = await look(page.request, org)
    expect((await look(contexts[0]!.request, org)).trial!.id).toBe(trial!.id)

    await comeBack(viewers)
    await expect(inState(viewers, 'ready')).toBeVisible({ timeout: MADE_MS })
    await expect(viewers.locator('[data-trial-action]')).toHaveCount(0)
    await expect(viewers.locator('[data-trial-who]')).toHaveText(en('studio.trial.whoOpens'))
    const viewer = platformClient(contexts[1]!.request)
    for (const call of [() => viewer.call('studio.trial.create', { params, body: {} }), () => viewer.call('studio.trial.wake', { params, body: {} }), () => viewer.call('studio.trial.end', { params, body: { trialId: trial!.id } })]) await expect(call()).rejects.toMatchObject({ status: 403 })

    const outside = await signedInRequestContext('owner@globex.test')
    try {
      for (const rest of ['', '/enter']) expect((await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/trial${rest}`, { maxRedirects: 0 })).status()).toBe(404)
      await expect(ask(outside.request, org)).rejects.toMatchObject({ status: 404 })
    } finally {
      await outside.request.dispose()
    }

    // whoever did not ask, and is neither Owner nor Admin, opens it and does not end it
    const mine = trial!.askedBy!.name === 'Eddie Editor'
    await expect(press(editors, 'open')).toBeVisible({ timeout: 30_000 })
    await expect(press(editors, 'end')).toHaveCount(mine ? 1 : 0)
    await expect(press(page, 'end')).toBeVisible()
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
  }
})

/** A trial as the service would tell it, for what a test cannot wait for. */
const NOW = Date.now()
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()
const READY: StudioTrial = {
  id: '019b6000-0000-7000-8000-000000000001', state: 'ready', steps: (['space', 'database', 'answers', 'connected'] as const).map((step) => ({ step, doneAt: at(-1) })), askedBy: { id: '019b6000-0000-7000-8000-000000000002', name: 'Olivia Owner' },
  createdAt: at(-2), readyAt: at(-1), place: 'Europe (Frankfurt)', endsAt: at(14 * 24 * 60), limitUsd: '20', spentUsd: '4.1', version: '1.14.0', runtimeId: '019b6000-0000-7000-8000-000000000003', problem: null, ended: null, deleted: null,
}
const lookOf = (trial: StudioTrial | null, over: Partial<StudioTrialLook> = {}): StudioTrialLook => ({ trial, offer: { place: 'Europe (Frankfurt)', days: 14, limitUsd: '20', idleMinutes: 30, left: 2 }, may: { use: true, end: trial !== null && trial.state !== 'ended', operate: false }, ...over })

test('asleep and awake again, the problems of the place, the limit, and the last of its trials', async ({ page, org }) => {
  let now = lookOf({ ...READY, state: 'sleeping' })
  const address = `**/api/v1/orgs/${org.id}/studio/trial`
  await page.route(address, (route) => route.fulfill({ json: now }))
  await page.route(`${address}/wake`, (route) => {
    now = lookOf({ ...READY, state: 'waking' })
    return route.fulfill({ json: now })
  })
  await page.goto(trialPath(org))
  await expect(page.locator('[data-trial-state="sleeping"]')).toHaveText(en('studio.trial.state.sleeping'))
  await shot(page, 'sleeping')
  await press(page, 'wake').click()
  await expect(inState(page, 'waking')).toBeVisible()
  await expect(press(page, 'wake')).toHaveCount(0)
  // the page looks again by itself
  now = lookOf(READY)
  await expect(inState(page, 'ready')).toBeVisible({ timeout: 5_000 })

  for (const problem of ['no_room', 'away', 'broken', 'slow'] as const) {
    now = lookOf({ ...READY, state: 'making', readyAt: null, version: null, steps: READY.steps.map((one, i) => ({ ...one, doneAt: i === 0 ? one.doneAt : null })), problem })
    await comeBack(page)
    await expect(page.locator(`[data-trial-problem="${problem}"]`)).toBeVisible()
  }
  await expectNoSeriousViolations(page)
  await shot(page, 'slow')

  now = lookOf({ ...READY, spentUsd: '20', endsAt: at(24 * 60) })
  await comeBack(page)
  await expect(page.locator('[data-trial-used-up]')).toHaveText(en('studio.trial.usedUp'))
  await expect(page.locator('[data-trial-fact="ends"]')).toContainText(en('studio.trial.endsSoon'))
  await expectNoSeriousViolations(page)

  const over: StudioTrial = { ...READY, state: 'ended', runtimeId: null, ended: { why: 'over', by: null }, deleted: { at: at(0), parts: STUDIO_TRIAL_PARTS.map((part) => ({ part, goneAt: at(0) })) } }
  now = lookOf(over, { offer: { ...lookOf(null).offer, left: 0 } })
  await comeBack(page)
  await expect(page.locator('[data-trial-offer="0"]')).toContainText('has had its 3 trials')
  await expect(press(page, 'ask')).toHaveCount(0)
  await page.locator('[data-trial-offer="0"]').getByRole('link').click()
  await expect(page).toHaveURL(`${stack.web}${studioPaths.home(org.slug)}/runtimes`)
})

test('a slow answer, a failed one, a refusal in words, and the switch turned off meanwhile', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const address = `**/api/v1/orgs/${org.id}/studio/trial`
  let release = () => {}
  const waits = new Promise<void>((resolve) => { release = resolve })
  await page.route(address, async (route) => {
    await waits
    await route.continue()
  })
  await page.goto(trialPath(org))
  await expect(page.getByText(en('studio.trial.loading'))).toBeVisible()
  release()
  await expect(inState(page, 'none')).toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })

  const failing = (answer: Parameters<Route['fulfill']>[0]) => page.route(address, (route) => (route.request().method() === 'POST' ? route.fulfill(answer) : route.fallback()))
  await failing({ status: 500, json: { error: { code: 'internal_error', message: 'x', requestId: 'req_e2e' } } })
  await press(page, 'ask').click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.common.unexpected') })).toBeVisible()
  await expect(press(page, 'ask')).toBeEnabled()
  await page.unrouteAll({ behavior: 'wait' })
  await failing({ status: 422, json: { error: { code: 'limit_reached', message: 'x', requestId: 'req_e2e', details: { limit: 'studio_trials', max: 20 } } } })
  await press(page, 'ask').click()
  await expect(card(page)).toContainText(en('studio.errors.trialPlaces'))
  await expectNoSeriousViolations(page)
  await page.unrouteAll({ behavior: 'wait' })

  await setGaps(page.request, org, 'hst', false)
  await comeBack(page)
  await expect(page.getByRole('heading', { level: 1, name: en('web.flags.disabled') })).toBeVisible()
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  await expect(page.locator('[data-studio-runtimes][data-ready]')).toBeVisible()
  await expect(page.locator('[data-trial-link]')).toHaveCount(0)
  await expect(ask(page.request, org)).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
})

test('an operator of Nexgile sees the trials of all organisations, gives one more time, and ends it', async ({ page, org, addMember, browser }) => {
  test.setTimeout(240_000)
  const { trial } = await ask(page.request, org)
  const context = await browser.newContext()
  let own: TestOrg | null = null
  try {
    const theirs = await context.newPage()
    await signInNew(theirs, OPERATOR)
    // in an organisation of their own, where the switch is off
    const slug = `operators-${randomBytes(4).toString('hex')}`
    const { org: { id, name } } = await platformClient(context.request).call('orgs.create', { body: { name: 'Operators', slug } })
    const { user } = await platformClient(context.request).call('me.get', {})
    own = { id, slug, name, owner: { email: OPERATOR, userId: user.id } }
    recordOrg(own)
    await openStudio(context.request, own)
    await theirs.goto(trialPath(own))
    const list = theirs.locator('[data-trial-operators][data-ready]')
    await expect(list).toBeVisible()
    await expect(card(theirs)).toHaveCount(0)
    await theirs.locator('[data-trial-find]').fill(org.name.toUpperCase())
    await expect(theirs.locator('[data-operator-trial]')).toHaveCount(1)
    const row = theirs.locator(`[data-operator-trial="${trial!.id}"]`)
    await expect(row).toContainText(org.name)
    await expectNoSeriousViolations(theirs)
    await shot(theirs, 'operators')
    await theirs.setViewportSize({ width: 320, height: 800 })
    await expectNoSidewaysScroll(theirs, "the operators' list at 320 px")
    await expectNoSeriousViolations(theirs)
    await shot(theirs, 'operators-320')
    await theirs.setViewportSize({ width: 1280, height: 800 })

    await row.locator('[data-operator-act="longer"]').click()
    const longer = dialog(theirs, 'studio-trial-longer')
    await longer.getByLabel(en('studio.trial.operators.days'), { exact: true }).fill('0')
    await longer.getByRole('button', { name: en('studio.trial.operators.longer.do') }).click()
    await expect(longer).toContainText(en('studio.trial.operators.daysWrong', { max: 90 }))
    await expect(longer.locator('[data-words-missing]')).toBeVisible()
    await expectNoSeriousViolations(theirs)
    await longer.getByLabel(en('studio.trial.operators.days'), { exact: true }).fill('5')
    await longer.getByLabel(en('studio.trial.operators.reason'), { exact: true }).fill('They show it to their board.')
    await longer.getByRole('button', { name: en('studio.trial.operators.longer.do') }).click()
    await expect(longer).toHaveCount(0)
    await expect(theirs.locator('[data-trial-said]')).toContainText(org.name)
    expect(Date.parse((await look(page.request, org)).trial!.endsAt) - Date.parse(trial!.endsAt)).toBe(5 * 86_400_000)

    await row.locator('[data-operator-act="stop"]').click()
    const stop = dialog(theirs, 'studio-trial-stop')
    await stop.getByLabel(en('studio.trial.operators.reason'), { exact: true }).fill('Its data was not made up.')
    await stop.getByRole('button', { name: en('studio.trial.operators.stop.do') }).click()
    await expect(row.locator('[data-operator-act]')).toHaveCount(0)
    await page.goto(trialPath(org))
    await expect(page.locator('[data-trial-ended="operator"]')).toContainText('Nexgile ended the trial', { timeout: MADE_MS })

    // in an organisation with the switch they see both parts
    await addMember(org, OPERATOR, 'viewer')
    await theirs.goto(trialPath(org))
    await expect(card(theirs)).toBeVisible()
    await expect(list).toBeVisible()
    // and nobody else learns of it
    await expect(page.locator('[data-trial-operators]')).toHaveCount(0)
    await theirs.goto('about:blank')
  } finally {
    await context.close()
    if (own) await deleteOrg(own)
  }
})

test('1,000 trials: the list is there at once, goes on in parts, and can be searched', async ({ page, org }) => {
  const all: TrialForOperators[] = Array.from({ length: 1_000 }, (_, i) => ({
    id: `019b6000-0000-7000-8000-${String(i).padStart(12, '0')}`, organization: i === 700 ? 'Zürich <b>العربية</b> 🏭 '.repeat(8).trim() : `Organisation ${i + 1}`, state: i % 3 === 0 ? 'sleeping' : 'ready', since: at(-i), createdAt: at(-i - 10), endsAt: at(20_000 - i),
    endedAt: null, costUsd: String(i / 100), limitUsd: '20', problem: null,
  }))
  await page.route(`**/api/v1/orgs/${org.id}/studio/trial`, (route) => route.fulfill({ json: lookOf(null, { may: { use: true, end: false, operate: true } }) }))
  await page.route('**/api/v1/me/trials*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const found = all.filter(({ organization }) => organization.toLowerCase().includes((query.get('find') ?? '').toLowerCase()))
    const from = Number(query.get('after') ?? 0)
    return route.fulfill({ json: { trials: found.slice(from, from + 50), next: from + 50 < found.length ? String(from + 50) : null, open: 1_000, most: 1_000, forEverybody: true } })
  })
  await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
  const rows = page.locator('[data-operator-trial]')
  const times: number[] = []
  for (let i = 0; i < 10; i++) {
    await expect(page.locator('[data-studio-runtimes][data-ready]')).toBeVisible()
    const from = Date.now()
    await page.locator('[data-trial-link]').click()
    await expect(rows).toHaveCount(50)
    times.push(Date.now() - from)
    if (i < 9) await page.goBack()
  }
  test.info().annotations.push({ type: 'measured', description: `from the press to the list of 1,000 trials: ${times.join(', ')} ms` })
  expect(Math.max(...times.slice(1))).toBeLessThan(1_000)
  await page.locator('[data-trials-more]').focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(100)
  // whoever goes on by the keyboard is at the first new one
  await expect(rows.nth(50).locator('[data-operator-act="longer"]')).toBeFocused()
  await page.locator('[data-trial-find]').fill('zürich')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('<b>العربية</b>')
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `a long name at ${width} px`)
  }
  await page.locator('[data-trial-find]').fill('nobody at all')
  await expect(page.locator('[data-trial-none]')).toHaveText(en('studio.trial.operators.noneFound'))
})
