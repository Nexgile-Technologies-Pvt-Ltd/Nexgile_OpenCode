/**
 * A finding with its severity, its state and its history (EVA-7, docs/agents/improve.md) on the local stack. The Runtime is made up and speaks the real
 * messages; with the real program: `apps/agent-runtime/src/__tests__/studio-improving.integration.ts`.
 *
 * - The whole way: new, a change that is tried, taken over, repaired, watched, back again, with its history.
 * - A look that is turned on begins by itself, and so does the change for what it finds. Its money, and what stands in its way.
 * - What a person says: it does not matter, it is repaired elsewhere, I look after it. What a text cannot repair, and to whom it goes.
 * - Off by the switch; each role; two people at once; two tabs, a sign-in that ends, a service that is slow or away.
 * - Long and strange names, a long history, 1,000 findings, the keyboard, axe in both themes, 390 and 320 px.
 */
import type { Page } from '@playwright/test'
import type { StudioFindingSay } from '@nexgile/platform-client'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { AREA, card, connectFor, findingOf, findingPath, findingsPath, isListed, isOpen, LINE, listed, look, mistake, refunds, repairs, runsOf, state, watchBody, WHOLE_INVOICE } from './support/findings.ts'
import { type ImproveRuntime, improvePath, isShown, missingState, row, way } from './support/improve.ts'
import { loseAnswers, serverAway, slowAnswer } from './support/lost-answers.ts'
import { makeProject } from './support/projects.ts'
import { ADMIN, as, filesOf } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, pressTab, setGaps, type StudioOrg, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

const AGENT_FILE = 'agents/refunds.yaml'
const dialog = (page: Page) => page.getByRole('dialog')
const press = (page: Page, name: string) => page.locator(`[data-${name}]`)
const events = (page: Page) => card(page, 'history').locator('[data-finding-event] p')
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
// pictures that somebody looks at are twice as sharp
if (process.env.SHOTS) test.use({ deviceScaleFactor: 2 })
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true })
}
/** The Runtime gets an order that nobody pressed a button for: the job goes around once a minute. */
async function byItself<Do extends 'groups' | 'improve'>(runtime: ImproveRuntime, what: Do) {
  for (let count = 0; count < 45; count++) {
    const { orders } = await runtime.news()
    const order = orders.find((one) => one.do === what)
    if (order) return order as Extract<(typeof orders)[number], { do: Do }>
    expect(orders).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }
  throw new Error(`no order ${what} came by itself`)
}
const say = (page: Page, org: StudioOrg, project: { id: string }, finding: { id: string; version: number }, body: Omit<StudioFindingSay, 'version'>, version = finding.version) =>
  platformClient(page.request).call('studio.findings.state', { params: { orgId: org.id, projectId: project.id, findingId: finding.id }, body: { ...body, version } })

