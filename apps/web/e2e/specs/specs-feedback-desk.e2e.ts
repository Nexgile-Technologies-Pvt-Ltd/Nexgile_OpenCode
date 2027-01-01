/**
 * FDB-2, the Feedback screen that begins with the question "What should happen?", on the local stack (a fresh organisation per
 * test, SPC-16's `specsTeam`):
 *
 * - Four themes are decided in four ways: raised, put off with a reason and a day, a requirement begun, built now. A slow server
 *   (3 seconds) and two presses make one decision, the page says that it waits, and the focus goes on to what was decided. Of two
 *   people who press at the same moment the second reads what the first decided. A reload and a second tab show the same; What
 *   was decided lists each with its person, day and reason; a decision can be taken again, and kept.
 * - The numbers of people and weeks are those of the messages behind them, also in the table for screen readers.
 * - An item that is finished while the page is open, or while an answer is on its way; a message that arrives meanwhile; a theme
 *   that is archived meanwhile.
 * - A message is dragged onto a theme, moved with its menu, several at once into a new theme, declined, taken out, each with Undo;
 *   one that somebody changed meanwhile stays where it is and is counted.
 * - While the agent sorts by itself, the foot of the list says how many of its proposals wait and leads to them; one yes there puts
 *   the message into its theme. The agent works in a runner container: without them the foot says that it is on and claims nothing.
 * - A Viewer reads and has no control; for whom has only a part of the project and for another organisation there is no Feedback.
 * - A project without a message says how feedback arrives. The list of all messages, its filters and every older link still open;
 *   everything else that can be done is in the two menus and in More.
 * - With a repository and runner containers (`NEXGILE_DEV_RUNNERS=provider`; skipped without): Fix it now opens Run in cloud with what
 *   it may cost, nothing runs when that is closed, and started there the run is the item's, and the theme leads to it.
 * - No serious or critical axe issue in light and dark; 1440 and 1280 pixels, 200 % zoom, and 390 and 320 with a finger, without a
 *   sideways scroll; at 1440 by 900 the question, the answers, three messages and the weeks are seen without a scroll.
 * What each answer changes, who is told and asked, the limits and the rights in full are in
 * `apps/platform-api/src/feedback/__tests__/theme-answers.integration.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import { isPlatformApiError, type FeedbackItem, type GiveThemeAnswerInput, type PlatformClient, type Theme, type ThemeAnswerGiven, type ThemeDetail, type WorkItemDetail } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, startThreadsWithoutAsking } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { holds } from '../support/waits.ts'
import { createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { shareConnection } from './support/chat-turns.ts'
import { dragOnDesk } from './support/drag.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const SECOND = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
/** Somebody of another organisation (globex-dev). */
const OUTSIDER = 'member@globex.test'

/** Markup that would run if it were ever made into elements. */
const MARKUP = '<img src=x onerror="window.__fbHit=1">'
const WORLD = 'שלום עולם 👩‍💻 مرحبا'

const deskPath = (team: SpecsTeam, key: string, rest = '') => `${specsPaths.project(team.orgSlug, key)}/feedback${rest}`
const themeLine = (page: Page, key: string) => page.locator(`[data-desk-theme="${key}"]`)
const newLine = (page: Page, key: string) => page.locator(`[data-desk-new="${key}"]`)
const pane = (page: Page, key: string) => page.locator(`[data-theme-page="${key}"]`)
const report = (page: Page, key: string) => page.locator(`[data-desk-report="${key}"]`)
const answer = (page: Page, name: GiveThemeAnswerInput['answer']) => page.locator(`[data-desk-answer="${name}"]`)
const decision = (page: Page) => page.locator('[data-desk-decision]')
const notice = (page: Page) => page.locator('[data-desk-moved]')
const action = (page: Page, id: string) => page.locator(`[data-desk-action="${id}"]`)
const day = (iso: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

interface Desk {
  team: SpecsTeam
  key: string
  projectId: string
  client: PlatformClient
  theme(title: string): Promise<Theme>
  item(title: string, more?: Record<string, unknown>): Promise<WorkItemDetail>
  /** Sends a message, and puts it into a theme. */
  say(words: string, theme?: Theme | null, as?: string): Promise<FeedbackItem>
  asksFor(theme: Theme, item: WorkItemDetail): Promise<void>
  themeOf(theme: Theme): Promise<ThemeDetail>
  answersOf(theme: Theme): Promise<ThemeAnswerGiven[]>
}

/** A project, and the people of `roles` in it. */
async function deskOf(team: SpecsTeam, key: string, roles: Record<string, 'editor' | 'viewer'>): Promise<Desk> {
  const project = await createProject(team, { name: `Storefront ${key}`, key })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const { orgId } = team
  const at = { orgId, projectId: project.id }
  return {
    team,
    key,
    projectId: project.id,
    client,
    theme: async (title) => (await client.call('specs.themes.create', { params: at, body: { title } })).theme,
    item: (title, more = {}) => client.call('specs.workItems.create', { params: at, body: { title, ...more } }),
    async say(words, theme = null, as) {
      const by = as ? clientOf(team, team.people[as]!) : client
      const sent = await by.call('specs.feedback.submit', { params: at, body: { title: words.slice(0, 200), body: words } })
      const { item } = await client.call('specs.feedback.get', { params: { orgId, itemId: sent.item.id } })
      if (!theme) return item
      return (await client.call('specs.feedback.update', { params: { orgId, itemId: item.id }, body: { themeId: theme.id, updatedAt: item.updatedAt } })).item
    },
    asksFor: async (theme, item) => void (await client.call('specs.feedbackLinks.create', { params: { orgId }, body: { fromKind: 'theme', fromId: theme.id, toKind: 'work_item', toId: item.id } })),
    themeOf: async (theme) => (await client.call('specs.themes.get', { params: { orgId, themeId: theme.id } })).theme,
    answersOf: async (theme) => (await client.call('specs.themeAnswers.list', { params: { orgId, themeId: theme.id } })).items,
  }
}

/** Opens a theme (or the first one that the page shows by itself) and waits until its question stands there. */
async function openTheme(page: Page, d: Desk, key: string, rest = `/themes/${key}`): Promise<void> {
  await openShown(page, d.team, deskPath(d.team, d.key, rest), pane(page, key).locator('[data-desk-question]'))
}

/** Holds each answer that the page sends until `go` is called, and counts them. */
async function holdAnswers(page: Page): Promise<{ sent(): number; go(): void }> {
  let sent = 0
  let go = () => {}
  const until = new Promise<void>((resolve) => (go = resolve))
  await page.route('**/themes/*/answers', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    sent++
    await until
    await route.continue()
  })
  return { sent: () => sent, go }
}

const refusedWith = async (run: Promise<unknown>) => run.then(() => 200, (e: unknown) => (isPlatformApiError(e) ? e.status : Promise.reject(e)))

async function menuOf(page: Page, menu: Locator, id: string): Promise<void> {
  // it is seen while the pointer or the focus is at its line
  await menu.focus()
  await page.keyboard.press('Enter')
  await action(page, id).click()
}

