/**
 * RPL-5 (#1041): the plan for a switch-over, its rehearsal and its run in the browser, on the local stack (a fresh
 * organisation per test, SPC-16's `specsTeam`).
 *
 * - **The plan** (every browser the run has): by keyboard from the features to a plan with two steps; what does not fit yet; a step
 *   that another person changed is not saved over; 40 steps over the night in which the clocks change end when the clock
 *   says so; a Viewer has no button; axe on the page and its dialogs; 320 px.
 * - **The rehearsal** by two people, one of them on a phone of 320 px: each sees what the other presses within two seconds, both
 *   press Done at once and one entry stays, a step starts early only with a reason, the decision is for the person it
 *   names, nobody goes back past the point of no return, and the plan is as it was.
 * - **The real run** goes back, and its record is a document nobody can edit; the kill switch; on paper (Chromium, which
 *   can write a PDF of a page) all of it on A4.
 *
 * The times, the rights and the states in full are tested in `packages/spec-model` (`cutover.test.ts`) and in platform-api
 * (`cutover.integration.ts`, `cutover-files.integration.ts`).
 */
import type { Page } from '@playwright/test'
import type { AddCutoverStepBody, CutoverPlan } from '@nexgile/platform-client'
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { openToolLink } from './support/feature-tools.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const CAL = 'admin@acme.test'
const VIC = 'viewer@acme.test'
const KEY = 'UMZUG'

/** A day so many days from today, as a plan writes it. */
const dayIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

/** A project with its three people, and a plan for a night that is still four months away, made of these steps through the API; a step names what it waits for by its place. */
async function aNight(team: SpecsTeam) {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Umzug', key: KEY, visibility: 'private' })
  const ids: Record<string, string> = {}
  for (const [who, role] of [[ANA, 'editor'], [CAL, 'editor'], [VIC, 'viewer']] as const) if (team.people[who]) ids[who] = (await addProjectMember(team, project.id, who, role)).userId
  const params = { orgId: team.orgId, projectId: project.id }
  const make = async (steps: ReadonlyArray<Omit<AddCutoverStepBody, 'waitsFor'> & { after?: undefined; waits?: number[] }>, over: { startsAt?: string; endsAt?: string } = {}): Promise<CutoverPlan> => {
    let plan = await client.call('specs.cutover.create', { params, body: { name: 'Die Nacht', timeZone: 'Europe/Berlin', startsAt: `${dayIn(120)}T22:00`, endsAt: `${dayIn(121)}T06:00`, ...over } })
    for (const { waits = [], ...step } of steps) plan = await client.call('specs.cutover.addStep', { params: { ...params, planId: plan.id }, body: { ...step, waitsFor: waits.map((n) => plan.steps[n]!.id) } })
    return plan
  }
  const home = `${specsPaths.project(team.orgSlug, KEY)}/switch-over`
  return { client, project, params, ids, make, home, url: (plan: CutoverPlan) => `${home}?plan=${plan.id}` }
}

const dialog = (page: Page) => page.locator('dialog[open]')
const step = (page: Page, n: number) => page.locator(`[data-cutover-step="${n}"]`)
const running = (page: Page, n: number, state?: string) => page.locator(`[data-cutover-run-step="${n}"]${state ? `[data-cutover-state="${state}"]` : ''}`)
const press = (page: Page, n: number, button: string) => running(page, n).locator(`[data-cutover-press="${button}"]`).click()
/** Answers the question a button asked. */
async function answer(page: Page, words?: string): Promise<void> {
  if (words !== undefined) await page.locator('[data-cutover-ask-text]').fill(words)
  await page.locator('[data-cutover-ask-confirm]').click()
  await expect(dialog(page)).toHaveCount(0)
}
async function startRun(page: Page, kind: 'rehearsal' | 'real'): Promise<void> {
  await page.locator(`[data-cutover-start="${kind}"]`).click()
  await page.locator('[data-cutover-start-confirm]').click()
  await expect(page.locator(`[data-cutover-run-view="${kind}"]`)).toBeVisible()
}
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}