test('a finding from new to repaired and back: read it, let a change be tried, take it over, and it opens again when a later release does it too', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  const whole = mistake(WHOLE_INVOICE, [6, 4, 5, 7, 9])
  await look(page.request, org, project, runtime, [mistake('Is short with people who complain', [3], {}, { kind: 'tone' }), whole])

  await test.step('the way there: Studio, all findings with the worst first, this one', async () => {
    await page.goto(studioPaths.home(org.slug))
    await press(page, 'studio-findings-link').click()
    // the page over all agents (EVA-8), and from there the findings one by one
    await expect(page.getByRole('heading', { level: 1, name: 'Findings' })).toBeFocused()
    await press(page, 'to-list').click()
    await isListed(page)
    await expect(page.getByRole('heading', { level: 1, name: 'All findings' })).toBeFocused()
    await expect(page.locator('[data-finding]')).toHaveCount(2)
    const first = page.locator('[data-finding]').first()
    await expect(first).toContainText(WHOLE_INVOICE)
    await expect(first).toContainText('high')
    await expect(first).toContainText('New')
    await expect(first).toContainText(/Refunds · Refund desk · wrong value · 31 of 410 runs \(7\.6%\) · last on /)
    await inBothThemes(page)
    await shot(page, 'list')
    await first.getByRole('link').click()
    await isOpen(page)
    await expect(page.getByRole('heading', { level: 1, name: WHOLE_INVOICE })).toBeFocused()
  })

  await test.step('what it is, how bad, and since when. Whoever may change the project has seen it with that', async () => {
    await expect(page.locator('header [data-severity]')).toHaveText('high')
    await expect(state(page)).toHaveText('Seen')
    await expect(press(page, 'finding-facts')).toContainText(/^Refunds · kind “wrong value” · first on .+, last on .+ · 31 of 410 runs \(7\.6%\)/)
    await expect(events(page)).toHaveText([/^opened by the look of .+, 31 cases$/, 'severity high: money and more each day', 'seen by Olivia Owner'])
    await card(page, 'where').locator('summary').click()
    await expect(page.locator('[data-finding-release="1.8.0"]')).toContainText('31')
    await expect(page.locator('[data-finding-example="4711"]')).toContainText('a low score · release 1.8.0')
    await inBothThemes(page)
    await card(page, 'where').locator('summary').click()
  })

  await test.step('a change is tried, and says what it does', async () => {
    await expect(card(page, 'change')).toContainText('No change was tried yet')
    await press(page, 'propose-change').dblclick()
    await expect(press(page, 'finding-said')).toHaveText('The change is being tried. You can leave this page.')
    await expect(card(page, 'change')).toContainText('Is being tried')
    const order = await runtime.take('improve')
    expect(order.improve).toMatchObject({ package: 'helpdesk', group: whole.id, refused: [], others: [] })
    await runtime.tried(order.id, repairs())
    await expect(press(page, 'finding-said')).toHaveText('The change was tried.')
    await expect(press(page, 'waits')).toHaveText('waits for a person')
    await expect(state(page)).toHaveText('Being worked on')
    await expect(page.locator(`[data-changed-file="${AGENT_FILE}"]`)).toContainText('When the letter speaks of one piece of several, take the line of the invoice')
    await expect(row(page, 'cases')).toHaveText(/The 20 newest cases0 of 2018 of 20/)
    await expect(row(page, 'tests')).toHaveText(/212 of 212212 of 212/)
    await expect(press(page, 'others-tried')).toHaveText(/^2 other changes were tried and were not better\. To try it cost \$0\.62\.$/)
    await expect(events(page).last()).toHaveText('proposal made')
    await inBothThemes(page)
    await shot(page, 'finding')
  })

  await test.step('a person takes it over. It is a version and no release, and the finding is watched', async () => {
    expect((await filesOf(page.request, org, project)).version).toBe(1)
    await press(page, 'take').dblclick()
    await expect(state(page)).toHaveText('Repaired')
    await expect(events(page).last()).toHaveText('Olivia Owner took the change over as version 2')
    await expect(card(page, 'history')).toContainText('It is watched. When it comes back, this same finding opens again.')
    const { version, files } = await filesOf(page.request, org, project)
    expect(version).toBe(2)
    expect(files.find(({ path }) => path === AGENT_FILE)!.content.replaceAll(/\s+/g, ' ')).toContain((LINE as { text: string }).text)
    expect((await platformClient(page.request).call('studio.releases.list', { params: { orgId: org.id, projectId: project.id }, query: {} })).releases, 'no release of it').toEqual([])
  })

  const { finding } = await findingOf(page.request, org, project)
  await test.step('the release of before does it still: that is no surprise', async () => {
    const more = { ...whole, cases: 34, more: { ...whole.more!, last: new Date().toISOString(), days: whole.more!.days.map((one, at, all) => (at === all.length - 1 ? { ...one, cases: 12 } : one)), versions: [{ version: '1.8.0', cases: 34, last: new Date().toISOString() }] } }
    await look(page.request, org, project, runtime, [more])
    await page.reload()
    await isOpen(page)
    await expect(state(page)).toHaveText('Repaired')
    await expect(press(page, 'finding-facts')).toContainText('34 of 410 runs')
  })

  await test.step('a release that has the repair does it too: the same finding is open again, with all that was before', async () => {
    const last = new Date().toISOString()
    await look(page.request, org, project, runtime, [{ ...whole, cases: 36, more: { ...whole.more!, last, days: whole.more!.days.map((one, at, all) => (at === all.length - 1 ? { ...one, cases: 14 } : one)), versions: [{ version: '1.9.0', cases: 2, last }, { version: '1.8.0', cases: 34, last: whole.more!.last }] } }])
    await page.goto(findingsPath(org))
    await isListed(page)
    await expect(page.locator('[data-finding]')).toHaveCount(2)
    await expect(listed(page, finding.id)).toContainText('Back again')
    await listed(page, finding.id).getByRole('link').click()
    await isOpen(page)
    await expect(state(page)).toHaveText('Back again')
    await expect(events(page)).toHaveText([
      /^opened by the look/, /^severity high/, 'seen by Olivia Owner', 'proposal made', 'Olivia Owner took the change over as version 2', 'back again: release 1.9.0 has the repair and does it too, 36 cases in all',
    ])
    await expect(press(page, 'propose-change'), 'another one can be tried').toBeVisible()
    await inBothThemes(page)
    await shot(page, 'back')
  })
})

