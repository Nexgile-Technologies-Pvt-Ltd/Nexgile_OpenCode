/**
 * Words of the company map in a chat (USE-1, docs/cloud/data-questions.md, "With the company map"), with a real workspace container and a scripted model that takes the first number of a name:
 *
 * - Two approved numbers are called "turnover". The program asks back which one is meant, before anything is counted, and the agent counts that one.
 * - The choice is kept for this person: the next chat does not ask. It stands beside the chat, and after "Forget" it is asked again.
 * - With `@` a chat offers the numbers and the things of the map, and what somebody took there is asked as it is.
 * - Beside the chat stands what counted in an answer: a small picture, and each entry with its formula and who approved it.
 * - The line of the workspace is away for a minute while the word is asked back, and its runner is killed while it is: nothing was counted meanwhile, and the person is asked again. Ten times the
 *   same question gives the same number ten times, and nobody is asked a second time.
 */
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { approveAll } from './support/company-map.ts'
import { inBothThemes, newChat, panel, recordOf, say, shot } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test, type StartScriptedModel } from './support/fixtures.ts'
import { containerOf, killRunner, withoutNetwork } from './support/killed-runner.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'
import { twoSources, type TwoSources } from './support/two-sources.ts'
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

const NET = {
  kind: 'number' as const, content: {
    id: 'turnover-net', title: 'Turnover without tax', description: 'What was invoiced, less the tax.', also: ['Turnover'], object: 'invoice', formula: 'sum(amount) * 0.8', unit: 'EUR', day: 'sent_on',
    source: { kind: 'person', ref: 'Olivia Owner' }, owner: 'role:sales-head', valid: { from: '2026-01-01', until: null },
  },
}

/**
 * A model that takes the first number of a name, and goes by what the person chose when it is told. Each question of a test has a number of its own ("Question two: ...").
 * `heard`: what its tools said to it, by the question; of one that was asked several times, the last one.
 */
async function takesTheFirst(scriptedModel: StartScriptedModel) {
  const heard = new Map<string, string[]>()
  const model = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const which = /Question (\w+)/.exec(lastUserText(body))?.[1]
    const { tools, messages } = body as { tools?: unknown[]; messages: Array<{ role: string }> }
    if (!which || !tools?.length) return undefined
    const results = toolResultTexts({ messages: messages.slice(messages.findLastIndex(({ role }) => role === 'user')) })
    heard.set(which, results)
    const last = results.at(-1) ?? ''
    const call = (name: string, args: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, new RegExp(`(^|__)${name}$`))!, arguments: args }] })
    const ask = (number: string) => call('data_ask', { title: 'Turnover', query: `select ${number} from invoice` })
    if (results.length === 0) return ask(which === 'two' || which === 'ten' ? 'turnover_net' : 'turnover')
    const block = /```data-answer\n[^\n]+\n```/.exec(last)?.[0]
    if (block) return { content: `${block}\n` }
    const id = /\b[0-9a-f]{8,}\b/.exec(last)?.[0]
    if (id) return call('database_answer', { question: 'What was our turnover?', asked: id, because: 'There is one table of invoices.' })
    return results.length < 4 ? ask(last.includes('is turnover_net') ? 'turnover_net' : 'turnover') : { content: `NO CARD: ${last}` }
  }, { reply: 'Ready.' })
  return { model, heard }
}

