/**
 * What the page of a hosted Runtime shows about its backups, its restores, its versions and the way to an own one (RDY-7, docs/agents/hosted-runtime.md#backups-and-restore, #updates, #move-to-an-own-runtime):
 * back to a moment with a second person, the hours for updates, the history with a thousand entries, and what stands in the way.
 *
 * A disk that is lost, weeks of backups and a new version are answered in the browser's place (`support/hosted-copies.ts`). The service, with the rights, the times and a place that dies at each point:
 * apps/platform-api/src/studio/hosted/real/copies/__tests__. The Runtime with its own PostgreSQL: apps/agent-runtime/src/hosted/copies/__tests__. The file of a Runtime that works on, on the local stack: real-hosted.e2e.ts.
 */
import type { Locator, Page } from '@playwright/test'
import { STUDIO_HOSTED_STEPS, type StudioHosted, type StudioHostedLook } from '@nexgile/platform-client'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile, pressToShown } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { type AnsweredCopies, answerCopies, copiesOf, fileOf, HARD, manyCopies, OLIVIA, restoreOf, updateOf } from './support/hosted-copies.ts'
import { answerState, watchOf } from './support/hosted-watch.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, studioPaths, type StudioOrg } from './support/studio.ts'

const AT = '2026-10-05T08:00:00.000Z'
const HOSTED = '019b6000-0000-7000-8000-000000000001'
const READY: StudioHosted = {
  id: HOSTED, state: 'ready', region: { code: 'eu', name: 'EU, Frankfurt' }, size: 'medium', steps: STUDIO_HOSTED_STEPS.map((name) => ({ step: name, doneAt: AT })), edits: 7, orderedBy: OLIVIA, orderedAt: AT, readyAt: AT,
  address: 'https://agents.acme.example', redirectAddress: 'https://agents.acme.example/sign-in/callback', key: { kind: 'ours', provider: null, id: null, renewedAt: AT }, signIn: { issuer: 'https://login.acme.example/main', clientId: 'agents', hasSecret: true, groupsClaim: 'groups', trustAddresses: false, formerly: [] },
  goesOutFrom: ['203.0.113.14', '203.0.113.15'], addresses: [{ address: 'erp.acme.example', note: '', addedBy: OLIVIA, addedAt: AT }], ownAddresses: [], domain: null, version: '1.8.2', runtimeId: null, takesOver: false, problem: null, stopped: null, refused: [],
  leaving: null, ended: null, deleted: null,
}
const LOOK: StudioHostedLook = { hosted: READY, may: { order: true, manage: true }, offer: { regions: [], keyProviders: [], ownDomains: false } }
const LOOK_AT = 'https://abcdefghijabcdefghij.eu.hosted.example.net'
const READY_TO_LOOK = restoreOf({ state: 'ready', address: LOOK_AT, answeredBy: { id: '019b6000-0000-7000-8000-000000000003', name: HARD }, answeredAt: AT, readyAt: AT, until: '2027-01-02T10:00:00.000Z' })

const hostedPath = (org: StudioOrg) => `${studioPaths.home(org.slug)}/runtimes/hosted`
const press = (page: Page, action: string) => page.locator(`[data-hosted-action="${action}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="hosted-${name}"]`)
const restore = (page: Page, state: string) => page.locator(`[data-hosted-restore="${state}"]`)
/** Comes back to the page until it shows this: while it reads what an action has changed, it does not begin to read once more. */
const comeBackTo = (page: Page, shown: Locator) => expect(async () => {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(shown).toBeVisible({ timeout: 1_000 })
}).toPass({ timeout: 15_000 })
/** The whole page: what scrolls is a part of it, so the window is made as high as that. */
async function shot(page: Page, name: string): Promise<void> {
  const size = page.viewportSize()!
  await page.setViewportSize({ ...size, height: 1_400 })
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) })
  await page.setViewportSize(size)
}

