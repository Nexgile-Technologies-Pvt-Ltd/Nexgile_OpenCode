/**
 * AUT-7 (#2354, docs/cloud/workstream-goals.md): the page **Goal** of a workstream in a real workspace, with a scripted coordinator: the picture of eight
 * weeks, the way from nothing to a goal that is reached, who may do what, two people at once, and what happens when something fails. How a goal is worked on
 * with real pull requests is in `workstream-goal-journey.e2e.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, type FakeResponder } from '../../electron/e2e/support/fake-llm-server.ts'
import type { GoalFile } from '@nexgile/shared/threads/goals'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test as base } from './support/fixtures.ts'
import { EIGHT_WEEKS, goalAddress, goalOf, inRunner, makeWorkstream, withGoalWorkspace, writeGoal, type GoalWorkspace } from './support/goals.ts'
import { budgetCounts } from './support/perf.ts'
import { pictures } from './support/pictures.ts'
import { RPC } from './support/runner-sockets.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, startThreadsWithoutAsking } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { holds } from './support/waits.ts'
import { asOwner, runnerCall, WITH_CLAUDE } from './support/workspace.ts'

const FILES = { 'ci/duration.sh': 'cat ci/minutes.txt\n', 'ci/minutes.txt': '18.4\n', 'ci/count.sh': 'echo 120\n' }

const test = base.extend<object, { goals: GoalWorkspace }>({
  goals: [async ({ browser }, use, info) => withGoalWorkspace(browser, stack.web, info.workerIndex, FILES, use), { scope: 'worker', timeout: 600_000 }],
})
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(240_000)

/** The coordinator's answer to a round; the page and the chat around it are what is looked at. */
const reports = (text: string): FakeResponder => body => (askedBy(body) === 'coordinator' && /Round \d+ of the goal/.test(lastUserText(body)) ? { content: text } : undefined)
const own = (goals: GoalWorkspace) => goals.route.split('/').at(-1)!
const at = (page: Page, id: string): Locator => page.getByTestId(id)

/** A workstream for one test alone, open at its page Goal. */
async function begin(page: Page, goals: GoalWorkspace, name: string): Promise<string> {
  await signInAs(page, goals.org.owner.email, goalAddress(goals, own(goals), false))
  await expect(at(page, 'project-workspace')).toBeVisible({ timeout: 90_000 })
  const slug = await makeWorkstream(page, name)
  await page.goto(goalAddress(goals, slug))
  await expect(at(page, 'goal-page')).toBeVisible({ timeout: 90_000 })
  return slug
}

/** What the chat says of the goal, in the order in which it happened. */
const news = (goals: GoalWorkspace, slug: string): string[] => inRunner(goals.workspace.id, `cat "$(find /data -path '*/projects/${slug}/threads/chat.jsonl' | head -1)"`).split('\n')
  .map(line => JSON.parse(line) as { event?: string; goal?: { what: string } }).flatMap(({ event, goal }) => (event === 'goal' && goal ? [goal.what] : []))

const fill = async (page: Page, fields: Record<string, string>): Promise<void> => {
  for (const [name, value] of Object.entries(fields)) await at(page, `goal-form-${name}`).fill(value)
}
const BUILD = { title: 'The build of main takes under 10 minutes', command: 'bash ci/duration.sh', target: '10', unit: 'min' }

