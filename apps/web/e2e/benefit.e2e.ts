/**
 * Settings > Benefit (CTL-11, docs/cloud/benefit.md) in the browser. The pasts are made up by `support/benefit.ts`; one test asks the made-up GitHub instead and
 * has the platform count. That every number is right is `apps/platform-api/src/benefit/__tests__/{count,year}.integration.ts`.
 *
 * - the normal way: the five numbers, the chart and its table, one group, one repository, a quarter, the file, the hours; light and dark, 1440 to 360 pixels, axe;
 * - pull requests counted by hand, among them squashed, taken back and changed ones, from the Git host through the job to the page; a host that is away;
 * - a group of four people nowhere; single people on, everybody told, off again;
 * - who sees what: an admin, an editor, a viewer, another organisation; a personal space; the switch off;
 * - two people and two tabs at the hours; two presses; an answer that fails or is slow, a line that is cut, a sign-in that ends;
 * - nothing yet, exactly one, 1,000 repositories, a year of 300 people; names that are long, written from right to left or look like HTML;
 * - with the keyboard only, at a zoom of 200 %.
 */
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import type { BenefitBy, BenefitFilters, BenefitReport } from '@nexgile/platform-client'
import { savedAt } from './support/downloads.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { benefitOn, manyPast, mergeBefore, ownTime, seedPast, SHOP, shopPast, yearPast, type MergedBefore } from './support/benefit.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { localStack } from './support/notifications.ts'
import { signedInRequestContext, signInEnds } from './support/people.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { connectShops } from './support/pull-requests.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switch and make up what happened')

const DAY = 86_400_000
const HOUR = 3_600_000
const pagePath = (org: TestOrg, search = '') => `/o/${org.slug}/settings/benefit${search}`
const w = (key: string, values?: Record<string, string | number>) => en(`web.benefit.${key}`, values)
const tile = (page: Page, id: string) => page.locator(`[data-benefit-tile="${id}"]`)
const value = (page: Page, id: string) => tile(page, id).locator('[data-benefit-value]')
const line = (page: Page, name: string) => page.locator('tr[data-benefit-line]', { has: page.getByRole('rowheader', { name }) })
const field = (page: Page, name: 'request' | 'look') => page.locator(`[data-benefit-field="${name}"]`)
const save = (page: Page) => page.locator('[data-benefit-hours-save]')
const dialog = (page: Page, name: 'benefit-people-show' | 'benefit-people-hide' | 'benefit-again') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const confirm = (page: Page, name: Parameters<typeof dialog>[1], word: string) => dialog(page, name).getByRole('button', { name: word, exact: true })
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const fits = async (page: Page) => expect(await sideways(page)).toEqual([])