async function answered(page: Page, org: StudioOrg, first: Partial<AnsweredCopies> = {}, may = LOOK.may) {
  await page.route(`**/api/v1/orgs/${org.id}/studio/hosted`, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { ...LOOK, may } }) : route.fallback()))
  await answerState(page, org.id, { watch: watchOf(HOSTED), breaks: [], doors: [] })
  return answerCopies(page, org.id, { copies: copiesOf(HOSTED), ...first })
}

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'hst', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await setGaps(page.request, org, 'hst', false)
  await leaveStudio(page, org)
})

test('back to a moment: asked for with a reason, a second person says yes, looked at, and put in place, with the keyboard', async ({ page, org }) => {
  const { now, asked } = await answered(page, org)
  await page.goto(hostedPath(org))
  await expect(page.locator('[data-hosted-row="tried"]')).toContainText(en('studio.hosted.copies.tried.same'))
  await expect(page.locator('[data-hosted-row="version"]')).toContainText('1.8.2, newest is 1.8.3')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `cards-${colorScheme}`)
  }

  // nothing is sent before a moment that is there, and a reason
  await press(page, 'restore').focus()
  await page.keyboard.press('Enter')
  const form = dialog(page, 'restore')
  await form.getByRole('button', { name: en('studio.hosted.copies.askButton') }).press('Enter')
  await expect(form).toContainText(en('studio.hosted.copies.at.missing'))
  await expect(form).toContainText(en('studio.hosted.copies.reason.missing'))
  await expect(form.getByLabel(en('studio.hosted.copies.at.label'), { exact: true })).toBeFocused()
  await form.getByLabel(en('studio.hosted.copies.at.label'), { exact: true }).fill('2020-01-01T10:00')
  await form.getByLabel(en('studio.hosted.copies.reason.label'), { exact: true }).fill(HARD)
  await form.getByRole('button', { name: en('studio.hosted.copies.askButton') }).press('Enter')
  await expect(form).toContainText(en('studio.hosted.copies.at.wrong'))
  expect(asked).toEqual([])
  await expectNoSeriousViolations(page)
  await shot(page, 'ask')
  // Escape closes it, and what was typed is there again
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(press(page, 'restore')).toBeFocused()
  await page.keyboard.press('Enter')
  await form.getByLabel(en('studio.hosted.copies.how.day')).check()
  await form.locator('[data-hosted-day]').selectOption({ index: 12 })
  await form.getByLabel(en('studio.hosted.copies.reason.label'), { exact: true }).fill(HARD)
  now.after['restores'] = copiesOf(HOSTED, { restore: restoreOf({ reason: HARD }) })
  await form.getByRole('button', { name: en('studio.hosted.copies.askButton') }).press('Enter')
  await expect(restore(page, 'asked')).toContainText(HARD)
  expect(asked).toEqual([{ what: 'restores', body: { hostedId: HOSTED, to: { copyId: copiesOf(HOSTED).days[11]!.id }, reason: HARD } }])
  // one at a time
  await expect(press(page, 'restore')).toHaveCount(0)
  // whoever asked does not say yes
  await expect(press(page, 'restore-yes')).toHaveCount(0)
  await shot(page, 'asked')

  // the second person
  now.copies = copiesOf(HOSTED, { restore: restoreOf({ mayAnswer: true }) })
  await comeBackTo(page, press(page, 'restore-yes'))
  now.after['answer'] = copiesOf(HOSTED, { restore: restoreOf({ state: 'making', until: null, progress: { phase: 'copy', done: 47, all: 100 } }) })
  await press(page, 'restore-yes').click()
  await expect(dialog(page, 'restore-yes')).toContainText('Only an Owner puts it in the place of the Runtime')
  await expectNoSeriousViolations(page)
  await dialog(page, 'restore-yes').getByRole('button', { name: en('studio.hosted.copies.yes') }).click()
  await expect(restore(page, 'making').getByRole('progressbar')).toHaveAttribute('aria-valuenow', '47')
  expect(asked.at(-1)).toMatchObject({ what: expect.stringMatching(/^restores\/.*\/answer$/), body: { yes: true } })
  await expectNoSeriousViolations(page)

  // it is there without a press
  now.copies = copiesOf(HOSTED, { restore: READY_TO_LOOK })
  await expect(restore(page, 'ready')).toContainText(en('studio.hosted.copies.readyIs'), { timeout: 10_000 })
  await expect(press(page, 'restore-look')).toHaveAttribute('href', LOOK_AT)
  await expect(press(page, 'restore-look')).toHaveAttribute('target', '_blank')
  await expectNoSeriousViolations(page)
  await shot(page, 'ready')
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `a copy to look at, at ${width} px`)
  }
  for (const button of await restore(page, 'ready').locator('[data-hosted-action]').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40)
  await shot(page, 'phone')
  await page.setViewportSize({ width: 1280, height: 800 })

  // in its place only with the name of the organisation, and it happens once
  await press(page, 'restore-use').click()
  const use = dialog(page, 'restore-use')
  const put = use.getByRole('button', { name: en('studio.hosted.copies.useDo') })
  await expect(put).toBeDisabled()
  for (const text of ['useGone', 'useOutside', 'useWaits']) await expect(use).toContainText(en(`studio.hosted.copies.${text}`, { count: 7 }))
  await expectNoSeriousViolations(page)
  await use.getByRole('textbox').fill(org.slug)
  now.after['use'] = copiesOf(HOSTED, { restore: { ...READY_TO_LOOK, state: 'using', until: null } })
  const before = asked.length
  await put.dblclick()
  await expect(restore(page, 'using')).toBeVisible()
  expect(asked.length).toBe(before + 1)
  now.copies = copiesOf(HOSTED, { restore: { ...READY_TO_LOOK, state: 'done', until: null, endedAt: AT, found: { rows: 1, runs: 1, openRuns: 0, files: 0, minutes: 3, doneSince: 3 } } })
  await expect(restore(page, 'done')).toContainText('3 actions were done outside after that moment', { timeout: 10_000 })
  await expect(press(page, 'restore')).toBeVisible()
  await shot(page, 'done')
})