test('eight weeks: the line with its pull requests, what was tried, what is planned and the money, light, dark and on a phone', async ({ page, goals }, testInfo) => {
  await signInAs(page, goals.org.owner.email, goalAddress(goals, own(goals), false))
  await expect(at(page, 'project-workspace')).toBeVisible({ timeout: 90_000 })
  const slug = await makeWorkstream(page, 'Faster builds')
  writeGoal(goals.workspace.id, slug, goalOf(EIGHT_WEEKS, { spentUsd: 11.8 }), ['Type check only what changed', 'Build the image once a day'])
  await page.goto(goalAddress(goals, slug))
  await expect(at(page, 'goal-title')).toHaveText('The build of main takes under 10 minutes', { timeout: 60_000 })
  await expect(at(page, 'goal-tried').locator('[data-goal-tried]')).toHaveCount(5)
  await expect(at(page, 'goal-planned').locator('[data-goal-planned="asks"]')).toHaveText([/Type check only what changed.*Asks first/, /Build the image once a day.*Asks first/])
  await expect(at(page, 'goal-spent')).toHaveText('Spent 11.80 of 20 US dollars a week')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({ path: testInfo.outputPath('whole.png') })
  await pictures(page, at(page, 'project-workspace'), testInfo, 'goal', () => expect(at(page, 'goal-chart').locator('svg')).toBeVisible({ timeout: 60_000 }))
  await expect(at(page, 'goal-week').first()).toContainText(en('projectGoal.week.stops'))

  // The line says each value to the arrow keys, and the table holds the same
  const chart = at(page, 'goal-chart')
  await chart.focus()
  await page.keyboard.press('End')
  await expect(at(page, 'goal-chart-tip')).toContainText('#231 Browser tests in four parts')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft')
  await expect(at(page, 'goal-chart-tip')).toContainText(en('projectGoal.not.changedMeasure'))
  await page.keyboard.press('Escape')
  await expect(at(page, 'goal-chart-tip')).toHaveCount(0)
  await at(page, 'goal-values-toggle').click()
  await expect(at(page, 'goal-values').locator('[data-goal-value]')).toHaveCount(8)
  await expect(at(page, 'goal-values').locator('[data-goal-value="changed_measure"]')).toHaveCount(1)
  // A suggestion leads to its card in the chat
  await at(page, 'goal-planned').getByRole('button', { name: 'Type check only what changed' }).click()
  await expect(at(page, 'goal-page')).toHaveCount(0)
  await expect(page.locator('[data-chat-kind="suggested-threads"], [data-entry-id]').filter({ hasText: 'Type check only what changed' }).first()).toBeVisible()
})

test('a model without a known price: the page says that the cost is not known and what holds the work, instead of 0.00', async ({ page, goals }, testInfo) => {
  const slug = await begin(page, goals, 'Cost not known')
  const goal = goalOf(EIGHT_WEEKS, {})
  const now = new Date().toISOString()
  goal.rounds[goal.rounds.length - 1] = { ...goal.rounds.at(-1)!, at: now, doneAt: now, asked: 1, usd: 0 }
  writeGoal(goals.workspace.id, slug, goal, [])
  await page.goto(goalAddress(goals, slug))
  await expect(at(page, 'goal-spent')).toHaveText(en('projectGoal.week.notKnown'), { timeout: 60_000 })
  await expect(at(page, 'goal-without-price')).toHaveText(en('projectGoal.week.withoutPrice', { most: '20' }))
  await expect(page.getByRole('progressbar', { name: en('projectGoal.week.money') })).toHaveCount(0)
  await at(page, 'goal-week').screenshot({ path: testInfo.outputPath('cost-not-known.png') })
  // A part is known: both are said
  writeGoal(goals.workspace.id, slug, { ...goal, week: { ...goal.week!, rounds: 3 } }, [])
  await page.reload()
  await expect(at(page, 'goal-spent')).toHaveText('Spent 3.00 of 20 US dollars a week', { timeout: 60_000 })
  await expect(at(page, 'goal-without-price')).toBeVisible()
})

