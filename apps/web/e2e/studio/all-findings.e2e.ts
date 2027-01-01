/**
 * One page for the findings of all agents, and who hears of them (EVA-8, docs/agents/improve.md#all-agents) on the local stack. The Runtime is made up and speaks the
 * real messages.
 *
 * - The normal way of a head: the worst agents, the worst finding given to a person until a day, and what became of it.
 * - Filters, the look for many agents with one limit, who is told and how, chats, the report and its file, the page of auditors.
 * - 60 agents with 400 findings and 1,000 findings: on the page within a second.
 * - Each role, another organisation, the switch; two people at once; names of any kind; phones, the keyboard, axe in both themes.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { savedAt } from '../support/downloads.ts'
import { platformClient } from '../support/platform.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { allPath, box, cell, daysOf, filesOf, filterBy, found, inDatabase, isThere, line, lines, type Placed, type Team, tells, working } from './support/all-findings.ts'
import { AREA, card, DAY_MS, findingOf, isListed, isOpen, mistake, repairs, state, watchBody } from './support/findings.ts'
import { loseAnswers, serverAway, slowAnswer } from './support/lost-answers.ts'
import type { TextFile } from './support/projects.ts'
import { ADMIN, as } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, othersAreDeleted, setGaps, type StudioOrg, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  page.setDefaultTimeout(20_000)
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

if (process.env.SHOTS) test.use({ deviceScaleFactor: 2 })
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, fullPage: true })
}
const press = (page: Page, name: string) => page.locator(`[data-${name}]`)
const dialog = (page: Page) => page.getByRole('dialog')
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** A day where the person is, as the page counts it: yesterday in UTC can still be today in America. */
const dayFrom = (after: number) => new Intl.DateTimeFormat('sv-SE').format(Date.now() + after * DAY_MS)

const REFUNDS: Team = { name: 'refunds', title: 'Finance', agents: [{ id: 'refunds', title: 'Refunds' }] }
const HELP: Team = { name: 'helpdesk', title: 'IT', agents: [{ id: 'help-desk', title: 'Help desk' }] }
const TURNOVER: Team = { name: 'turnover', title: 'Numbers', agents: [{ id: 'turnover', title: 'Turnover' }] }
const NAMES = 'Names people of other tickets'
/** As in the picture: three agents, one of them with a critical mistake, one that gets worse, and one that nobody looks at. */
async function threeAgents(page: Page, org: StudioOrg) {
  const { runtime, placed } = await working(page.request, org, [REFUNDS, HELP, TURNOVER])
  const [refunds, help, turnover] = placed as [Placed, Placed, Placed]
  const month = (runs: number, mark: (at: number) => number) => Array.from({ length: 30 }, (_, at) => ({ runs, mark: mark(at), usd: '0.40' }))
  await tells(runtime, [
    ...daysOf(refunds, 'refunds', month(14, (at) => (at < 15 ? 4.6 : 4.6 - (at - 14) * 0.08))), ...daysOf(help, 'help-desk', month(97, (at) => 4.1 + at * 0.004)), ...daysOf(turnover, 'turnover', month(3, () => 4.4)),
  ])
  await found(page.request, org, help, runtime, [
    mistake(NAMES, [1, 2, 3], { agent: 'help-desk' }, { kind: 'other', worst: 'critical', isMoney: false }),
    ...['Asks for the room twice', 'Forgets the ticket number', 'Answers in the wrong language'].map((name) => mistake(name, [2, 3], { agent: 'help-desk' }, { kind: 'tone', worst: 'medium', isMoney: false })),
  ])
  await found(page.request, org, refunds, runtime, [mistake('Takes the amount of the whole invoice', [3, 4, 5], {}, { kind: 'value', worst: 'high' }), ...['Is short with people', 'Writes the date as in English'].map((name) => mistake(name, [1], {}, { kind: 'tone', worst: 'low', isMoney: false }))])
  return { runtime, refunds, help, turnover }
}

