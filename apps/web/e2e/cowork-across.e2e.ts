/**
 * One question over several sources in a chat (ACR-3, docs/cloud/questions-over-several-sources.md), with a real workspace container, a scripted model and one company in two
 * systems that call a customer by different numbers:
 *
 * - The agent hears of the company map, asks Support and ERP with one question, counts a second way, and its card has the number that ERP itself gives for these customers.
 * - "How it was worked out" opens the plan beside the chat: each source with what it was asked, for how many, how long it took and what it read, and what was put together here.
 *   What was sent opens at a press and holds no key of a customer.
 * - A source that says no to its part leaves no number: the chat says which one and why, and the plan shows the part that failed.
 * - A runner that is killed while both sources work, and a line that is away for a minute, end the question once and without a number. The next one is right.
 * - With the switch of the company map off there is no such tool and no plan, and the answers of before can still be read.
 */
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, systemPromptText, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { asked, newChat, panel, say, shot, words } from './support/databases-page.ts'
import { change, setDatabases } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { containerOf, killRunner, withoutNetwork } from './support/killed-runner.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { TURNOVER_BY_REGION, TURNOVER_IN_ALL, twoSources, type TwoSources, WITH_COMPLAINT } from './support/two-sources.ts'
import { holds } from './support/waits.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

let sources: TwoSources | undefined
test.beforeEach(() => {
  test.skip(!!STAGING_DIR(), 'it changes two switches, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
})
test.afterEach(async ({ page, org }) => {
  if (!sources) return
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setDatabases(page.request, org, false), setCompanyMap(page, org, false)])
  await deleteWorkspaces(org)
  await sources.close()
  sources = undefined
})

const plan = (page: import('@playwright/test').Page) => panel(page).locator('[data-worked-out]')
const step = (page: import('@playwright/test').Page, number: number) => plan(page).locator(`[data-step="${number}"]`)