test('FDB-2: four themes are decided in four ways, each once and with its record; of two people at the same moment the second reads what the first decided', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: SECOND, orgRole: 'editor' }])
  const d = await deskOf(team, 'DSF', { [EDITOR]: 'editor', [SECOND]: 'editor' })
  const basket = await d.item('Keep the basket for signed-in people', { assigneeId: userIdOf(team, SECOND), priority: 'high' })
  const lost = await d.theme('Baskets are lost between devices')
  const pay = await d.theme('Payment gives up too early')
  const price = await d.theme('Prices change on the last page')
  const dark = await d.theme('A dark mode')
  await d.asksFor(lost, basket)
  await d.say(`My eyes hurt at night. ${MARKUP}`, dark)
  for (const [words, as] of [['My basket was empty on my laptop.', undefined], ['Third time that I search everything again.', EDITOR], ['My wife put things in, I could not see them.', SECOND], ['It was gone in the train too.', undefined]] as const) await d.say(words, lost, as)
  await d.say('The payment stopped after five seconds.', pay, EDITOR)
  await d.say('It said 79 and then 89.', price)
  await expect.poll(async () => (await d.themeOf(lost)).look.verdict?.verdict, { timeout: 120_000 }).toBe('known_gap')

  const editor = team.people[EDITOR]!.page
  const second = team.people[SECOND]!.page

  // the page opens on the theme that most people wrote about, and its address stays the one of Feedback
  await openTheme(editor, d, lost.key, '')
  expect(new URL(editor.url()).pathname).toBe(deskPath(team, d.key))
  await expect(themeLine(editor, lost.key).locator('[aria-current="page"]')).toHaveCount(1)
  await expect(themeLine(editor, lost.key).locator('[data-desk-people]')).toHaveText('3 people, 3 this week')
  await expect(themeLine(editor, lost.key).locator('[data-desk-cover]')).toHaveText(en('specs.feedback.desk.cover.planned', { key: basket.key }))
  await expect(editor.locator('[data-desk-verdict="known_gap"]')).toContainText(en('specs.feedback.desk.verdict.knownGap'))
  await expect(editor.locator('[data-desk-verdict="known_gap"]')).toContainText(`${basket.key} asks for it`)
  // four answers in one group; the one the agent would take is marked and not pressed
  await expect(editor.getByRole('group', { name: en('specs.feedback.desk.question') }).getByRole('button')).toHaveCount(4)
  await expect(editor.locator('[data-desk-suggested]')).toHaveAttribute('data-desk-answer', 'raise')
  await expect(answer(editor, 'raise')).toHaveAccessibleDescription(en('specs.feedback.desk.suggested'))
  await expect(answer(editor, 'raise')).toContainText(en('specs.feedback.desk.answer.raise.title', { key: basket.key }))
  await expect(decision(editor)).toHaveCount(0)
  expect(await d.answersOf(lost)).toEqual([])

  // what people said and how often: the messages behind them, in the bars and in the table for those who do not see them
  await expect(editor.locator('[data-desk-said="4"] [data-desk-report]')).toHaveCount(4)
  await expect(editor.locator('[data-desk-often="3"] [data-desk-often-total]')).toHaveText('3 people in all, 4 messages')
  const weeks = editor.getByRole('table', { name: en('specs.feedback.desk.often.caption') })
  await expect(weeks.getByRole('row')).toHaveCount(9)
  await expect(weeks.getByRole('row').last()).toContainText('3')
  await expect(editor.locator('[data-desk-week]')).toHaveCount(8)
  await expect(editor.locator(`[data-desk-connected-row="item:${basket.key}"]`)).toContainText('Keep the basket for signed-in people')

  // raise: the server takes three seconds, and the button is pressed three times
  const slow = await holdAnswers(editor)
  await answer(editor, 'raise').focus()
  await editor.keyboard.press('Enter')
  // (`force`: a person presses a button that waits all the same, and the test runner would not)
  await answer(editor, 'raise').click({ force: true })
  await answer(editor, 'write').click({ force: true })
  await expect(editor.locator('[data-desk-answers]')).toHaveAttribute('aria-busy', 'true')
  await expect(editor.getByRole('status').filter({ hasText: en('specs.pieces.waiting') })).toHaveCount(1)
  await holds(() => slow.sent(), 1, 3_000, 'how often it was sent')
  await expect(decision(editor)).toHaveCount(0)
  slow.go()
  await expect(decision(editor)).toHaveAttribute('data-desk-decision', 'raise')
  await expect(decision(editor)).toContainText(en('specs.feedback.desk.decision.raise', { key: basket.key }))
  await expect(decision(editor).locator('[data-desk-decision-by]')).toContainText('Eddie Editor')
  await expect(editor.locator('[data-desk-answers]')).toHaveCount(0)
  // the button that was pressed is gone, and the focus is at what was decided
  await expect.poll(() => editor.evaluate(() => Boolean(document.activeElement?.closest('[data-desk-decision]')))).toBe(true)
  await editor.unroute('**/themes/*/answers')
  expect(slow.sent()).toBe(1)
  expect((await d.client.call('specs.workItems.get', { params: { orgId: team.orgId, key: basket.key } })).priority).toBe('urgent')
  expect((await d.answersOf(lost)).map((a) => [a.answer, a.workItem?.key, a.decidedBy?.userId])).toEqual([['raise', basket.key, userIdOf(team, EDITOR)]])
  // whoever builds it is told why
  await expect.poll(async () => JSON.stringify(await clientOf(team, team.people[SECOND]!).call('me.notifications.list', { query: { orgId: team.orgId } })), { timeout: 30_000 }).toContain(basket.key)

  // two people at the same moment: the first puts it off, the second wanted a requirement
  await openTheme(second, d, pay.key)
  const late = await holdAnswers(second)
  await answer(second, 'write').click()
  await expect.poll(() => late.sent()).toBe(1)
  await themeLine(editor, pay.key).getByRole('link').click()
  await expect(pane(editor, pay.key)).toBeVisible()
  await answer(editor, 'not_now').click()
  const reason = editor.locator('[data-desk-reason]')
  await expect(reason).toBeFocused()
  await editor.keyboard.press('Escape')
  await expect(reason).toHaveCount(0)
  await answer(editor, 'not_now').click()
  await editor.locator('[data-desk-not-now-give]').click()
  await expect(editor.getByText(en('specs.feedback.desk.notNow.reasonNeeded'))).toBeVisible()
  await expect(reason).toBeFocused()
  const lookAgainOn = await editor.locator('[data-desk-day]').inputValue()
  const ahead = (Date.parse(`${lookAgainOn}T00:00:00Z`) - Date.now()) / 86_400_000
  expect(ahead > 26 && ahead <= 31, `a month ahead: ${lookAgainOn}`).toBe(true)
  await reason.fill(`Most people pay by card. ${MARKUP}`)
  await editor.locator('[data-desk-day]').fill('2020-01-01')
  await editor.locator('[data-desk-not-now-give]').click()
  await expect(editor.getByText(en('specs.feedback.desk.notNow.dayWrong'))).toBeVisible()
  await expect(editor.locator('[data-desk-day]')).toBeFocused()
  expect(await d.answersOf(pay)).toEqual([])
  await editor.locator('[data-desk-day]').fill(lookAgainOn)
  await editor.locator('[data-desk-not-now-give]').click()
  await expect(decision(editor)).toHaveAttribute('data-desk-decision', 'not_now')
  await expect(decision(editor)).toContainText(day(lookAgainOn))
  await expect(decision(editor).locator('[data-desk-decision-reason]')).toHaveText(`Most people pay by card. ${MARKUP}`)
  await expect(themeLine(editor, pay.key).locator('[data-desk-cover]')).toContainText(day(lookAgainOn).replace(/, \d+$/, ''))
  team.people[SECOND]!.consoleGuard.allow(/\/themes\/[0-9a-f-]+\/answers$/)
  late.go()
  await expect(second.getByText(en('specs.feedback.desk.meanwhile'))).toBeVisible()
  await expect(decision(second)).toHaveAttribute('data-desk-decision', 'not_now')
  await expect(decision(second)).toContainText('Eddie Editor')
  await second.unroute('**/themes/*/answers')
  expect((await d.answersOf(pay)).map((a) => a.answer)).toEqual(['not_now'])

  // write: a requirement is begun, and the page leads there
  await openTheme(editor, d, price.key)
  await answer(editor, 'write').click()
  await expect(decision(editor)).toHaveAttribute('data-desk-decision', 'write')
  await expect(decision(editor).locator('[data-desk-made]')).toHaveText(en('specs.feedback.desk.decision.openSpec'))
  await decision(editor).locator('[data-desk-made]').click()
  await expect(editor.locator('[data-spec-page]')).toBeVisible({ timeout: 30_000 })
  await editor.goBack()
  await expect(decision(editor)).toHaveAttribute('data-desk-decision', 'write')

  // fix it now: a work item is made, and what it costs is asked before anything runs
  await openTheme(editor, d, dark.key)
  await expect(answer(editor, 'raise')).toHaveCount(0)
  await expect(answer(editor, 'fix')).toContainText(en('specs.feedback.desk.answer.fix.new.may'))
  await answer(editor, 'fix').click()
  const run = editor.locator('dialog[data-settings-dialog="run-in-cloud"]')
  await expect(run).toBeVisible({ timeout: 30_000 })
  // the window names the item by its key only: what it is about stands above, in the words of who wrote (QAL-1)
  await expect(run.locator('[data-run-lead="1"]')).toContainText('A dark mode')
  await expect(run.locator('[data-run-lead]')).toContainText(`My eyes hurt at night. ${MARKUP}`)
  await expectNoSeriousViolations(editor)
  await editor.keyboard.press('Escape')
  await expect(run).toHaveCount(0)
  await expect(decision(editor)).toHaveAttribute('data-desk-decision', 'fix')
  const [fixed] = await d.answersOf(dark)
  const made = await d.client.call('specs.workItems.get', { params: { orgId: team.orgId, key: fixed!.workItem!.key } })
  // nobody said yet what the theme is: what has to be fixed is a fault
  expect(made).toMatchObject({ title: 'A dark mode', type: 'bug' })
  expect((await d.client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: made.key }, query: {} })).runs).toEqual([])
  await editor.locator('[data-desk-start]').click()
  await expect(run).toBeVisible({ timeout: 30_000 })
  await editor.keyboard.press('Escape')
  await expect(themeLine(editor, dark.key).locator('[data-desk-cover]')).toHaveText(en('specs.feedback.desk.cover.planned', { key: made.key }))

  // the same after a reload, and in a second tab
  await reloadShown(editor, team, decision(editor))
  await expect(decision(editor)).toContainText(en('specs.feedback.desk.decision.fix', { key: made.key }))
  const tab = await editor.context().newPage()
  await openShown(tab, team, deskPath(team, d.key, `/themes/${pay.key}`), decision(tab))
  await expect(decision(tab)).toContainText('Most people pay by card.')

  // decide again: the question opens with the decision still there; it can be kept, and another one replaces it in the open tab too
  await themeLine(editor, pay.key).getByRole('link').click()
  await expect(pane(editor, pay.key)).toBeVisible()
  await editor.locator('[data-desk-again]').click()
  await expect(editor.locator('[data-desk-answers]')).toBeVisible()
  await expect(decision(editor)).toBeVisible()
  await editor.locator('[data-desk-keep]').click()
  await expect(editor.locator('[data-desk-answers]')).toHaveCount(0)
  // what is half written in the open tab then is there again when the question is opened again
  const reasonInTab = tab.locator('[data-desk-not-now] textarea')
  await tab.locator('[data-desk-again]').click()
  await answer(tab, 'not_now').click()
  await reasonInTab.fill('The bank answers next week')
  await editor.locator('[data-desk-again]').click()
  await answer(editor, 'write').click()
  await expect(decision(editor)).toHaveAttribute('data-desk-decision', 'write')
  await expect(decision(tab)).toHaveAttribute('data-desk-decision', 'write', { timeout: 30_000 })
  await expect(reasonInTab).toHaveCount(0)
  await tab.locator('[data-desk-again]').click()
  await answer(tab, 'not_now').click()
  await expect(reasonInTab).toHaveValue('The bank answers next week')
  await tab.close()

  // the record: both decisions with their person and the reason, the newest first
  await menuOf(editor, editor.locator(`[data-desk-theme-menu="${pay.key}"]`), 'history')
  const history = editor.locator('dialog[data-settings-dialog="theme-history"]')
  await expect(history.locator('[data-desk-history-row="write"], [data-desk-history-row="not_now"]')).toHaveCount(2)
  await expect(history.locator('[data-desk-history-row]').first()).toHaveAttribute('data-desk-history-row', 'write')
  await expect(history.locator('[data-desk-history-row="not_now"]')).toContainText('Eddie Editor')
  await expect(history.locator('[data-desk-history-row="not_now"]')).toContainText(`Most people pay by card. ${MARKUP}`)
  await expectNoSeriousViolations(editor)
  await editor.keyboard.press('Escape')
  await expect(history).toHaveCount(0)
  expect(await editor.evaluate(() => (window as unknown as { __fbHit?: number }).__fbHit ?? 0)).toBe(0)
})