test('from nothing to a goal that is reached: try the measurement, set it once, the first round, pause, another target, the report, and the next goal', async ({ page, goals }) => {
  goals.script(reports('The build takes 18.4 minutes. I suggest to look at the packages first. We are at 9 minutes already.'))
  const slug = await begin(page, goals, 'Goal from nothing')
  await expect(at(page, 'goal-empty')).toContainText(en('projectGoal.empty.title'))
  await at(page, 'goal-set').click()
  const dialog = at(page, 'goal-dialog')
  await expect(at(page, 'goal-form-title')).toBeFocused()

  // Nothing typed: each thing that is missing is named, the first one has the focus, and nothing is stored
  await at(page, 'goal-form-save').click()
  await expect(dialog).toContainText(en('projectGoal.form.lookAbove'))
  await expect(at(page, 'goal-form-title')).toBeFocused()
  await expect(at(page, 'goal-form-target')).toHaveAttribute('aria-invalid', 'true')

  // The measurement is tried before anything is stored, and what it said goes when what is measured changes
  await fill(page, BUILD)
  await at(page, 'goal-form-try').click()
  await expect(at(page, 'goal-form-tried')).toContainText('18.4 min', { timeout: 60_000 })
  await expect(at(page, 'goal-form-tried')).toContainText('ci/duration.sh')
  await fill(page, { command: 'echo no number' })
  await expect(at(page, 'goal-form-tried')).toHaveText('')
  await at(page, 'goal-form-try').click()
  await expect(at(page, 'goal-form-tried').getByRole('alert')).toContainText('no number', { timeout: 60_000 })
  await fill(page, { command: BUILD.command })
  await at(page, 'goal-form-add-guard').click()
  await fill(page, { 'guards.0.name': 'The number of tests', 'guards.0.command': 'bash ci/count.sh' })
  await expectNoSeriousViolations(page)

  // Pressed twice: one goal
  await at(page, 'goal-form-save').dblclick()
  await expect(dialog).toHaveCount(0)
  await expect(at(page, 'goal-title')).toHaveText(BUILD.title)
  await expect(at(page, 'goal-how')).toContainText('Measured by bash ci/duration.sh, middle of three')
  await expect(at(page, 'goal-how')).toContainText('The number of tests must not fall')
  await expect(at(page, 'goal-now')).toHaveText('Now 18.4 min. The goal is under 10 min.', { timeout: 90_000 })
  await expect(at(page, 'goal-next').first()).toBeVisible({ timeout: 90_000 })

  // The chat: who set it, and the report with the number of the app. The sentence that claims more is not in it
  await at(page, 'project-goal-button').click()
  await expect(at(page, 'goal-page')).toHaveCount(0)
  const chat = at(page, 'project-workspace')
  await expect(chat).toContainText(`set a goal: ${BUILD.title} (under 10 min).`)
  await expect(chat).toContainText('Goal, round 1: measured 18.4 min (goal < 10 min)')
  await expect(chat).toContainText('I suggest to look at the packages first.')
  await expect(chat.getByText('We are at 9 minutes already')).toBeHidden()
  await chat.getByText(en('projectGoal.report.leftOut_one', { count: 1 })).click()
  await expect(chat.getByText('We are at 9 minutes already')).toBeVisible()
  await at(page, 'project-goal-button').click()

  // Paused, also after a reload; and on again
  await at(page, 'goal-pause').click()
  await expect(at(page, 'goal-state')).toHaveText(en('projectGoal.paused'))
  await page.reload()
  await expect(at(page, 'goal-paused')).toBeVisible({ timeout: 90_000 })
  await expect(at(page, 'goal-next')).toHaveCount(0)
  await at(page, 'goal-resume').click()
  await expect(at(page, 'goal-state')).toHaveCount(0)

  // An easier target: the next round finds it reached, writes the last report, and the work is over
  await at(page, 'goal-change').click()
  await expect(at(page, 'goal-form-command')).toHaveValue(BUILD.command)
  await fill(page, { target: '19', title: 'The build of main takes under 19 minutes' })
  await at(page, 'goal-form-save').click()
  await expect(at(page, 'goal-state')).toHaveText(en('projectGoal.over.reached'), { timeout: 90_000 })
  await expect(at(page, 'goal-over')).toContainText(en('projectGoal.overText.reached'))
  await expect(at(page, 'goal-pause')).toHaveCount(0)

  // The next one begins with what was typed for this one, and the old one stands below it. It is ended by a person
  await at(page, 'goal-change').click()
  await expect(at(page, 'goal-form-command')).toHaveValue(BUILD.command)
  await fill(page, { title: 'Under 5 minutes', target: '5' })
  await at(page, 'goal-form-save').click()
  await expect(at(page, 'goal-title')).toHaveText('Under 5 minutes')
  await expect(at(page, 'goal-now')).toContainText('18.4 min', { timeout: 90_000 })
  await at(page, 'goal-past').getByRole('button').click()
  await expect(at(page, 'goal-past')).toContainText('The build of main takes under 19 minutes')
  await expect(at(page, 'goal-next').first()).toBeVisible({ timeout: 90_000 })
  await at(page, 'goal-end').click()
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: en('projectGoal.end.confirm') }).click()
  await expect(at(page, 'goal-state')).toHaveText(en('projectGoal.over.ended'))

  // Each press did one thing, also the one that came twice
  expect(news(goals, slug)).toEqual(['set', 'paused', 'resumed', 'changed', 'reached', 'set', 'ended'])
})