test('refused, taken back, thrown away, and alone in the organisation', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409 /)
  const { now, asked } = await answered(page, org, { copies: copiesOf(HOSTED, { restore: restoreOf({ mayAnswer: true }) }) })
  await page.goto(hostedPath(org))
  // somebody else was faster: it is said, and the dialog stays
  now.after['answer'] = { status: 409, code: 'conflict', reason: 'answered' }
  await press(page, 'restore-no').click()
  await dialog(page, 'restore-no').getByRole('button', { name: en('studio.hosted.copies.no'), exact: true }).click()
  await expect(dialog(page, 'restore-no')).toContainText(en('studio.hosted.copies.refused.answered'))
  now.after['answer'] = copiesOf(HOSTED, { restore: restoreOf({ state: 'refused', until: null, endedAt: AT, endedBy: OLIVIA }) })
  await dialog(page, 'restore-no').getByRole('button', { name: en('studio.hosted.copies.no'), exact: true }).click()
  await expect(restore(page, 'refused')).toContainText('Olivia Owner said no')
  expect(asked.at(-1)!.body).toEqual({ yes: false })
  // the focus is not lost with its button
  await expect(page.locator('[data-hosted-copies] h2:focus')).toHaveCount(1)

  for (const [state, title] of [['asked', 'takeBackTitle'], ['making', 'throwTitle'], ['ready', 'throwTitle']] as const) {
    now.copies = copiesOf(HOSTED, { restore: state === 'ready' ? READY_TO_LOOK : restoreOf({ state, ...(state === 'making' && { until: null }) }) })
    await comeBackTo(page, restore(page, state))
    await press(page, 'restore-drop').click()
    await expect(page.getByRole('heading', { name: en(`studio.hosted.copies.${title}`) })).toBeVisible()
    now.after['drop'] = copiesOf(HOSTED, { restore: restoreOf({ state: state === 'asked' ? 'withdrawn' : 'thrown', until: null, endedAt: AT, endedBy: OLIVIA }) })
    await dialog(page, 'restore-drop').getByRole('button').last().click()
    await expect(restore(page, state === 'asked' ? 'withdrawn' : 'thrown')).toBeVisible()
  }

  now.copies = copiesOf(HOSTED, { others: 0 })
  await press(page, 'restore').click()
  await comeBackTo(page, dialog(page, 'restore').filter({ hasText: en('studio.hosted.copies.refused.nobodyElse') }))
  await expect(dialog(page, 'restore').getByRole('button', { name: en('studio.hosted.copies.askButton') })).toBeDisabled()
  await expectNoSeriousViolations(page)
})