test('FDB-2: what changes while the page is open: a message arrives, the item is finished, also while an answer is on its way, and the theme is archived', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const d = await deskOf(team, 'DSC', { [EDITOR]: 'editor' })
  const theme = await d.theme('The search forgets my words')
  const item = await d.item('Keep the words of a search')
  await d.asksFor(theme, item)
  await d.say('I typed it three times.', theme)
  await expect.poll(async () => (await d.themeOf(theme)).look.verdict?.verdict, { timeout: 120_000 }).toBe('known_gap')
  const page = team.people[EDITOR]!.page
  await openTheme(page, d, theme.key)
  await expect(page.locator('[data-desk-news-none]')).toHaveText(en('specs.feedback.desk.news.none'))

  // a message arrives: it stands in the list, and one that is sorted counts in the theme at once
  const arrived = await d.say('Where did my words go?')
  await expect(newLine(page, arrived.key)).toContainText('Where did my words go?', { timeout: 30_000 })
  await expect(newLine(page, arrived.key).locator('[data-desk-way="member"]')).toContainText(en('specs.feedback.source.member'))
  const sorted = await d.say('Gone after I went back.', theme, EDITOR)
  await expect(report(page, sorted.key)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-desk-often="2"]')).toBeVisible()
  await expect(themeLine(page, theme.key).locator('[data-desk-people]')).toHaveText('2 people, 2 this week')

  // the item is finished while the answer that raises it is on its way: nothing is decided, and the page says why
  const held = await holdAnswers(page)
  await answer(page, 'raise').click()
  await expect.poll(() => held.sent()).toBe(1)
  const now = await d.client.call('specs.workItems.get', { params: { orgId: team.orgId, key: item.key } })
  await d.client.call('specs.workItems.update', { params: { orgId: team.orgId, key: item.key }, body: { status: 'done', version: now.version } })
  team.people[EDITOR]!.consoleGuard.allow(/\/themes\/[0-9a-f-]+\/answers$/)
  held.go()
  await expect(page.getByText(en('specs.feedback.desk.errors.itemClosed'))).toBeVisible()
  await expect(decision(page)).toHaveCount(0)
  // the finished item can no longer be raised; the other answers are there
  await expect(answer(page, 'raise')).toHaveCount(0, { timeout: 30_000 })
  await expect(answer(page, 'fix')).toBeVisible()
  await expect(themeLine(page, theme.key).locator('[data-desk-cover]')).toHaveText(en('specs.feedback.desk.cover.done', { key: item.key }))
  expect(await d.answersOf(theme)).toEqual([])
  await page.unroute('**/themes/*/answers')

  // archived meanwhile: refused in words, and the page has no answers any more
  const again = await holdAnswers(page)
  await answer(page, 'write').click()
  await expect.poll(() => again.sent()).toBe(1)
  await d.client.call('specs.themes.update', { params: { orgId: team.orgId, themeId: theme.id }, body: { status: 'archived' } })
  again.go()
  await expect(page.locator('[data-desk-archived]')).toHaveText(en('specs.feedback.desk.archived'), { timeout: 30_000 })
  await expect(page.locator('[data-desk-answers]')).toHaveCount(0)
  await expect(themeLine(page, theme.key)).toHaveCount(0)
  expect(await d.answersOf(theme)).toEqual([])
  await page.unroute('**/themes/*/answers')

  // the server cannot be reached: the page says so, and the same press works afterwards, once
  const other = await d.theme('A dark mode')
  await openTheme(page, d, other.key)
  team.people[EDITOR]!.consoleGuard.allow(/ERR_FAILED|Failed to fetch|\/answers/)
  await page.route('**/themes/*/answers', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()))
  await answer(page, 'write').click()
  await expect(page.locator('[data-desk-question] [data-feedback-problem]')).toHaveCount(1)
  await expect(page.locator('.web-request-error')).toContainText(en('specs.project.errors.offline'))
  // it can be pressed again
  await expect(answer(page, 'write')).not.toHaveAttribute('aria-disabled')
  await expect(decision(page)).toHaveCount(0)
  await page.unroute('**/themes/*/answers')
  await answer(page, 'write').click()
  await expect(decision(page)).toHaveAttribute('data-desk-decision', 'write')
  expect(await d.answersOf(other)).toHaveLength(1)
})