test('the head: the worst agents first, the worst finding goes to a person until a day, and a week later it says what became of it', async ({ page, org, addMember }) => {
  test.slow()
  const editor = await addMember(org, 'editor@acme.test', 'editor')
  await page.setViewportSize({ width: 1440, height: 1000 })
  const { help } = await threeAgents(page, org)

  await test.step('the way there, and what each line says', async () => {
    await page.goto(studioPaths.home(org.slug))
    await press(page, 'studio-findings-link').click()
    await isThere(page)
    await expect(page.getByRole('heading', { level: 1, name: 'Findings' })).toBeFocused()
    await expect(lines(page).locator('[data-open-agent]')).toHaveText(['Help desk', 'Refunds', 'Turnover'])
    const [first, second, third] = ['Help desk', 'Refunds', 'Turnover'].map((name) => line(page, name)) as [ReturnType<typeof line>, ReturnType<typeof line>, ReturnType<typeof line>]
    await expect(cell(first, 'open')).toContainText(/critical1.*medium3/)
    await expect(first.locator('[data-agent-of]')).toHaveText('IT · without an owner')
    await expect(cell(first, 'runs')).toContainText('2,910')
    await expect(cell(first, 'trend').getByRole('img')).toHaveAccessibleName('The marks of judges stay at 4.2 of 5 in 30 days.')
    await expect(cell(second, 'trend').getByRole('img')).toHaveAccessibleName(/^The marks of judges fall, from 4\.6 to 3\.\d of 5 in 30 days\.$/)
    await expect(cell(first, 'last')).toContainText(/ago|now/)
    await expect(cell(third, 'open')).toContainText('none')
    await expect(cell(third, 'last')).toContainText('the look is off')
    await expect(cell(third, 'next')).toContainText('Not by itself')
    for (const [only, count] of [['open', '7'], ['critical', '1'], ['proposals', '0'], ['back', '0'], ['mine', '7']] as const) await expect(page.locator(`[data-only="${only}"]`)).toHaveAttribute('data-count', count)
    await expect(page.locator('[data-only="late"]'), 'nothing is late').toHaveCount(0)
    await inBothThemes(page)
  })

  const worst = box(page, 'worst')
  await test.step('the worst one is given away from here', async () => {
    await expect(worst.getByRole('heading', { name: NAMES })).toBeVisible()
    await expect(worst.locator('[data-worst-at]')).toHaveText('1 of 7')
    await worst.locator('[data-give-to]').selectOption({ label: 'Eddie Editor' })
    await worst.locator('[data-give-until]').fill(dayFrom(14))
    await worst.locator('[data-give-note]').fill('asked the owner of the base to split it')
    await inBothThemes(page)
    await worst.locator('[data-give-save]').dblclick()
    await expect(worst.locator('[data-give-saved]')).toHaveText('Saved. Whoever does it now is told.')
    await expect(worst.locator('[data-give]')).toHaveAttribute('data-give', editor)
    await expect(worst.locator('[data-give-note]')).toHaveValue('')
    await expect(worst.locator('[data-give-to]'), 'the button is gone, and whoever cannot see it does not begin at the top again').toBeFocused()
    await shot(page, 'findings')
  })

  await test.step('the next ones, one after the other', async () => {
    await worst.locator('[data-worst-go="next"]').click()
    await expect(worst.getByRole('heading')).toHaveText('Takes the amount of the whole invoice')
    await expect(worst.locator('[data-worst-at]')).toHaveText('2 of 7')
    await worst.locator('[data-worst-go="before"]').click()
    await expect(worst.getByRole('heading')).toHaveText(NAMES)
    await expect(worst.locator('[data-worst-go="next"]'), 'the other one cannot be pressed any more').toBeFocused()
  })

  await test.step('its page and its history have it, and so does whoever got it', async () => {
    await press(page, 'open-worst').click()
    await isOpen(page)
    const history = card(page, 'history')
    // and after it, that she opened it
    await expect(history.locator('[data-finding-event] p').filter({ hasText: /^Olivia Owner gave it to Eddie Editor, until / })).toHaveCount(1)
    await expect(history.locator('blockquote')).toHaveText('asked the owner of the base to split it')
    const { finding } = await findingOf(page.request, org, help.project, NAMES)
    await as('editor@acme.test', async (request) => {
      const { items } = await platformClient(request).call('me.notifications.list', { query: {} })
      const notice = items.find((one) => one.type === 'studio.finding.given')!
      expect(notice.payload).toMatchObject({ findingId: finding.id, severity: 'critical' })
      expect(JSON.stringify(notice), 'no sentence of a finding, no note').not.toMatch(/other tickets|split it/)
      const mine = await platformClient(request).call('studio.findings.agents', { params: { orgId: org.id }, query: { only: 'mine' } })
      expect(mine.agents.map(({ agent }) => agent)).toEqual(['help-desk'])
      await platformClient(request).call('studio.findings.state', { params: { orgId: org.id, projectId: help.project.id, findingId: finding.id }, body: { state: 'repaired', why: 'The base was split.', version: finding.version } })
    })
  })

  await test.step('later: it is repaired, and the numbers of the months say so', async () => {
    await press(page, 'to-findings').click()
    await isListed(page)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Findings of “Help desk”')
    await expect(page.locator('[data-finding]')).toHaveCount(3)
    await press(page, 'to-agents').click()
    await isThere(page)
    await expect(line(page, 'Refunds')).toHaveCount(1)
    await expect(lines(page).first().locator('[data-open-agent]'), 'the worst is another one now').toHaveText('Refunds')
    await expect(page.locator('[data-only="critical"]')).toHaveAttribute('data-count', '0')
    const months = box(page, 'months')
    await expect(months.getByRole('heading')).toHaveText('Last 6 months')
    await expect(months.locator('[data-sum="found"]')).toContainText('7')
    await expect(months.locator('[data-sum="repaired"]')).toContainText('1')
    await expect(months.locator('[data-report-says]')).toContainText(/^Cost of the looks: \$0\.\d\d\.$/)
  })
})

test('filters, words and chips leave what was asked for, the address keeps it, and the worst card goes with them', async ({ page, org }) => {
  const { refunds } = await threeAgents(page, org)
  await page.goto(allPath(org))
  await isThere(page)
  await page.locator('[data-only="critical"]').click()
  await expect(page).toHaveURL(/only=critical/)
  await isThere(page)
  await expect(lines(page).locator('[data-open-agent]')).toHaveText(['Help desk'])
  await expect(page.locator('[data-agents-found]')).toHaveText(/1 of 3/)
  await page.locator('[data-only="critical"]').click()
  await expect(page).not.toHaveURL(/only=/)
  await filterBy(page, 'project', refunds.project.id)
  await isThere(page)
  await expect(lines(page).locator('[data-open-agent]')).toHaveText(['Refunds'])
  await expect(box(page, 'worst').getByRole('heading')).toHaveText('Takes the amount of the whole invoice')
  await filterBy(page, 'severity', 'critical')
  await expect(press(page, 'found-none')).toBeVisible()
  await expect(box(page, 'worst')).toContainText('Nothing waits.')
  await press(page, 'findings-clear').click()
  await isThere(page)
  await expect(lines(page)).toHaveCount(3)
  await press(page, 'agents-find').fill('TURN')
  await expect(lines(page).locator('[data-open-agent]')).toHaveText(['Turnover'])
  await expect(page).toHaveURL(/find=TURN/)
  await expect(box(page, 'worst'), 'the worst one of what is shown').toContainText('Nothing waits.')
  await page.reload()
  await isThere(page)
  await expect(press(page, 'agents-find')).toHaveValue('TURN')
  await expect(lines(page)).toHaveCount(1)
  await press(page, 'agents-find').fill('')
  await expect(lines(page)).toHaveCount(3)

  await filterBy(page, 'kind', 'tone')
  await isThere(page)
  await press(page, 'to-list').click()
  await isListed(page)
  await expect(page.locator('[data-finding]')).toHaveCount(5)
  await page.goBack()
  await isThere(page)
  await expect(lines(page).locator('[data-open-agent]')).toHaveText(['Help desk', 'Refunds'])
  // an address of before still shows the findings themselves
  await page.goto(allPath(org, { state: 'new', severity: 'critical' }))
  await isListed(page)
  await expect(page.locator('[data-finding]')).toHaveCount(1)
})

test('what waits for a yes or no, what came back, and when its work is looked at next stand in the line of the agent and lead to it', async ({ page, org }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const { runtime, refunds, help } = await threeAgents(page, org)
  const client = platformClient(page.request)
  const orgId = org.id
  const those = async (team: Placed, name: string) => (await findingOf(page.request, org, team.project, name)).finding
  // a change for the refunds was tried, and waits
  const whole = await those(refunds, 'Takes the amount of the whole invoice')
  const change = await client.call('studio.improve.start', { params: { orgId, projectId: refunds.project.id }, body: { findingId: whole.id, version: 1, ways: 3, usd: '2.50' } })
  await runtime.take('improve')
  await runtime.tried(change.id, repairs())
  // the work of two of them is looked at by itself, and one of them only after low marks
  await client.call('studio.watches.set', { params: { orgId, projectId: refunds.project.id }, body: watchBody(runtime) })
  await client.call('studio.watches.set', { params: { orgId, projectId: help.project.id }, body: watchBody(runtime, { agent: 'help-desk', every: null }) })
  // one was repaired somewhere else, and is there again
  const back = await those(help, 'Forgets the ticket number')
  await client.call('studio.findings.state', { params: { orgId, projectId: help.project.id, findingId: back.id }, body: { state: 'repaired', why: 'The base was split.', version: back.version } })
  await page.goto(allPath(org))
  await isThere(page)
  await expect(page.locator('[data-only="proposals"]')).toHaveAttribute('data-count', '1')
  await expect(cell(line(page, 'Refunds'), 'proposals')).toContainText('1 waits')
  await expect(cell(line(page, 'Help desk'), 'proposals')).not.toContainText('waits')
  await expect(cell(line(page, 'Refunds'), 'next')).toHaveText(/now|tomorrow|today|:/)
  await expect(cell(line(page, 'Turnover'), 'next')).toContainText('Not by itself')
  await expect(cell(line(page, 'Help desk'), 'open')).toContainText('2')
  await shot(page, 'waits')
  await cell(line(page, 'Refunds'), 'proposals').getByRole('link').click()
  await isListed(page)
  await expect(page.locator('[data-finding]')).toHaveCount(1)
  await page.locator('[data-finding]').getByRole('link').click()
  await isOpen(page)
  await expect(press(page, 'take')).toBeVisible()
})