test('answers get lost: the switch and what is chosen say by themselves that they are saved, and nobody else has changed it then', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/net::ERR_FAILED/)
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  await connectFor(page.request, org)
  await page.goto(improvePath(org, project))
  await isShown(page)
  const one = page.locator('[data-improve-part="by-itself"] details', { has: page.locator('[data-watch-agent="refunds"]') }).first()
  await one.locator('summary').click()
  const mine = one.locator('[data-watch-agent="refunds"]')
  const says = async (words: string) => {
    await expect(mine.locator('[data-watch-said]')).toHaveText(words)
    await expect(mine.getByRole('alert')).toHaveCount(0)
  }
  const answers = await loseAnswers(page, /\/improve\/watches$/)
  await mine.getByRole('switch').click()
  await says('It is on. The first look begins within a minute.')
  await mine.locator('[data-watch-usd]').selectOption('50')
  await mine.locator('[data-watch-save]').click()
  await says('Saved.')
  expect(answers.lost()).toBeGreaterThanOrEqual(2)
  await answers.arrive()
  await mine.locator('[data-watch-often]').selectOption('hour -')
  await expect(mine.getByRole('alert'), 'the line of before is not said again').toHaveCount(0)
  // saved, and the page has not read yet what holds: the lists show what was sent, and nobody changes them on top of what was there before
  const later = await slowAnswer(page, /\/improve\/watches$/, { method: 'GET' })
  await mine.locator('[data-watch-save]').click()
  await later.reached
  await expect(mine.locator('[data-watch-often]')).toHaveValue('hour -')
  await expect(mine.locator('[data-watch-often]')).toBeDisabled()
  await later.arrive()
  await says('Saved.')
  await expect(mine.locator('[data-watch-often]')).toHaveValue('hour -')
  const { watches } = await platformClient(page.request).call('studio.watches.list', { params: { orgId: org.id, projectId: project.id } })
  expect(watches.filter(({ agent }) => agent === 'refunds')).toMatchObject([{ isOn: true, every: 'hour', monthUsd: '50', version: 3 }])
})

test('a look that is turned on begins by itself, and so does the change for what it finds', async ({ page, org }) => {
  test.setTimeout(6 * 60_000)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  await page.goto(improvePath(org, project))
  await isShown(page)
  const all = page.locator('[data-improve-part="by-itself"]')
  await expect(all).toHaveAttribute('data-watches', /[1-9]/)
  const one = all.locator('details', { has: page.locator('[data-watch-agent="refunds"]') }).first()
  await expect(one).toContainText('Off')
  await one.locator('summary').click()
  const mine = one.locator('[data-watch-agent="refunds"]')

  await test.step('what is chosen waits for "Save", and the switch says it at once', async () => {
    await mine.locator('[data-watch-usd]').selectOption('50')
    await expect(mine.locator('[data-watch-unsaved]')).toContainText('It is off. Nothing begins until you turn it on.')
    await mine.locator('[data-watch-often]').selectOption('hour -')
    await mine.locator('[data-watch-save]').click()
    await expect(mine.locator('[data-watch-said]')).toHaveText('Saved.')
    await expect(mine).toHaveAttribute('data-watch', 'off')
    expect((await runtime.news()).orders, 'nothing begins while it is off').toEqual([])
    await mine.getByRole('switch', { name: 'Look at the work of “Refunds” by itself' }).click()
    await expect(mine.locator('[data-watch-said]')).toHaveText('It is on. The first look begins within a minute.')
    await inBothThemes(page)
    await shot(page, 'by-itself')
  })

  const whole = mistake(WHOLE_INVOICE, [6, 4, 5, 7, 9])
  await test.step('the look', async () => {
    const order = await byItself(runtime, 'groups')
    expect(order.groups).toMatchObject({ package: 'helpdesk', agent: 'refunds', days: 30, usd: '12.50', known: [] })
    expect(order.from).toBe(AREA)
    await expect(mine.locator('[data-watch-when]')).toContainText('The Runtime looks now.', { timeout: 70_000 })
    await runtime.found(order.id, [whole], { runs: runsOf(82), costUsd: '0.31' })
  })
  const { finding } = await findingOf(page.request, org, project)
  await test.step('the change', async () => {
    const order = await byItself(runtime, 'improve')
    expect(order.improve).toMatchObject({ group: whole.id, ways: 3 })
    await runtime.tried(order.id, repairs())
    await page.goto(findingPath(org, project, finding.id))
    await isOpen(page)
    await expect(card(page, 'change')).toContainText('Proposal, tried by itself')
    await expect(press(page, 'waits')).toBeVisible()
    await expect(events(page)).toHaveText([/^opened by the look/, /^severity high/, 'proposal made'])
    await expect(card(page, 'watch').getByRole('switch')).toBeChecked()
    await expect(press(page, 'watch-used')).toHaveText('$0.93 used this month')
    expect((await filesOf(page.request, org, project)).version, 'nothing is taken over without a person').toBe(1)
    await shot(page, 'by-itself-finding')
  })
  await test.step('one in the words of a person that helps nobody waits for nobody', async () => {
    await press(page, 'change-first').click()
    await page.getByRole('dialog').getByRole('textbox').first().fill('Be quick.')
    await press(page, 'try-own').click()
    await expect(press(page, 'working')).toBeVisible()
    const { id } = await runtime.take('improve')
    const { before, ways, ...rest } = repairs()
    await runtime.tried(id, { ...rest, before, ways: [{ ...ways![0]!, runs: before }] })
    await expect(card(page, 'change')).toContainText('Tried, and it did not help')
    await expect(press(page, 'waits')).toHaveCount(0)
    await expect(page.locator('[data-not-all="same"]')).toHaveText('No more cases are good than before.')
  })
  await test.step('off again: nothing more begins', async () => {
    await card(page, 'watch').getByRole('switch').click()
    await expect(press(page, 'watch-said')).toHaveText('It is off. Nothing more begins by itself.')
    expect((await runtime.news()).orders).toEqual([])
  })
})