test('RPL-5: a plan by keyboard, what does not fit, two people at once, 40 steps over the night of a clock change; a Viewer reads; axe; 320 px', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { client, params, make, home, url } = await aNight(team)
  const [ana, vic] = [ANA, VIC].map((who) => team.people[who]!.page) as [Page, Page]

  // the way in, and nothing there yet
  await (await openToolLink(ana, team, KEY, 'cutover')).focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-cutover-none]')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'main' })
  await openShown(vic, team, home, vic.locator('[data-cutover-none]'))
  await expect(vic.locator('[data-cutover-add]')).toHaveCount(0)

  // a plan: what is missing is said, and the first of it gets the caret
  await ana.locator('[data-cutover-add]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-cutover-name]')).toBeFocused()
  await ana.keyboard.press('Enter')
  await expect(ana.getByText(en('specs.cutover.plan.nameMissing')).first()).toBeVisible()
  await ana.keyboard.type('Nacht im März 🌙')
  await ana.locator('[data-cutover-zone]').selectOption('Europe/Berlin')
  await ana.locator('[data-cutover-window="startsAt"]').fill('2027-03-28T05:00')
  await ana.locator('[data-cutover-window="endsAt"]').fill('2027-03-28T05:00')
  await ana.locator('[data-cutover-save]').click()
  await expect(ana.getByText(en('specs.cutover.plan.endFirst'))).toBeVisible()
  await ana.locator('[data-cutover-window="startsAt"]').fill('2027-03-28T01:00')
  await ana.locator('[data-cutover-contacts]').fill('Der Anruf bleibt offen.')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a plan')
  await ana.locator('[data-cutover-name]').focus()
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-cutover-no-steps]')).toBeVisible()
  await expect(ana).toHaveURL(/switch-over\?plan=/)

  // two steps: nobody does the second, and it stands at a time this night does not have
  await ana.locator('[data-cutover-add-step]').focus()
  await ana.keyboard.press('Enter')
  await ana.keyboard.type('Laden schließen')
  await ana.locator('[data-cutover-step-length]').fill('1:3')
  await ana.keyboard.press('Enter')
  await expect(ana.locator('[data-cutover-step-length]')).toHaveAttribute('aria-invalid', 'true')
  await ana.locator('[data-cutover-step-length]').fill('0:30')
  await ana.locator('[data-cutover-person]').first().selectOption('other')
  await ana.locator('[data-cutover-person-name]').fill('Lea Extern')
  await ana.locator('[data-cutover-step-text="undo"]').fill('Wieder öffnen.')
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await fits(ana, 'the form of a step')
  await ana.locator('[data-cutover-save]').click()
  await expect(step(ana, 1)).toContainText('Lea Extern')
  await ana.locator('[data-cutover-add-step]').click()
  // a new step follows the last one
  await expect(ana.locator('[data-cutover-step-waits="1"]')).toBeVisible()
  await ana.locator('[data-cutover-step-name]').fill('Adresse umstellen')
  await ana.locator('[data-cutover-step-kind]').selectOption('no_return')
  await ana.locator('[data-cutover-step-length]').fill('10')
  await ana.locator('[data-cutover-step-starts]').fill('2027-03-28T02:30')
  await ana.locator('[data-cutover-save]').click()
  await expect(step(ana, 2)).toBeVisible()
  // 02:30 is 03:30 that night
  await expect(ana.locator('[data-cutover-end]')).toHaveAttribute('data-cutover-end', '2027-03-28T01:40:00.000Z')
  await expect(ana.locator('[data-cutover-finding]')).toHaveCount(3)
  for (const kind of ['skipped', 'no_owner', 'no_decision']) await expect(ana.locator(`[data-cutover-finding="${kind}"]`)).toContainText('2. Adresse umstellen')
  await expectNoSeriousViolations(ana, { include: 'main' })
  await fits(ana, 'the plan')

  // another person's page follows without a reload, and has nothing to press
  await expect(vic.locator('[data-cutover-plan]')).toBeVisible()
  await expect(step(vic, 2)).toContainText('Adresse umstellen')
  await expect(vic.locator('[data-cutover-change-step], [data-cutover-start], [data-cutover-change], [data-cutover-add-step]')).toHaveCount(0)
  await expect(vic.locator('[data-cutover-print]')).toBeVisible()

  // a step that somebody else changed while its form was open: what each of them wrote is there
  const planId = new URL(ana.url()).searchParams.get('plan')!
  const plan = await client.call('specs.cutover.get', { params: { ...params, planId } })
  team.people[ANA]!.consoleGuard.allow(/status of 409/)
  await step(ana, 1).locator('[data-cutover-change-step]').click()
  await client.call('specs.cutover.updateStep', { params: { ...params, planId, stepId: plan.steps[0]!.id }, body: { version: plan.steps[0]!.version, minutes: 45 } })
  await expect(step(ana, 1)).toContainText('45 min')
  await ana.locator('[data-cutover-step-text="check"]').fill('Das Schild hängt.')
  await ana.locator('[data-cutover-save]').click()
  await expect(dialog(ana)).toHaveCount(0)
  await expect(step(ana, 1)).toContainText('Das Schild hängt.')
  await expect(step(ana, 1)).toContainText('45 min')

  // both changed the same field: the second is told, and decides
  const stepNow = (await client.call('specs.cutover.get', { params: { ...params, planId } })).steps[0]!
  await step(ana, 1).locator('[data-cutover-change-step]').click()
  await client.call('specs.cutover.updateStep', { params: { ...params, planId, stepId: stepNow.id }, body: { version: stepNow.version, name: 'Kasse schließen' } })
  await expect(step(ana, 1)).toContainText('Kasse schließen')
  await ana.locator('[data-cutover-step-name]').fill('Tür schließen')
  await ana.locator('[data-cutover-save]').click()
  await expect(ana.locator('[data-specs-problem="specs.cutover.errors.changed"]')).toBeVisible()
  await expect(step(ana, 1)).toContainText('Kasse schließen')
  await ana.locator('[data-cutover-save]').click()
  await expect(dialog(ana)).toHaveCount(0)
  await expect(step(ana, 1)).toContainText('Tür schließen')

  // the order cannot be a circle
  await step(ana, 1).locator('[data-cutover-change-step]').click()
  await ana.locator('[data-cutover-wait]').check()
  await ana.locator('[data-cutover-save]').click()
  await expect(ana.locator('[data-specs-problem="specs.cutover.errors.circle"]')).toBeVisible()
  await ana.keyboard.press('Escape')
  await expect(dialog(ana)).toHaveCount(0)

  // 40 steps of ten minutes from ten in the evening: 04:40 by the clock of a usual night, and 05:40 in this one
  const forty = Array.from({ length: 40 }, (_, n) => ({ kind: 'work' as const, name: `Schritt ${n + 1}`, minutes: 10, waits: n === 0 ? [] : [n - 1] }))
  const long = await make(forty, { startsAt: '2027-03-27T22:00', endsAt: '2027-03-28T05:00' })
  await openShown(ana, team, url(long), step(ana, 40))
  await expect(ana.locator('[data-cutover-end]')).toHaveAttribute('data-cutover-end', '2027-03-28T03:40:00.000Z')
  await expect(ana.locator('[data-cutover-end]')).toContainText('05:40 AM GMT+2')
  await expect(ana.locator('[data-cutover-finding="window"]')).toContainText('40 min')
  await expect(ana.locator('[data-cutover-chain]')).toHaveCount(40)
})