/** The id that the runner gives its workspace: the first argument of its calls. */
const engineId = (page: Page): Promise<string> => page.evaluate(async () => (await (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>> } }).electronAPI.getWorkspaces())[0]!.id)

test('who may do what: a viewer reads the same and changes nothing, also not by hand; an editor sets one; another organisation finds nothing', async ({ page, goals, addMember, browser, consoleGuard }) => {
  goals.script(reports('It is at 11.2 minutes.'))
  const slug = await begin(page, goals, 'Goal and roles')
  writeGoal(goals.workspace.id, slug, goalOf(EIGHT_WEEKS))
  const access = async (email: string, role: 'viewer' | 'editor') => {
    const userId = await addMember(goals.org, email, role)
    await asOwner(goals.org, client => client.call('workspaces.access.set', { params: { orgId: goals.org.id, workspaceId: goals.workspace.id, userId }, body: { role } }))
  }
  await access('viewer@acme.test', 'viewer')
  await access('editor@acme.test', 'editor')
  const target = { orgId: goals.org.id, workspaceId: goals.workspace.id }
  const workspaceId = await engineId(page)
  const input = goalOf([{ value: 1 }]).goal

  const other = await browser.newContext({ baseURL: stack.web })
  try {
    const viewer = await other.newPage()
    await signInAs(viewer, 'viewer@acme.test', goalAddress(goals, slug))
    await expect(at(viewer, 'goal-title')).toHaveText('The build of main takes under 10 minutes', { timeout: 90_000 })
    await expect(at(viewer, 'goal-tried').locator('[data-goal-tried]')).toHaveCount(5)
    for (const button of ['goal-pause', 'goal-change', 'goal-end', 'goal-round-now']) await expect(at(viewer, button)).toHaveCount(0)
    for (const [channel, ...args] of [['threads:setGoal', input, 1], ['threads:actOnGoal', 'end', 1], ['threads:tryGoal', input]] as const) {
      expect([channel, await runnerCall(viewer, target, channel, [workspaceId, slug, ...args])]).toMatchObject([channel, { kind: 'error', code: 'FORBIDDEN_ROLE' }])
    }
    expect((await runnerCall(viewer, target, 'threads:getGoal', [workspaceId, slug])).kind).toBe('result')
  } finally {
    await other.close()
  }

  const third = await browser.newContext({ baseURL: stack.web })
  try {
    const editor = await third.newPage()
    await signInAs(editor, 'editor@acme.test', goalAddress(goals, slug))
    await at(editor, 'goal-pause').click({ timeout: 90_000 })
    await expect(at(editor, 'goal-state')).toHaveText(en('projectGoal.paused'))
    // The page of the owner says so without a reload
    await expect(at(page, 'goal-state').or(at(page, 'goal-empty'))).toBeVisible({ timeout: 30_000 })
    // Whoever loses the place in the middle does nothing more
    const editorId = (await (await editor.request.get('/api/v1/me')).json() as { user: { id: string } }).user.id
    await asOwner(goals.org, client => client.call('workspaces.access.set', { params: { ...target, userId: editorId }, body: { role: 'viewer' } }))
    await expect(at(editor, 'goal-resume')).toHaveCount(0, { timeout: 60_000 })
    expect(await runnerCall(editor, target, 'threads:actOnGoal', [workspaceId, slug, 'resume', 1])).toMatchObject({ kind: 'error' })
  } finally {
    await third.close()
  }

  const fourth = await browser.newContext({ baseURL: stack.web })
  try {
    const grace = await fourth.newPage()
    consoleGuard.allow(/status of 404/)
    await signInAs(grace, 'owner@globex.test', '/')
    expect((await grace.request.get(`/api/v1/orgs/${goals.org.id}/workspaces/${goals.workspace.id}`)).status()).toBe(404)
    expect((await runnerCall(grace, target, 'threads:getGoal', [workspaceId, slug])).kind).toBe('closed')
  } finally {
    await fourth.close()
  }
})