test('@slow a chat asks two sources with one question, and the panel beside it says how the answer was worked out', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(420_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  sources = await twoSources(page, org)
  const turnover = await sources.turnover(page)

  const starts = new Map<string, number>()
  const seen: Array<{ which: string; system: string; results: string[]; hasMap: boolean }> = []
  const idIn = (text = '') => /\b[0-9a-f]{8,}\b/.exec(text)?.[0]
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const which = /Question (one|two|three)/.exec(lastUserText(body))?.[1]
    if (!which || !((body as { tools?: unknown[] }).tools?.length)) return undefined
    const all = toolResultTexts(body)
    const begun = starts.get(which) ?? all.length
    starts.set(which, begun)
    const results = all.slice(begun)
    const tool = (name: string) => offeredToolName(body, new RegExp(`(^|__)${name}$`))
    const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: tool(name)!, arguments: args }] })
    seen.push({ which, system: systemPromptText(body), results, hasMap: tool('data_ask') !== undefined })
    if (which === 'one') {
      const steps: Array<() => FakeTurn> = [
        () => call('company_map_search', { question: 'turnover of customers with an open complaint, by region' }),
        () => call('data_ask', { title: 'Turnover of customers with an open complaint, by region', query: TURNOVER_BY_REGION }),
        () => call('data_ask', { title: 'Turnover of customers with an open complaint', query: TURNOVER_IN_ALL }),
        () => call('database_answer', { question: 'What did customers with an open complaint buy?', asked: idIn(results[2]), checked: idIn(results[1]), checked_how: 'as the sum of all regions', unit: 'EUR', period: '1 October to 29 December' }),
      ]
      return steps[results.length]?.() ?? { content: `${/```data-answer\n[^\n]+\n```/.exec(results.at(-1) ?? '')?.[0] ?? `NO CARD: ${results.at(-1)}`}\n` }
    }
    if (which === 'two') return results.length === 0 ? call('data_ask', { title: 'Turnover once more', query: TURNOVER_IN_ALL }) : { content: `It said: ${results[0]}` }
    return { content: 'Question three is answered.' }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  await page.setViewportSize({ width: 1440, height: 900 })

  await newChat(page, project)
  await say(page, 'Question one: what did customers with an open complaint buy from us this quarter?')
  const answer = page.locator('[data-answer-card]')
  await expect(answer).toBeVisible({ timeout: 90_000 })
  expect(seen[0]!.hasMap).toBe(true)
  const told = seen.filter(({ which }) => which === 'one').at(-1)!.results.join('\n')
  for (const words_ of ['## customer: Customer', '"Support" and "ERP"', 'How it was worked out']) expect(told).toContain(words_)
  await expect(answer.locator('[data-answer-number]')).toContainText(new Intl.NumberFormat('en', { minimumFractionDigits: 2 }).format(Number(turnover)))

  // beside the chat stands the last one; the button at the card brings its own
  await expect(panel(page)).toBeVisible()
  await expect(plan(page).locator('[data-step]')).toHaveCount(5, { timeout: 15_000 })
  await page.getByRole('button', { name: words('plan.title') }).click()
  await expect(plan(page).getByRole('heading', { name: words('plan.title') })).toBeFocused()
  const id = await answer.locator('[data-worked-out-of]').getAttribute('data-worked-out-of')
  await expect(plan(page)).toHaveAttribute('data-worked-out', id!)
  await expect(step(page, 1)).toContainText('Support: Complaint')
  await expect(step(page, 1)).toContainText(words('end.ok'))
  await expect(step(page, 2)).toContainText(`Support: Account, for the ${WITH_COMPLAINT} values of “Customer number” that step 1 found`)
  await expect(step(page, 3)).toContainText(`ERP: Invoice, for the ${WITH_COMPLAINT} values of “Customer number” that step 2 found`)
  await expect(step(page, 3).locator('[data-step-took]')).toContainText(/\d+ rows?.*(ms|s).*read/)
  // the invoice knows the number of its customer, so the answer does not need the customers of the ERP: they are asked only to count what finds no partner there
  await expect(step(page, 4)).toContainText(`ERP: ${words('plan.partners', { what: 'Debtor' })}`)
  await expect(step(page, 4)).toContainText(words('end.ok'))
  await expect(step(page, 5)).toContainText('Here: put together by Customer number')
  await expect(step(page, 5)).toContainText(words('plan.nothingKept'))
  // the line goes to the customer all the same
  await expect(panel(page).locator('[data-counted-links="2"] li')).toHaveText(['Complaint is about Customer', 'Invoice is for Customer'])
  await shot(page, 'plan-light', false)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    if (colorScheme === 'dark') await shot(page, 'plan-dark', false)
  }
  // what was sent is there at a press, and no customer is in it
  await expect(plan(page).locator('[data-statement]')).toHaveCount(0)
  await step(page, 3).getByRole('button', { name: words('plan.sent', { source: 'ERP' }) }).click()
  await expect(step(page, 3).locator('[data-statement]')).toContainText('from "sales"."invoices"')
  await expect(step(page, 3).locator('[data-statement]')).not.toContainText(/0000000013|C-000013/)
  await shot(page, 'plan-sent', false)
  await plan(page).getByRole('button', { name: words('plan.question') }).click()
  await expect(plan(page).locator('[data-plan-uses]').getByRole('link', { name: 'Customer', exact: true })).toHaveAttribute('href', /\/map\/entries\?entry=thing%2Fcustomer/)
  // the other answer of this chat is there to choose
  await plan(page).locator('[data-choose-answer]').selectOption({ index: 1 })
  await expect(plan(page)).not.toHaveAttribute('data-worked-out', id!)
  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, `the plan at ${size.width} px`)
    if (size.width === 390) await shot(page, 'plan-phone', false)
  }

  // ERP takes the table away: no number comes out of Support alone
  await sources.inErp('alter table sales.invoices rename to invoices_gone')
  await say(page, 'Question two: and now?')
  await expect.poll(() => seen.filter(({ which }) => which === 'two').at(-1)?.results[0], { timeout: 90_000 }).toContain('there is no number')
  // whoever looks at an older one is not torn away from it
  await expect(plan(page).locator('[data-choose-answer] option')).toHaveCount(3, { timeout: 15_000 })
  await expect(plan(page).locator('[data-plan="ok"]')).toBeVisible()
  await plan(page).locator('[data-choose-answer]').selectOption({ index: 0 })
  await expect(plan(page).locator('[data-plan="failed"], [data-plan="refused"]')).toBeVisible({ timeout: 15_000 })
  await expect(plan(page).locator('[data-plan-message]')).toContainText('ERP')
  await expect(step(page, 5)).toContainText(words('plan.notDone'))
  await shot(page, 'plan-no', false)
  // ERP said no before the first source was asked, so Support was not asked either
  await expect(asked(page, 'Turnover of customers').first()).toBeVisible()
  await expect(asked(page, 'Turnover once more')).toHaveCount(0)

  // with the switch off the agent has no such tool, and the answer of before stands
  await setCompanyMap(page, org, false)
  await page.reload()
  await expect(answer).toBeVisible({ timeout: 60_000 })
  await expect(plan(page)).toHaveCount(0)
  // the runner hears of a switch with its next heartbeat: a turn before that still has the tools, and the platform says no to what they ask
  await expect(async () => {
    const before = seen.length
    await say(page, 'Question three: is it there?')
    await expect.poll(() => seen.length, { timeout: 30_000 }).toBeGreaterThan(before)
    await expect(page.getByText('Question three is answered.').first()).toBeVisible({ timeout: 30_000 })
    expect(seen.at(-1)!.hasMap).toBe(false)
  }).toPass({ timeout: 90_000, intervals: [5_000] })
})