async function open(page: Page, address: string, shown: Locator = page.locator('[data-benefit]')): Promise<void> {
  await expect(async () => {
    await page.goto(address)
    await expect(shown).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}
const reportOf = (request: Parameters<typeof platformClient>[0], org: { id: string }, query: BenefitFilters = {}): Promise<BenefitReport> => platformClient(request).call('benefit.get', { params: { orgId: org.id }, query })
const linesOf = async (request: Parameters<typeof platformClient>[0], org: { id: string }, by: BenefitBy, query: BenefitFilters = {}) => (await platformClient(request).call('benefit.lines', { params: { orgId: org.id }, query: { by, ...query } })).items
/** What a press on "As a file" saves. */
async function file(page: Page): Promise<{ name: string; text: string }> {
  const [saved] = await Promise.all([page.waitForEvent('download'), page.locator('[data-benefit-file]').click()])
  return { name: saved.suggestedFilename(), text: await readFile(await savedAt(saved), 'utf8') }
}
/** The parts of each bar as the chart draws them, added up. */
const drawn = (page: Page, series: 'agents' | 'people') => page.locator(`[data-benefit-weeks] [data-benefit-part="${series}"]`).evaluateAll((parts) => parts.reduce((sum, part) => sum + Number(part.getAttribute('data-value')), 0))

test('somebody asks what it brought: the numbers with what they do not show, one group, one repository, a quarter, the file, and the hours as an assumption', async ({ page, org }) => {
  test.setTimeout(180_000)
  await benefitOn(org)
  const { groups, repositories } = await seedPast(org, shopPast())
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, `/o/${org.slug}/settings/usage`, page.locator('[data-usage-meters]'))
  await page.locator(`a[href="${pagePath(org)}"]`).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(w('title'))

  // the five numbers of the drawing, each with a sentence that says what it does not show
  await expect(value(page, 'used')).toHaveText(w('of', { n: SHOP.used, of: SHOP.people }))
  await expect(value(page, 'merged')).toHaveText(String(SHOP.merged))
  await expect(value(page, 'untilMerged')).toHaveText('3.4 h')
  await expect(tile(page, 'untilMerged')).toContainText(w('tile.untilMerged', { people: '9.1 h' }))
  await expect(value(page, 'takenBack')).toHaveText(/^\d%$/)
  await expect(value(page, 'cost')).toHaveText('1.90')
  for (const id of ['used', 'merged', 'untilMerged', 'takenBack', 'cost']) await expect(tile(page, id).locator('[data-benefit-note]')).toContainText('Does not show')

  // the chart, its words for whoever points at a bar, and the same numbers in a table
  expect(await drawn(page, 'agents')).toBe(SHOP.merged)
  expect(await drawn(page, 'people')).toBe(SHOP.byPeople)
  const chart = page.locator('[data-benefit-weeks] [role="slider"]')
  await expect(page.locator('[data-benefit-weeks]')).toContainText(w('weeks.not'))
  const area = (await chart.boundingBox())!
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
  await expect(chart.locator('[data-benefit-words]')).toContainText(/Week \d+, .*by agents: \d+.*by people: \d+/s)
  await page.mouse.move(0, 0)
  await expect(chart.locator('[data-benefit-words]')).toHaveCount(0)
  await page.locator('[data-benefit-weeks] summary').click()
  const cells = (column: number) => page.locator(`[data-benefit-weeks] tbody td:nth-of-type(${column})`).allTextContents()
  expect((await cells(1)).reduce((sum, n) => sum + Number(n), 0)).toBe(SHOP.merged)
  expect((await cells(2)).reduce((sum, n) => sum + Number(n), 0)).toBe(SHOP.byPeople)
  await page.locator('[data-benefit-weeks] summary').click()

  // how many use it, by day, week and month
  const use = page.locator('[data-benefit-use]')
  for (const span of ['day', 'month', 'week'] as const) {
    await use.locator(`[data-benefit-span="${span}"]`).check()
    await expect(use).toHaveAttribute('data-benefit-use', span)
  }
  await expect(use.locator('[role="slider"]')).toHaveAttribute('aria-valuetext', new RegExp(`${w('use.used')}: ${SHOP.used}\\. ${w('use.of')}: ${SHOP.people}`))

  // the table by group, with the group of four left out and one more, so that nobody can work it out
  await expect(line(page, 'Shop team')).toContainText('118')
  await expect(line(page, 'Shop team')).toContainText('22%')
  await expect(line(page, 'Design').locator('[data-benefit-hidden]')).toHaveText(w('lines.small', { number: 5 }))
  await expect(line(page, w('none.group')).locator('[data-benefit-hidden]')).toHaveText(w('lines.covers'))
  await expect(page.locator('[data-benefit-single-people]')).toContainText(w('people.none'))

  // the hours: nothing before somebody enters a value, and then an assumption
  await expect(page.locator('[data-benefit-no-hours]')).toHaveText(w('hoursCard.empty'))
  await expect(page.locator('[data-benefit-assumption]')).toHaveCount(0)
  await field(page, 'request').fill('2')
  await field(page, 'look').fill('9')
  await save(page).click()
  await expect(page.locator('[data-benefit-hours-said]')).toHaveText(w('hoursCard.saved'))
  await expect(page.locator('[data-benefit-calculation]')).toHaveText(`${w('hoursCard.calculation', { merged: 212, each: '2 h', look: '32 h' })} 392 h`)
  await expect(page.locator('[data-benefit-assumption]')).toHaveText(w('hoursCard.assumption'))

  // each number with its definition, and the guide
  const meaning = page.locator('[data-benefit-meaning]')
  for (const key of ['used', 'opened', 'merged', 'share', 'untilMerged', 'changed', 'takenBack', 'cost', 'finished']) {
    await expect(meaning.locator(`[data-benefit-number="${key}"]`)).toContainText(w(`means.${key}`, { days: 14 }))
    await expect(meaning.locator(`[data-benefit-number="${key}"]`)).toContainText(w(`not.${key}`))
  }
  const [guide] = await Promise.all([page.waitForEvent('popup'), meaning.locator('[data-benefit-guide]').click()])
  await expect(guide.getByRole('heading', { level: 1 })).toHaveText('Numbers that show whether it helps')
  await guide.close()

  await expectNoSeriousViolations(page)
  await shot(page, 'light-1440')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectNoSeriousViolations(page)
  await shot(page, 'dark-1440')
  await page.locator('[data-benefit-all-numbers]').click()
  await expect(page.locator('[data-benefit-wide]')).toContainText(w('lines.costEach'))
  await expectNoSeriousViolations(page)
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [1280, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await fits(page)
    await shot(page, `light-${width}`)
  }
  await expectNoSeriousViolations(page)
  // high enough for a thumb
  const low = await page.locator('main button:visible, main select:visible, main summary:visible, [data-benefit-field]').evaluateAll((all) => all.filter((one) => one.getBoundingClientRect().height < 40).map((one) => one.outerHTML.slice(0, 120)))
  expect(low).toEqual([])
  await page.locator('[data-benefit-all-numbers]').click()
  await page.setViewportSize({ width: 1440, height: 900 })

  // one group: its own numbers, everywhere on the page, and in the address
  await page.locator('[data-benefit-group]').selectOption({ label: 'Trainees' })
  await expect(value(page, 'merged')).toHaveText('44')
  await expect(value(page, 'used')).toHaveText(w('of', { n: 11, of: 15 }))
  await expect(page).toHaveURL(new RegExp(`group=${groups[2]}`))
  expect(await drawn(page, 'agents')).toBe(44)
  await expect(page.locator('[data-benefit-calculation]')).toContainText('44 × 2 h')
  // and one repository of it, by month
  await page.locator('[data-benefit-repository]').selectOption({ label: 'acme-shop/api' })
  const both = await reportOf(page.request, org, { group: groups[2]!, repository: repositories[1]! })
  await expect(value(page, 'merged')).toHaveText(String(both.agents!.merged))
  await expect(tile(page, 'used').locator('[data-benefit-note]')).toHaveText(w('tile.usedOfAll'))
  await page.locator('[data-benefit-by]').selectOption('month')
  await expect(page.locator('tr[data-benefit-line]')).toHaveCount(3)
  const saved = await file(page)
  expect(saved.name).toMatch(new RegExp(`^${org.slug}-benefit-by-month-.*\\.csv$`))
  const months = await linesOf(page.request, org, 'month', { group: groups[2]!, repository: repositories[1]! })
  expect(saved.text.trim().split(/\r?\n/)).toHaveLength(months.length + 1)
  expect(months.reduce((sum, { agents }) => sum + agents!.merged, 0)).toBe(both.agents!.merged)
  // the hours are an assumption: no file says them
  expect(saved.text).not.toMatch(/assum|saved|392/i)

  // Back takes the last choice away, a reload keeps the rest
  await page.goBack()
  await expect(page.locator('[data-benefit-by]')).toHaveValue('group')
  await page.reload()
  await expect(value(page, 'merged')).toHaveText(String(both.agents!.merged))
  await page.goBack()
  await expect(value(page, 'merged')).toHaveText('44')
  await page.goForward()
  await expect(value(page, 'merged')).toHaveText(String(both.agents!.merged))

  // a quarter, and one kind of work
  await open(page, pagePath(org))
  const quarter = page.locator('[data-benefit-time] optgroup').first().locator('option').first()
  const time = (await quarter.getAttribute('value'))!
  await page.locator('[data-benefit-time]').selectOption(time)
  await expect(page).toHaveURL(new RegExp(`time=${time}`))
  const first = (Number(time.at(-1)) - 1) * 3 + 1
  await expect(page.locator('[data-benefit]')).toHaveAttribute('data-benefit', new RegExp(`^${time.slice(0, 4)}-${String(first).padStart(2, '0')}:`))
  await expect(page.locator('[data-benefit]')).toHaveAttribute('aria-busy', 'false')
  await page.locator('[data-benefit-work]').selectOption('ticket')
  await page.locator('[data-benefit-time]').selectOption('3m')
  const tickets = await reportOf(page.request, org, { work: 'ticket' })
  await expect(value(page, 'merged')).toHaveText(String(tickets.agents!.merged))
  expect(tickets.agents!.merged).toBeGreaterThan(0)
  expect(tickets.agents!.merged).toBeLessThan(SHOP.merged)
})

test('forty pull requests at the Git host, counted by hand: squashed, taken back, changed, closed and of a program; "Work out again" reads them', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/status of 503/)
  await benefitOn(org)
  const [shop, second] = await connectShops(org, fakeGithub, ['shop-demo', 'hello-world'])
  // the organisation is there for some months: in another repository a person worked, and no agent
  const { from, until } = ownTime()
  await seedPast(org, { repositories: ['acme-shop/before'], requests: [{ repository: 0, madeBy: 'person', openedAt: new Date(from + 9 * HOUR).toISOString(), hours: 1 }] })
  await createSettledWorkspace(org, { name: 'Shop', repositoryIds: [shop!.id, second!.id] })
  try {
    /** Days before today, at noon; `n` moves it by some minutes. */
    const at = (days: number, n = 0) => until - days * DAY + 12 * HOUR + n * 60_000
    const agent = (n: number, days: number, hours: number, more: Partial<MergedBefore> = {}): MergedBefore => ({
      head: `nexgile/thread-${(0x10000000 + n).toString(16)}`, title: `Agent ${n}`, author: 'lena-lead', openedAt: at(days, n), mergedAt: at(days, n) + hours * HOUR, commits: [{ at: at(days, n) - HOUR, by: 'agent' }], ...more,
    })
    const person = (n: number, days: number, hours: number, more: Partial<MergedBefore> = {}): MergedBefore => ({ ...agent(n, days, hours), head: `fix-${n}`, title: `Person ${n}`, commits: [{ at: at(days, n) - HOUR, by: 'person' }], ...more })
    const later = (n: number, days: number, by: 'person' | 'agent' | 'program', title?: string): MergedBefore['commits'] => [{ at: at(days, n) - HOUR, by: 'agent' }, { at: at(days, n) + 30 * 60_000, by, ...(title ? { title } : {}) }]
    const list: MergedBefore[] = [
      // 1 to 16 of agents: 1, 2, 3 and 4 hours, four times. A person changed 2, 5 and 11; 3 was changed by an agent, 4 only brought up to date, 6 by a program
      ...Array.from({ length: 16 }, (_, i) => agent(i + 1, 20 - i, (i % 4) + 1, {
        isSquashed: i % 5 === 0,
        ...([2, 5, 11].includes(i + 1) ? { commits: later(i + 1, 20 - i, 'person') } : i + 1 === 3 ? { commits: later(3, 20 - i, 'agent') } : i + 1 === 4 ? { commits: later(4, 20 - i, 'person', "Merge branch 'main' into thread") } : i + 1 === 6 ? { commits: later(6, 20 - i, 'program') } : {}),
      })),
      // 17 to 34 of people: 5 and 7 hours
      ...Array.from({ length: 18 }, (_, i) => person(i + 17, 19 - i, i % 2 === 0 ? 5 : 7, { isSquashed: i % 6 === 0 })),
      // 35 to 37 of a program that renews packages
      ...Array.from({ length: 3 }, (_, i) => person(i + 35, 9 - i, 1, { author: 'renovate[bot]', head: `renovate/part-${i}`, commits: [{ at: at(9 - i) - HOUR, by: 'program' }] })),
      // 38 takes back 2, the day after it; 39 takes back 17; 40 takes back 1 too late
      person(38, 18, 1, { head: 'revert-2', title: 'Revert "Agent 2"', body: `Reverts ${shop!.fullName}#2` }),
      person(39, 17, 1, { head: 'revert-17', title: 'Revert "Person 17"', body: `Reverts ${shop!.fullName}#17` }),
      person(40, 3, 1, { head: 'revert-1', title: 'Revert "Agent 1"', body: `Reverts ${shop!.fullName}#1` }),
    ]
    await mergeBefore(fakeGithub, shop!.fullName, list)
    // 1 more in the other repository, of a person: no agent worked there, so it counts nowhere
    await mergeBefore(fakeGithub, second!.fullName, [person(1, 5, 1)])

    await open(page, pagePath(org))
    await expect(page.locator('[data-benefit-empty]')).toHaveAttribute('data-benefit-empty', 'all')
    await page.locator('[data-benefit-again]').click()
    await expectNoSeriousViolations(page)
    await confirm(page, 'benefit-again', w('counted.againConfirm')).click()
    await expect(dialog(page, 'benefit-again')).toHaveCount(0)
    await expect(page.locator('[data-benefit-counted]')).toContainText(w('counted.now'))
    await expect(page.locator('[data-benefit-again]')).toHaveCount(0)

    // the page shows them by itself
    await expect(value(page, 'merged')).toHaveText('16', { timeout: 90_000 })
    const number = (key: string, who: 'agents' | 'people' | 'both') => page.locator(`[data-benefit-number="${key}"] [data-benefit-${who}]`)
    await expect(tile(page, 'merged')).toContainText(w('tile.merged_other', { people: 21 }))
    await expect(number('opened', 'agents')).toHaveText('16')
    await expect(number('opened', 'people')).toHaveText('21')
    // 16 of 16 + 21 + 3
    await expect(number('share', 'both')).toHaveText('40%')
    // 1 1 1 1 2 2 2 2 3 3 3 3 4 4 4 4: between 2 and 3. Of people: four of 1 (with the three that take back) … the middle one of 21 is 5
    await expect(number('untilMerged', 'agents')).toHaveText('2.5 h')
    await expect(number('untilMerged', 'people')).toHaveText('5 h')
    // 2, 5 and 11 of 16
    await expect(number('changed', 'agents')).toHaveText('19%')
    await expect(number('changed', 'people')).toHaveText('0%')
    // merged 14 days ago or before: those of agents opened 20 to 14 days ago are 7, of which one was taken back in time
    const old = (await reportOf(page.request, org)).agents!.takenBack
    expect(old).toEqual({ n: 1, of: list.slice(0, 16).filter((one) => one.mergedAt <= until - 14 * DAY).length })
    await expect(page.locator('[data-benefit-compared]')).toHaveAttribute('data-benefit-compared', '1')
    expect((await linesOf(page.request, org, 'repository')).map(({ name }) => name)).toEqual([shop!.fullName])
    await shot(page, 'counted')

    // once more: the same numbers
    await page.locator('[data-benefit-again]').click()
    await confirm(page, 'benefit-again', w('counted.againConfirm')).click()
    await expect(page.locator('[data-benefit-again]')).toBeVisible({ timeout: 90_000 })
    await expect(value(page, 'merged')).toHaveText('16')
    expect((await reportOf(page.request, org)).agents!.takenBack).toEqual(old)
  } finally {
    await deleteWorkspaces(org)
  }
})

