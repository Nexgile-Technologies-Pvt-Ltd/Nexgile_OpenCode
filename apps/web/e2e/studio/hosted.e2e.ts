/**
 * "Try it hosted by Nexgile" (HST-1) on the local stack, where a trial is a real Runtime as a program of this machine (STUDIO_TRIALS_* of
 * infra/.env.example; docs/cloud/local-stack.md#runtimes-for-trials):
 *
 * - From the page of the Runtimes to a trial that is made, opened in its Console without another sign-in, and ended, with the proof of what was deleted;
 *   by the keyboard, in both themes, at 390 and 320 px.
 * - An editor asks and ends their own, a Viewer looks, another organisation finds nothing; two people press at the same moment and there is one.
 * - What takes too long to wait for is answered in the browser's place: sleep, the problems of the place, the limit, the end.
 * - A failed request, a slow one, the switch turned off meanwhile; and the operators' list, also with 1,000 trials.
 *
 * "Try it hosted" at a release (HST-2):
 *
 * - From a signed release of a ready project to its first answer in the trial: one press, four steps, the form with its example, by the keyboard; then a newer version, and one that is taken back.
 * - The same with an agent that one talks with. A release waits for its second person as always, a Viewer has no button, and another organisation finds nothing.
 * - Answered in the browser's place: a trial that sleeps, that is at its limit or being deleted, what no trial has, each step that fails and is tried again; long names, 1,000 ways to try it, slow and failed answers.
 */