test('the hours for updates while somebody else chooses them, a new version at once, and what became of it', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409 /)
  const { now, asked } = await answered(page, org)
  await page.goto(hostedPath(org))
  await press(page, 'window').click()
  const form = dialog(page, 'window')
  await form.locator('[data-hosted-window-field="day"]').selectOption('6')
  await form.locator('[data-hosted-window-field="hour"]').selectOption('23')
  await form.locator('[data-hosted-window-field="timeZone"]').selectOption('Pacific/Auckland')
  await expectNoSeriousViolations(page)
  await shot(page, 'window')
  now.after['window'] = { status: 409, code: 'conflict', reason: 'changed' }
  now.copies = copiesOf(HOSTED, { edits: 8 })
  await form.getByRole('button', { name: en('common.save') }).click()
  await expect(form.getByRole('alert')).toBeVisible()
  // what was chosen is still there, and pressing again is knowing it
  await expect(form.locator('[data-hosted-window-field="hour"]')).toHaveValue('23')
  now.after['window'] = copiesOf(HOSTED, { edits: 9, window: { day: 6, hour: 23, timeZone: 'Pacific/Auckland', nextAt: '2027-01-16T10:00:00.000Z' }, update: updateOf({ beginsAt: '2027-01-16T10:00:00.000Z' }) })
  await form.getByRole('button', { name: en('common.save') }).click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('[data-hosted-row="window"]')).toContainText(/11:00\sPM/)
  expect(asked.filter(({ what }) => what === 'window').map(({ body }) => body)).toEqual([7, 8].map((was) => ({ was, day: 6, hour: 23, timeZone: 'Pacific/Auckland' })))

  now.after['now'] = copiesOf(HOSTED, { update: updateOf({ state: 'checking', askedBy: OLIVIA }) })
  await press(page, 'update-now').click()
  await expect(dialog(page, 'update-now')).toContainText('It is tried on a copy beside the Runtime first.')
  await expectNoSeriousViolations(page)
  await dialog(page, 'update-now').getByRole('button', { name: en('studio.hosted.updates.nowDo') }).click()
  await expect(page.locator('[data-hosted-updates]')).toContainText('1.8.3 is tried on a copy beside the Runtime. Nothing is changed yet.')
  now.copies = copiesOf(HOSTED, { update: null, version: '1.8.2', lastUpdate: updateOf({ state: 'failed', endedAt: AT, problem: 'check' }) })
  await expect(page.locator('[data-hosted-row="lastUpdate"]')).toContainText(en('studio.hosted.updates.weKnow'), { timeout: 10_000 })
  await expectNoSeriousViolations(page)
  await shot(page, 'failed')
  now.copies = copiesOf(HOSTED, { update: updateOf({ isSecurity: true, awayMs: 19 * 60_000 }), problem: 'full' })
  await comeBackTo(page, page.locator('[data-hosted-row="window"]').filter({ hasText: en('studio.hosted.updates.closesHole') }))
  await expect(page.locator('[data-hosted-copies-problem="full"]')).toHaveText(en('studio.hosted.copies.full'))
  await expectNoSeriousViolations(page)
})