test('single people: no list until an administrator switches one on; everybody is told, sees where it stands, and it goes at once', async ({ page, org, addMember, signInAs, browser }) => {
  test.setTimeout(150_000)
  await addMember(org, 'viewer@acme.test', 'viewer')
  await benefitOn(org)
  await seedPast(org, shopPast())
  await open(page, pagePath(org))
  await expect(page.locator('[data-benefit-by] option[value="person"]')).toHaveCount(0)
  // an address that asks for it gets nothing
  await open(page, pagePath(org, '?by=person'))
  await expect(page.locator('[data-benefit-lines-empty]')).toBeVisible()
  expect(await linesOf(page.request, org, 'person')).toEqual([])
  await open(page, pagePath(org))
  await page.locator('[data-benefit-people-switch]').click()
  const asks = dialog(page, 'benefit-people-show')
  await expect(asks).toContainText(w('people.showText'))
  await expect(asks).toContainText(w('people.showLaw'))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(asks).toHaveCount(0)
  await expect(page.locator('[data-benefit-people-switch]')).toBeFocused()
  await page.locator('[data-benefit-people-switch]').click()
  await shot(page, 'ask')
  await confirm(page, 'benefit-people-show', w('people.showConfirm')).click()
  await expect(asks).toHaveCount(0)
  await expect(page.locator('[data-benefit-by]')).toHaveValue('person')
  await expect(page.locator('[data-benefit-single-people="shown"]')).toContainText(w('people.shown'))
  await expect(line(page, 'Shop team 1').first()).toBeVisible()
  await expect(page.locator('tr[data-benefit-line="none"]')).toContainText(w('none.person'))
  await expectNoSeriousViolations(page)
  await shot(page, 'people')
  expect((await file(page)).text).toContain('Shop team 1')

  // Victor may not see the page. They are told, by a notification and where the usage stands
  const victors = await (await browser.newContext()).newPage()
  await signInAs(victors, 'viewer@acme.test')
  await open(victors, `/o/${org.slug}/settings/usage`, victors.locator('[data-benefit-people-told]'))
  await expect(victors.locator('[data-benefit-people-told]')).toContainText(w('people.told', { date: '' }).slice(0, 60))
  await expectNoSeriousViolations(victors)
  await shot(victors, 'told')
  await expect.poll(async () => (await platformClient(victors.request).call('me.notifications.list', { query: { orgId: org.id } } as never) as { items: Array<{ type: string }> }).items.map(({ type }) => type), { timeout: 30_000 }).toEqual(['benefit.people_shown'])
  await victors.reload()
  await expect(victors.locator('[data-benefit-people-told]')).toBeVisible()
  await victors.locator('[data-notification-bell]').click()
  await expect(victors.locator('[data-notification-menu]')).toContainText(en('web.notifications.types.benefit.people_shown.title'))

  // off: gone at once, here, in the file and through the API, and nobody is told that it is on
  await page.locator('[data-benefit-people-switch]').click()
  await confirm(page, 'benefit-people-hide', w('people.hideConfirm')).click()
  await expect(page.locator('[data-benefit-by]')).toHaveValue('group')
  await expect(page.locator('[data-benefit-single-people="hidden"]')).toBeVisible()
  expect(await linesOf(page.request, org, 'person')).toEqual([])
  await victors.reload()
  await expect(victors.locator('[data-usage-meters], main h1').first()).toBeVisible()
  await expect(victors.locator('[data-benefit-people-told]')).toHaveCount(0)
  await victors.context().close()
  const events = (await platformClient(page.request).call('audit.list', { params: { orgId: org.id }, query: { action: 'benefit.settings_changed' } } as never)) as { items: Array<{ outcome: string }> }
  expect(events.items).toHaveLength(2)
})