test('the look for many agents with one press and one limit of money: once however often it is pressed, more go to it later, and one leaves it on its own page', async ({ page, org }) => {
  test.slow()
  const teams = Array.from({ length: 4 }, (_, at): Team => ({ name: `team-${at}`, title: `Team ${at}`, agents: [{ id: 'one', title: `Agent ${at} of the morning` }, { id: 'two', title: `Agent ${at} of the evening` }] }))
  const { runtime, placed } = await working(page.request, org, teams)
  await page.goto(allPath(org))
  await isThere(page)
  await press(page, 'look-at-many').click()
  const those = dialog(page).locator('[data-many-agent]')
  await expect(those).toHaveCount(8)
  await expect(press(page, 'many-chosen')).toHaveAttribute('data-many-chosen', '8')
  await inBothThemes(page)
  await press(page, 'many-none').click()
  await expect(press(page, 'many-send')).toBeDisabled()
  await dialog(page).getByRole('searchbox').fill('evening')
  await expect(those).toHaveCount(4)
  await press(page, 'many-all').click()
  await press(page, 'many-usd').fill('0')
  await press(page, 'many-send').click()
  await expect(dialog(page)).toContainText('Enter an amount above 0 and up to')
  await expect(press(page, 'many-usd')).toHaveAttribute('aria-invalid', 'true')
  await press(page, 'many-usd').fill('80,50')
  await press(page, 'many-often').selectOption({ label: 'Every week' })
  await shot(page, 'many')
  await press(page, 'many-send').dblclick()
  await expect(dialog(page)).toHaveCount(0)
  await expect(press(page, 'many-done')).toHaveText('The work of 4 agents is looked at now, for at most $80.50 a month for all of them.')
  const client = platformClient(page.request)
  const all = async () => (await client.call('studio.findings.agents', { params: { orgId: org.id }, query: {} }))
  expect((await all()).limits).toMatchObject([{ agents: 4, monthUsd: '80.5' }])

  await press(page, 'look-at-many').click()
  await expect(press(page, 'many-chosen'), 'those that nobody looks at').toHaveAttribute('data-many-chosen', '4')
  await press(page, 'many-limit').selectOption({ index: 1 })
  await expect(press(page, 'many-usd')).toHaveValue('80.5')
  await expect(press(page, 'many-often').locator('option:checked'), 'what was set for them').toHaveText('Every week')
  await expect(press(page, 'many-chosen')).toHaveAttribute('data-many-chosen', '4')
  await dialog(page).getByRole('checkbox', { name: /Agent 0 of the morning/ }).check()
  await press(page, 'many-usd').fill('100')
  await press(page, 'many-send').click()
  await expect(press(page, 'many-done')).toContainText('The work of 5 agents')
  expect((await all()).limits).toMatchObject([{ agents: 5, monthUsd: '100' }])
  // the Runtime hears of it: at most a quarter of what is left for one look
  const orders = await expect.poll(async () => (await runtime.news()).orders.filter((one) => one.do === 'groups').length, { timeout: 100_000, intervals: [2_000] }).toBeGreaterThan(0).then(async () => (await runtime.news()).orders)
  expect(orders.every((one) => one.do !== 'groups' || Number(one.groups.usd) <= 25)).toBe(true)

  await line(page, 'Agent 1 of the evening').getByRole('link', { name: 'Agent 1 of the evening' }).click()
  await isListed(page)
  const watch = card(page, 'watch')
  await expect(watch.locator('[data-watch-shared]')).toContainText('Several agents share this limit.')
  await expect(watch.locator('[data-watch-usd] option:checked')).toHaveText('$100 a month for 5 agents together')
  await watch.locator('[data-watch-often]').selectOption({ label: 'Every hour' })
  await watch.locator('[data-watch-save]').click()
  await expect(watch.locator('[data-watch-said]')).toHaveText('Saved.')
  expect((await all()).limits, 'who changes something else stays in it').toMatchObject([{ agents: 5 }])
  await watch.locator('[data-watch-usd]').selectOption('20')
  await expect(watch.locator('[data-watch-shared]')).toHaveText('It leaves the limit that it shares, and gets this money for itself alone.')
  await watch.locator('[data-watch-save]').click()
  await expect(watch.locator('[data-watch-shared]')).toHaveCount(0)
  expect((await all()).limits).toMatchObject([{ agents: 4, monthUsd: '100' }])
  expect(placed).toHaveLength(4)
})

test('an area that does not let its work be used is named with the reason, and the others are set all the same', async ({ page, org }) => {
  await working(page.request, org, [REFUNDS])
  const { runtime } = await working(page.request, org, [{ ...HELP, name: 'closed-one' }], 'Closed machine')
  runtime.areas = [{ ...runtime.areas[0]!, id: 'closed' }, { id: 'try-out', isTest: true, open: 0, active: [], models: [{ role: 'main', model: 'careful-1' }] }]
  await runtime.news()
  await page.goto(allPath(org))
  await isThere(page)
  await expect(line(page, 'Help desk').locator('[data-not-opened]')).toHaveText('The area does not let its work be used')
  await press(page, 'look-at-many').click()
  await expect(dialog(page).getByRole('checkbox', { name: /Help desk/ })).toBeDisabled()
  await expect(dialog(page)).toContainText('An administrator of the area allows it in the Console under Changes, with “Where a change of an agent is tried with what went wrong here”')
  await expect(press(page, 'many-chosen')).toHaveAttribute('data-many-chosen', '1')
  await press(page, 'many-send').click()
  await expect(press(page, 'many-done')).toContainText('The work of 1 agent is looked at now')
  await expect(cell(line(page, 'Refunds'), 'next')).not.toContainText('Not by itself')
})

