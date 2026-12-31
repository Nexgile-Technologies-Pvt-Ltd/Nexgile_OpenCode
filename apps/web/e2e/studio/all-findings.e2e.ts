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
import { platformClient } from '../support/platform.ts'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { percentile } from '../support/perf.ts'
import { allPath, box, cell, daysOf, filterBy, found, inDatabase, isThere, line, lines, type Placed, type Team, tells, working } from './support/all-findings.ts'
import { AREA, card, DAY_MS, findingOf, isListed, isOpen, mistake, repairs, state, watchBody } from './support/findings.ts'
import { serverAway } from './support/lost-answers.ts'
import { as, ADMIN } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg, studioPaths } from './support/studio.ts'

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
const dayFrom = (after: number) => new Date(Date.now() + after * DAY_MS).toISOString().slice(0, 10)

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
    await expect(first.locator('[data-agent-of]')).toHaveText('IT · Nobody')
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
    await expect(history.locator('[data-finding-event] p').last()).toHaveText(/^Olivia Owner gave it to Eddie Editor, until /)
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
    await expect(months.locator('[data-report-says]')).toContainText(/^Cost of the looks: \$0\.\d\d\. Runs that would have gone wrong: about 0\.$/)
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
  await watch.locator('[data-watch-often]').selectOption({ label: 'Every day' })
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
  await expect(dialog(page)).toContainText('An administrator of the area allows it with the setting “improvesIn”')
  await expect(press(page, 'many-chosen')).toHaveAttribute('data-many-chosen', '1')
  await press(page, 'many-send').click()
  await expect(press(page, 'many-done')).toContainText('The work of 1 agent is looked at now')
  await expect(cell(line(page, 'Refunds'), 'next')).not.toContainText('Not by itself')
})

test('who is told, and how: what a person chooses, what is set for everybody, and a chat with its address, a test and its key', async ({ page, org, addMember, consoleGuard }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  await page.goto(allPath(org, {}, '/messages'))
  const mine = page.locator('[data-messages="mine"]')
  const fixed = page.locator('[data-messages="fixed"]')
  const way = (of: typeof mine, news: string, name: string) => of.locator(`[data-news="${news}"] [data-way="${name}"]`)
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
  await page.goto('/account/notifications')
  const row = page.locator('[data-preferences-type="studio.finding.critical"]')
  await page.locator('[data-preferences-scope]').click()
  await page.getByRole('option', { name: org.name }).click()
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