test('@speed a thousand entries are there within a second, come page by page, and are found by a day, a name, a reason or a version', async ({ page, org }) => {
  await answered(page, org, {
    copiesList: manyCopies(1_000),
    restores: [restoreOf({ state: 'done', answeredBy: OLIVIA, answeredAt: AT, endedAt: AT, until: null }), restoreOf({ id: '019b8100-0000-7000-8000-000000000009', kind: 'lost', state: 'done', askedBy: null, reason: '', endedAt: AT, until: null }), copiesOf(HOSTED).tried!],
    updates: [updateOf(), copiesOf(HOSTED).lastUpdate!], exports: [fileOf(), fileOf({ id: '019b8300-0000-7000-8000-000000000009', state: 'deleted', deletedAt: AT })],
  })
  await page.goto(hostedPath(org))
  const { value: times } = await alone(async () => {
    const each: number[] = []
    for (let i = 0; i < 10; i++) {
      await expect(page.locator('[data-hosted-link="copies"]')).toBeVisible()
      each.push(await pressToShown(page, '[data-hosted-link="copies"]', '[data-hosted-entry]', 50))
      if (i < 9) await page.goBack()
    }
    return each
  })
  test.info().annotations.push({ type: 'measured', description: `from the press to the history with 1,000 entries: ${times.join(', ')} ms` })
  // the first one also loads the page's program
  if (await budgetCounts(page)) expect(percentile(times.slice(1), 95)).toBeLessThan(1_000)
  await expect(page.locator('[data-hosted-found="1000"]')).toHaveText('1,000 entries')
  await page.locator('[data-hosted-more="copies"]').click()
  await expect(page.locator('[data-hosted-entry]')).toHaveCount(100)
  const find = page.getByRole('searchbox', { name: en('studio.hosted.history.find') })
  await find.fill('2026-12-14')
  await expect(page).toHaveURL(/find=2026-12-14/)
  // the one that was made on this day, and the one that was deleted on it
  await expect(page.locator('[data-hosted-entry]')).toHaveCount(2)
  await find.fill('nothing has this')
  await expect(page.locator('[data-hosted-none]')).toHaveText(en('studio.hosted.history.foundNone'))
  await find.fill('')

  for (const of of ['restores', 'updates', 'exports'] as const) {
    await page.locator(`[data-hosted-list="${of}"]`).click()
    await expect(page.locator(`[data-hosted-history="${of}"][data-ready]`)).toBeVisible()
    await expect(page.locator(`[data-hosted-list="${of}"]`)).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-hosted-entry]').first()).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, of)
  }
  // Back leads to the list of before, with what was looked for in it
  await page.goBack()
  await expect(page.locator('[data-hosted-history="updates"]')).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-hosted-history="restores"]')).toContainText(HARD)
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the history at ${width} px`)
  }
  await expectNoSeriousViolations(page)
})

test('nothing there yet, no place for backups, and somebody who only looks', async ({ page, org }) => {
  const nothing = { copiedUntil: null, moments: [], days: [], tried: null, update: null, newest: null, lastUpdate: null }
  const { now } = await answered(page, org, { copies: copiesOf(HOSTED, nothing) }, { order: false, manage: false })
  await page.goto(hostedPath(org))
  await expect(page.locator('[data-hosted-row="last"]')).toContainText(en('studio.hosted.copies.lastNone'))
  await expect(page.locator('[data-hosted-copies] [data-hosted-action]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await page.locator('[data-hosted-link="copies"]').click()
  for (const of of ['copies', 'restores', 'updates', 'exports'] as const) {
    await page.locator(`[data-hosted-list="${of}"]`).click()
    await expect(page.locator('[data-hosted-none]')).toHaveText(en(`studio.hosted.history.none.${of}`))
  }
  await page.goto(`${hostedPath(org)}/move`)
  await expect(page.locator('[data-studio-hosted-move="none"]')).toContainText(en('studio.hosted.move.who'))
  await expect(page.locator('[data-studio-hosted-move] [data-hosted-action]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  now.copies = copiesOf(HOSTED, { ...nothing, hasPlace: false })
  await page.goto(hostedPath(org))
  await expect(page.locator('[data-hosted-backups="none"]')).toContainText(en('studio.hosted.copies.noPlace'))
})

test('the way to an own Runtime, on a phone and in both themes', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409 /)
  const { now, asked } = await answered(page, org)
  await page.goto(hostedPath(org))
  await press(page, 'move').click()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  now.after['exports'] = { status: 409, code: 'conflict', reason: 'is_made' }
  await press(page, 'make-export').click()
  await expect(page.getByRole('alert')).toHaveText(en('studio.hosted.copies.refused.isMade'))
  now.after['exports'] = copiesOf(HOSTED, { export: fileOf({ state: 'making', madeAt: null, bytes: null, files: null, sha256: null, deletesAt: null }) })
  await press(page, 'make-export').click()
  await expect(page.locator('[data-hosted-export="making"]')).toContainText(en('studio.hosted.move.making'))
  expect(asked.map(({ body }) => body)).toEqual([{ hostedId: HOSTED }, { hostedId: HOSTED }])
  now.copies = copiesOf(HOSTED, { export: fileOf() })
  await expect(page.locator('[data-hosted-export="made"]')).toContainText('774.4 MB', { timeout: 10_000 })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `move-${colorScheme}`)
  }
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the way to an own Runtime at ${width} px`)
  }
})