test('what a person says: it does not matter until there is much more of it, it is repaired elsewhere, and somebody looks after it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  const whole = mistake(WHOLE_INVOICE, [0, 0, 6])
  await look(page.request, org, project, runtime, [whole])
  const { finding } = await findingOf(page.request, org, project)
  await page.goto(findingPath(org, project, finding.id))
  await isOpen(page)

  await page.locator('[data-say="dismissed"]').click()
  await press(page, 'save-dismissed').click()
  await expect(dialog(page)).toContainText('Say why, so that others do not have to ask.')
  await expect(press(page, 'dismissed-why')).toBeFocused()
  await press(page, 'dismissed-why').fill('These are old invoices.\nThey end in March.')
  await inBothThemes(page)
  // what is typed is still there after somebody closed it
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-say="dismissed"]')).toBeFocused()
  await page.locator('[data-say="dismissed"]').click()
  await expect(press(page, 'dismissed-why')).toHaveValue('These are old invoices.\nThey end in March.')
  await press(page, 'save-dismissed').click()
  await expect(state(page)).toHaveText('Does not matter')
  await expect(press(page, 'finding-said')).toHaveText('It is left alone until there is much more of it.')
  await expect(card(page, 'history').locator('blockquote')).toHaveText('These are old invoices.\nThey end in March.')
  await page.goto(findingsPath(org))
  await isListed(page)
  await expect(page.locator('[data-findings]')).toHaveAttribute('data-findings', '0')
  await expect(page.locator('[data-findings-filter="state"] option').first()).toHaveText('Open (0)')
  await page.locator('[data-findings-filter="state"]').selectOption('dismissed')
  await expect(listed(page, finding.id)).toBeVisible()
  await expect(page).toHaveURL(/state=dismissed/)

  const grown = (cases: number) => ({ ...whole, cases, more: { ...whole.more!, last: new Date().toISOString(), days: [{ day: whole.more!.days[0]!.day, cases }], versions: [{ version: '1.8.0', cases, last: new Date().toISOString() }] } })
  await look(page.request, org, project, runtime, [grown(7)])
  await page.goto(findingPath(org, project, finding.id))
  await isOpen(page)
  await expect(state(page), 'a few more are none').toHaveText('Does not matter')
  await look(page.request, org, project, runtime, [grown(30)])
  await page.reload()
  await isOpen(page)
  await expect(state(page)).toHaveText('Back again')
  await expect(events(page).last()).toHaveText('back again: it is more or worse than it was then, 30 cases in all')

  await page.locator('[data-say="repaired"]').click()
  await expect(press(page, 'repaired-in').locator('option')).toHaveText(['Version 1'])
  await dialog(page).getByText('Somewhere else').click()
  await expect(press(page, 'repaired-in')).toHaveCount(0)
  await press(page, 'repaired-how').fill('The invoice system gives the lines now.')
  await inBothThemes(page)
  await press(page, 'save-repaired').click()
  await expect(state(page)).toHaveText('Repaired')
  await expect(events(page).last()).toHaveText('Olivia Owner says it is repaired outside of this project')
  await expect(card(page, 'history').locator('blockquote').last()).toHaveText('The invoice system gives the lines now.')
  await page.locator('[data-say="working"]').click()
  await expect(state(page)).toHaveText('Being worked on')
  await expect(events(page).last()).toHaveText('Olivia Owner looks after it')
  await page.locator('[data-say="repaired"]').click()
  await press(page, 'save-repaired').click()
  await expect(events(page).last()).toHaveText('Olivia Owner says version 1 has the repair')
})