test('answers get lost: who is told says by itself that it is saved, for one person and for everybody, and the next change is taken', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/net::ERR_FAILED/)
  await page.goto(allPath(org, {}, '/messages'))
  const answers = await loseAnswers(page, /\/findings\/told(\/fixed)?$/)
  const save = async (part: 'mine' | 'fixed', way: string) => {
    const card = page.locator(`[data-messages="${part}"]`)
    await card.locator(`[data-way="${way}"]`).click()
    await expect(card.getByRole('alert'), 'the line of before is not said again').toHaveCount(0)
    await card.locator(`[data-save="${part}"]`).click()
    await expect(card.locator('[data-saved]')).toHaveText('Saved.')
    await expect(card.getByRole('alert')).toHaveCount(0)
  }
  await save('mine', 'back:email')
  await save('fixed', 'given:inApp')
  expect(answers.lost()).toBeGreaterThanOrEqual(2)
  await answers.arrive()
  await save('mine', 'digest:inApp')
  await save('fixed', 'given:email')
  const { mine, fixed } = await platformClient(page.request).call('studio.findings.told', { params: { orgId: org.id } })
  expect([mine.back.email, mine.digest.inApp, mine.version, fixed.given]).toEqual([false, true, 2, { inApp: true, email: true }])
})

test('who is told, and how: what a person chooses, what is set for everybody, and a chat with its address, a test and its key', async ({ page, org, addMember, consoleGuard }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await page.goto(allPath(org, {}, '/messages'))
  const mine = page.locator('[data-messages="mine"]')
  const fixed = page.locator('[data-messages="fixed"]')
  const way = (of: typeof mine, news: string, name: string) => of.locator(`[data-way="${news}:${name}"]`)
  await expect(way(mine, 'critical', 'email')).toBeChecked()
  await expect(way(mine, 'digest', 'inApp')).not.toBeChecked()
  await expect(press(page, 'unsaved')).toHaveCount(0)
  await way(mine, 'back', 'email').uncheck()
  await mine.locator('[data-told-every]').selectOption('week')
  await mine.locator('[data-hour]').selectOption('7')
  await mine.locator('[data-of-all="true"]').check()
  await inBothThemes(page)
  await mine.locator('[data-save="mine"]').click()
  await expect(mine.locator('[data-saved]')).toHaveText('Saved.')
  const client = platformClient(page.request)
  expect((await client.call('studio.findings.told', { params: { orgId: org.id } })).mine).toMatchObject({ back: { inApp: true, email: false }, digest: { every: 'week', atHour: 7 }, ofAll: true })

  await way(fixed, 'critical', 'email').check()
  await fixed.locator('[data-save="fixed"]').click()
  await expect(fixed.locator('[data-saved]')).toHaveText('Saved.')
  await expect(way(mine, 'critical', 'email')).toBeDisabled()
  await expect(mine.locator('[data-news="critical"]')).toContainText('for everybody')
  othersAreDeleted(consoleGuard, org)
  await page.goto('/account/notifications')
  const row = page.locator('[data-preferences-type="studio.finding.critical"]')
  await page.locator('[data-preferences-scope]').click()
  await page.getByRole('menuitemradio', { name: org.name }).click()
  await expect(row.locator('[data-preferences-fixed]')).toContainText(`Turned on for everybody: ${org.name}.`)
  await expect(row.locator('[data-preference-switch="studio.finding.critical:email"]')).toBeDisabled()
  await expect(row.locator('[data-preference-switch="studio.finding.critical:in_app"]')).toBeEnabled()
  await expectNoSeriousViolations(page)

  await page.goto(allPath(org, {}, '/messages'))
  const chats = page.locator('[data-messages="chats"]')
  await expect(chats.locator('[data-no-chats]')).toBeVisible()
  await press(page, 'chat-add').click()
  await press(page, 'chat-save').click()
  await expect(dialog(page)).toContainText('Say what you call it.')
  await expect(dialog(page)).toContainText('This is no address that begins with https://.')
  await dialog(page).locator('[data-segment="webhook"]').click()
  await press(page, 'chat-name').fill('Our <b>desk</b> 🏭')
  await press(page, 'chat-address').fill('http://chat.example.test/x')
  await press(page, 'chat-save').click()
  await expect(dialog(page)).toContainText('This is no address that begins with https://.')
  await press(page, 'chat-address').fill('https://chat.example.test/very-secret-part')
  await inBothThemes(page)
  await press(page, 'chat-save').dblclick()
  await expect(dialog(page)).toContainText('It is shown this once.')
  await inBothThemes(page)
  await dialog(page).getByRole('button', { name: 'Close' }).last().click()
  const chat = chats.locator('[data-chat]')
  await expect(chat).toHaveCount(1)
  await expect(chat.getByRole('heading')).toHaveText('Own address “Our <b>desk</b> 🏭”')
  await expect(chat).toContainText('chat.example.test')
  await expect(page.locator('body')).not.toContainText('very-secret-part')
  await chat.locator('[data-chat-act="try"]').click()
  await expect(chat.locator('[data-chat-tried]')).toHaveText('Nobody answered at this address.')
  await shot(page, 'messages')
  await chat.locator('[data-chat-act="change"]').click()
  await press(page, 'chat-name').fill('Desk')
  await press(page, 'chat-is-on').uncheck()
  await press(page, 'chat-save').click()
  await expect(chat).toHaveAttribute('data-chat-on', 'false')
  await expect(chat).toContainText('It is off and hears nothing.')
  await chat.locator('[data-chat-act="delete"]').click()
  await press(page, 'chat-delete-yes').click()
  await expect(chat).toHaveCount(0)
  await expect(chats.locator('[data-no-chats]')).toBeVisible()

  consoleGuard.allow(/status of 403/)
  await signInAs(page, 'viewer@acme.test', allPath(org, {}, '/messages'), { fresh: true })
  await expect(page.locator('[data-messages="mine"]')).toBeVisible()
  await expect(page.locator('[data-messages="fixed"], [data-chat-add]')).toHaveCount(0)
  await expect(way(page.locator('[data-messages="mine"]'), 'critical', 'email'), 'also for a viewer').toBeDisabled()
})