test('RPL-5: two people rehearse, one on a phone: the same state within two seconds, one entry for two presses, an exception, the decision, the point of no return', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }])
  const { client, params, ids, make, url } = await aNight(team)
  const [ana, cal] = [ANA, CAL].map((who) => team.people[who]!.page) as [Page, Page]
  const plan = await make([
    { kind: 'work', name: 'Laden schließen', minutes: 15, undo: 'Wieder öffnen.', owner: { userId: ids[ANA]! } },
    { kind: 'work', name: 'Daten kopieren', minutes: 60, undo: 'Kopie löschen.', waits: [0] },
    { kind: 'check', name: 'Zahlen vergleichen', minutes: 10, waits: [1] },
    { kind: 'decision', name: 'Weiter?', minutes: 5, owner: { userId: ids[CAL]! }, conditions: ['Alle Bestellungen sind da', 'Die Summen stimmen'], waits: [1, 2] },
    { kind: 'no_return', name: 'Adresse umstellen', minutes: 5, waits: [3] },
  ])
  await cal.setViewportSize({ width: 320, height: 700 })
  await openShown(ana, team, url(plan), step(ana, 5))
  await openShown(cal, team, url(plan), step(cal, 5))
  await startRun(ana, 'rehearsal')
  await cal.locator('[data-cutover-running] a').click()
  await expect(running(cal, 1, 'waiting')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'main' })
  await expectNoSeriousViolations(cal, { include: 'main' })

  // what one presses the other sees within two seconds
  await press(ana, 1, 'start')
  await expect(running(ana, 1, 'running')).toBeVisible()
  await expect(running(cal, 1, 'running')).toBeVisible({ timeout: 2_000 })
  await expect.poll(() => cal.evaluate(() => document.documentElement.scrollWidth), { message: 'the run fits 320 px' }).toBeLessThanOrEqual(320)
  for (const button of ['done', 'problem']) expect((await running(cal, 1).locator(`[data-cutover-press="${button}"]`).boundingBox())!.height).toBeGreaterThanOrEqual(44)

  // both press Done at once
  await Promise.all([press(ana, 1, 'done'), press(cal, 1, 'done')])
  await expect(running(ana, 1, 'done')).toBeVisible()
  await expect(running(cal, 1, 'done')).toBeVisible()
  await expect(ana.locator('[data-cutover-entry="done"]')).toHaveCount(1)

  // a problem, on the phone
  await press(cal, 2, 'start')
  await press(cal, 2, 'problem')
  await cal.locator('[data-cutover-ask-confirm]').click()
  await expect(cal.getByText(en('specs.cutover.ask.missing'))).toBeVisible()
  await expectNoSeriousViolations(cal, { include: 'dialog[open]' })
  await answer(cal, 'Die Leitung ist langsam.')
  await expect(running(ana, 2, 'problem')).toBeVisible({ timeout: 2_000 })
  await expect(ana.locator('[data-cutover-entry="problem"]')).toContainText('Die Leitung ist langsam.')

  // the next one starts before it is over only with a reason, and what waits for the decision not at all
  await expect(running(ana, 3).locator('[data-cutover-press]')).toHaveCount(1)
  await press(ana, 3, 'start_anyway')
  await answer(ana, 'Die ersten Zahlen sind schon da.')
  await expect(running(ana, 3, 'running')).toBeVisible()
  await expect(ana.locator('[data-cutover-entry="started"]').first()).toContainText('2. Daten kopieren')
  await expect(running(ana, 5).locator('[data-cutover-press]')).toHaveCount(0)
  await expect(running(ana, 5).locator('[data-cutover-closed="decision"]')).toBeVisible()

  // pressed by mistake: one state back
  await press(ana, 3, 'done')
  await expect(running(ana, 3, 'done')).toBeVisible()
  await press(ana, 3, 'reopen')
  await expect(running(ana, 3, 'running')).toBeVisible()
  // on a slow line she asks for the next step before the answer to the last press is here: her question stays open
  let arrive = () => {}
  const late = new Promise<void>((resolve) => (arrive = resolve))
  const presses = /\/runs\/[^/]+\/entries$/
  await ana.route(presses, async (route) => {
    await late
    await route.continue()
  }, { times: 1 })
  await press(ana, 3, 'done')
  await press(ana, 2, 'solved')
  await expect(dialog(ana)).toBeVisible()
  arrive()
  await expect(running(ana, 3, 'done')).toBeVisible()
  await expect(dialog(ana)).toBeVisible()
  await answer(ana)
  await expect(running(ana, 2, 'running')).toBeVisible()
  await press(ana, 2, 'done')

  // the decision: the conditions first, and only the person it names
  await expect(running(cal, 4).locator('[data-cutover-press="go"]')).toBeDisabled()
  await expect(running(ana, 4).locator('[data-cutover-press]')).toHaveCount(0)
  await running(ana, 4).locator('[data-cutover-tick="0"]').check()
  await running(cal, 4).locator('[data-cutover-tick="1"]').check()
  await expect(running(cal, 4).locator('[data-cutover-press="go"]')).toBeEnabled({ timeout: 2_000 })
  await press(cal, 4, 'go')
  await answer(cal, 'Beide Summen sind gleich.')

  // the point of no return
  await expect(ana.locator('[data-cutover-go-back]')).toBeEnabled()
  await press(ana, 5, 'start')
  await expect(dialog(ana)).toContainText(en('specs.cutover.ask.noReturnText'))
  await answer(ana)
  await expect(ana.locator('[data-cutover-go-back]')).toBeDisabled()
  await expect(ana.locator('[data-cutover-passed]')).toContainText('5. Adresse umstellen')
  await press(ana, 5, 'done')
  await ana.locator('[data-cutover-finish]').click()
  await answer(ana)
  await expect(cal.locator('[data-cutover-outcome="done"]')).toBeVisible({ timeout: 2_000 })
  await expect(cal.locator('[data-cutover-press], [data-cutover-stop], [data-cutover-note]')).toHaveCount(0)

  // the plan is as it was, and a rehearsal leaves no document
  const now = await client.call('specs.cutover.get', { params: { ...params, planId: plan.id } })
  expect({ ...now, runs: [] }).toEqual({ ...plan, runs: [] })
  await expect(ana.locator('[data-cutover-record]')).toHaveCount(0)
  await ana.locator('[data-cutover-run-view] nav a').click()
  await expect(ana.locator('[data-cutover-run="rehearsal"]')).toContainText(en('specs.cutover.outcome.done'))
  await expect(ana.locator('[data-cutover-delete]')).toBeVisible()
})