test('what a text cannot repair says what is missing and to whom it goes, here and beside the others of the same agent', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  const gifts = mistake('No rule for gifts', [2, 3], { cause: 'document' }, { kind: 'sources', isMoney: false })
  await look(page.request, org, project, runtime, [mistake(WHOLE_INVOICE, [6, 4]), gifts])
  const { finding } = await findingOf(page.request, org, project, gifts.name)
  await page.goto(findingPath(org, project, finding.id))
  await isOpen(page)
  await press(page, 'propose-change').click()
  await expect(page.locator('[data-change-state="waiting"]')).toBeVisible()
  await runtime.tried((await runtime.take('improve')).id, { ...missingState('What happens with a gift that somebody gives back.'), ways: [way({ edits: null, missing: { kind: 'document', what: 'What happens with a gift that somebody gives back.', at: 'read:refund-rules' }, why: 'No document says a word about gifts.', runs: [] })] })
  await expect(card(page, 'needs')).toContainText('A text cannot repair this one')
  await expect(card(page, 'needs').locator('[data-needs]')).toContainText(/“No rule for gifts”: .*document.* in “Refund rules”\. Goes to whoever has the role finance-head\./)
  await expect(events(page).last()).toHaveText('something is missing that a text cannot repair')
  await expect(press(page, 'take')).toHaveCount(0)
  await inBothThemes(page)
  await shot(page, 'needs')
  const other = await findingOf(page.request, org, project)
  await page.goto(findingPath(org, project, other.finding.id))
  await isOpen(page)
  await expect(card(page, 'needs')).toContainText('A text cannot repair this one of the same agent')
  await card(page, 'needs').getByRole('link', { name: 'Open it: the finding “No rule for gifts”' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'No rule for gifts' })).toBeFocused()
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1, name: WHOLE_INVOICE })).toBeVisible()
})

test('what each role may: a viewer reads everything and changes nothing, and another organisation finds nothing', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  await look(page.request, org, project, runtime, [mistake(WHOLE_INVOICE, [6, 4])])
  const { finding } = await findingOf(page.request, org, project)
  await signInAs(page, 'viewer@acme.test', findingPath(org, project, finding.id), { fresh: true })
  await isOpen(page)
  await expect(state(page), 'whoever may change nothing has not taken note of it for the others').toHaveText('New')
  await expect(events(page)).toHaveCount(2)
  await expect(press(page, 'cause')).toHaveText('Most likely the instructions of an agent have to say more.')
  await expect(press(page, 'watch-words')).toHaveText('Nobody has turned it on. Whoever may change the project can do it.')
  for (const nothing of ['propose-change', 'take', 'say', 'watch-often', 'watch-save']) await expect(press(page, nothing), nothing).toHaveCount(0)
  await expect(page.getByRole('switch')).toHaveCount(0)
  await inBothThemes(page)

  const of = { orgId: org.id, projectId: project.id }
  for (const [email, status] of [['viewer@acme.test', 403], ['owner@globex.test', 404]] as const) {
    const { request } = await signedInRequestContext(email)
    const client = platformClient(request)
    for (const [what, call] of Object.entries({
      state: () => client.call('studio.findings.state', { params: { ...of, findingId: finding.id }, body: { state: 'seen', version: finding.version } }),
      watch: () => client.call('studio.watches.set', { params: of, body: watchBody(runtime) }),
      start: () => client.call('studio.improve.start', { params: of, body: { findingId: finding.id, version: 1, ways: 3, usd: '2.50' } }),
    })) {
      const refused = await call().then(() => null, (error: { status: number; message: string }) => error)
      expect([email, what, refused?.status]).toEqual([email, what, status])
      expect(refused!.message).not.toContain('invoice')
    }
    for (const path of ['studio/findings', `studio/findings?projectId=${project.id}`, `studio/projects/${project.id}/improve/findings/${finding.id}`, `studio/projects/${project.id}/improve/watches`]) {
      const answer = await request.get(`/api/v1/orgs/${org.id}/${path}`)
      expect([email, path, answer.status()]).toEqual([email, path, status === 404 ? 404 : 200])
      if (status === 404) expect(await answer.text()).not.toMatch(/invoice|Refund/)
    }
    await request.dispose()
  }
})