test('FDB-2: messages are dragged onto a theme, moved with the menu, several at once, declined and taken out, each with Undo; one that somebody changed meanwhile stays', async ({ browser, specsTeam }) => {
  test.setTimeout(280_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const d = await deskOf(team, 'DSM', { [EDITOR]: 'editor' })
  const { orgId } = team
  const basket = await d.theme('Baskets are lost')
  const pay = await d.theme('Ways to pay')
  const inBasket = await d.say('My basket was empty.', basket)
  const [first, second, third, fourth] = [await d.say('Please add a wallet.'), await d.say('Pay by invoice?'), await d.say('Buy cheap watches'), await d.say('Another empty basket')]
  const stored = async (item: FeedbackItem) => {
    const { item: now } = await d.client.call('specs.feedback.get', { params: { orgId, itemId: item.id } })
    return [now.theme?.key ?? null, now.status]
  }
  const page = team.people[EDITOR]!.page
  await openTheme(page, d, basket.key)
  const address = page.url()
  await expect(page.locator('[data-desk-new]')).toHaveCount(4)

  // dragged onto a theme: it moves, and letting go opens nothing
  await dragOnDesk(newLine(page, first!.key).getByRole('link'), themeLine(page, pay.key))
  await expect(notice(page)).toContainText(en('specs.feedback.desk.move.moved_one', { count: 1, theme: pay.key }))
  await expect(newLine(page, first!.key)).toHaveCount(0)
  expect(await stored(first!)).toEqual([pay.key, 'triaged'])
  expect(page.url()).toBe(address)
  await expect(themeLine(page, pay.key).locator('[data-desk-people]')).toHaveText('1 person, 1 this week')
  await page.locator('[data-desk-undo]').click()
  await expect(notice(page)).toHaveText(en('specs.feedback.desk.move.undone_one', { count: 1 }))
  await expect(newLine(page, first!.key)).toBeVisible()
  expect(await stored(first!)).toEqual([null, 'new'])
  // it goes by itself, but not from under the pointer
  await notice(page).hover()
  await holds(() => notice(page).count(), 1, 12_000, 'the notice under the pointer')
  await themeLine(page, pay.key).hover()
  await expect(notice(page)).toHaveCount(0, { timeout: 12_000 })

  // let go beside every theme: nothing happens
  const line = (await newLine(page, first!.key).boundingBox())!
  await page.mouse.move(line.x + line.width / 2, line.y + line.height / 2)
  await page.mouse.down()
  await page.mouse.move(line.x + line.width + 400, line.y, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('[data-desk-overlay]')).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
  expect(await stored(first!)).toEqual([null, 'new'])

  // with the keyboard alone: the menu, the theme, Move
  await menuOf(page, page.locator(`[data-desk-new-menu="${fourth!.key}"]`), 'move')
  const dialog = page.locator('dialog[data-settings-dialog="move-feedback"]')
  await expect(dialog).toBeVisible()
  await expect(page.locator('[data-desk-move-give]')).toBeDisabled()
  await expectNoSeriousViolations(page)
  await page.locator('[data-desk-move-to]').selectOption({ label: `${basket.title} (${basket.key})` })
  await page.locator('[data-desk-move-give]').press('Enter')
  await expect(notice(page)).toContainText(en('specs.feedback.desk.move.moved_one', { count: 1, theme: basket.key }))
  await expect(report(page, fourth!.key)).toBeVisible()
  expect(await stored(fourth!)).toEqual([basket.key, 'triaged'])

  // several at once into a new theme; one of them was changed by somebody else after the page showed it
  // "Choose several" shows the boxes in all rows before anybody is at one of them (QAL-1), and takes them away again
  const several = page.locator('[data-desk-choose-several]')
  const box = page.locator(`[data-desk-choose="${first!.key}"]`)
  const isShown = () => box.evaluate((el) => getComputedStyle(el).opacity)
  await page.mouse.move(2, 2)
  await several.focus()
  expect(await isShown()).toBe('0')
  await several.press('Enter')
  await expect(several).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(isShown).toBe('1')
  await expectNoSeriousViolations(page)
  await several.press('Enter')
  await expect(several).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(isShown).toBe('0')
  await several.press('Enter')
  await box.check()
  await expect(several).toHaveCount(0)
  await page.locator(`[data-desk-choose="${second!.key}"]`).check()
  await page.locator(`[data-desk-choose="${third!.key}"]`).check()
  await expect(page.locator('[data-desk-chosen="3"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.locator(`[data-desk-choose="${third!.key}"]`).uncheck()
  await expect(page.locator('[data-desk-chosen="2"]')).toBeVisible()
  await page.locator('[data-desk-move-chosen]').click()
  await expect(dialog).toContainText(en('specs.feedback.desk.move.title_other', { count: 2 }))
  await page.locator('[data-desk-move-to]').selectOption('new')
  await page.locator('[data-desk-move-title]').fill('Other ways to pay')
  const { item: seen } = await d.client.call('specs.feedback.get', { params: { orgId, itemId: second!.id } })
  await d.client.call('specs.feedback.update', { params: { orgId, itemId: second!.id }, body: { status: 'triaged', updatedAt: seen.updatedAt } })
  team.people[EDITOR]!.consoleGuard.allow(/\/feedback\/[0-9a-f-]+$/)
  await page.locator('[data-desk-move-give]').click()
  await expect(notice(page)).toContainText(en('specs.feedback.desk.move.conflicts_one', { count: 1 }))
  await expect(notice(page)).toHaveAttribute('data-desk-moved', '1')
  await holds(() => notice(page).count(), 1, 12_000, 'the notice that one was not moved')
  await page.locator('[data-desk-dismiss]').click()
  await expect(notice(page)).toHaveCount(0)
  const made = (await d.client.call('specs.themes.list', { params: { orgId, projectId: d.projectId }, query: {} })).items.find((t) => t.title === 'Other ways to pay')!
  expect(await stored(first!)).toEqual([made.key, 'triaged'])
  expect(await stored(second!)).toEqual([null, 'triaged'])
  await expect(newLine(page, second!.key)).toHaveCount(0)
  await expect(page.locator('[data-desk-chosen]')).toHaveCount(0)
  await expect(page.locator('[data-desk-choose-several][aria-pressed="true"]')).toHaveCount(0)
  await expect(themeLine(page, made.key)).toBeVisible()

  // declined, and back
  await menuOf(page, page.locator(`[data-desk-new-menu="${third!.key}"]`), 'decline')
  await expect(notice(page)).toContainText(en('specs.feedback.desk.move.declined_one', { count: 1 }))
  expect(await stored(third!)).toEqual([null, 'declined'])
  await page.locator('[data-desk-undo]').click()
  await expect(newLine(page, third!.key)).toBeVisible()
  expect(await stored(third!)).toEqual([null, 'new'])

  // taken out of its theme: it waits to be sorted again, and Undo puts it back
  await menuOf(page, page.locator(`[data-desk-report-menu="${inBasket.key}"]`), 'take-out')
  await expect(notice(page)).toContainText(en('specs.feedback.desk.move.takenOut_one', { count: 1 }))
  await expect(newLine(page, inBasket.key)).toBeVisible()
  await expect(report(page, inBasket.key)).toHaveCount(0)
  expect(await stored(inBasket)).toEqual([null, 'new'])
  await page.locator('[data-desk-undo]').click()
  await expect(report(page, inBasket.key)).toBeVisible()
  expect(await stored(inBasket)).toEqual([basket.key, 'triaged'])

  // somebody has read down the theme, and the page scrolls once more during the drag: the list stays, and a theme takes what is over it
  const scrolled = (top: number) => page.locator('[data-desk-pane]').evaluate((pane, top) => {
    let part = pane.parentElement!
    while (!(part.scrollHeight > part.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(part).overflowY))) part = part.parentElement!
    part.scrollTop = top
    return part.scrollTop
  }, top)
  await page.setViewportSize({ width: 1280, height: 620 })
  expect(await scrolled(10_000)).toBeGreaterThan(100)
  await newLine(page, third!.key).getByRole('link').hover()
  await page.mouse.down()
  const lifted = (await newLine(page, third!.key).boundingBox())!
  await page.mouse.move(lifted.x + 60, lifted.y - 10, { steps: 4 })
  await expect(page.locator('[data-desk-overlay]')).toBeVisible()
  await scrolled(20)
  await expect(async () => {
    const { x, y, width, height } = (await themeLine(page, pay.key).boundingBox())!
    await page.mouse.move(x + width / 2, y + height / 2, { steps: 4 })
    await expect(themeLine(page, pay.key)).toHaveAttribute('data-desk-over', '', { timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
  await page.mouse.up()
  await expect(notice(page)).toContainText(en('specs.feedback.desk.move.moved_one', { count: 1, theme: pay.key }))
  expect(await stored(third!)).toEqual([pay.key, 'triaged'])
  await page.locator('[data-desk-undo]').click()
  await expect(newLine(page, third!.key)).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 720 })

  // a message of the open theme is dragged onto another one, by its handle
  await report(page, inBasket.key).hover()
  await dragOnDesk(page.locator(`[data-desk-grip="${inBasket.key}"]`), themeLine(page, pay.key))
  await expect(report(page, inBasket.key)).toHaveCount(0)
  expect(await stored(inBasket)).toEqual([pay.key, 'triaged'])

  // a message beside the list: every action of its page is there, and what is changed shows in the list
  await newLine(page, third!.key).getByRole('link').click()
  await expect(page.locator(`[data-feedback-item="${third!.key}"]`)).toBeVisible()
  await expect(page.locator('[data-desk-list]')).toBeVisible()
  await expect(newLine(page, third!.key).locator('[aria-current="page"]')).toHaveCount(1)
  await expect(page.locator('[data-feedback-history]')).toBeVisible()
  await expectNoSeriousViolations(page)

  // moved into a new theme while it is open: the message names that theme at once
  const chosen = page.locator('[data-feedback-set-theme] option:checked')
  await expect(chosen).toHaveText(en('specs.feedback.filters.noTheme'))
  await menuOf(page, page.locator(`[data-desk-new-menu="${third!.key}"]`), 'move')
  await page.locator('[data-desk-move-to]').selectOption('new')
  await page.locator('[data-desk-move-title]').fill('Offers of others')
  await page.locator('[data-desk-move-give]').click()
  await expect(chosen).toContainText('Offers of others')
})

test('FDB-2: the agent sorts by itself: a message has a proposal soon, the list says that it waits and leads to it, and one yes puts the message into its theme', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const model = await scriptedModel((body) => {
    const item = /feedback: (FB-\d+)/.exec(allMessagesText(body))?.[1]
    if (!item) return undefined
    if (toolResultTexts(body).length > 0) return { content: 'I proposed a theme.' }
    return { toolCalls: [{ name: offeredToolName(body, /triage_feedback$/)!, arguments: { project: 'DSS', item, theme: 'THM-1', quote: 'basket was empty' } }] }
  }, { reply: 'Nothing to do.' })
  const team = await specsTeam(browser, [])
  await shareConnection(team, model)
  const d = await deskOf(team, 'DSS', {})
  const theme = await d.theme('Baskets are lost')
  const sorts = team.owner.page.locator('[data-desk-sorts]')
  await openTheme(team.owner.page, d, theme.key, '')
  await expect(sorts).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, d.key)}/automations`)
  await expect(sorts).toContainText(en('specs.feedback.desk.sorts.off'))

  await clientOf(team).call('specs.automations.switchLine', { params: { orgId: team.orgId, projectId: d.projectId, lineId: 'sort' }, body: { on: true } })
  const page = team.owner.page
  await reloadShown(page, team, sorts)
  await expect(sorts).toContainText(en('specs.feedback.desk.sorts.on'))
  // the page stays open while the message arrives and the agent works on it
  const from = Date.now()
  const said = await d.say('My basket was empty.')
  await expect(newLine(page, said.key)).toBeVisible({ timeout: 30_000 })
  if (!runnerContainers()) {
    // the agent works in a container: without one the message stays where it is, no proposal is claimed, and the link leads to the lines
    await holds(() => sorts.locator('[data-desk-sorts-waiting]').count(), 0, 3_000, 'the proposals said to wait')
    await sorts.click()
    await expect(page).toHaveURL(/\/automations$/)
    return
  }
  await expect(sorts.locator('[data-desk-sorts-waiting="1"]')).toHaveText(en('specs.feedback.desk.sorts.waiting_one', { count: 1 }), { timeout: 120_000 })
  expect(Date.now() - from).toBeLessThan(120_000)
  await expectNoSeriousViolations(page)

  // nothing changed yet; from there to the run that waits, and one yes
  await expect(themeLine(page, theme.key)).toContainText(en('specs.feedback.desk.people.none'))
  await sorts.click()
  await expect(page).toHaveURL(/\/automations\/runs\?of=waited$/)
  await page.locator('[data-automation-runs-page] [data-row] a').first().click()
  await page.locator('[data-run-call-approve]').click()
  await expect.poll(async () => (await d.client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: said.id } })).item.theme?.key, { timeout: 30_000 }).toBe(theme.key)
  await openTheme(page, d, theme.key, '')
  await expect(report(page, said.key)).toBeVisible()
  await expect(newLine(page, said.key)).toHaveCount(0)
  await expect(sorts).toContainText(en('specs.feedback.desk.sorts.on'), { timeout: 30_000 })
})

test('FDB-2: a Viewer reads and decides nothing; for a guest of a part of the project and for another organisation there is no Feedback', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }, { email: SECOND, orgRole: 'editor' }])
  const d = await deskOf(team, 'DSR', { [VIEWER]: 'viewer' })
  const theme = await d.theme('Baskets are lost')
  await d.say('My basket was empty.', theme)
  const waiting = await d.say('Please add a wallet.')
  const params = { orgId: team.orgId, themeId: theme.id }

  const viewer = team.people[VIEWER]!.page
  await openTheme(viewer, d, theme.key, '')
  await expect(viewer.locator('[data-desk-read-only]')).toHaveText(en('specs.feedback.desk.readOnly'))
  await expect(viewer.locator('[data-desk-answers], [data-desk-again], [data-desk-ask], [data-desk-choose], [data-desk-choose-several], [data-desk-new-menu], [data-desk-grip]')).toHaveCount(0)
  await expect(viewer.locator('[data-desk-new]')).toHaveCount(1)
  await viewer.locator(`[data-desk-theme-menu="${theme.key}"]`).click()
  await expect(viewer.locator('[data-desk-action]')).toHaveCount(3)
  await expect(action(viewer, 'copy-link')).toBeVisible()
  await action(viewer, 'fields').click()
  await expect(viewer.locator('[data-theme-details]')).toBeVisible()
  await expect(viewer.locator('[data-desk-more] select, [data-desk-more] input, [data-desk-more] textarea')).toHaveCount(0)
  await expectNoSeriousViolations(viewer)
  await newLine(viewer, waiting.key).getByRole('link').click()
  await expect(viewer.locator(`[data-feedback-item="${waiting.key}"]`)).toBeVisible()
  await expect(viewer.locator('[data-feedback-item] select')).toHaveCount(0)
  // what somebody decides shows on the Viewer's page, and their own requests are refused
  await viewer.goto(deskPath(team, d.key, `/themes/${theme.key}`))
  await expect(pane(viewer, theme.key)).toBeVisible()
  await d.client.call('specs.themeAnswers.give', { params, body: { answer: 'not_now', reason: 'After the summer', seen: null } })
  await expect(decision(viewer)).toContainText('After the summer', { timeout: 30_000 })
  expect(await refusedWith(clientOf(team, team.people[VIEWER]!).call('specs.themeAnswers.give', { params, body: { answer: 'write', seen: null } }))).toBe(403)

  // somebody with a part of the project only
  const feature = await d.client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: d.projectId }, body: { kind: 'feature', title: 'Shipping', name: 'shipping' } })
  await d.client.call('specs.areas.put', { params: { orgId: team.orgId, projectId: d.projectId, userId: userIdOf(team, SECOND) }, body: { role: 'editor', documentIds: [feature.id] } })
  const guest = team.people[SECOND]!
  guest.consoleGuard.allow(/\/(feedback|themes|theme-answers)/)
  await guest.page.goto(deskPath(team, d.key, `/themes/${theme.key}`))
  await expect(guest.page.locator('main')).toBeVisible()
  await expect(guest.page.locator('[data-specs-loading], [aria-busy="true"]')).toHaveCount(0)
  await expect(guest.page.getByText('Baskets are lost')).toHaveCount(0)
  await expect(guest.page.locator('[data-desk-question], [data-desk-new]')).toHaveCount(0)
  const asGuest = clientOf(team, guest)
  expect(await Promise.all([asGuest.call('specs.themes.get', { params }), asGuest.call('specs.themeAnswers.list', { params }), asGuest.call('specs.themeAnswers.reports', { params, query: {} })].map(refusedWith))).toEqual([404, 404, 404])

  // somebody of another organisation is told nothing
  const outsider = await signedInRequestContext(OUTSIDER)
  try {
    for (const path of [`themes/${theme.id}`, `themes/${theme.id}/answers`, `themes/${theme.id}/reports`, `spec-projects/${d.projectId}/themes`, `spec-projects/${d.projectId}/feedback`]) {
      const response = await outsider.request.get(`/api/v1/orgs/${team.orgId}/${path}`)
      expect(response.status(), path).toBe(404)
      expect(await response.text(), path).not.toMatch(/Baskets|wallet/)
    }
  } finally {
    await outsider.request.dispose()
  }
})

test('FDB-2: a project without a message says how feedback arrives; the list of all messages, its links and all it could do are still there', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const d = await deskOf(team, 'DSE', { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const editor = team.people[EDITOR]!.page
  const viewer = team.people[VIEWER]!.page
  await openShown(editor, team, deskPath(team, d.key), editor.getByRole('heading', { name: en('specs.help.empty.feedback.heading') }))
  await expect(editor.getByText(en('specs.help.empty.feedback.sentence'))).toBeVisible()
  await expect(editor.getByRole('main').getByRole('link', { name: en('specs.help.empty.feedback.connect') })).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, d.key)}/feedback/connect`)
  await expectNoSeriousViolations(editor)
  await openShown(viewer, team, deskPath(team, d.key), viewer.getByText(en('specs.help.empty.feedback.whoConnects')))
  await expect(viewer.getByRole('link', { name: en('specs.help.empty.feedback.connect') })).toHaveCount(0)
  await expectNoSeriousViolations(viewer)

  // the first one is written here, and the page goes on with it
  await editor.getByRole('button', { name: en('specs.help.empty.feedback.write') }).click()
  await editor.locator('[data-new-feedback] input[name="title"]').fill(`${WORLD} ${MARKUP}`)
  await editor.locator('[data-new-feedback] textarea').fill('x'.repeat(3_000))
  await editor.locator('[data-new-feedback-send]').click()
  await expect(newLine(editor, 'FB-1')).toContainText(MARKUP)
  await expect(editor.locator('[data-desk-nothing-open]')).toBeVisible()

  // what else can be done: the menu of the page …
  await editor.locator('[data-page-bar-menu]').click()
  for (const id of ['data-new-feedback-open', 'data-new-theme-open', 'data-suggest-themes']) await expect(editor.locator(`[${id}]`)).toBeVisible()
  await editor.locator('[data-new-theme-open]').click()
  // the words come next, and again after a press with nothing in it
  await expect(editor.locator('[data-theme-form] input[name="title"]')).toBeFocused()
  await editor.locator('[data-theme-form] button[type="submit"]').click()
  await expect(editor.locator('[data-theme-form] input[name="title"]')).toBeFocused()
  await editor.locator('[data-theme-form] input[name="title"]').fill('Shapes and letters')
  await editor.locator('[data-theme-form] button[type="submit"]').click()
  await expect(pane(editor, 'THM-1')).toBeVisible()
  await expect(editor).toHaveURL(new RegExp(`/feedback/themes/THM-1$`))
  await expect(editor.locator('[data-desk-said-none]')).toHaveText(en('specs.feedback.desk.said.none'))
  await expect(editor.locator('[data-desk-connected="0"]')).toContainText(en('specs.feedback.desk.connected.none'))
  // nothing is connected yet: the sheet with everything that is (LNK-2) leads to the form that links something
  await editor.locator('[data-connections-button]').click()
  await editor.locator('[data-connections-link]').click()
  await expect(editor.locator('[data-connections-link]')).toHaveCount(0)
  await expect.poll(() => editor.evaluate(() => Boolean(document.activeElement?.closest('[data-feedback-section="links"]')))).toBe(true)
  await editor.locator('[data-desk-more-toggle]').click()
  // … the menu of the theme …
  await editor.locator('[data-desk-theme-menu="THM-1"]').click()
  expect(await editor.locator('[data-desk-action]').evaluateAll((all) => all.map((one) => one.getAttribute('data-desk-action')))).toEqual(['edit', 'fields', 'history', 'copy-link', 'look', 'mark-live', 'work-item', 'spec'])
  await action(editor, 'fields').click()
  // … and More: the state, the fields, the brief, the business case and the links
  const parts = editor.locator('[data-desk-more="open"]')
  for (const part of ['[data-theme-set-status]', '[data-theme-set="type"]', '[data-theme-set="priority"]', '[data-theme-set="feature"]', '[data-theme-set="assignee"]', '[data-theme-label-input]', '[data-theme-brief-edit]', '[data-theme-case]', '[data-feedback-section="links"]']) await expect(parts.locator(part).first(), part).toBeVisible()
  // the words of the message, 3,000 of one letter, are folded and shown as text
  await dragOnDesk(newLine(editor, 'FB-1').getByRole('link'), themeLine(editor, 'THM-1'))
  await expect(report(editor, 'FB-1').locator('[data-desk-words]')).toBeVisible()
  const folded = (await report(editor, 'FB-1').boundingBox())!.height
  await report(editor, 'FB-1').locator('[data-desk-unfold]').click()
  await expect(report(editor, 'FB-1').locator('[data-desk-unfold]')).toHaveAttribute('aria-expanded', 'true')
  expect((await report(editor, 'FB-1').boundingBox())!.height).toBeGreaterThan(folded)
  expect(await sideways(editor)).toEqual([])

  // the addresses of before: the list, its filters, the themes, an item and one that is not there
  await openShown(editor, team, deskPath(team, d.key, '?view=list'), editor.locator('[data-feedback-row="FB-1"]'))
  await openShown(editor, team, deskPath(team, d.key, '?status=triaged'), editor.locator('[data-feedback-row="FB-1"]'))
  await openShown(editor, team, deskPath(team, d.key, '?status=declined'), editor.locator('[data-feedback-empty]'))
  await openShown(editor, team, deskPath(team, d.key, '/themes'), editor.locator('[data-theme-row="THM-1"]'))
  await openShown(editor, team, deskPath(team, d.key, '/FB-1'), editor.locator('[data-feedback-item="FB-1"]'))
  expect(await editor.evaluate(() => (window as unknown as { __fbHit?: number }).__fbHit ?? 0)).toBe(0)
  team.people[EDITOR]!.consoleGuard.allow(/THM-99|\/themes\//)
  await openShown(editor, team, deskPath(team, d.key, '/themes/THM-99'), editor.locator('[data-desk-missing]'))
  await expect(themeLine(editor, 'THM-1')).toBeVisible()
})

test('FDB-2: light and dark, 1440 and 1280 pixels, 200 % zoom, and a phone with a finger: what decides stands first, nothing scrolls sideways', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: SECOND, orgRole: 'editor' }])
  const d = await deskOf(team, 'DSL', { [EDITOR]: 'editor', [SECOND]: 'editor' })
  const theme = await d.theme('Baskets are lost between devices')
  const item = await d.item('Keep the basket for signed-in people', { assigneeId: userIdOf(team, SECOND) })
  await d.asksFor(theme, item)
  for (const [n, as] of [undefined, EDITOR, SECOND, undefined, EDITOR].entries()) await d.say(`I filled my basket on the phone in the train. On my laptop it was gone (${n + 1}).`, theme, as)
  for (let n = 0; n < 7; n++) await d.theme(`Another theme ${n}`)
  await d.say(`${WORLD} ${'long'.repeat(40)}`)
  await expect.poll(async () => (await d.themeOf(theme)).look.verdict?.verdict, { timeout: 120_000 }).toBe('known_gap')

  const page = team.people[EDITOR]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  await openTheme(page, d, theme.key)
  // seen without a scroll: the sentence, the four answers, three messages, the weeks
  for (const seen of [page.locator('[data-desk-verdict]'), ...(await answer(page, 'raise').or(answer(page, 'fix')).or(answer(page, 'write')).or(answer(page, 'not_now')).all()), ...(await page.locator('[data-desk-report]').all()).slice(0, 3), page.locator('[data-desk-often]')]) await expect(seen).toBeInViewport({ ratio: 1 })
  // six themes at first, all of them with one press
  await expect(page.locator('[data-desk-theme]')).toHaveCount(6)
  await page.locator('[data-desk-themes-all]').click()
  await expect(page.locator('[data-desk-theme]')).toHaveCount(8)

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  // 200 % zoom of 1440 and of 1280 pixels
  for (const width of [1440, 1280, 1024, 720, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => sideways(page), { message: `no sideways scroll at ${width} px` }).toEqual([])
    await expect(pane(page, theme.key)).toBeVisible()
  }
  await page.setViewportSize({ width: 640, height: 450 })
  await answer(page, 'not_now').click()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')

  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const touched = await phone.newPage()
    await touched.goto(deskPath(team, d.key))
    // the list first; a theme takes its place, with the way back, and the focus is at its name
    await expect(themeLine(touched, theme.key)).toBeVisible({ timeout: 45_000 })
    await expect(touched.locator('[data-desk-question]')).toHaveCount(0)
    for (const width of [390, 320]) {
      await touched.setViewportSize({ width, height: 844 })
      expect(await sideways(touched), `the list at ${width} px`).toEqual([])
    }
    await themeLine(touched, theme.key).getByRole('link').tap()
    await expect(touched.locator('[data-desk-question]')).toBeVisible()
    await expect(touched.locator('[data-desk-list]')).toHaveCount(0)
    await expect(touched.locator('#desk-theme-title')).toBeFocused()
    for (const width of [390, 320]) {
      await touched.setViewportSize({ width, height: 844 })
      expect(await sideways(touched), `the theme at ${width} px`).toEqual([])
      const small = await touched.locator('[data-desk-answer], [data-desk-theme-menu], [data-desk-report-menu], [data-desk-back], [data-desk-more-toggle]').evaluateAll((all) => all.filter((el) => el.getBoundingClientRect().height < 43.5).map((el) => el.outerHTML.slice(0, 120)))
      expect(small, `large enough for a finger at ${width} px`).toEqual([])
    }
    await expectNoSeriousViolations(touched)
    await answer(touched, 'raise').tap()
    await expect(decision(touched)).toHaveAttribute('data-desk-decision', 'raise')
    await touched.locator('[data-desk-back]').tap()
    await expect(themeLine(touched, theme.key)).toBeVisible()
    await expect(touched).toHaveURL(new RegExp(`${deskPath(team, d.key)}$`))
  } finally {
    await phone.close()
  }
})