test('a group of four people has no numbers: not on the page, in a table, in the file or through the API', async ({ page, org }) => {
  test.setTimeout(120_000)
  await benefitOn(org)
  const { groups } = await seedPast(org, shopPast())
  const [shopTeam, , , design] = groups
  await open(page, pagePath(org, `?group=${design}`))
  await expect(page.locator('[data-benefit-hidden-group="small"]')).toHaveText(w('hidden.small', { number: 5 }))
  for (const part of ['[data-benefit-tiles]', '[data-benefit-weeks]', '[data-benefit-use]', '[data-benefit-hours]', '[data-benefit-meaning]']) await expect(page.locator(part)).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'small-group')
  const report = await reportOf(page.request, org, { group: design! })
  expect([report.agents, report.people, report.programsMerged, report.weeks, report.used]).toEqual([null, null, null, [], { days: [], weeks: [], months: [] }])
  for (const by of ['month', 'repository', 'work'] as const) for (const one of await linesOf(page.request, org, by, { group: design! })) expect([one.agents, one.people, one.used]).toEqual([null, null, null])
  await open(page, pagePath(org))
  const row = (await file(page)).text.split(/\r?\n/).find((text) => text.includes('Design'))!
  // only why, and for how many months
  expect(row).toMatch(/^Design,small,\d+,+$/)
  // the others keep theirs
  expect((await reportOf(page.request, org, { group: shopTeam! })).agents!.merged).toBe(118)
})