test('@slow a runner that is killed while two sources work, and one whose line is away for a minute: each question has one end and no number, and the next one is right', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  consoleGuard.allow(/WebSocket|ERR_|status of (404|409|5\d\d)/)
  sources = await twoSources(page, org)
  const { erp, inErp } = sources
  const turnover = await sources.turnover(page)
  await change(page.request, org, erp, { limits: { bytes: 1e14, personDayBytes: 1e14, seconds: 60, rows: 1_000, asksWithoutEstimate: false } })

  // `ask <title>`: one question over both, and then what the agent heard of it
  const heard: string[] = []
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const title = /Please ask (\w+)/.exec(lastUserText(body))?.[1]
    const tool = offeredToolName(body, /(^|__)data_ask$/)
    if (!title || !tool) return undefined
    if (lastMessageRole(body) !== 'tool') return { toolCalls: [{ name: tool, arguments: { title, query: TURNOVER_IN_ALL } }] }
    heard.push(`${title}: ${toolResultTexts(body).at(-1)}`)
    return { content: `${title} is over.` }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  const route = new URL(project).searchParams.get('route')!
  const all = async () => (await platformClient(page.request).call('data.across.ofWorkspace', { params: { orgId: org.id, workspaceId: workspace.id }, query: {} })).items
  const stateOf = async (title: string) => (await all()).filter((one) => one.title === title).map(({ state }) => state).join()
  /** From now on ERP takes so long for its invoices. */
  const takes = (seconds: number) => inErp(`create or replace view sales.invoices as select i.* from sales.invoices_kept i${seconds > 0 ? `, (select pg_sleep(${seconds})) s` : ''}`)
  /** In a chat of its own. */
  const please = async (title: string) => (await newChat(page, project), await say(page, `Please ask ${title}`))
  const isOver = (title: string) => expect(page.getByText(`${title} is over.`).first()).toBeVisible({ timeout: 120_000 })
  const heardOf = (title: string) => heard.filter((line) => line.startsWith(`${title}:`)).join('\n')

  await inErp(`alter table sales.invoices rename to invoices_kept; create view sales.invoices as select * from sales.invoices_kept; grant select on sales.invoices to public`)
  await takes(90)
  await please('first')
  await expect.poll(() => stateOf('first'), { timeout: 90_000 }).toBe('running')
  await killRunner(page, org, workspace.id, route)
  await expect.poll(() => stateOf('first'), { timeout: 60_000 }).toBe('stopped')
  await takes(0)
  await please('second')
  await isOver('second')
  expect(heardOf('second')).toContain(turnover)

  // its line is away for a minute: the agent hears that it broke, and has no number out of it
  await takes(90)
  await please('third')
  await expect.poll(() => stateOf('third'), { timeout: 90_000 }).toBe('running')
  const container = containerOf(workspace.id)
  await withoutNetwork(workspace.id, () => holds(() => containerOf(workspace.id), container, 60_000, 'the container while its line is away'))
  await expect.poll(() => stateOf('third'), { timeout: 90_000 }).toMatch(/^(stopped|failed)$/)
  await expect.poll(() => heardOf('third'), { timeout: 90_000 }).toMatch(/broke|stopped|limit|no number|longer/)
  expect(heardOf('third')).not.toContain(turnover)
  await takes(0)
  await please('fourth')
  await isOver('fourth')
  expect(heardOf('fourth')).toContain(turnover)
  // nothing was asked twice by itself, and each has its end
  expect((await all()).map(({ title, state }) => `${title} ${state === 'failed' ? 'stopped' : state}`)).toEqual(['fourth ok', 'third stopped', 'second ok', 'first stopped'])
})