test('the report and its file say the same as the page, and a repair of weeks ago has saved runs', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 502/)
  const { runtime, placed } = await working(page.request, org, [REFUNDS, HELP])
  const [refunds, help] = placed as [Placed, Placed]
  const client = platformClient(page.request)
  await tells(runtime, daysOf(refunds, 'refunds', Array.from({ length: 20 }, () => ({ runs: 10, mark: 4, usd: '0.50' }))))
  await found(page.request, org, refunds, runtime, [mistake('Takes the amount of the whole invoice', [2, 2, 2, 2]), mistake('Is short with people', [1], {}, { kind: 'tone' })])
  await found(page.request, org, help, runtime, [mistake(NAMES, [1, 1], { agent: 'help-desk' }, { kind: 'other', worst: 'critical' })])
  const { finding } = await findingOf(page.request, org, refunds.project, 'Takes the amount of the whole invoice')
  await client.call('studio.findings.state', { params: { orgId: org.id, projectId: refunds.project.id, findingId: finding.id }, body: { state: 'repaired', repairedIn: 1, version: finding.version } })
  // as if all of it had been 40 days ago, and the agent had gone on without this mistake
  await inDatabase(`
    await sql\`update studio_findings set opened_at = opened_at - interval '40 days', first_at = first_at - interval '40 days', last_at = last_at - interval '40 days' where org_id = \${v.org} and id = \${v.id}\`
    await sql\`update studio_finding_events set at = at - (case when what = 'opened' then interval '40 days' else interval '38 days' end) where org_id = \${v.org} and finding_id = \${v.id}\`
    await sql\`update studio_finding_days set day = day - 40 where org_id = \${v.org} and finding_id = \${v.id}\`
    await sql\`insert into studio_finding_runs (org_id, project_id, runtime_id, area, agent, day, runs) select org_id, project_id, runtime_id, area, agent, day - 40, runs from studio_finding_runs where org_id = \${v.org} and project_id = \${v.project} on conflict do nothing\`
  `, { org: org.id, id: finding.id, project: refunds.project.id })

  await page.goto(allPath(org, {}, '/report'))
  await expect(page.locator('[data-findings-report][data-ready]')).toBeVisible()
  const sum = (name: string) => page.locator(`[data-sum="${name}"]`)
  await expect(sum('found')).toContainText('3')
  await expect(sum('found')).toContainText('1 of them critical')
  await expect(sum('repaired')).toContainText('1')
  await expect(sum('days')).toContainText(/2 days/)
  await expect(sum('avoided').locator('[data-sum-value]')).toHaveText(/^about [1-9]\d*$/)
  await expect(page.locator('[data-report-bars]')).toHaveAttribute('data-report-bars', '6')
  await inBothThemes(page)
  await shot(page, 'report')
  expect(await lostOnPaper(page)).toEqual([])
  const about = Number((await sum('avoided').locator('[data-sum-value]').innerText()).replace('about ', ''))

  const saving = page.waitForEvent('download')
  await press(page, 'report-file').click()
  const file = await saving
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
  const rows = (await readFile(await savedAt(file), 'utf8')).trim().split(/\r?\n/)
  expect(rows).toHaveLength(1 + 6 + 1)
  expect(rows[0]).toContain('Month')
  expect(rows.at(-1)).toMatch(new RegExp(`^"?All months"?,3,1,1,0,2,.*,${about}`))
  expect(rows.join('\n'), 'only numbers').not.toMatch(/invoice|tickets/)

  await page.locator('[data-report-months]').selectOption('3')
  await expect(page).toHaveURL(/months=3/)
  await expect(page.locator('[data-report-bars="3"]')).toBeVisible()
  await filterBy(page, 'project', help.project.id)
  await expect(sum('found')).toContainText('1')
  await expect(sum('repaired').locator('[data-sum-value]')).toHaveText('0')
  await page.goBack()

  // What can be chosen from could not be read: the report is there, and says what is missing
  const noChoices = await serverAway(page, /\/findings\/agents/)
  await page.goto(allPath(org, {}, '/report'))
  await expect(sum('found')).toContainText('3')
  await expect(page.locator('[data-field-missing]')).toContainText('Project')
  await expect(page.locator('[data-registry-filter="project"]')).toHaveCount(0)
  await noChoices.back()
  await page.locator('[data-field-missing]').getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('[data-registry-filter="project"]')).toBeVisible()
  await expect(page.locator('[data-field-missing]')).toHaveCount(0)

  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(allPath(org, { months: '24' }, '/report'))
  await expect(page.locator('[data-report-bars="24"]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the report of 24 months at 320 px')
  await expectNoSeriousViolations(page)
})

test('what each role sees: a viewer changes nothing, an auditor reads every finding without its sentence, another organisation finds nothing', async ({ page, org, addMember, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 40[34]/)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await addMember(org, ADMIN, 'admin')
  const { help, refunds } = await threeAgents(page, org)
  const { finding } = await findingOf(page.request, org, help.project, NAMES)

  await test.step('Olivia: the page of auditors, and its file', async () => {
    await page.goto(allPath(org))
    await isThere(page)
    await press(page, 'audit').click()
    await expect(page.locator('[data-findings-audit][data-ready]')).toHaveAttribute('data-findings-audit', '7')
    await expect(page.locator('body')).not.toContainText(/other tickets|whole invoice/)
    await expect(page.locator(`[data-audited="${finding.id}"]`)).toContainText('help-desk')
    await inBothThemes(page)
    await shot(page, 'auditors')
    // whoever checks the work of agents often wants it on paper
    expect(await lostOnPaper(page)).toEqual([])
    const saving = page.waitForEvent('download')
    await press(page, 'audit-file').click()
    const text = await readFile(await savedAt(await saving), 'utf8')
    expect(text.trim().split(/\r?\n/)).toHaveLength(8)
    expect(text).not.toMatch(/other tickets|whole invoice/)
    await filterBy(page, 'severity', 'critical')
    await expect(page.locator('[data-findings-audit][data-ready]')).toHaveAttribute('data-findings-audit', '1')
  })

  await test.step('Victor reads and changes nothing', async () => {
    await signInAs(page, 'viewer@acme.test', allPath(org), { fresh: true })
    await isThere(page)
    await expect(lines(page)).toHaveCount(3)
    await expect(press(page, 'look-at-many')).toHaveCount(0)
    await expect(press(page, 'audit')).toHaveCount(0)
    await expect(box(page, 'worst').locator('[data-given]')).toHaveText('Nobody does it yet.')
    await expect(box(page, 'worst').locator('select, input, textarea')).toHaveCount(0)
    await inBothThemes(page)
    await page.goto(allPath(org, {}, '/audit'))
    await expect(press(page, 'audit-not')).toBeVisible()
    await page.goto(allPath(org, { project: refunds.project.id, agent: 'refunds' }, '/all'))
    await isListed(page)
    await expect(card(page, 'watch')).toBeVisible()
    await expect(page.getByRole('switch')).toHaveCount(0)
  })

  const of = { orgId: org.id }
  for (const [email, status] of [['viewer@acme.test', 403], ['owner@globex.test', 404]] as const) {
    const { request } = await signedInRequestContext(email)
    const theirs = platformClient(request)
    for (const [what, call] of Object.entries({
      give: () => theirs.call('studio.findings.give', { params: { ...of, projectId: help.project.id, findingId: finding.id }, body: { to: null, timeZone: 'UTC', version: finding.version } }),
      many: () => theirs.call('studio.findings.lookAtMany', { params: { ...of, limitId: crypto.randomUUID() }, body: { agents: [{ projectId: help.project.id, agent: 'help-desk', runtimeId: crypto.randomUUID(), area: AREA }], isOn: true, every: 'day', afterLow: null, proposeFrom: null, monthUsd: '5', timeZone: 'UTC', version: 0 } }),
      fix: () => theirs.call('studio.findings.fixTold', { params: of, body: { critical: { inApp: false, email: false }, back: { inApp: false, email: false }, given: { inApp: false, email: false }, digest: { inApp: false, email: false } } as never }),
      audit: () => theirs.call('studio.findings.audit', { params: of, query: {} }),
    })) {
      const refused = await call().then(() => null, (error: { status: number; message: string }) => error)
      expect([email, what, refused?.status]).toEqual([email, what, status])
      expect(refused!.message).not.toMatch(/ticket|Help desk/)
    }
    for (const path of ['findings/agents', 'findings', 'findings/told', 'findings/report?months=6']) {
      const answer = await request.get(`/api/v1/orgs/${org.id}/studio/${path}`)
      expect([email, path, answer.status()]).toEqual([email, path, status === 404 ? 404 : 200])
      if (status === 404) expect(await answer.text()).not.toMatch(/ticket|Help desk/)
    }
    await request.dispose()
  }
})