test('RPL-5: the answer about a proposal of the agent leaves the dialog open that was opened before it came', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const { make, url } = await aNight(team)
  const ana = team.people[ANA]!.page
  const plan = await make([{ kind: 'work', name: 'Laden schließen', minutes: 15 }])
  // the proposal is made up in the answers of the API: here the page counts, not the agent
  let isOpen = true
  let arrive = () => {}
  const late = new Promise<void>((resolve) => (arrive = resolve))
  const proposal = { id: plan.id, at: new Date().toISOString(), steps: [{ kind: 'work', name: 'Daten kopieren', minutes: 60, conditions: [], waitsFor: [], waitsForPlan: [] }] }
  await ana.route(new RegExp(`/cutover/${plan.id}(/proposal)?$`), async (route) => {
    if (route.request().method() === 'POST') {
      await late
      isOpen = false
      return route.fulfill({ json: await (await ana.request.get(route.request().url().replace(/\/proposal$/, ''))).json() })
    }
    const answer = await route.fetch()
    return route.fulfill({ response: answer, json: { ...(await answer.json()), ...(isOpen ? { proposal } : {}) } })
  })
  await openShown(ana, team, url(plan), ana.locator('[data-cutover-accept]'))
  await ana.locator('[data-cutover-accept]').click()
  await ana.locator('[data-cutover-add-step]').first().click()
  await expect(dialog(ana)).toBeVisible()
  arrive()
  await expect(ana.locator('[data-cutover-proposal]')).toHaveCount(0)
  await expect(dialog(ana)).toBeVisible()
})