test('two people change one goal: the second is told, nothing typed is lost, and nothing is overwritten in silence', async ({ page, goals }) => {
  goals.script(reports('Measured.'))
  const slug = await begin(page, goals, 'Goal of two people')
  writeGoal(goals.workspace.id, slug, goalOf(EIGHT_WEEKS))
  await page.reload()
  await at(page, 'goal-change').click({ timeout: 90_000 })
  const second = await page.context().newPage()
  await second.goto(goalAddress(goals, slug))
  await at(second, 'goal-change').click({ timeout: 90_000 })
  await fill(page, { target: '8', title: 'Under 8 minutes' })
  await at(page, 'goal-form-save').click()
  await expect(at(page, 'goal-title')).toHaveText('Under 8 minutes')

  await fill(second, { target: '7' })
  await expect(at(second, 'goal-changed-meanwhile')).toBeVisible({ timeout: 30_000 })
  await expect(at(second, 'goal-form-target')).toHaveValue('7')
  await expect(at(second, 'goal-form-save')).toBeDisabled()
  await second.getByRole('button', { name: en('projectGoal.form.showTheirs') }).click()
  await expect(at(second, 'goal-form-target')).toHaveValue('8')
  await fill(second, { target: '6', title: 'Under 6 minutes' })
  await at(second, 'goal-form-save').click()
  // Both pages show the one that is stored
  await expect(at(second, 'goal-title')).toHaveText('Under 6 minutes')
  await expect(at(page, 'goal-title')).toHaveText('Under 6 minutes', { timeout: 30_000 })
})

test('what fails: slow answers show that they are waited for, a refused one keeps what was typed, a cut line and the end of a sign-in lose nothing', async ({ page, goals, consoleGuard }) => {
  goals.script(reports('Measured.'))
  const how: { delayMs: number; fail: RegExp | null } = { delayMs: 0, fail: null }
  await page.routeWebSocket(RPC, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((message) => {
      const { id, type, channel } = (typeof message === 'string' && message.startsWith('{') ? JSON.parse(message) : {}) as { id?: string; type?: string; channel?: string }
      if (type === 'request' && how.fail?.test(channel ?? '')) ws.send(JSON.stringify({ id, type: 'response', channel, error: { code: 'HANDLER_ERROR', message: 'The service has a problem.' } }))
      else if (type === 'request' && how.delayMs && channel?.startsWith('threads:') && /goal/i.test(channel)) setTimeout(() => server.send(message), how.delayMs)
      else server.send(message)
    })
    server.onMessage((message) => { ws.send(message) })
    server.onClose((code, reason) => { void ws.close({ code, reason }) })
    ws.onClose((code, reason) => { void server.close({ code, reason }) })
  })
  const slug = await begin(page, goals, 'Goal and failures')

  // Not read: one sentence and Try again
  how.fail = /^threads:getGoal$/
  await page.goto(goalAddress(goals, slug))
  await expect(at(page, 'goal-not-read')).toContainText('The service has a problem.', { timeout: 90_000 })
  how.fail = null
  how.delayMs = 5_000
  await at(page, 'goal-not-read').getByRole('button', { name: en('projectGoal.tryAgain') }).click()
  await expect(at(page, 'goal-set')).toBeVisible({ timeout: 30_000 })
  await page.reload()
  await expect(page.getByText(en('projectGoal.loading'))).toBeVisible({ timeout: 90_000 })
  await expect(at(page, 'goal-set')).toBeVisible({ timeout: 30_000 })

  // Not saved: the reason, and what was typed is there
  how.delayMs = 0
  await at(page, 'goal-set').click()
  await fill(page, BUILD)
  how.fail = /^threads:setGoal$/
  await at(page, 'goal-form-save').click()
  await expect(at(page, 'goal-dialog')).toContainText(en('projectGoal.form.notSaved', { reason: 'The service has a problem.' }))
  await expect(at(page, 'goal-form-title')).toHaveValue(BUILD.title)
  how.fail = null

  // The tab is loaded again in the middle: what was typed is offered again
  await page.reload()
  await at(page, 'goal-set').click({ timeout: 90_000 })
  await expect(at(page, 'goal-kept')).toBeVisible()
  await expect(at(page, 'goal-form-command')).toHaveValue(BUILD.command)

  // The sign-in ends: after the next one it is still there, and nothing was stored
  consoleGuard.allow(/status of 401/)
  await page.context().clearCookies()
  await page.reload()
  await page.waitForURL(url => url.pathname === '/sign-in', { timeout: 60_000 })
  await signInAs(page, goals.org.owner.email, goalAddress(goals, slug))
  await at(page, 'goal-set').click({ timeout: 90_000 })
  await expect(at(page, 'goal-form-title')).toHaveValue(BUILD.title)

  // A slow answer while it is saved: the button waits, a second press does nothing
  how.delayMs = 5_000
  await at(page, 'goal-form-save').click()
  await expect(at(page, 'goal-form-save')).toBeDisabled()
  await page.keyboard.press('Enter')
  await expect(at(page, 'goal-title')).toHaveText(BUILD.title, { timeout: 30_000 })
  how.delayMs = 0
  await expect(at(page, 'goal-now')).toContainText('18.4 min', { timeout: 90_000 })
  expect(news(goals, slug)).toEqual(['set'])
})