test('a project that somebody may not see is not there: not in the lines, not in a number, not in a filter', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const { help } = await threeAgents(page, org)
  await setGaps(page.request, org, 'org', true)
  await platformClient(page.request).call('studio.access.open', { params: { orgId: org.id, projectId: help.project.id }, body: { access: 'people', was: 'everyone' } })
  await signInAs(page, 'viewer@acme.test', allPath(org), { fresh: true })
  await isThere(page)
  await expect(lines(page).locator('[data-open-agent]')).toHaveText(['Refunds', 'Turnover'])
  await expect(page.locator('[data-only="critical"]')).toHaveAttribute('data-count', '0')
  await expect(page.locator('[data-only="open"]')).toHaveAttribute('data-count', '3')
  await expect(box(page, 'months').locator('[data-sum="found"]')).toContainText('3')
  await expect(page.locator('body')).not.toContainText(/Help desk|other tickets/)
  await setGaps(page.request, org, 'org', false)
})

test('with the switch off nothing of it is there, and what was found is still there when it is on again', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  await threeAgents(page, org)
  await setGaps(page.request, org, 'qua', false)
  for (const part of ['', '/all', '/report', '/messages', '/audit'] as const) {
    await page.goto(allPath(org, {}, part))
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.locator('[data-findings-of-all], [data-findings], [data-findings-report], [data-findings-messages], [data-findings-audit]')).toHaveCount(0)
  }
  for (const path of ['findings/agents', 'findings/told', 'findings/report', 'findings/audit']) expect((await page.request.get(`/api/v1/orgs/${org.id}/studio/${path}`)).status(), path).toBe(403)
  othersAreDeleted(consoleGuard, org)
  await page.goto('/account/notifications')
  await expect(page.locator('[data-preferences-category]').first()).toBeVisible()
  await page.locator('[data-preferences-scope]').click()
  await page.getByRole('menuitemradio', { name: org.name }).click()
  await expect(page.locator('[data-preferences-type="studio.finding.critical"]')).toHaveCount(0)
  await setGaps(page.request, org, 'qua', true)
  await page.goto(allPath(org))
  await isThere(page)
  await expect(page.locator('[data-only="open"]')).toHaveAttribute('data-count', '7')
})

test('two people give the same finding away at the same moment: the second one is told, and nothing they typed is lost', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (401|409)/)
  await addMember(org, ADMIN, 'admin')
  const { help } = await threeAgents(page, org)
  const of = { orgId: org.id, projectId: help.project.id }
  await page.goto(allPath(org))
  await isThere(page)
  const worst = box(page, 'worst')
  await worst.locator('[data-give-note]').fill('Please look today.')
  const { finding } = await findingOf(page.request, org, help.project, NAMES)
  await as(ADMIN, (request) => platformClient(request).call('studio.findings.give', { params: { ...of, findingId: finding.id }, body: { until: dayFrom(3), timeZone: 'UTC', version: finding.version } }))
  await worst.locator('[data-give-save]').click()
  await expect(worst.locator('[data-findings-refused]')).toContainText('Somebody else has changed it in the meantime.')
  await expect(worst.locator('[data-give-note]')).toHaveValue('Please look today.')
  await expect(worst.locator('[data-give-until]'), 'as it is now').toHaveValue(dayFrom(3))
  const [to, chosen] = [worst.locator('[data-give-to]'), worst.locator('[data-give-to] option:checked')]
  await to.selectOption({ index: 1 })
  const name = await chosen.innerText()
  // saved, and the page has not read yet what holds: the list shows who was chosen, and not who had it before
  const later = await slowAnswer(page, /\/studio\/findings$/, { method: 'GET' })
  await worst.locator('[data-give-save]').click()
  await later.reached
  await expect(chosen).toHaveText(name)
  await expect(to).toBeDisabled()
  await later.arrive()
  await expect(worst.locator('[data-give-saved]')).toBeVisible()
  await expect(chosen).toHaveText(name)

  await test.step('what is typed stays when the page is read again, and when the sign-in ends', async () => {
    await worst.locator('[data-give-note]').fill('One more word.')
    await page.reload()
    await isThere(page)
    await expect(worst.locator('[data-give-note]')).toHaveValue('One more word.')
    await signInEnds(page, worst.locator('[data-give-save]'))
    await signInAs(page, org.owner.email, allPath(org), { fresh: true })
    await isThere(page)
    await expect(worst.locator('[data-give-note]')).toHaveValue('One more word.')
  })
})

test('a day that is over, and nobody: it is late, the chip and the filter find it, and the day can be taken away', async ({ page, org }) => {
  const { help } = await threeAgents(page, org)
  const { finding } = await findingOf(page.request, org, help.project, NAMES)
  await platformClient(page.request).call('studio.findings.give', { params: { orgId: org.id, projectId: help.project.id, findingId: finding.id }, body: { until: dayFrom(1), timeZone: 'UTC', version: finding.version } })
  await inDatabase(`await sql\`update studio_findings set until = current_date - 3 where org_id = \${v.org} and id = \${v.id}\``, { org: org.id, id: finding.id })
  await page.goto(allPath(org))
  await isThere(page)
  await expect(page.locator('[data-only="late"]')).toHaveAttribute('data-count', '1')
  await expect(cell(line(page, 'Help desk'), 'open')).toContainText('1 is late')
  await expect(box(page, 'worst').locator('[data-late]')).toHaveText('It should be done by now.')
  await page.locator('[data-only="late"]').click()
  await isThere(page)
  await expect(lines(page).locator('[data-open-agent]')).toHaveText(['Help desk'])
  const worst = box(page, 'worst')
  await worst.locator('[data-give-until]').fill(dayFrom(-1))
  await worst.locator('[data-give-save]').click()
  await expect(worst).toContainText('This day is over. Take today, or a later one.')
  await worst.locator('[data-give-until]').fill('')
  await worst.locator('[data-give-save]').click()
  await expect(page.locator('[data-only="late"]')).toHaveAttribute('data-count', '0')
  await expect(box(page, 'worst')).toContainText('Nothing waits.')
})