test('FDB-2: what somebody writes in the theme that the page opened by itself is there still when the window gets smaller or the agent takes the room; who wrote nothing gets the list', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const d = await deskOf(team, 'DSW', { [EDITOR]: 'editor' })
  const theme = await d.theme('Baskets are lost between devices')
  await d.theme('Searching is slow')
  for (let n = 0; n < 3; n++) await d.say(`My basket was gone (${n + 1}).`, theme)
  const page = team.people[EDITOR]!.page
  await page.setViewportSize({ width: 1440, height: 900 })
  await openTheme(page, d, theme.key, '')
  const list = page.locator('[data-desk-list]')
  const back = page.locator('[data-desk-back]')
  const itsOwn = new RegExp(`${deskPath(team, d.key, `/themes/${theme.key}`)}$`)
  const thePage = new RegExp(`${deskPath(team, d.key)}$`)

  await test.step('nothing written: a small window has the list, and a large one the theme beside it again', async () => {
    await page.setViewportSize({ width: 800, height: 900 })
    await expect(pane(page, theme.key)).toHaveCount(0)
    await expect(list).toBeVisible()
    await expect(page).toHaveURL(thePage)
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(pane(page, theme.key)).toBeVisible()
  })
  await test.step('half a reason: it stays in every window, with the cursor in it and the way to the list above it', async () => {
    await answer(page, 'not_now').click()
    const reason = page.locator('[data-desk-reason]')
    await reason.fill('We wait for the new accounts')
    const entries = await page.evaluate(() => window.history.length)
    for (const width of [800, 390, 1024]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(back, `the way to the list at ${width} px`).toBeVisible()
      await expect(reason).toHaveValue('We wait for the new accounts')
      await expect(reason).toBeFocused()
      await expect(list).toHaveCount(0)
    }
    await expect(page).toHaveURL(itsOwn)
    expect(await page.evaluate(() => window.history.length), 'Back leads where it led before').toBe(entries)
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(list).toBeVisible()
    await expect(reason).toHaveValue('We wait for the new accounts')
  })
  await test.step('the agent takes the room of the list', async () => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(deskPath(team, d.key))
    await expect(list).toBeVisible()
    await answer(page, 'not_now').click()
    const reason = page.locator('[data-desk-reason]')
    await reason.fill('We ask the agent first')
    await page.locator('[data-page-bar]').getByRole('button', { name: en('specs.agent.drawer.button'), exact: true }).click()
    await expect(back).toBeVisible()
    await expect(reason).toHaveValue('We ask the agent first')
    await back.click()
    await expect(list).toBeVisible()
    await expect(page).toHaveURL(thePage)
    await expect(pane(page, theme.key), 'the list is asked for, so the theme goes').toHaveCount(0)
  })
})