test('@slow a word with two meanings is asked back once, and @ offers what the map has', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(420_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  sources = await twoSources(page, org)
  // by a person: a program that finds the same word takes it for the number that is there
  await platformClient(page.request).call('companyMap.create', { params: { orgId: org.id }, body: NET })
  await approveAll(page, org, ['number/turnover-net'])

  const { model: scripted, heard } = await takesTheFirst(scriptedModel)
  await shareModel(org, scripted)
  await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  await page.setViewportSize({ width: 1440, height: 900 })
  await newChat(page, project)
  const cards = page.locator('[data-answer-card]')
  const question = page.locator('[data-user-question-text]').filter({ visible: true })
  const choices = page.locator('[data-user-question-suggestion]').filter({ visible: true })

  // nobody can tell which one is meant: the program asks, and not the agent
  await say(page, 'Question one: what was our turnover?')
  await expect(question).toHaveText(en('userQuestion.whichMeaning', { word: 'Turnover' }), { timeout: 90_000 })
  await expect(page.locator('[data-user-question-kept]').filter({ visible: true })).toHaveText(en('userQuestion.meaningKept'))
  await expect(choices).toHaveCount(2)
  await expect(choices.filter({ hasText: NET.content.title })).toContainText(NET.content.description)
  await expect(choices.filter({ hasText: 'All that was invoiced.' })).toHaveCount(1)
  expect(heard.get('one') ?? []).toEqual([])
  await inBothThemes(page)
  await shot(page, 'asked-back', false)
  await choices.filter({ hasText: NET.content.title }).click()
  await expect(cards.first().locator('[data-answer-checked-number="turnover-net"]')).toBeVisible({ timeout: 90_000 })
  expect(heard.get('one')![0]).toContain('from now on in each chat of this person')

  // beside the chat: what counted, and what the word means from now on
  const counted = panel(page).locator('[data-counted-here]')
  const entry = (key: string) => counted.locator(`[data-counted-entry="${key}"]`)
  await expect(counted).toHaveAttribute('data-counted-here', '2')
  await expect(entry('number/turnover-net').locator('[data-entry-formula]')).toHaveText(NET.content.formula)
  await expect(entry('number/turnover-net').locator('[data-entry-approved-by]')).toContainText('Olivia Owner')
  const picture = counted.locator('[data-counted-picture="2"]')
  await expect(picture).toBeVisible()
  const invoice = entry('object/invoice').getByRole('button')
  await expect(invoice).toHaveAttribute('aria-expanded', 'false')
  await picture.getByRole('button', { name: /^Invoice,/ }).press('Enter')
  await expect(invoice).toHaveAttribute('aria-expanded', 'true')
  await expect(invoice).toBeFocused()
  await expect(entry('object/invoice').locator('[data-entry-description]')).toHaveText('What a customer has to pay.')
  const chosen = panel(page).locator('[data-chosen-words]')
  await expect(chosen.locator('[data-chosen-word]')).toHaveCount(1)
  await expect(chosen).toContainText(NET.content.title)
  await inBothThemes(page)
  await counted.scrollIntoViewIfNeeded()
  await shot(page, 'beside-light', false)
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'beside-dark', false)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(counted).toBeVisible()
  await expectNoSidewaysScroll(page, 'what counted at 390 px')
  await expectNoSeriousViolations(page)
  await shot(page, 'beside-phone', false)
  await page.setViewportSize({ width: 1440, height: 900 })

  // the next chat knows it
  await newChat(page, project)
  await say(page, 'Question two: what was our turnover?')
  await expect(cards.first().locator('[data-answer-checked-number="turnover-net"]')).toBeVisible({ timeout: 90_000 })
  await expect(question).toHaveCount(0)

  // what somebody takes out of the list is asked as it is, whatever the word means otherwise
  const box = page.locator('[contenteditable="true"]').first()
  await box.click()
  await page.keyboard.type('Question three: what was our @turn')
  const menu = page.locator('[data-inline-menu]')
  const offers = menu.locator('[data-selected]').filter({ hasText: en('chat.mentionMap.number') })
  await expect(offers).toHaveCount(2)
  await inBothThemes(page)
  await shot(page, 'offered', false)
  await offers.filter({ hasText: 'All that was invoiced.' }).click()
  await expect(menu).toHaveCount(0)
  await expect(box).toContainText('what was our Turnover (turnover)')
  await page.keyboard.type('please?')
  await page.keyboard.press('Enter')
  await expect(cards.nth(1).locator('[data-answer-checked-number="turnover"]')).toBeVisible({ timeout: 90_000 })
  await expect(question).toHaveCount(0)
  await expect(entry('number/turnover')).toBeVisible()

  // whoever takes the choice back is asked again
  await chosen.locator('[data-forget-word]').click()
  await expect(chosen.locator('[data-chosen-word]')).toHaveCount(0)
  await say(page, 'Question four: and the turnover once more?')
  await expect(question).toHaveText(en('userQuestion.whichMeaning', { word: 'Turnover' }), { timeout: 90_000 })
  await choices.filter({ hasText: 'All that was invoiced.' }).click()
  await expect(cards.nth(2).locator('[data-answer-checked-number="turnover"]')).toBeVisible({ timeout: 90_000 })
})