const STRANGE = `<b>Grüße</b> 🏭 מרחבא ${'Donaudampfschifffahrtsgesellschaft'.repeat(5)}`.slice(0, 160)
test('strange and long names at every width: as they were typed, nothing is cut, and nothing scrolls sideways', async ({ page, org }) => {
  test.slow()
  const odd: Team = { name: 'odd', title: `Project ${STRANGE}`.slice(0, 80), agents: [{ id: 'odd', title: STRANGE }] }
  const { runtime, placed } = await working(page.request, org, [odd, REFUNDS], 'Plant <b>one</b> 🏭')
  await tells(runtime, daysOf(odd, 'odd', Array.from({ length: 30 }, (_, at) => ({ runs: 1_000_000, mark: 1 + (at % 5) }))))
  await found(page.request, org, placed[0]!, runtime, [mistake(STRANGE, [1, 2], { agent: 'odd' }, { worst: 'critical' })])
  for (const width of [1440, 1280, 1024, 720, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    for (const [part, ready] of [['', '[data-findings-of-all][data-ready]'], ['/report', '[data-findings-report][data-ready]'], ['/messages', '[data-findings-messages][data-ready]'], ['/audit', '[data-findings-audit][data-ready]']] as const) {
      await page.goto(allPath(org, {}, part))
      await expect(page.locator(ready)).toBeVisible()
      await expectNoSidewaysScroll(page, `${part || 'all agents'} at ${width} px`)
      if (width < 500) await inBothThemes(page)
      if (part === '') {
        await expect(line(page, STRANGE).locator('[data-open-agent]')).toHaveText(STRANGE)
        await expect(box(page, 'worst').getByRole('heading')).toHaveText(STRANGE)
        if (width === 390) await shot(page, 'phone')
      }
      if (part === '' && [1024, 320].includes(width)) {
        await press(page, 'look-at-many').click()
        await expect(press(page, 'many-send')).toBeVisible()
        await expectNoSidewaysScroll(page, `the dialog at ${width} px`)
        await page.keyboard.press('Escape')
        await expect(press(page, 'look-at-many')).toBeFocused()
      }
    }
  }
})

/** 60 agents of 30 projects in five Runtimes. The findings come as looks tell them, and the projects are written at once: 30 of them one by one would only take longer. */
async function manyAgents(page: Page, org: StudioOrg, findings: number): Promise<void> {
  const teams = Array.from({ length: 30 }, (_, at): Team => ({ name: `team-${at}`, title: `Team ${at}`, agents: [{ id: 'one', title: `Morning ${at}` }, { id: 'two', title: `Evening ${at}` }] }))
  const machines = await Promise.all(Array.from({ length: 5 }, (_, at) => working(page.request, org, teams.slice(at * 6, at * 6 + 6), `Machine ${at}`)))
  const each = Math.ceil(findings / 60)
  await Promise.all(machines.map(async ({ runtime, placed }, at) => {
    await tells(runtime, placed.flatMap((team) => team.agents.flatMap(({ id }) => daysOf(team, id, Array.from({ length: 30 }, (_, day) => ({ runs: 20 + day, mark: 3 + ((at + day) % 3) * 0.5 }))))))
    for (const team of placed) {
      const left = findings - (at * 6 + placed.indexOf(team)) * 2 * each
      await found(page.request, org, team, runtime, Array.from({ length: Math.max(0, Math.min(2 * each, left)) }, (_, one) => mistake(`Mistake ${one} of ${team.title}`, [1 + (one % 5), one % 3], { agent: one % 2 ? 'one' : 'two' }, { kind: one % 2 ? 'value' : 'tone', worst: at === 3 && one === 0 ? 'critical' : (['low', 'medium', 'high'] as const)[one % 3]!, isMoney: false })))
    }
  }))
}
for (const [findings, agents] of [[400, 60], [1_000, 60]] as const) {
  test(`@speed ${agents} agents with ${findings} findings: the page opens within a second and begins with what is worst`, async ({ page, org }) => {
    test.slow()
    await manyAgents(page, org, findings)
    await page.addInitScript(() => Object.assign(window, { requestIdleCallback: undefined }))
    const { value: times } = await alone(async () => {
      const all: number[] = []
      for (let count = 0; count < 20; count++) {
        await page.goto(studioPaths.home(org.slug))
        await press(page, 'studio-findings-link').click({ trial: true })
        const before = Date.now()
        await press(page, 'studio-findings-link').click()
        await lines(page).first().waitFor()
        all.push(Date.now() - before)
      }
      return all
    })
    const p95 = percentile(times, 0.95)
    test.info().annotations.push({ type: 'p95', description: `${p95} ms` })
    console.log(`p95 of the page with ${agents} agents and ${findings} findings: ${p95} ms`)
    if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
    await isThere(page)
    await expect(page.locator('[data-findings-of-all]')).toHaveAttribute('data-findings-of-all', String(agents))
    await expect(page.locator('[data-only="open"]')).toHaveAttribute('data-count', String(findings))
    await expect(cell(lines(page).first(), 'open').locator('[data-severity]').first()).toHaveText('critical')
    // the worst first: no line has something worse than the one before it
    const order = ['critical', 'high', 'medium', 'low']
    const worst = await lines(page).evaluateAll((all) => all.map((one) => one.querySelector('[data-cell="open"] [data-severity]')?.textContent ?? 'none'))
    expect(worst.map((one) => (order.includes(one) ? order.indexOf(one) : 4))).toEqual(worst.map((one) => (order.includes(one) ? order.indexOf(one) : 4)).toSorted((a, b) => a - b))
    const shown = await lines(page).count()
    if (shown < agents) {
      await press(page, 'agents-more').click()
      await expect.poll(() => lines(page).count()).toBeGreaterThan(shown)
    }
    // of the teams 2, 12 and 20 to 29
    await press(page, 'agents-find').fill('evening 2')
    await expect(page.locator('[data-findings-of-all][data-ready]')).toHaveAttribute('data-findings-of-all', '12')
  })
}

test('nothing there yet, slow answers, and a service that is away: a waiting state, one sentence with a way to try again, and what was typed stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 502/)
  await page.goto(allPath(org))
  await isThere(page)
  await expect(press(page, 'findings-never')).toContainText('No agent does real work yet.')
  await expect(page.locator('[data-findings-card], [data-look-at-many]')).toHaveCount(0)
  // the report says it in a sentence, and draws no chart of zeros
  await page.goto(allPath(org, {}, '/report'))
  await expect(page.locator('[data-report-blank]')).toHaveText(/^No look has found a mistake in these months, and none waits\./)
  await expect(page.locator('[data-report-bars], [data-sum], table')).toHaveCount(0)
  await page.goto(allPath(org))
  await isThere(page)
  await threeAgents(page, org)
  const gate = Promise.withResolvers<void>()
  const read = /\/studio\/findings\/agents/
  await page.route(read, async (route) => { await gate.promise; await route.fallback() })
  await page.goto(allPath(org))
  await expect(page.getByText('Reading the findings…').first()).toBeVisible()
  gate.resolve()
  await isThere(page)
  await page.unroute(read)
  const worst = box(page, 'worst')
  await worst.locator('[data-give-note]').fill('Please look today.')
  const away = await serverAway(page, /\/findings/)
  await worst.locator('[data-give-save]').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await expect(worst.locator('[data-give-note]')).toHaveValue('Please look today.')
  await press(page, 'look-at-many').click()
  await expect(dialog(page).getByRole('button', { name: 'Retry' })).toBeVisible()
  await away.back()
  await dialog(page).getByRole('button', { name: 'Retry' }).click()
  await expect(dialog(page).locator('[data-many-agent]')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await worst.locator('[data-give-save]').click()
  await expect(worst.locator('[data-give-saved]')).toBeVisible()
  await expect(page.locator('.web-request-error')).toHaveCount(0)

  // Without the people it would say that there is nobody else
  const noPeople = await serverAway(page, /\/improve\/people/)
  await page.goto(allPath(org))
  await isThere(page)
  const again = worst.getByRole('button', { name: 'Retry' })
  await expect(again).toBeVisible()
  await expect(worst.locator('[data-give-to] option')).toHaveCount(1)
  await noPeople.back()
  await again.click()
  await expect(worst.locator('[data-give-to] option')).not.toHaveCount(1)
  await expect(again).toHaveCount(0)
})

test('a Runtime that is silent, an agent in two of them with two versions, one that is gone from its project, and a person who left', async ({ page, org, addMember }) => {
  const editor = await addMember(org, 'editor@acme.test', 'editor')
  const { runtime, refunds, help } = await threeAgents(page, org)
  const client = platformClient(page.request)
  const { finding } = await findingOf(page.request, org, help.project, NAMES)
  await client.call('studio.findings.give', { params: { orgId: org.id, projectId: help.project.id, findingId: finding.id }, body: { to: editor, until: dayFrom(5), timeZone: 'UTC', version: finding.version } })
  // the second machine has the next release of the same project
  const second = await working(page.request, org, [], 'Machine in Kiel')
  await inDatabase(`await sql\`insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, asked_at, asked_words, reviewed_at, reviewed_words, statement, taken_back_at, taken_back_words, published_at, signed_with, file_digest, file_bytes)
    values (\${Bun.randomUUIDv7()}, \${v.org}, \${v.id}, 1, 'refunds', '1.9.0', \${'c'.repeat(64)}, 'taken_back', now(), 'x', now(), 'x', 'x', now(), 'x', now(), gen_random_uuid(), \${'b'.repeat(64)}, 1)\``, { org: org.id, id: refunds.project.id })
  second.runtime.areas = [{ id: AREA, isTest: false, open: 0, active: [{ package: 'refunds', version: '1.9.0', digest: 'c'.repeat(64) }], models: [] }]
  await second.runtime.news()
  await inDatabase(`await sql\`update studio_runtimes set last_seen_at = now() - interval '5 hours' where org_id = \${v.org} and id = \${v.id}\``, { org: org.id, id: runtime.id })
  // the next version of the help desk has another agent in its place
  const [, file] = filesOf({ ...HELP, agents: [{ id: 'tickets', title: 'Tickets' }] }) as [TextFile, TextFile]
  await client.call('studio.versions.save', { params: { orgId: org.id, projectId: help.project.id }, body: { base: 1, message: 'Another agent', files: [file], deleted: ['agents/help-desk.yaml'] } })
  await client.call('orgs.members.remove', { params: { orgId: org.id, userId: editor } })

  await page.goto(allPath(org))
  await isThere(page)
  const places = cell(line(page, 'Refunds'), 'last').locator('[data-place]')
  await expect(places).toHaveCount(2)
  await expect(cell(line(page, 'Refunds'), 'last')).toContainText('Finance machine, area “finance”, version 1.8.0')
  await expect(cell(line(page, 'Refunds'), 'last')).toContainText('Machine in Kiel, area “finance”, version 1.9.0')
  await expect(cell(line(page, 'Turnover'), 'last').locator('[data-silent]')).toContainText('not heard of since')
  await expect(line(page, 'Help desk').locator('[data-agent-gone]')).toHaveText('not in the project any more')
  await expect(box(page, 'worst').locator('[data-give-to] option:checked'), 'whoever left gives it back').toHaveText('Nobody')
  await expect(box(page, 'worst').locator('[data-give-until]')).toHaveValue(dayFrom(5))
})

test('the whole way with the keyboard alone, and nothing slides for whoever wants less movement', async ({ page, org, addMember }) => {
  await addMember(org, 'editor@acme.test', 'editor')
  await threeAgents(page, org)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(allPath(org))
  await isThere(page)
  const reach = async (what: string) => {
    for (let count = 0; count < 80; count++) {
      if (await page.evaluate((selector) => document.activeElement?.matches(selector) ?? false, what)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`Tab never reaches ${what}`)
  }
  await reach('[data-only="critical"]')
  await page.keyboard.press('Space')
  await isThere(page)
  await expect(lines(page)).toHaveCount(1)
  await expect(page.locator('[data-only="critical"]'), 'the focus stays').toBeFocused()
  await reach('[data-worst] [data-give-to], [data-give-to]')
  await page.keyboard.type('Eddie')
  await reach('[data-give-note]')
  await page.keyboard.type('Please look today.')
  await page.keyboard.press('Tab')
  await reach('[data-give-save]')
  await page.keyboard.press('Enter')
  await expect(press(page, 'give-saved')).toBeVisible()
  await expect(press(page, 'give-to')).toBeFocused()
  await reach('[data-to-messages]')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Who is told, and how' })).toBeFocused()
  await reach('[data-way="back:email"]')
  await page.keyboard.press('Space')
  await reach('[data-save="mine"]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-saved="mine"]')).toHaveText('Saved.')
  await reach('[data-chat-add]')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(press(page, 'chat-add')).toBeFocused()
})