test('who sees it: owners and administrators; an editor, a viewer and another organisation nothing, also not by the address', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  await benefitOn(org)
  await seedPast(org, shopPast())
  const adams = await (await browser.newContext()).newPage()
  await signInAs(adams, 'admin@acme.test')
  await open(adams, pagePath(org))
  await expect(value(adams, 'merged')).toHaveText(String(SHOP.merged))
  await expect(field(adams, 'request')).toBeVisible()
  await expect(adams.locator('[data-benefit-people-switch]')).toBeVisible()
  await adams.context().close()

  for (const email of ['editor@acme.test', 'viewer@acme.test']) {
    const theirs = await (await browser.newContext()).newPage()
    await signInAs(theirs, email)
    await open(theirs, `/o/${org.slug}/settings/usage`, theirs.locator('main h1'))
    await expect(theirs.locator(`a[href="${pagePath(org)}"]`)).toHaveCount(0)
    await theirs.goto(pagePath(org))
    await expect(theirs.locator('main')).not.toBeEmpty()
    await expect(theirs.locator('[data-benefit]')).toHaveCount(0)
    const api = platformClient(theirs.request)
    const refused = { status: 403 }
    await expect(reportOf(theirs.request, org)).rejects.toMatchObject(refused)
    await expect(linesOf(theirs.request, org, 'group')).rejects.toMatchObject(refused)
    await expect(api.download('benefit.lines.csv', { params: { orgId: org.id }, query: { by: 'group' } })).rejects.toMatchObject(refused)
    await expect(api.call('benefit.settings.set', { params: { orgId: org.id }, body: { requestMinutes: 1, lookMinutes: 1, peopleShown: true, expectedVersion: 1 } })).rejects.toMatchObject(refused)
    await expect(api.call('benefit.count', { params: { orgId: org.id }, body: { from: '2026-12' } })).rejects.toMatchObject(refused)
    // whether there is a list of single people is for everybody
    expect((await api.call('benefit.peopleShown', { params: { orgId: org.id } })).since).toBeNull()
    await theirs.context().close()
  }
  const grace = await signedInRequestContext('owner@globex.test')
  await expect(reportOf(grace.request, org)).rejects.toMatchObject({ status: 404 })
  await expect(platformClient(grace.request).call('benefit.peopleShown', { params: { orgId: org.id } })).rejects.toMatchObject({ status: 404 })
  await grace.request.dispose()
  expect((await reportOf(page.request, org)).settings).toMatchObject({ requestMinutes: null, peopleShown: false, version: 1 })
})

test('two people and two tabs at the hours: the second one is told, what they typed stays, and two presses save once', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'admin@acme.test', 'admin')
  await benefitOn(org)
  await seedPast(org, shopPast())
  await open(page, pagePath(org))
  const adams = await (await browser.newContext()).newPage()
  await signInAs(adams, 'admin@acme.test')
  await open(adams, pagePath(org))
  const second = await page.context().newPage()
  await open(second, pagePath(org))

  let sent = 0
  page.on('request', (one) => { if (one.method() === 'PUT' && one.url().endsWith('/benefit/settings')) sent++ })
  await field(page, 'request').fill('1,5')
  await field(page, 'look').fill('10')
  // Enter while it works, and a press
  await page.route('**/benefit/settings', async (r) => { await new Promise((done) => setTimeout(done, 700)); await r.fallback() })
  await field(page, 'look').press('Enter')
  await field(page, 'look').press('Enter')
  await save(page).evaluate((button: HTMLElement) => button.click())
  await expect(page.locator('[data-benefit-hours-said]')).toHaveText(w('hoursCard.saved'))
  expect(sent).toBe(1)
  await expect(page.locator('[data-benefit-calculation]')).toContainText('1.5 h')
  await page.unroute('**/benefit/settings')

  await field(adams, 'request').fill('4')
  // the page reads the new values with another choice: that alone is no yes to them
  for (const time of ['1m', '3m']) {
    await adams.locator('[data-benefit-time]').selectOption(time)
    await expect(adams.locator('[data-benefit]')).toHaveAttribute('aria-busy', 'false')
  }
  // nor is it one to load the page again, or to come back from a time in which nothing happened and the card was away
  await adams.reload()
  await expect(adams.locator('[data-benefit-calculation]')).toContainText('1.5 h')
  await expect(field(adams, 'request')).toHaveValue('4')
  await save(adams).click()
  const conflict = adams.locator('[data-benefit-conflict]')
  await expect(conflict).toContainText(w('problem.changedMeanwhile'))
  await expect(field(adams, 'request')).toHaveValue('4')
  await expectNoSeriousViolations(adams)
  await shot(adams, 'conflict')
  await conflict.getByRole('button', { name: w('hoursCard.reload') }).click()
  // what they did not touch is what the other one saved
  await expect(field(adams, 'request')).toHaveValue('4')
  await expect(field(adams, 'look')).toHaveValue('10')
  await expect(adams.locator('[data-benefit-calculation]')).toContainText('1.5 h')
  await save(adams).click()
  await expect(adams.locator('[data-benefit-calculation]')).toContainText('212 × 4 h')
  expect((await reportOf(page.request, org)).settings).toMatchObject({ requestMinutes: 240, lookMinutes: 10 })
  await adams.context().close()

  // the other tab of the same person: the list of single people is not switched on over it in silence either
  await second.locator('[data-benefit-people-switch]').click()
  await confirm(second, 'benefit-people-show', w('people.showConfirm')).click()
  await expect(dialog(second, 'benefit-people-show')).toContainText(w('problem.changedMeanwhile'))
  expect((await reportOf(page.request, org)).settings.peopleShown).toBe(false)
  await confirm(second, 'benefit-people-show', w('people.showConfirm')).click()
  await expect(second.locator('[data-benefit-single-people="shown"]')).toBeVisible()
  expect((await reportOf(page.request, org)).settings).toMatchObject({ requestMinutes: 240, lookMinutes: 10, peopleShown: true })
  await expect(field(second, 'request')).toHaveValue('4')
  await second.close()

  // a value that is none says what to enter, and nothing is sent
  sent = 0
  await page.reload()
  await field(page, 'request').fill('two')
  await field(page, 'look').fill('9.5')
  await save(page).click()
  await expect(page.locator('[data-benefit-wrong="request"]')).toHaveText(w('hoursCard.requestWrong', { max: 100 }))
  await expect(page.locator('[data-benefit-wrong="look"]')).toHaveText(w('hoursCard.lookWrong', { max: '6,000' }))
  await expect(field(page, 'request')).toBeFocused()
  await expectNoSeriousViolations(page)
  await page.locator('[data-benefit-hours-back]').click()
  await expect(field(page, 'request')).toHaveValue('4')
  // emptied, there is no calculation again
  await field(page, 'request').fill('')
  await save(page).click()
  await expect(page.locator('[data-benefit-no-hours]')).toBeVisible()
  expect(sent).toBe(1)
})