test('with the switch off, nothing of it is there: not in Studio, not on the page of tests, not at its address', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  await look(page.request, org, project, runtime, [mistake(WHOLE_INVOICE, [6, 4])])
  const { finding } = await findingOf(page.request, org, project)
  await setGaps(page.request, org, 'qua', false)
  await page.goto(studioPaths.home(org.slug))
  await expect(page.locator('[data-studio-home][data-ready]')).toBeVisible()
  await expect(press(page, 'studio-findings-link')).toHaveCount(0)
  for (const path of [findingsPath(org), findingPath(org, project, finding.id)]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.locator('[data-findings], [data-finding-page]')).toHaveCount(0)
    await expect(page.getByText(WHOLE_INVOICE)).toHaveCount(0)
  }
  for (const path of ['findings', `projects/${project.id}/improve/findings/${finding.id}`, `projects/${project.id}/improve/watches`]) expect((await page.request.get(`/api/v1/orgs/${org.id}/studio/${path}`)).status(), path).toBe(403)
})

test('two people at once, two tabs, an address that is not there, and a sign-in that ends while a reason is written', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (401|404|409)/)
  await addMember(org, ADMIN, 'admin')
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  await look(page.request, org, project, runtime, [mistake(WHOLE_INVOICE, [6, 4])])
  const { finding } = await findingOf(page.request, org, project)
  const path = findingPath(org, project, finding.id)
  await page.goto(path)
  await isOpen(page)
  await expect(state(page)).toHaveText('Seen')

  await test.step('Adam says that it is repaired while the dialog is open here', async () => {
    await page.locator('[data-say="dismissed"]').click()
    await press(page, 'dismissed-why').fill('My own reason.')
    const seen = (await findingOf(page.request, org, project)).finding
    await as(ADMIN, (request) => platformClient(request).call('studio.findings.state', { params: { orgId: org.id, projectId: project.id, findingId: finding.id }, body: { state: 'repaired', repairedIn: 1, version: seen.version } }))
    await press(page, 'save-dismissed').click()
    await expect(dialog(page).locator('[data-findings-refused]')).toBeVisible()
    await expect(press(page, 'dismissed-why')).toHaveValue('My own reason.')
    await page.keyboard.press('Escape')
    await expect(state(page)).toHaveText('Repaired')
    await expect(events(page).last()).toHaveText('Adam Admin says version 1 has the repair')
  })

  await test.step('two tabs let one be tried: it is one order', async () => {
    const tab = await page.context().newPage()
    await tab.goto(path)
    await isOpen(tab)
    await press(page, 'propose-change').click()
    await expect(press(page, 'working')).toBeVisible()
    await press(tab, 'propose-change').click({ timeout: 1_500 }).catch(() => {})
    await expect(press(tab, 'working')).toBeVisible()
    expect((await runtime.news()).orders, 'one change, whoever was second').toHaveLength(1)
    await tab.close()
  })

  for (const gone of [findingPath(org, project, '00000000-0000-4000-8000-000000000000'), findingPath(org, { id: '00000000-0000-4000-8000-000000000000' }, finding.id)]) {
    await page.goto(gone)
    await expect(press(page, 'finding-gone')).toBeVisible()
    await expect(press(page, 'to-findings')).toBeVisible()
  }

  const theirs = await (await browser.newContext()).newPage()
  await signInAs(theirs, org.owner.email, path, { fresh: true })
  await isOpen(theirs)
  await theirs.locator('[data-say="dismissed"]').click()
  await press(theirs, 'dismissed-why').fill('They end in March.')
  await signInEnds(theirs, press(theirs, 'save-dismissed'))
  await signInAs(theirs, org.owner.email, path, { fresh: true })
  await isOpen(theirs)
  await theirs.locator('[data-say="dismissed"]').click()
  await expect(press(theirs, 'dismissed-why')).toHaveValue('They end in March.')
  await theirs.context().close()
})