test('FDB-2: Fix it now with a repository: what it may cost is asked first, and the run that is started there is the one of the item of the theme', async ({ page, org, fakeGithub, scriptedModel }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)
  const model = await scriptedModel((body) => (askedBy(body) === 'reviewer' ? { content: autoModeVerdict('allow') } : askedBy(body) === 'coordinator' ? { content: 'NO_REPLY' } : undefined), { reply: 'I looked at it.' })
  try {
    const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    await startThreadsWithoutAsking(page, route)
    const client = platformClient(page.request)
    const project = await client.call('specs.projects.create', { params: { orgId: org.id }, body: { name: 'Fix it now', key: 'DSX', visibility: 'private' } })
    const at = { orgId: org.id, projectId: project.id }
    await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: installed.repositories[0]!.id } })
    const { theme } = await client.call('specs.themes.create', { params: at, body: { title: 'The health of the service is unknown' } })
    const runs = async (key: string) => (await client.call('specs.cloudRuns.list', { params: { orgId: org.id, key }, query: {} })).runs

    await page.goto(`${specsPaths.project(org.slug, 'DSX')}/feedback/themes/${theme.key}`)
    await expect(answer(page, 'fix')).toContainText(en('specs.feedback.desk.answer.fix.new.may'), { timeout: 45_000 })
    await answer(page, 'fix').click()
    const run = page.locator('dialog[data-settings-dialog="run-in-cloud"]')
    await expect(run.locator('[data-run-field="workspace"]')).toHaveValue(workspace.id, { timeout: 30_000 })
    await expect(run.locator('[data-run-field="budget"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    const key = (await client.call('specs.themeAnswers.list', { params: { orgId: org.id, themeId: theme.id } })).items[0]!.workItem!.key
    // closed: it is decided, and nothing runs until somebody starts it
    await run.getByRole('button', { name: 'Cancel' }).click()
    await expect(run).toHaveCount(0)
    await expect(decision(page)).toContainText(en('specs.feedback.desk.decision.fix', { key }))
    expect(await runs(key)).toEqual([])
    await page.locator('[data-desk-start]').click()
    await run.locator('[data-run-field="budget"]').fill('1')
    await run.locator('[data-run-start]').click()
    await expect(run).toHaveCount(0, { timeout: 30_000 })
    await expect(page.locator('[data-desk-started]')).toHaveText(key)
    expect((await runs(key)).length).toBe(1)
    // once it runs the item is in work, in the list too, and it cannot be started a second time here
    await expect(themeLine(page, theme.key).locator('[data-desk-cover]')).toHaveText(en('specs.feedback.desk.cover.inWork', { key }), { timeout: 90_000 })
    await expect(page.locator('[data-desk-start]')).toHaveCount(0)
    await page.locator('[data-desk-started]').click()
    await expect(page.locator('[data-cloud-run]')).toBeVisible({ timeout: 30_000 })
  } finally {
    await page.close()
    await deleteWorkspaces(org)
  }
})