test('an answer that fails or is slow says so; a line that is cut and a sign-in that ends lose nothing of what was typed', async ({ page, org, signInAs, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of (401|500|503)/)
  consoleGuard.allow(/ERR_FAILED|NetworkError|access control checks|Load failed/i)
  await benefitOn(org)
  await seedPast(org, shopPast())
  await open(page, pagePath(org))
  const at = (end: string) => (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/benefit${end}`
  const [numbers, lines, csv, settings] = [at(''), at('/lines'), at('/lines.csv'), at('/settings')]
  const fails = { status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-1' } } }
  for (const [route, name] of [[numbers, 'benefit'], [lines, 'benefit-lines']] as const) {
    await page.route(route, (r) => r.fulfill(fails))
    await page.reload()
    const notice = page.locator(`[data-load-failed="${name}"]`)
    await expect(notice).toBeVisible({ timeout: 20_000 })
    await expectNoSeriousViolations(page)
    await page.unroute(route)
    await notice.getByRole('button').click()
    await expect(notice).toHaveCount(0)
    await expect(line(page, 'Shop team')).toBeVisible()
  }
  // every answer takes 5 seconds: a waiting state, never numbers of nothing
  await page.route(numbers, async (r) => { await new Promise((done) => setTimeout(done, 5_000)); await r.fallback() })
  await page.reload()
  await expect(page.locator('main [role="status"], main [aria-busy="true"]').first()).toBeVisible()
  await expect(page.locator('[data-benefit-tiles], [data-benefit-empty], [data-benefit-first-time]')).toHaveCount(0)
  await expect(page.locator('[data-benefit-file]')).toBeDisabled()
  await expect(value(page, 'merged')).toHaveText(String(SHOP.merged), { timeout: 20_000 })
  // other numbers: those before stay where they are until then
  await page.locator('[data-benefit-time]').selectOption('1m')
  await expect(page.locator('[data-benefit]')).toHaveAttribute('aria-busy', 'true')
  await expect(value(page, 'merged')).toHaveText(String(SHOP.merged))
  await expect(page.locator('[data-benefit]')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 })
  // on the first day of a month nothing of it is known yet, and the page says so in place of the numbers
  await expect(value(page, 'merged').or(page.locator('[data-benefit-empty]'))).not.toHaveText(String(SHOP.merged))
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  // the file is of the time that is chosen: of one in which something is known, also on the first day of a month
  await page.locator('[data-benefit-time]').selectOption('3m')
  await expect(value(page, 'merged')).toHaveText(String(SHOP.merged), { timeout: 20_000 })

  // the file does not come
  await page.route(csv, (r) => r.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.', requestId: 'r-2' } } }))
  await page.locator('[data-benefit-file]').click()
  const toast = page.locator('[data-sonner-toast].web-request-error')
  await expect(toast).toBeVisible({ timeout: 20_000 })
  await page.unroute(csv)
  expect((await file(page)).text).toContain('Shop team')
  await expect(toast).toHaveCount(0)

  // the line is cut while somebody saves
  await field(page, 'request').fill('2.5')
  await field(page, 'look').fill('12')
  await page.route(settings, (r) => r.abort())
  await save(page).click()
  await expect(toast).toBeVisible({ timeout: 20_000 })
  await expect(save(page)).toBeEnabled()
  await expect(field(page, 'request')).toHaveValue('2.5')
  await page.unroute(settings)
  // the sign-in ends, and the values are there again
  await signInEnds(page, save(page))
  await signInAs(page, org.owner.email, pagePath(org))
  await expect(field(page, 'request')).toHaveValue('2.5')
  await expect(field(page, 'look')).toHaveValue('12')
  await save(page).click()
  await expect(page.locator('[data-benefit-calculation]')).toContainText('212 × 2.5 h')
  // saved, nothing waits any more
  await page.reload()
  await expect(save(page)).toHaveCount(0)
  await expect(field(page, 'request')).toHaveValue('2.5')
})

test('nothing there yet, exactly one, and names of every kind', async ({ page, org }) => {
  test.setTimeout(150_000)
  await benefitOn(org)
  await open(page, pagePath(org))
  // an organisation of today: the numbers come by themselves
  await expect(page.locator('main')).toContainText(new RegExp(`${w('firstTime.title')}|${w('firstDay.title')}|${w('empty.title')}`))
  await expectNoSeriousViolations(page)
  await shot(page, 'first')
  // counted, and its first day is not over: it does not say "up to half an hour" any more
  const report = (url: URL) => url.pathname.endsWith(`/orgs/${org.id}/benefit`)
  await page.route(report, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...((await answer.json()) as BenefitReport), isCounting: false, countedAt: new Date().toISOString(), countedUntil: null, firstMonth: null } })
  })
  await page.reload()
  await expect(page.locator('[data-benefit-first-day]')).toContainText(w('firstDay.title'))
  await expect(page.locator('main')).not.toContainText(w('firstTime.text'))
  await expectNoSeriousViolations(page)
  await shot(page, 'first-day')
  await page.unroute(report)
  const yesterday = Math.floor(Date.now() / DAY) * DAY - DAY
  await seedPast(org, { repositories: ['acme-shop/web'] })
  await page.reload()
  await expect(page.locator('[data-benefit-empty="all"]')).toContainText(w('empty.title'))
  await expect(page.locator('[data-benefit-empty] a')).toHaveAttribute('href', `/o/${org.slug}/agents`)
  await expect(page.locator('[data-benefit-hours], [data-benefit-weeks], [data-benefit-lines]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'empty')

  // exactly one of everything, with names that try to break the page
  const names = ['Zoë Größenwahn 🚀', 'צוות אנדרואיד', '<b>Bold</b> & Partner', 'A'.repeat(100)]
  const five = names.flatMap((_, g) => Array.from({ length: 5 }, (_, i) => ({ name: `P ${g}-${i}`, groups: [g] })))
  const repository = `acme-shop/${'very-long-'.repeat(18)}name`
  await seedPast(org, { people: five, groups: names, repositories: [repository], requests: [{ repository: 0, madeBy: 'agent', openedAt: new Date(yesterday + 8 * HOUR).toISOString(), hours: 2, person: 0, usd: 0.5 }], use: [] })
  await page.reload()
  await expect(value(page, 'merged')).toHaveText('1')
  await expect(tile(page, 'merged')).toContainText(w('tile.merged_one', { people: 0 }))
  await expect(value(page, 'takenBack')).toHaveText(w('tile.none'))
  await expect(page.locator('[data-benefit-compared]')).toHaveText(w('meaning.compared_one', { number: 1 }))
  for (const name of names) await expect(page.locator('tr[data-benefit-line]').filter({ hasText: name })).toHaveCount(1)
  await expect(page.locator('main b')).toHaveCount(0)
  await page.locator('[data-benefit-by]').selectOption('repository')
  await expect(page.locator('tr[data-benefit-line]')).toContainText(repository.slice(0, 80))
  for (const width of [1440, 1280, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    for (const by of ['repository', 'group']) {
      await page.locator('[data-benefit-by]').selectOption(by)
      await expect(page.locator(`[data-benefit-lines="${by}"] tr[data-benefit-line]`).first()).toBeVisible()
      await fits(page)
    }
  }
  await expectNoSeriousViolations(page)
  await shot(page, 'names-360')
})

test('a personal space: nobody else, no groups, and no word of an organisation', async ({ signInAs, browser, org }) => {
  void org // the stack has an organisation beside it
  const mine = await (await browser.newContext()).newPage()
  await signInAs(mine, 'member@acme.test')
  const { org: personal } = await platformClient(mine.request).call('me.personalSpace.create', {})
  const space = { id: personal.id, slug: personal.slug } as TestOrg
  await benefitOn(space)
  // what an earlier run left there counts too
  await seedPast(space, { repositories: ['mia/notes'], requests: [{ repository: 0, madeBy: 'agent', openedAt: new Date(Math.floor(Date.now() / DAY) * DAY - 16 * HOUR).toISOString(), hours: 2, usd: 0.5 }] })
  await open(mine, pagePath(space))
  await expect(value(mine, 'merged')).toHaveText(/^[1-9]\d*$/)
  await expect(mine.locator('[data-benefit-group], [data-benefit-single-people], [data-benefit-use], [data-benefit-number="used"]')).toHaveCount(0)
  expect(await mine.locator('[data-benefit-by] option').evaluateAll((all) => all.map((one) => (one as HTMLOptionElement).value))).toEqual(['month', 'repository', 'work'])
  expect(await mine.locator('[data-benefit]').innerText()).not.toMatch(/organisation|administrator|group/i)
  await expectNoSeriousViolations(mine)
  await shot(mine, 'personal-space')
  await mine.context().close()
})

/** From the press in the menu to `shown`, twenty times. */
async function pressed(page: Page, org: TestOrg, shown: string, count: number): Promise<number[]> {
  const { value: times } = await alone(async () => {
    const taken: number[] = []
    for (let i = 0; i < 20; i++) {
      await page.locator(`a[href="/o/${org.slug}/settings/general"]`).first().click()
      await expect(page.locator('[data-benefit]')).toHaveCount(0)
      taken.push(await pressToShown(page, `a[href="${pagePath(org)}"]`, shown, count))
    }
    return taken
  })
  return times
}

test('@speed 1,000 repositories can be searched, and open in under a second', async ({ page, org }) => {
  test.setTimeout(200_000)
  await benefitOn(org)
  await seedPast(org, manyPast(1_000))
  await open(page, pagePath(org, '?by=repository'))
  await expect(page.locator('tr[data-benefit-line]')).toHaveCount(50)
  await page.locator('[data-benefit-more]').click()
  // the last row of the first page comes once more with the second, which shows whether one before it was taken away
  await expect(page.locator('tr[data-benefit-line]')).toHaveCount(99)
  const search = page.locator('[data-benefit-lines]').getByRole('searchbox', { name: w('lines.search') })
  await search.fill('part-777')
  await expect(page.locator('tr[data-benefit-line]')).toHaveCount(1)
  await search.fill('nowhere')
  await expect(page.locator('[data-benefit-lines-empty]')).toHaveText(w('lines.nothingFound'))
  // the words were for the repositories: the groups are all there
  await page.locator('[data-benefit-by]').selectOption('group')
  await expect(page.locator('tr[data-benefit-line]')).toHaveCount(41)
  await expect(search).toHaveValue('')
  await page.locator('[data-benefit-by]').selectOption('repository')
  await expect(page.locator('tr[data-benefit-line]')).toHaveCount(50)
  await expect(value(page, 'merged')).toHaveText('1,000')
  const many = await pressed(page, org, 'tr[data-benefit-line], [data-benefit-tile]', 40)
  console.log(`[benefit] 1,000 repositories and 40 groups, from the press in the menu to the numbers and lines: p50 ${percentile(many, 0.5)} ms, p95 ${percentile(many, 0.95)} ms`)

  if (await budgetCounts(page)) expect(percentile(many, 0.95)).toBeLessThan(1_000)
})

test('@speed a year of 300 people opens in under a second and a half', async ({ page, org }) => {
  test.setTimeout(200_000)
  await benefitOn(org)
  await seedPast(org, yearPast(300))
  await open(page, pagePath(org, '?time=12m'))
  await expect(value(page, 'used')).toContainText('of 301')
  const times = await pressed(page, org, 'tr[data-benefit-line], [data-benefit-tile], [data-benefit-chart]', 15)
  const shown = page.locator('[data-benefit]')
  const year: number[] = []
  await page.locator('[data-benefit-time]').selectOption('3m')
  await expect(page.locator('[data-benefit-time]')).toHaveValue('3m')
  await expect(shown).toHaveAttribute('aria-busy', 'false')
  const quarter = (await shown.getAttribute('data-benefit'))!
  for (let i = 0; i < 20; i++) {
    const from = Date.now()
    await page.locator('[data-benefit-time]').selectOption('12m')
    await expect(shown).not.toHaveAttribute('data-benefit', quarter, { timeout: 5_000 })
    await expect(shown).toHaveAttribute('aria-busy', 'false')
    year.push(Date.now() - from)
    // right after the choice the page still shows the year, and is not busy yet
    await page.locator('[data-benefit-time]').selectOption('3m')
    await expect(shown).toHaveAttribute('data-benefit', quarter)
    await expect(shown).toHaveAttribute('aria-busy', 'false')
  }
  console.log(`[benefit] a year of 300 people: the page p50 ${percentile(times, 0.5)} ms, p95 ${percentile(times, 0.95)} ms; from the choice of 12 months to its numbers p50 ${percentile(year, 0.5)} ms, p95 ${percentile(year, 0.95)} ms`)
  if (await budgetCounts(page)) {
    expect(percentile(times, 0.95)).toBeLessThan(1_500)
    expect(percentile(year, 0.95)).toBeLessThan(1_500)
  }
})

test('with the keyboard only, at a browser zoom of 200 %: read the chart, enter the hours, look at one group, take the file; the focus is seen and never lost', async ({ page, org }) => {
  test.setTimeout(150_000)
  await benefitOn(org)
  await seedPast(org, shopPast())
  const tabTo = async (wanted: Locator) => {
    for (let i = 0; i < 90; i++) {
      if (await wanted.evaluate((el) => el === document.activeElement).catch(() => false)) break
      await page.keyboard.press('Tab')
    }
    await expect(wanted).toBeFocused()
    await expect(page.locator(':focus')).toBeInViewport()
  }
  await page.setViewportSize({ width: 640, height: 400 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, pagePath(org))
  await fits(page)
  const chart = page.locator('[data-benefit-weeks] [role="slider"]')
  await tabTo(chart)
  const last = Number(await chart.getAttribute('aria-valuemax'))
  await expect(chart).toHaveAttribute('aria-valuenow', String(last))
  await page.keyboard.press('Home')
  await expect(chart).toHaveAttribute('aria-valuenow', '1')
  await expect(chart.locator('[data-benefit-words]')).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(chart).toHaveAttribute('aria-valuenow', '2')
  await expect(chart).toHaveAttribute('aria-valuetext', /^Week \d+, .*by agents: \d+\. by people: \d+$/)
  await page.keyboard.press('Escape')
  await expect(chart.locator('[data-benefit-words]')).toHaveCount(0)
  await tabTo(page.locator('[data-benefit-weeks] summary'))
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-benefit-weeks] table')).toBeVisible()
  await page.keyboard.press('Enter')
  await tabTo(page.locator('[data-benefit-span="week"]'))
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('[data-benefit-use]')).toHaveAttribute('data-benefit-use', 'month')

  await tabTo(field(page, 'request'))
  await page.keyboard.type('2')
  await page.keyboard.press('Tab')
  await page.keyboard.type('9')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-benefit-assumption]')).toBeVisible()
  await expect(page.locator('body')).not.toBeFocused()

  await tabTo(page.locator('[data-benefit-people-switch]'))
  await page.keyboard.press('Enter')
  await expect(dialog(page, 'benefit-people-show')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-benefit-people-switch]')).toBeFocused()
  await tabTo(page.locator('[data-benefit-again]'))
  await page.keyboard.press('Enter')
  await tabTo(page.locator('[data-benefit-again-from]'))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-benefit-again]')).toBeFocused()

  await page.reload()
  await expect(value(page, 'merged')).toHaveText(String(SHOP.merged))
  await tabTo(page.locator('[data-benefit-group]'))
  await page.keyboard.type('Train')
  await expect(value(page, 'merged')).toHaveText('44')
  await expect(page.locator('[data-benefit-group]')).toBeFocused()
  await tabTo(page.locator('[data-benefit-file]'))
  const [saved] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
  expect(saved.suggestedFilename()).toMatch(/\.csv$/)
  await expect(page.locator('[data-benefit-file]')).toBeFocused()
})

test('the switch off: no page, no route, and nothing asks for one', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  const asked: string[] = []
  page.on('request', (one) => { if (/^\/api\/.*\/benefit(\/|$)/.test(new URL(one.url()).pathname)) asked.push(one.url()) })
  await open(page, `/o/${org.slug}/settings/usage`, page.locator('[data-usage-meters]'))
  await expect(page.locator(`a[href="${pagePath(org)}"]`)).toHaveCount(0)
  await expect(page.locator('[data-benefit-people-told]')).toHaveCount(0)
  await page.goto(pagePath(org))
  await expect(page.locator('main')).not.toBeEmpty()
  await expect(page.locator('[data-benefit]')).toHaveCount(0)
  expect(asked).toEqual([])
  await expect(reportOf(page.request, org)).rejects.toMatchObject({ status: 403 })
  await expect(platformClient(page.request).call('benefit.peopleShown', { params: { orgId: org.id } })).rejects.toMatchObject({ status: 403 })
})