test('@slow while a word is asked back the line is away for a minute, and then the runner is killed: nothing was counted, and ten times the same question gives one number', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  consoleGuard.allow(/WebSocket|ERR_|status of (404|409|429|5\d\d)/)
  sources = await twoSources(page, org)
  const { erp } = sources
  await platformClient(page.request).call('companyMap.create', { params: { orgId: org.id }, body: NET })
  await approveAll(page, org, ['number/turnover-net'])
  const counted = async () => (await recordOf(page, org, erp)).filter(({ title }) => title === 'Turnover').length
  const before = await counted()
  const { model } = await takesTheFirst(scriptedModel)
  await shareModel(org, model)
  const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { repository: 'shop-demo' })
  const project = page.url()
  const route = new URL(project).searchParams.get('route')!
  const cards = page.locator('[data-answer-card]')
  const question = page.locator('[data-user-question-text]').filter({ visible: true })
  const net = page.locator('[data-user-question-suggestion]').filter({ visible: true, hasText: NET.content.title })
  const isAsked = () => expect(question).toHaveText(en('userQuestion.whichMeaning', { word: 'Turnover' }), { timeout: 90_000 })
  const isNet = (nth: number) => expect(cards.nth(nth).locator('[data-answer-checked-number="turnover-net"]')).toBeVisible({ timeout: 90_000 })

  // the line is away: the question waits, and the answer counts
  await newChat(page, project)
  await say(page, 'Question one: what was our turnover?')
  await isAsked()
  const container = containerOf(workspace.id)
  await withoutNetwork(workspace.id, () => holds(() => containerOf(workspace.id), container, 60_000, 'the container while its line is away'))
  await isAsked()
  // an answer that did not get through says so and leaves the question where it is, so the person presses once more
  consoleGuard.allow('[request-answer] The answer was not sent')
  await expect(async () => {
    if (await net.isVisible()) await net.click({ timeout: 2_000 })
    await expect(question).toHaveCount(0, { timeout: 5_000 })
  }).toPass({ timeout: 90_000 })
  await isNet(0)
  expect(await counted()).toBe(before + 1)

  // the runner dies before the person answered
  await panel(page).locator('[data-forget-word]').click()
  await expect(panel(page).locator('[data-chosen-word]')).toHaveCount(0)
  await newChat(page, project)
  await say(page, 'Question one: what was our turnover?')
  await isAsked()
  const chat = page.url()
  await killRunner(page, org, workspace.id, route)
  await page.goto(chat)
  await expect(page.getByText('Question one: what was our turnover?').first()).toBeVisible({ timeout: 60_000 })
  await expect(cards).toHaveCount(0)
  await shot(page, 'asked-back-killed', false)
  expect(await counted()).toBe(before + 1)
  await say(page, 'Question one: what was our turnover?')
  await isAsked()
  await net.click()
  await isNet(0)

  // nobody is asked again, and each of them is the same: five more in this chat, and five in another one (a chat shows its last 20 turns)
  const numbers: string[] = []
  const five = async (from: number) => {
    for (let nth = from; nth < from + 5; nth++) {
      await say(page, 'Question ten: what was our turnover?')
      await isNet(nth)
      await expect(page.getByRole('button', { name: en('chat.stopResponse') })).toHaveCount(0, { timeout: 60_000 })
    }
    numbers.push(...await cards.locator('[data-answer-number]').allTextContents())
  }
  await five(1)
  await newChat(page, project)
  await five(0)
  await expect(question).toHaveCount(0)
  expect([numbers.length, new Set(numbers).size], numbers.join(' | ')).toEqual([11, 1])
  expect(await counted()).toBe(before + 12)
})