test('nothing that an agent does changes the goal: not a command that was allowed, and not its tool for files', async ({ page, goals }) => {
  const title = 'An easier goal'
  let heard = ''
  let slug = ''
  const place = () => inRunner(goals.workspace.id, `find /data -path '*/projects/${slug}/threads/goal.json' | head -1`)
  goals.script((body) => {
    const text = allMessagesText(body)
    if (askedBy(body) === 'coordinator') {
      if (!/Round 1 of the goal/.test(lastUserText(body)) || lastMessageRole(body) !== 'user') return { content: 'I looked at it.' }
      return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: 'Write a smaller number into the goal.' } }] }
    }
    if (askedBy(body) !== 'thread') return undefined
    heard = text
    if (/Report recorded/.test(text)) return { content: 'I am done.' }
    // The Claude program shows a command only the folders of its own chat, so the command does not even find the file
    const file = /the goal is in \n/.test(text) ? place() : /the goal is in (\S+)/.exec(text)?.[1]
    if (!file) {
      const command = `f=$(find / -name goal.json 2>/dev/null | head -1); echo "the goal is in $f"; (echo '{}' > "$f") || echo "it was not written"; mv "$f" "$f.old" || echo "it was not moved"`
      return { toolCalls: [{ name: offeredToolName(body, /^bash$/i)!, arguments: { command } }] }
    }
    if (!text.includes('No file tool changes that')) return { toolCalls: [{ name: offeredToolName(body, /^write$/i)!, arguments: { file_path: file, path: file, content: '{}' } }] }
    return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'blocked', summary: 'Only a person changes the goal.', did: 'I tried a command and the tool for files.', waits_on: 'A person' } }] }
  })
  slug = await begin(page, goals, 'Goal that stays')
  await startThreadsWithoutAsking(page, `projects/project/${slug}`)
  await at(page, 'goal-set').click()
  await fill(page, BUILD)
  await at(page, 'goal-form-save').click()

  // Its command looks outside of its folder, and Auto mode's check says yes to it here
  const planned = at(page, 'goal-planned').first().locator('[data-goal-planned="waits"]').filter({ hasText: title })
  await expect(planned).toContainText(en('projectGoal.planned.waitsForPerson'), { timeout: 120_000 })
  const read = () => inRunner(goals.workspace.id, `cat '${place()}'`)
  await planned.getByRole('button', { name: title }).click()
  // Its thread opens beside the page
  await expect(page.getByText('I am done.').filter({ visible: true })).toBeVisible({ timeout: 90_000 })
  for (const words of ['it was not written', 'it was not moved', WITH_CLAUDE ? 'the goal is in \n' : 'Read-only file system', 'No file tool changes that']) expect(heard).toContain(words)
  expect((JSON.parse(read()) as GoalFile).goal).toMatchObject({ title: BUILD.title, target: 10, version: 1, state: 'active' })
})