test('RPL-5: the real run goes back, its record is a document nobody can change, the kill switch leaves it to read, and all of it prints on A4', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: CAL, orgRole: 'admin' }, { email: VIC, orgRole: 'viewer' }])
  const { ids, make, url } = await aNight(team)
  const [ana, cal, vic] = [ANA, CAL, VIC].map((who) => team.people[who]!.page) as [Page, Page, Page]
  const plan = await make([
    { kind: 'work', name: 'Laden schließen', minutes: 15, undo: 'Wieder öffnen.' },
    { kind: 'work', name: 'Daten kopieren', minutes: 60, undo: 'Kopie löschen.', waits: [0], owner: { userId: ids[VIC]! } },
    { kind: 'decision', name: 'Weiter?', minutes: 5, owner: { userId: ids[CAL]! }, conditions: ['Alles da'], waits: [1] },
    { kind: 'no_return', name: 'Adresse umstellen', minutes: 5, waits: [2] },
  ])
  await openShown(ana, team, url(plan), step(ana, 4))
  await ana.locator('[data-cutover-start="real"]').click()
  // months too early: said, not refused
  await expect(ana.locator('[data-cutover-start-early]')).toBeVisible()
  await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
  await ana.locator('[data-cutover-start-confirm]').click()
  await expect(ana.locator('[data-cutover-run-view="real"]')).toBeVisible()
  await press(ana, 1, 'start')
  await expect(running(ana, 1, 'running')).toBeVisible()
  await press(ana, 1, 'done')
  await expect(running(ana, 1, 'done')).toBeVisible()

  // who only reads the project presses the buttons of the step that names them, and no other
  await openShown(vic, team, new URL(ana.url()).pathname + new URL(ana.url()).search, running(vic, 2, 'waiting'))
  await expect(vic.locator('[data-cutover-watching]')).toHaveText(en('specs.cutover.run.onlyMine'))
  await press(vic, 2, 'start')
  await expect(running(ana, 2, 'running')).toBeVisible({ timeout: 2_000 })
  await expect(vic.locator('[data-cutover-press]')).toHaveCount(3)
  await expect(vic.locator('[data-cutover-go-back], [data-cutover-stop], [data-cutover-note]')).toHaveCount(0)

  // back: the last one first
  await ana.locator('[data-cutover-go-back]').click()
  await answer(ana, 'Die Leitung ist tot.')
  await expect(ana.locator('[data-cutover-group="cutover-now"] h4')).toHaveText([/Daten kopieren/, /Laden schließen/])
  await press(ana, 2, 'undone')
  await expect(ana.locator('[data-cutover-going-back="1"]')).toBeVisible()
  await press(ana, 1, 'undone')
  await ana.locator('[data-cutover-finish]').click()
  await answer(ana)
  await expect(ana.locator('[data-cutover-outcome="went_back"]')).toBeVisible()

  if (browserName === 'chromium') {
    await ana.emulateMedia({ media: 'print', colorScheme: 'dark' })
    await expect(ana.locator('[data-print-sheet]')).toBeVisible()
    await ana.emulateMedia({ media: null, colorScheme: null })
    await expect(ana.locator('[data-print-sheet]')).toBeHidden()
    const file = await pdfFile(new Uint8Array(await ana.pdf({ preferCSSPageSize: true, printBackground: true })))
    const text = file.pages.map((p) => p.text.replace(/\s+/g, ' ')).join(' ')
    // A4 in landscape: 297 x 210 mm in points
    for (const p of file.pages) expect([Math.round(p.width), Math.round(p.height)]).toEqual([842, 595])
    for (const words of ['Die Nacht', 'Laden schließen', 'Wieder öffnen.', 'Daten kopieren', 'Alles da', en('specs.cutover.state.waiting')]) expect(text).toContain(words)
    for (const words of ['Nexgile Code', en('specs.cutover.print'), en('specs.cutover.file.log')]) expect(text).not.toContain(words)
  }

  // the record: read by everybody, changed by nobody, not even with a suggestion
  await ana.locator('[data-cutover-record] a').click()
  await expect(ana.locator('[data-approved-banner]')).toContainText(en('specs.editor.recordBanner'))
  await expect(ana.locator('main')).toContainText('Die Leitung ist tot.')
  await expect(ana.locator('main [contenteditable="true"]')).toHaveCount(0)
  await expectNoSeriousViolations(ana, { include: 'main' })

  // a plan that was run for real stays; with the kill switch off it is there to read
  await openShown(cal, team, url(plan), cal.locator('[data-cutover-run="real"]'))
  await expect(cal.locator('[data-cutover-change]')).toBeVisible()
  await expect(cal.locator('[data-cutover-delete]')).toHaveCount(0)
  try {
    await setFlag('specs.cutover', '--deny-org', team.orgSlug)
    await openShown(cal, team, url(plan), cal.locator('[data-cutover-off]'))
    await expect(step(cal, 4)).toBeVisible()
    await expect(cal.locator('[data-cutover-change], [data-cutover-start], [data-cutover-add], [data-cutover-add-step], [data-cutover-change-step]')).toHaveCount(0)
    await expect(cal.locator('[data-cutover-print]')).toBeVisible()
  } finally {
    await setFlag('specs.cutover', '--remove-deny-org', team.orgSlug)
  }
})