const STRANGE = `<b>Grüße</b> 🏭 מרחבא ${'Donaudampfschifffahrtsgesellschaft'.repeat(4)}`.slice(0, 160)
test('strange names, a long history, and phones of 390 and 320 px: as they were typed, nothing is cut, and nothing scrolls sideways', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, `Project ${STRANGE}`.slice(0, 80), refunds(STRANGE))
  const runtime = await connectFor(page.request, org, 'Plant <b>one</b> 🏭')
  const release = `1.8.0-${'x'.repeat(80)}`
  const odd = mistake(STRANGE, Array.from({ length: 28 }, (_, at) => 1 + (at % 5)), {}, { versions: [{ version: release, cases: 80, last: new Date().toISOString() }], examples: [{ run: '9'.repeat(18), at: new Date().toISOString(), from: 'handed_over', version: release }] })
  await look(page.request, org, project, runtime, [odd, mistake('Something else', [1, 1])])
  let { finding } = await findingOf(page.request, org, project, STRANGE)
  for (let count = 0; count < 9; count++) {
    await say(page, org, project, finding, { state: 'dismissed', why: `${count}: <i>${'w'.repeat(120)}</i>` })
    finding = (await findingOf(page.request, org, project, STRANGE)).finding
    await say(page, org, project, finding, { state: 'working' })
    finding = (await findingOf(page.request, org, project, STRANGE)).finding
  }
  const change = await platformClient(page.request).call('studio.improve.start', { params: { orgId: org.id, projectId: project.id }, body: { findingId: finding.id, version: 1, ways: 3, usd: '2.50' } })
  await runtime.take('improve')
  const tried = repairs()
  await runtime.tried(change.id, { ...tried, ways: [way({ ...tried.ways![0]!, why: 'y'.repeat(500), edits: [{ do: 'say', agent: 'refunds', text: `${'w'.repeat(300)} ${STRANGE} <script>alert(1)</script>` }] })] })
  const path = findingPath(org, project, finding.id)
  await page.goto(path)
  await isOpen(page)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(STRANGE)
  await expect(events(page)).toHaveCount(21)
  await expect(events(page).nth(1)).toBeHidden()
  await press(page, 'more-events').click()
  await expect(events(page).nth(1)).toBeVisible()
  await expect(card(page, 'history').locator('blockquote').first()).toContainText('<i>www')
  for (const width of [1440, 1280, 1024, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(path)
    await isOpen(page)
    await card(page, 'where').locator('summary').click()
    await expect(page.locator(`[data-finding-release="${release}"]`)).toBeVisible()
    await press(page, 'more-events').click()
    await expectNoSidewaysScroll(page, `the finding at ${width} px`)
    if (width === 390) await shot(page, 'phone')
    if (width < 500) await inBothThemes(page)
    await page.locator('[data-say="repaired"]').click()
    await expectNoSidewaysScroll(page, `a dialog at ${width} px`)
    await page.keyboard.press('Escape')
    await page.goto(findingsPath(org))
    await isListed(page)
    await expect(listed(page, finding.id)).toContainText(STRANGE)
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
    if (width < 500) await inBothThemes(page)
  }
  await page.goto(improvePath(org, project))
  await isShown(page)
  await page.locator('[data-improve-part="groups"]').scrollIntoViewIfNeeded()
  await expectNoSidewaysScroll(page, 'the page of what goes wrong at 320 px')
})

test('@speed 1,000 findings: on the page within a second, searched, filtered, and more of them', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'A large project', refunds())
  const runtime = await connectFor(page.request, org)
  for (let round = 0; round < 5; round++) await look(page.request, org, project, runtime, Array.from({ length: 200 }, (_, at) => mistake(`Mistake ${round * 200 + at} of many`, [1 + (at % 9), at % 4], {}, { kind: at % 2 === 0 ? 'value' : 'tone', isMoney: at % 3 === 0 })))
  await page.addInitScript(() => Object.assign(window, { requestIdleCallback: undefined }))
  const { value: times } = await alone(async () => {
    const all: number[] = []
    for (let count = 0; count < 20; count++) {
      await page.goto(`/o/${org.slug}/studio/findings`)
      await press(page, 'to-list').click({ trial: true })
      const before = Date.now()
      await press(page, 'to-list').click()
      await page.locator('[data-finding]').first().waitFor()
      all.push(Date.now() - before)
    }
    return all
  })
  const p95 = times.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${p95} ms` })
  console.log(`p95 of the list with 1,000 findings: ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await isListed(page)
  await expect(press(page, 'findings')).toHaveAttribute('data-findings', '1000')
  await expect(page.locator('[data-finding]')).toHaveCount(50)
  await press(page, 'findings-more').click()
  await expect(page.locator('[data-finding]')).toHaveCount(100)
  // whoever looks at one of them and goes back finds as many, and stands where they stood
  const one = page.locator('[data-finding]').nth(80).getByRole('link').first()
  const name = await one.innerText()
  await one.click()
  await expect(page.locator('[data-finding]')).toHaveCount(0)
  await page.goBack()
  await isListed(page)
  await expect(page.locator('[data-finding]')).toHaveCount(100)
  await expect(one).toHaveText(name)
  await expect(one).toBeInViewport()
  await expect(one).toBeFocused()
  await press(page, 'findings-search').fill('mistake 77')
  await expect(press(page, 'findings')).toHaveAttribute('data-findings', '11')
  await page.locator('[data-findings-filter="kind"]').selectOption('tone')
  await expect(press(page, 'findings')).toHaveAttribute('data-findings', '6')
  await page.reload()
  await isListed(page)
  await expect(press(page, 'findings-search')).toHaveValue('mistake 77')
  await expect(page.locator('[data-finding]')).toHaveCount(6)
  await press(page, 'findings-search').fill('nothing is called so')
  await expect(press(page, 'findings')).toHaveAttribute('data-findings', '0')
  await expect(page.getByRole('status').filter({ hasText: '0 findings' })).toBeVisible()
})