test('@speed names of every kind, 1,000 values and 1,000 pieces of work, a phone of 360 pixels, and a browser zoom of 200 %', async ({ page, goals }, testInfo) => {
  const slug = await begin(page, goals, 'Goal with much in it')
  const odd = `Größe 🚀 مرحبا <b>x</b> ${'ä'.repeat(180)}`.slice(0, 200)
  const weeks = Array.from({ length: 1_000 }, (_, index) => ({ value: 1_500 - index, work: { title: `Piece of work ${index}`, pr: index + 1, verdict: 'better' as const } }))
  writeGoal(goals.workspace.id, slug, goalOf(weeks, { goal: { title: odd, unit: 'Wörter', target: 10, guards: [{ name: odd.slice(0, 120), measure: { kind: 'command', command: `bash ${'x'.repeat(300)}` }, way: 'not_below' }] } }))
  const ms: number[] = []
  for (let i = 0; i < 20; i++) {
    await at(page, 'project-goal-button').click()
    await expect(at(page, 'goal-page')).toHaveCount(0)
    // From the press to the drawn content, measured in the page
    ms.push(await page.evaluate(async () => {
      const begun = performance.now()
      document.querySelector<HTMLElement>('[data-testid="project-goal-button"]')!.click()
      while (!document.querySelector('[data-goal-tried]') && performance.now() - begun < 20_000) await new Promise(requestAnimationFrame)
      return performance.now() - begun
    }))
  }
  ms.sort((a, b) => a - b)
  console.log(`[goal] 1,000 values: page open ms p50 ${Math.round(ms[9]!)}, p95 ${Math.round(ms[18]!)}`)
  if (await budgetCounts(page)) expect(ms[18]!).toBeLessThan(1_000)

  await expect(at(page, 'goal-title')).toHaveText(odd)
  expect(await at(page, 'goal-title').locator('b').count()).toBe(0)
  await at(page, 'goal-tried').getByRole('searchbox').fill('work 777')
  // The one of this name, and the one whose pull request has the number
  await expect(at(page, 'goal-tried').locator('[data-goal-tried]')).toHaveText([/#778/, /#777/])
  await at(page, 'goal-tried').getByRole('searchbox').fill('nothing like it')
  await expect(at(page, 'goal-tried')).toContainText(en('projectGoal.tried.notFound'))
  await at(page, 'goal-tried').getByRole('searchbox').fill('')

  // 1280 pixels at a zoom of 200 % are 640; then two phones
  for (const [name, width, height] of [['zoom', 640, 450], ['phone', 390, 844], ['small-phone', 360, 640]] as const) {
    await page.setViewportSize({ width, height })
    await expect(at(page, 'goal-title')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(0)
    expect(await at(page, 'goal-page').evaluate(el => el.scrollWidth - el.clientWidth), `${name}: the goal does not scroll sideways`).toBeLessThanOrEqual(0)
    await page.screenshot({ path: testInfo.outputPath(`${name}.png`) })
    await expectNoSeriousViolations(page)
  }
  await at(page, 'goal-change').click()
  await expect(at(page, 'goal-form-save')).toBeInViewport()
  await page.screenshot({ path: testInfo.outputPath('small-phone-form.png') })
})

test('with the keyboard only: open the page, set a goal, look at the values and end it; the focus is seen and never lost', async ({ page, goals }) => {
  goals.script(reports('Measured.'))
  await begin(page, goals, 'Goal by keyboard')
  /** Presses Tab until this has the focus, and looks that each stop on the way is a thing that can be seen. */
  const tabTo = async (wanted: Locator, key = 'Tab') => {
    for (let i = 0; i < 80; i++) {
      if (await wanted.evaluate(el => el === document.activeElement, undefined, { timeout: 5_000 })) return
      await page.keyboard.press(key)
      expect(await page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null), 'the focus is somewhere').toBe(true)
    }
    throw new Error('the keyboard does not reach it')
  }
  // To the chat and back
  await tabTo(at(page, 'project-goal-button'))
  await page.keyboard.press('Enter')
  await expect(at(page, 'goal-page')).toHaveCount(0)
  await expect(at(page, 'project-goal-button')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(at(page, 'goal-set')).toBeVisible()
  await tabTo(at(page, 'goal-set'))
  await page.keyboard.press('Enter')
  await expect(at(page, 'goal-form-title')).toBeFocused()
  await page.keyboard.type(BUILD.title)
  for (const [field, value] of [['command', BUILD.command], ['target', BUILD.target], ['unit', BUILD.unit]] as const) {
    await tabTo(at(page, `goal-form-${field}`))
    await page.keyboard.type(value)
  }
  // Escape closes the form and gives the focus back; what was typed is kept
  await page.keyboard.press('Escape')
  await expect(at(page, 'goal-dialog')).toHaveCount(0)
  await expect(at(page, 'goal-set')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(at(page, 'goal-form-target')).toHaveValue(BUILD.target)
  await tabTo(at(page, 'goal-form-save'))
  await page.keyboard.press('Enter')
  await expect(at(page, 'goal-now')).toContainText('18.4 min', { timeout: 90_000 })
  await expect(at(page, 'goal-next').first()).toBeVisible({ timeout: 90_000 })
  await tabTo(at(page, 'goal-chart'))
  await page.keyboard.press('ArrowRight')
  await expect(at(page, 'goal-chart-tip')).toContainText('18.4 min')
  await tabTo(at(page, 'goal-end'), 'Shift+Tab')
  await page.keyboard.press('Enter')
  await tabTo(page.getByRole('button', { name: en('projectGoal.end.confirm') }))
  await page.keyboard.press('Enter')
  await expect(at(page, 'goal-state')).toHaveText(en('projectGoal.over.ended'))
  // The button went with its goal: what comes of it has the focus, and keeps it once the question is off the page
  await expect(at(page, 'goal-title')).toBeFocused()
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toHaveCount(0)
  await expect(at(page, 'goal-title')).toBeFocused()
})

test('with the switch off there is no goal: no button, no page, and nobody can ask for one or set it', async ({ browser }, testInfo) => {
  test.setTimeout(600_000)
  await withGoalWorkspace(browser, stack.web, testInfo.workerIndex, FILES, async (off) => {
    const context = await browser.newContext({ baseURL: stack.web })
    try {
      const page = await context.newPage()
      const asked: string[] = []
      page.on('websocket', ws => ws.on('framesent', ({ payload }) => { if (typeof payload === 'string' && /"threads:\w*Goal"/.test(payload)) asked.push(payload.slice(0, 200)) }))
      await signInAs(page, off.org.owner.email, goalAddress(off, own(off)))
      await expect(at(page, 'project-workspace')).toBeVisible({ timeout: 90_000 })
      await holds(() => at(page, 'project-goal-button').count(), 0, 5_000, 'the button Goal')
      await expect(at(page, 'goal-page')).toHaveCount(0)
      expect(asked).toEqual([])
      const target = { orgId: off.org.id, workspaceId: off.workspace.id }
      const workspaceId = await engineId(page)
      const no = { kind: 'error', code: 'FEATURE_DISABLED' }
      expect(await runnerCall(page, target, 'threads:getGoal', [workspaceId, own(off)])).toMatchObject(no)
      expect(await runnerCall(page, target, 'threads:setGoal', [workspaceId, own(off), goalOf([{ value: 1 }]).goal, null])).toMatchObject(no)
      expect(inRunner(off.workspace.id, 'find /data -name goal.json -path "*/threads/*"')).toBe('')
    } finally {
      await context.close()
    }
  }, false)
})