test('slow and failed answers, and a sign-in that ends while a reason is typed', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
  const { now } = await answered(page, org)
  const address = `**/api/v1/orgs/${org.id}/studio/hosted/copies`
  let release = () => {}
  const waits = new Promise<void>((resolve) => { release = resolve })
  await page.route(address, async (route) => { await waits; await route.fallback() })
  await page.goto(hostedPath(org))
  await expect(page.getByText(en('studio.hosted.copies.loading'))).toBeVisible()
  release()
  await expect(page.locator('[data-hosted-backups="good"]')).toBeVisible()
  await page.unroute(address)

  await page.route(address, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: 'x', requestId: 'req_e2e' } } }))
  await page.reload()
  // the rest of the page is there, and this part says how to go on
  await expect(page.locator('[data-studio-real-hosted="ready"]')).toBeVisible()
  const again = page.locator('main').getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.unroute(address)
  await again.click()
  await expect(page.locator('[data-hosted-backups="good"]')).toBeVisible()

  await press(page, 'restore').click()
  const reason = dialog(page, 'restore').getByLabel(en('studio.hosted.copies.reason.label'), { exact: true })
  await dialog(page, 'restore').getByLabel(en('studio.hosted.copies.how.day')).check()
  await dialog(page, 'restore').locator('[data-hosted-day]').selectOption({ index: 1 })
  await reason.fill('Typed before the sign-in ended')
  now.after['restores'] = { status: 500, code: 'internal_error' }
  await dialog(page, 'restore').getByRole('button', { name: en('studio.hosted.copies.askButton') }).click()
  await expect(dialog(page, 'restore').getByRole('alert')).toBeVisible()
  await expect(reason).toHaveValue('Typed before the sign-in ended')
  now.after['restores'] = { status: 401, code: 'unauthenticated' }
  await signInEnds(page, dialog(page, 'restore').getByRole('button', { name: en('studio.hosted.copies.askButton') }))
  await signInAs(page, org.owner.email, hostedPath(org), { fresh: true })
  await press(page, 'restore').click()
  await expect(reason).toHaveValue('Typed before the sign-in ended')
})