test('nothing there yet, and a service that is slow or away: a waiting state, one sentence with a way to try again, and what was typed stays', async ({ page, org, consoleGuard }) => {
  // 409: what was pressed while the service was away is from before the page said "seen", and goes out once more as it is now
  consoleGuard.allow(/status of (409|502)/)
  await page.goto(findingsPath(org))
  await isListed(page)
  await expect(press(page, 'findings-never')).toContainText('No look has found a mistake that comes again and again.')
  await expect(press(page, 'findings-search')).toHaveCount(0)
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  await look(page.request, org, project, runtime, [mistake(WHOLE_INVOICE, [1])])
  const { finding } = await findingOf(page.request, org, project)
  const gate = Promise.withResolvers<void>()
  const read = /\/findings\/[^/?]+$/
  await page.route(read, async (route) => { await gate.promise; await route.fallback() })
  await page.goto(findingPath(org, project, finding.id))
  await expect(page.getByText('Reading the finding…')).toBeVisible()
  gate.resolve()
  await isOpen(page)
  await page.unroute(read)
  await expect(press(page, 'finding-facts')).toContainText('1 of 82 runs')

  const away = await serverAway(page, /\/(findings|watches)/)
  await page.locator('[data-say="dismissed"]').click()
  await press(page, 'dismissed-why').fill('Only once.')
  await press(page, 'save-dismissed').click()
  await expect(dialog(page).getByText('The service is busy or restarting. Try again shortly.')).toBeVisible()
  await expect(press(page, 'dismissed-why')).toHaveValue('Only once.')
  await page.keyboard.press('Escape')
  await card(page, 'watch').getByRole('switch').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await expect(card(page, 'watch').getByRole('switch')).not.toBeChecked()
  await away.back()
  await card(page, 'watch').getByRole('switch').click()
  await expect(card(page, 'watch').getByRole('switch')).toBeChecked()
  await page.locator('[data-say="dismissed"]').click()
  await press(page, 'save-dismissed').click()
  await expect(state(page)).toHaveText('Does not matter')
  await expect(page.locator('.web-request-error')).toHaveCount(0)
})

test('with the keyboard alone: from the list to the finding, a change, a no, and what is with it', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refund desk', refunds())
  const runtime = await connectFor(page.request, org)
  await look(page.request, org, project, runtime, [mistake(WHOLE_INVOICE, [6, 4])])
  const { finding } = await findingOf(page.request, org, project)
  await page.goto(findingsPath(org))
  await isListed(page)
  const reach = async (what: string) => {
    for (let count = 0; count < 80; count++) {
      if (await page.evaluate((selector) => document.activeElement?.matches(selector) ?? false, what)) return
      await pressTab(page)
    }
    throw new Error(`Tab never reaches ${what}`)
  }
  await reach(`[data-finding="${finding.id}"] a`)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: WHOLE_INVOICE })).toBeFocused()
  await isOpen(page)
  await reach('[data-propose-change]')
  await page.keyboard.press('Enter')
  await expect(press(page, 'working')).toBeVisible()
  await runtime.tried((await runtime.take('improve')).id, repairs())
  await expect(press(page, 'take')).toBeVisible()
  // and not on the new line of the history, in the next column
  await expect(page.locator('#proposed-change')).toBeFocused()
  await reach('[data-say-no]')
  await page.keyboard.press('Enter')
  await reach('[data-why-not]')
  await page.keyboard.type('It asks too much.')
  await reach('[data-save-no]')
  await page.keyboard.press('Enter')
  await expect(events(page).last()).toHaveText('Olivia Owner said no to the change')
  await expect(page.locator('[data-decision="refused"]')).toContainText('It asks too much.')
  await expect(press(page, 'propose-change'), 'another one can be tried').toBeVisible()
  await reach('[data-say="dismissed"]')
  await page.keyboard.press('Enter')
  await reach('[data-dismissed-why]')
  await page.keyboard.type('Nobody minds.')
  await reach('[data-save-dismissed]')
  await page.keyboard.press('Enter')
  await expect(state(page)).toHaveText('Does not matter')
  // the button that was pressed is gone, and whoever cannot see it does not begin at the top again
  await expect(page.getByRole('heading', { name: 'What is with it' })).toBeFocused()
  await reach('[data-watch-often]')
  // the letters choose: how the arrow keys open a list is another one on each system
  await page.keyboard.type('Every week')
  await reach('[data-watch-save]')
  await page.keyboard.press('Enter')
  await expect(press(page, 'watch-said')).toHaveText('Saved.')
})