import { randomBytes } from 'node:crypto'
import { get } from 'node:http'
import type { APIRequestContext, Page, Route } from '@playwright/test'
import { STUDIO_TRIAL_PARTS, type StudioRelease, type StudioTrial, type StudioTrialLook, type StudioTrialOffer, type StudioTrialPlan, type StudioTrialRelease, type TrialForOperators } from '@nexgile/platform-client'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { deleteOrg, expect, signInAs, signInEnds, signInNew, test, type TestOrg } from '../support/fixtures.ts'
import { recordOrg, signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { budgetCounts, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { steady } from '../support/waits.ts'
import { makeProject, runnableExample } from './support/projects.ts'
import { ADMIN, as, askedRelease, EDITOR, makeKey, numbered, publishedRelease, releasesPath, save } from './support/releases.ts'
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
  createdAt: at(-2), readyAt: at(-1), place: 'Europe (Frankfurt)', endsAt: at(14 * 24 * 60), limitUsd: '20', spentUsd: '4.1', version: '1.14.0', problem: null, ended: null, deleted: null,
}
const lookOf = (trial: StudioTrial | null, over: Partial<StudioTrialLook> = {}): StudioTrialLook => ({ trial, release: null, offer: { place: 'Europe (Frankfurt)', days: 14, limitUsd: '20', idleMinutes: 30, left: 2 }, may: { use: true, end: trial !== null && trial.state !== 'ended', operate: false }, ...over })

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

  const over: StudioTrial = { ...READY, state: 'ended', ended: { why: 'over', by: null }, deleted: { at: at(0), parts: STUDIO_TRIAL_PARTS.map((part) => ({ part, goneAt: at(0) })) } }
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
    await openStudio(context.request, own, { without: ['hst'] })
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
    const reason = stop.getByLabel(en('studio.trial.operators.reason'), { exact: true })
    // taken back is taken back
    await reason.fill('No.')
    await stop.getByRole('button', { name: en('common.cancel') }).click()
    await row.locator('[data-operator-act="stop"]').click()
    await expect(reason).toHaveValue('')
    await reason.fill('Its data was not made up.')
    // the session ends while it is written: the words are there again after the next sign-in
    await signInEnds(theirs, stop.getByRole('button', { name: en('studio.trial.operators.stop.do') }))
    await signInAs(theirs, OPERATOR, trialPath(own), { fresh: true })
    await theirs.locator('[data-trial-find]').fill(org.name)
    await row.locator('[data-operator-act="stop"]').click()
    await expect(reason).toHaveValue('Its data was not made up.')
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

test('@speed 1,000 trials: the list is there at once, goes on in parts, and can be searched', async ({ page, org }) => {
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
  const { value: times } = await alone(async () => {
    const each: number[] = []
    for (let i = 0; i < 10; i++) {
      await expect(page.locator('[data-studio-runtimes][data-ready]')).toBeVisible()
      await expect(page.locator('[data-trial-link]')).toBeVisible()
      each.push(await pressToShown(page, '[data-trial-link]', '[data-operator-trial]', 50))
      if (i < 9) await page.goBack()
    }
    return each
  })
  await expect(rows).toHaveCount(50)
  test.info().annotations.push({ type: 'measured', description: `from the press to the list of 1,000 trials: ${times.join(', ')} ms` })
  if (await budgetCounts(page)) expect(Math.max(...times.slice(1))).toBeLessThan(1_000)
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

const way = (page: Page) => page.locator('[data-way-of]')
const wayStep = (page: Page, step: 'signed' | 'sent' | 'systems' | 'ready') => page.locator(`[data-way-step="${step}"]`)
const ways = (page: Page) => page.locator('[data-way]')
const offered = (page: Page) => page.locator('[data-release-part="trial"]')
const tryIt = (page: Page) => page.locator('[data-try-hosted]')
type Project = { id: string }

/** The newest version of the Owner's project, released for tests, which needs no second person, and signed. The sign-in is a few seconds old. */
async function released(page: Page, org: TestOrg, project: Project, version: number): Promise<StudioRelease> {
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  const { id: releaseId } = await client.call('studio.releases.ask', { params, body: { version, words: 'To try it.', forTests: true } })
  const { key } = await client.call('studio.signing.get', { params: { orgId: org.id } })
  return client.call('studio.releases.sign', { params: { ...params, releaseId }, body: { keyId: key!.id } })
}
/** Opens a page of the trial with the button that has the focus. */
async function openWay(page: Page, link: ReturnType<Page['locator']>): Promise<Page> {
  await link.focus()
  const [opened] = await Promise.all([page.context().waitForEvent('page'), page.keyboard.press('Enter')])
  return opened
}

test('from a signed release to its first answer in the trial: one press, four steps and an example, by the keyboard', async ({ page, org, requestGuard }) => {
  test.setTimeout(300_000)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
  await makeKey(page.request, org, 'Key of 2027')
  const project = await platformClient(page.request).call('studio.store.use', { params: { orgId: org.id }, body: { from: { ready: 'help-answers' }, title: 'Answers from your help texts' } })
  const approved = Date.now()
  const first = await released(page, org, project, 1)
  await page.goto(releasesPath(org, project, { release: first.id }))
  await expect(offered(page).locator('[data-try-nothing]')).toHaveText(en('studio.trial.try.nothing'))
  await expect(offered(page).locator('[data-try-first]')).toHaveText([en('studio.trial.try.makes')])
  await expect(offered(page).locator('[data-try-seen]')).toBeVisible()

  // twice, and nobody is asked anything
  await tryIt(page).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${stack.web}${trialPath(org)}`)
  await expect(page.getByRole('heading', { level: 1, name: en('studio.trial.title') })).toBeFocused()
  await expect(way(page)).toHaveAttribute('data-way-of', first.id)
  await expect(wayStep(page, 'signed')).toHaveAttribute('data-how', 'done')
  await expect(wayStep(page, 'sent')).toHaveAttribute('data-how', 'now')
  await expect(wayStep(page, 'systems')).toHaveAttribute('data-how', 'next')
  await expect(ways(page)).toHaveCount(0)
  await shot(page, 'way-under-way')
  // leaving the page stops nothing: it goes on by itself
  await page.goBack()
  await expect(offered(page).locator('[data-try-sent]')).toBeVisible()
  await expect(tryIt(page)).toHaveCount(0)
  await page.goForward()
  await page.reload()
  await expect(way(page)).toHaveAttribute('data-way-state', 'active', { timeout: MADE_MS })
  for (const [step, how] of [['signed', 'done'], ['sent', 'done'], ['systems', 'done'], ['ready', 'yours']] as const) await expect(wayStep(page, step)).toHaveAttribute('data-how', how)
  await expect(ways(page).first()).toHaveAttribute('data-way', 'start')

  // The form in the trial has the example filled in, and the case is one more press
  const its = await openWay(page, ways(page).first())
  await expect(its).toHaveURL(/^http:\/\/[a-z0-9-]+\.trials\.localhost:\d+\/areas\/trial\/starts\/answers-from-your-help-texts\.answer\.by-hand\?example=/, { timeout: 30_000 })
  requestGuard.allow(new URL(its.url()).origin)
  await expect(its.locator('[data-example]')).toBeVisible({ timeout: 30_000 })
  await its.screenshot({ path: test.info().outputPath('form-with-example.png'), fullPage: true })
  await its.getByRole('button', { name: 'Start the run' }).focus()
  // the Console takes no press that was meant for the page before: for 700 ms after this one came
  await steady(() => its.url(), 750)
  await its.keyboard.press('Enter')
  await expect(its).toHaveURL(/\/runs\/[0-9a-f-]{36}/, { timeout: 30_000 })
  await expect(its.getByRole('main')).toContainText('An answer of the made-up model.', { timeout: 30_000 })
  const took = Date.now() - approved
  test.info().annotations.push({ type: 'measured', description: `from the approved release to the first answer: ${took} ms` })
  expect(took).toBeLessThan(120_000)
  await its.screenshot({ path: test.info().outputPath('first-answer.png'), fullPage: true })
  await its.close()

  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `way-${colorScheme}`)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the way at ${width} px`)
    for (const link of await ways(page).all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(40)
    await shot(page, `way-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  // the way into the company's own network, with the same release
  await way(page).locator('[data-way-after] summary').click()
  await expect(way(page).locator('[data-way-needs="models"] dd')).toHaveText(['main'])
  await way(page).locator('[data-way-release]').click()
  await expect(page).toHaveURL(`${stack.web}${releasesPath(org, project, { release: first.id })}`)
  await expect(offered(page).locator('[data-try-sent="active"]')).toBeVisible()
  await expect(tryIt(page)).toHaveCount(0)

  // A newer version says what it replaces, and the older one can come back
  await save(page.request, org, project, (files) => numbered(files, '1.1.0'))
  const second = await released(page, org, project, 2)
  await page.goto(releasesPath(org, project, { release: second.id }))
  await expect(offered(page).locator('[data-try-first="replaces"]')).toContainText('1.0.0')
  await tryIt(page).click()
  await expect(way(page)).toHaveAttribute('data-way-of', second.id)
  await expect(way(page)).toHaveAttribute('data-way-state', 'active', { timeout: 30_000 })
  await page.goto(releasesPath(org, project, { release: first.id }))
  await expect(offered(page).locator('[data-try-first="replaces"]')).toContainText('1.1.0')
  await expect(tryIt(page)).toBeVisible()

  // One that is taken back starts nothing new
  await platformClient(page.request).call('studio.releases.takeBack', { params: { orgId: org.id, projectId: project.id, releaseId: second.id }, body: { words: 'Its answers are wrong.' } })
  await page.goto(trialPath(org))
  await expect(way(page).locator('[data-way-taken-back]')).toHaveText(en('studio.trial.way.takenBack'))
  await expect(ways(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.goto(releasesPath(org, project, { release: second.id }))
  await expect(page.locator('[data-release-state="taken_back"]').first()).toBeVisible()
  await expect(offered(page)).toHaveCount(0)
})

test('an agent that one talks with: the chat of the trial opens with it, and it answers', async ({ page, org, requestGuard }) => {
  test.setTimeout(240_000)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
  await makeKey(page.request, org, 'Key of 2027')
  const project = await makeProject(page.request, org, 'The help desk', runnableExample('helpdesk'))
  const { id } = await released(page, org, project, 1)
  await page.goto(releasesPath(org, project, { release: id }))
  await expect(offered(page).locator('[data-try-made-up="1"]')).toContainText('Ledgerly')
  await tryIt(page).click()
  await expect(way(page)).toHaveAttribute('data-way-state', 'active', { timeout: MADE_MS })
  await expect(wayStep(page, 'systems')).toContainText('Ledgerly')
  await expect(ways(page).first()).toContainText(en('studio.trial.way.openChat'))
  await shot(page, 'way-chat')
  const chat = await openWay(page, ways(page).first())
  requestGuard.allow(new URL(chat.url() === 'about:blank' ? await chat.waitForURL(/trials\.localhost/).then(() => chat.url()) : chat.url()).origin)
  await expect(chat).toHaveURL(/\/work\/trial\/chat\/new\/helpdesk\/refunds$/, { timeout: 30_000 })
  await chat.getByRole('textbox').first().fill('Can I send the lamp back?')
  await chat.keyboard.press('Enter')
  await expect(chat.getByRole('article').last()).toContainText('An answer of the made-up model.', { timeout: 30_000 })
  await chat.screenshot({ path: test.info().outputPath('chat.png') })
  await chat.close()
})

test('the second person is asked as always, then an editor sends it, a Viewer looks, and another organisation finds nothing', async ({ page, org, addMember, browser }) => {
  test.setTimeout(240_000)
  await addMember(org, 'viewer@acme.test', 'viewer')
  const { project, asked } = await askedRelease(page, org, addMember)
  const params = { orgId: org.id, projectId: project.id, releaseId: asked.id }
  const path = releasesPath(org, project, { release: asked.id })
  const contexts = await Promise.all([browser.newContext(), browser.newContext()])
  try {
    const [editors, viewers] = [await contexts[0]!.newPage(), await contexts[1]!.newPage()]
    await signInAs(editors, EDITOR, path)
    await signInAs(viewers, 'viewer@acme.test', path)
    const editor = platformClient(contexts[0]!.request)
    const nowhere = async (theirs: Page) => {
      await expect(theirs.locator('[data-release-part="different"]')).toBeVisible()
      await expect(offered(theirs)).toHaveCount(0)
    }
    // nobody has approved it: no button, and the route refuses too, also to whoever has every right
    await nowhere(editors)
    for (const client of [editor, platformClient(page.request)]) await expect(client.call('studio.trial.send', { params, body: {} })).rejects.toMatchObject({ status: 409 })
    // approved, and not signed yet
    await signInAs(page, org.owner.email, path, { fresh: true })
    const owner = platformClient(page.request)
    const { report } = await owner.call('studio.releases.get', { params })
    await owner.call('studio.releases.approve', { params, body: { words: 'I looked at the rule.', report: report!.id } })
    await expect(editor.call('studio.trial.send', { params, body: {} })).rejects.toMatchObject({ status: 409 })
    expect((await look(page.request, org)).trial).toBeNull()
    const { key } = await owner.call('studio.signing.get', { params: { orgId: org.id } })
    await owner.call('studio.releases.sign', { params, body: { keyId: key!.id } })

    await viewers.reload()
    await nowhere(viewers)
    const viewer = platformClient(contexts[1]!.request)
    expect((await viewer.call('studio.trial.release', { params })).maySend).toBe(false)
    await expect(viewer.call('studio.trial.send', { params, body: {} })).rejects.toMatchObject({ status: 403 })
    const outside = await signedInRequestContext('owner@globex.test')
    try {
      const theirs = platformClient(outside.request)
      for (const call of [() => theirs.call('studio.trial.release', { params }), () => theirs.call('studio.trial.send', { params, body: {} })]) await expect(call()).rejects.toMatchObject({ status: 404 })
    } finally {
      await outside.request.dispose()
    }

    // two people press at the same moment: it is sent once, and there is one trial
    await editors.reload()
    await page.goto(path)
    for (const theirs of [editors, page]) await expect(tryIt(theirs)).toBeVisible()
    await Promise.all([tryIt(editors).click(), tryIt(page).click()])
    for (const theirs of [editors, page]) await expect(way(theirs)).toHaveAttribute('data-way-of', asked.id)
    await expect(wayStep(editors, 'signed')).toContainText('Approved by Olivia Owner')
    const [mine, theirs] = [await look(page.request, org), await look(contexts[0]!.request, org)]
    expect([theirs.trial!.id, theirs.release!.askedAt]).toEqual([mine.trial!.id, mine.release!.askedAt])

    // the Viewer sees how far it is, and has nothing to press
    await viewers.goto(trialPath(org))
    await expect(way(viewers)).toHaveAttribute('data-way-of', asked.id)
    await expect(way(viewers)).toHaveAttribute('data-way-state', 'active', { timeout: MADE_MS })
    await expect(way(viewers).locator('button, [data-way]')).toHaveCount(0)
    // the test cases of this project know a field that the made-up accounting does not have: it works all the same, and the page says what that means
    await expect(wayStep(viewers, 'systems')).toHaveAttribute('data-how', 'done')
    await expect(wayStep(viewers, 'systems')).toContainText(en('studio.trial.way.systems.ownData_one', { names: 'Ledgerly, the finance system' }))
    await expect(wayStep(viewers, 'ready')).toHaveAttribute('data-how', 'done')
    await expect(wayStep(viewers, 'ready')).toContainText(en('studio.trial.whoOpens'))
    await viewers.goto(path)
    await expect(offered(viewers).locator('[data-try-sent]')).toBeVisible()
    await expect(tryIt(viewers)).toHaveCount(0)
    await expectNoSeriousViolations(viewers)
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
  }
})

const LONG = `${'Größe <b>مرحبا بالعالم</b> 🏭 '.repeat(8)}${'x'.repeat(60)}`.slice(0, 200)
const PLAN: StudioTrialPlan = {
  systems: [{ name: 'ledgerly', title: 'Ledgerly', kind: 'http', madeUp: 'ledgerly' }, { name: 'erp', title: 'Our <b>ERP</b>', kind: 'sap', madeUp: null }], obstacles: [], models: ['main'], roles: ['clerk', 'finance-lead'], chats: [],
  starts: [{ workflow: 'refund', trigger: 'by-hand', title: 'Check a refund', example: { id: 'late', title: 'An order that came late' } }],
}
/** A release as the service would tell of it in a trial. */
const sentOf = (releaseId: string, projectId: string, over: Partial<StudioTrialRelease> = {}): StudioTrialRelease => ({
  projectId, projectTitle: 'Refund a customer', releaseId, package: 'refund', version: '1.0.0', forTests: false, approvedBy: { id: READY.askedBy!.id, name: 'Olivia Owner' }, isTakenBack: false, askedBy: READY.askedBy, askedAt: at(-1),
  state: 'active', problem: null, said: null, activeAt: at(0), isReplaced: false, answered: ['ledgerly'], ownData: [], plan: PLAN, ...over,
})

test('at a release: what a trial makes up and leaves out, one that sleeps or is at its limit, and what no trial has', async ({ page, org, addMember, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const { project, release: { id } } = await publishedRelease(page, org, addMember)
  let now: StudioTrialOffer = { plan: PLAN, trial: { state: 'sleeping', endsAt: READY.endsAt }, sent: null, replaces: '0.9.0', refusal: null, maySend: true }
  let broken = false
  const address = `**/api/v1/orgs/${org.id}/studio/projects/${project.id}/releases/${id}/trial`
  await page.route(address, (route) => {
    if (broken) return route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'x', requestId: 'req_e2e' } } })
    return route.request().method() === 'GET' ? route.fulfill({ json: now }) : route.fallback()
  })
  // before one asks for a release: no Runtime is connected, and here is where it can be tried all the same
  await page.goto(releasesPath(org, project))
  const place = page.locator('[data-release-places="0"]')
  await expect(place.locator('[data-place-trial]')).toHaveText(en('studio.releases.need.place.trial'))
  await expectNoSeriousViolations(page)
  await page.goto(releasesPath(org, project, { release: id }))
  const part = offered(page)
  await expect(part.locator('[data-try-made-up]')).toHaveText('Made up there: Ledgerly. Nothing goes to your real system.')
  await expect(part.locator('[data-try-left-out]')).toContainText('Our <b>ERP</b>')
  await expect(part.locator('[data-try-first]')).toHaveText([en('studio.trial.try.wakes'), en('studio.trial.try.replaces', { version: '0.9.0' })])
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await part.screenshot({ path: test.info().outputPath('offer.png') })

  // names as they were typed, on a phone too
  now = { ...now, plan: { ...PLAN, systems: [{ ...PLAN.systems[0]!, title: LONG }, { ...PLAN.systems[1]!, title: LONG }] } }
  await comeBack(page)
  await expect(part.locator('[data-try-left-out]')).toContainText(LONG)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the offer at ${width} px`)
    expect((await tryIt(page).boundingBox())!.height).toBeGreaterThanOrEqual(40)
    await expectNoSeriousViolations(page)
    await part.screenshot({ path: test.info().outputPath(`offer-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // each reason why it cannot be sent now, instead of the button
  for (const [refusal, words] of [['at_limit', en('studio.trial.try.atLimit')], ['ending', en('studio.trial.try.ending')], ['none_left', /3 trials/]] as const) {
    now = { ...now, plan: PLAN, refusal }
    await comeBack(page)
    await expect(part.locator(`[data-try-refused="${refusal}"]`)).toHaveText(words)
    await expect(tryIt(page)).toHaveCount(0)
  }
  now = { ...now, plan: { ...PLAN, obstacles: ['code', 'knowledge_base', 'by_meaning', 'model_label', 'other_packages'] }, refusal: 'cannot' }
  await comeBack(page)
  await expect(part.locator('[data-try-obstacle]')).toHaveCount(5)
  await expect(tryIt(page)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await part.screenshot({ path: test.info().outputPath('offer-cannot.png') })
  await part.getByRole('link', { name: en('studio.runtimes.title') }).click()
  await expect(page).toHaveURL(`${stack.web}${studioPaths.home(org.slug)}/runtimes`)
  await expect(page.locator('[data-studio-runtimes][data-ready]')).toBeVisible()

  // it did not get there: why, and once more
  now = { ...now, plan: PLAN, trial: { state: 'ready', endsAt: READY.endsAt }, replaces: null, refusal: null, sent: sentOf(id, project.id, { state: 'failed', problem: 'refused', said: 'Its key is not known.', activeAt: null, answered: [] }) }
  await page.goBack()
  await expect(part.locator('[data-try-problem="refused"]')).toContainText('Its key is not known.')
  await expect(tryIt(page)).toHaveText(en('studio.trial.try.again'))

  // the press fails: a sentence, and the button is there again
  broken = true
  await tryIt(page).click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.common.unexpected') }).or(part.getByRole('alert')).first()).toBeVisible()
  await expect(page).toHaveURL(`${stack.web}${releasesPath(org, project, { release: id })}`)
  await expect(tryIt(page)).toBeEnabled()
  // opened while the service does not answer: the rest of the page is there, and this part says so
  await page.reload()
  await expect(part.getByRole('button', { name: en('common.retry') })).toBeVisible()
  await expect(page.locator('[data-release-file]')).toBeVisible()
  broken = false
  await part.getByRole('button', { name: en('common.retry') }).click()
  await expect(tryIt(page)).toBeVisible()

  // slow: this part says that it looks, and the others do not wait for it
  await page.unrouteAll({ behavior: 'wait' })
  await page.route(address, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.fulfill({ json: now })
  })
  await page.reload()
  await expect(part).toContainText(en('studio.trial.try.reading'))
  await expect(page.locator('[data-release-file]')).toBeVisible()
  await expect(tryIt(page)).toBeVisible({ timeout: 10_000 })
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // without the switch there is no such part, and no such route
  await setGaps(page.request, org, 'hst', false)
  await page.reload()
  await expect(page.locator('[data-release-file]')).toBeVisible()
  await expect(part).toHaveCount(0)
  await page.goto(releasesPath(org, project))
  await expect(place).toBeVisible()
  await expect(place.locator('[data-place-trial]')).toHaveCount(0)
  await expect(platformClient(page.request).call('studio.trial.send', { params: { orgId: org.id, projectId: project.id, releaseId: id }, body: {} })).rejects.toMatchObject({ status: 403, code: 'feature_disabled' })
})

test('@speed beside the trial: each step that fails and is tried again, one that was replaced, long names, and 1,000 ways to try it', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const [projectId, releaseId] = ['019b6000-0000-7000-8000-000000000003', '019b6000-0000-7000-8000-000000000004']
  const releaseOf = (over: Partial<StudioTrialRelease>) => lookOf(READY, { release: sentOf(releaseId, projectId, over) })
  let now = lookOf(READY)
  let sends = 0
  await page.route(`**/api/v1/orgs/${org.id}/studio/trial`, (route) => route.fulfill({ json: now }))
  await page.route(`**/studio/projects/${projectId}/releases/${releaseId}/trial`, (route) => {
    if (++sends === 1) return route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'x', requestId: 'req_e2e' } } })
    now = releaseOf({ state: 'waiting', activeAt: null, answered: [] })
    return route.fulfill({ status: 201, json: { plan: PLAN, trial: { state: 'ready', endsAt: READY.endsAt }, sent: now.release, replaces: null, refusal: null, maySend: true } satisfies StudioTrialOffer })
  })
  // nobody has sent one: what to do first
  await page.goto(trialPath(org))
  await expect(way(page)).toHaveAttribute('data-way-of', 'none')
  await expect(way(page)).toContainText(en('studio.trial.way.none.how'))
  await expect(way(page).getByRole('link', { name: en('studio.trial.way.none.projects') })).toBeVisible()
  await expectNoSeriousViolations(page)

  // the second step does not work
  now = releaseOf({ state: 'failed', problem: 'refused', said: 'Its key is not known.', activeAt: null, answered: [] })
  await comeBack(page)
  await expect(wayStep(page, 'sent')).toHaveAttribute('data-how', 'failed')
  await expect(wayStep(page, 'sent')).toContainText('Its key is not known.')
  await expect(ways(page)).toHaveCount(0)
  // the third does not: which system it is, and the ways are not there yet
  now = releaseOf({ state: 'failed', problem: 'systems', answered: [] })
  await comeBack(page)
  await expect(wayStep(page, 'sent')).toHaveAttribute('data-how', 'done')
  await expect(wayStep(page, 'systems')).toHaveAttribute('data-how', 'failed')
  await expect(wayStep(page, 'systems')).toContainText('No answer from: Ledgerly')
  await expectNoSeriousViolations(page)
  await shot(page, 'way-step-3-failed')

  // the first press fails itself, the second goes on from there
  const again = page.locator('[data-way-again]')
  await again.click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('web.common.unexpected') }).or(way(page).getByRole('alert')).first()).toBeVisible()
  await expect(again).toBeEnabled()
  await again.focus()
  await page.keyboard.press('Enter')
  await expect(wayStep(page, 'sent')).toHaveAttribute('data-how', 'now')
  await expect(again).toHaveCount(0)
  // the button is gone, and whoever pressed it is at the title of the card
  await expect(page.getByRole('heading', { level: 2, name: en('studio.trial.way.title') })).toBeFocused()
  // and the page looks again by itself
  now = releaseOf({})
  await expect(wayStep(page, 'ready')).toHaveAttribute('data-how', 'yours', { timeout: 5_000 })
  await expect(ways(page)).toHaveText([/An order that came late/])
  await expect(way(page).locator('[data-way-left-out]')).toBeVisible()
  await expect(way(page).locator('[role="status"]')).toHaveText(en('studio.trial.way.said.ready'))

  now = releaseOf({ isReplaced: true })
  await comeBack(page)
  await expect(way(page).locator('[data-way-replaced]')).toBeVisible()

  // a thousand ways, and long names
  const starts = Array.from({ length: 1_000 }, (_, i) => ({ workflow: `flow-${i}`, trigger: 'by-hand', title: i % 100 === 0 ? LONG : `Case ${i + 1}`, example: i < 500 ? { id: `one-${i}`, title: i % 100 === 0 ? LONG : `Example ${i + 1}` } : null }))
  now = releaseOf({ projectTitle: LONG, approvedBy: { id: READY.askedBy!.id, name: LONG }, plan: { ...PLAN, systems: PLAN.systems.map((one) => ({ ...one, title: LONG })), roles: Array.from({ length: 200 }, (_, i) => `role-${i}`), starts } })
  // With the machine to itself (support/alone.ts)
  const { value: times } = await alone(async () => {
    const each: number[] = []
    for (let i = 0; i < 10; i++) {
      await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
      await expect(page.locator('[data-studio-runtimes][data-ready]')).toBeVisible()
      await expect(page.locator('[data-trial-link]')).toBeVisible()
      // in the page: Playwright looks again after 100, 250 and 500 ms, and what is there after 360 ms counts as 850
      each.push(await page.evaluate(() => new Promise<number>((resolve) => {
        const from = performance.now()
        const look = () => (document.querySelector('[data-way-of] [data-way]')?.checkVisibility() ? resolve(Math.round(performance.now() - from)) : requestAnimationFrame(look))
        document.querySelector<HTMLElement>('[data-trial-link]')!.click()
        look()
      })))
      await expect(ways(page).first()).toBeVisible()
    }
    return each
  })
  test.info().annotations.push({ type: 'measured', description: `from the press to the page with 1,000 ways: ${times.join(', ')} ms` })
  if (await budgetCounts(page)) expect(Math.max(...times.slice(1))).toBeLessThan(1_000)
  await expect(ways(page).filter({ visible: true })).toHaveCount(2)
  await way(page).locator('[data-way-more] summary').click()
  await expect(ways(page).filter({ visible: true })).toHaveCount(1_000)
  for (const width of [1440, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await expectNoSidewaysScroll(page, `long names at ${width} px`)
  }
  await way(page).locator('[data-way-more] summary').click()
  await expectNoSeriousViolations(page)
  await shot(page, 'way-long-320')
})
