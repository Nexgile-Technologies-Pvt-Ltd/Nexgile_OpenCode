/**
 * SHL-4 (#1874): "Agents at work" and "Go on where you were" on a project's home, on the local stack.
 *
 * - Work that starts while the page is open is there within five seconds, goes from step to step, waits and ends with its result, and the page
 *   is never loaded again: a question to the agent and an automation that the platform itself starts, and each of the five kinds as rows.
 * - The answer of an agent is its person's own, on the page, in the answer and in its numbers.
 * - What waits for a person is first; a press opens the run, its pull request is a page of its own; a failure is one sentence, with Try again
 *   for who may.
 * - Twelve runs: five and "7 more", also while more of them start; none: no box, or when the next automation starts.
 * - A Viewer, somebody with a part, a guest, another organisation.
 * - Three seconds for each answer, a list that fails, a computer that slept, a second tab.
 * - The last four things with why they matter now; one that is gone makes room; files and pages of Knowledge.
 * - From 320 to 1440 pixels, light and dark, by keyboard, with less motion.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { AgentWorkKind } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { agentsDo, endRun, literal, nextStep, systemSql, type AgentsFor } from './support/agents.ts'
import { shareConnection } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { uploadFile } from './support/meeting.ts'
import { closeGuests, letIn } from './support/specs-guests.ts'
import { makeWaits } from './support/waits.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const MIA = 'member@acme.test'
/** How soon a change has to be on an open page (#1874). */
const LIVE = { timeout: 5_000 }

const w = (key: string, values?: Record<string, string | number>) => en(`specs.project.atWork.${key}`, values)
const box = (page: Page) => page.locator('section[data-agents-at-work]')
const read = (page: Page, count: number) => page.locator(`section[data-agents-at-work="${count}"]`)
const lines = (page: Page) => page.locator('[data-work]')
const line = (page: Page, kind: AgentWorkKind) => page.locator(`[data-work-kind="${kind}"]`)
const states = (page: Page) => lines(page).evaluateAll((all) => all.map((li) => (li as HTMLElement).dataset.workState))
const goOn = (page: Page) => page.locator('[data-home-continue]')
const recents = (page: Page) => page.locator('[data-home-recent]')
/** The home is there with what it says: the box may be missing by right. */
const ready = (page: Page) => page.locator('[data-stages="ready"]')
/** The page was not loaded again since `mark`. */
const mark = (page: Page) => page.evaluate(() => void ((window as unknown as { still: boolean }).still = true))
const isSamePage = (page: Page) => page.evaluate(() => (window as unknown as { still?: boolean }).still === true)

test.afterEach(closeGuests)

async function shopOf(team: SpecsTeam, key: string, person = EDITOR) {
  const project = await createProject(team, { name: 'Web shop', key })
  await addProjectMember(team, project.id, person, 'editor')
  const params = { orgId: team.orgId, projectId: project.id }
  const o: AgentsFor = { ...params, person: userIdOf(team, person) }
  return { project, params, o, url: specsPaths.project(team.orgSlug, key), page: team.people[person]!.page }
}

/** An automation whose webhook goes nowhere: a run of it is tried again for minutes, so it is going all the time. */
const nightShift = (team: SpecsTeam, projectId: string, url: string | { secretRef: string } = 'https://hooks.example.test/night') =>
  clientOf(team).call('specs.automations.create', {
    params: { orgId: team.orgId, projectId },
    body: {
      name: 'Tell the night shift',
      enabled: true,
      trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Europe/London' },
      action: { type: 'webhook', url, method: 'POST', headers: {}, bodyTemplate: '' },
      restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 24, cloudTaskPermissionMode: 'safe', mayChangeWorkItemStatus: false, mayOpenPullRequests: false, webhookAllowedHosts: ['hooks.example.test'], allowedSourceSlugs: [] },
    },
  })

test('what starts while the home is open is there within five seconds, changes its step, and ends with its result, on two pages at once and without a reload', async ({ browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }])
  await shareConnection(team, await scriptedModel(() => undefined, { reply: 'ok' }))
  const { project, params, o, url, page } = await shopOf(team, 'LIVE')
  await addProjectMember(team, project.id, MIA, 'editor')
  const mia = team.people[MIA]!.page
  for (const p of [page, mia]) {
    await openShown(p, team, url, ready(p))
    await expect(box(p)).toHaveCount(0)
    await mark(p)
  }
  // #2500: Mia writes a question in the box below, and it stays under her fingers whatever comes above it
  const question = mia.locator('[data-home-ask] textarea')
  await question.pressSequentially('What waits for me')
  const stands = async () => Math.round((await question.boundingBox())!.y)
  const place = await stands()

  // the platform's own: an automation that somebody runs now
  const { automation } = await nightShift(team, project.id)
  await clientOf(team).call('specs.automations.runNow', { params: { orgId: team.orgId, automationId: automation.id } })
  for (const p of [page, mia]) await expect(line(p, 'automation_run')).toContainText('Automation Tell the night shift', LIVE)

  expect(await stands()).toBe(place)
  await question.pressSequentially(' today?')

  // a cloud run, from its first step to its pull request
  const [run] = await agentsDo(o, [['aCloudRun', { title: 'Merge the older basket', at: 18, steps: ['plan:done', 'build:running'] }]])
  const building = line(page, 'cloud_run')
  await expect(building).toContainText('Merge the older basket', LIVE)
  await expect(building).toHaveAttribute('data-work-state', 'running')
  await expect(line(mia, 'cloud_run')).toBeVisible(LIVE)
  expect(await stands()).toBe(place)
  await expect(question).toBeFocused()
  await expect(question).toHaveValue('What waits for me today?')
  await expect(building.locator('[data-work-side]')).toHaveText(new RegExp(`^${w('step.building')}, 1[89] min$`))
  await nextStep(run!, 'build', 'tests')
  await expect(building.locator('[data-work-side]')).toContainText(w('step.testing'), LIVE)
  await expect(line(mia, 'cloud_run').locator('[data-work-side]')).toContainText(w('step.testing'), LIVE)
  await systemSql([`update work_item_runs set status = 'needs_you', thread_state = 'needs_you', last_event_at = now(), updated_at = now() where id = ${literal(run!)}`])
  await expect(building).toHaveAttribute('data-work-state', 'needs_you', LIVE)
  await expect(building.locator('[data-work-side]')).toContainText(w('waits.answer'))
  await expect(lines(page).first(), 'what waits for a person is first').toHaveAttribute('data-work-kind', 'cloud_run')
  await endRun(run!, { prUrl: 'https://github.com/shop/shop/pull/211' })
  await expect(building).toHaveAttribute('data-work-state', 'done', LIVE)
  await expect(building.locator('[data-work-words]')).toContainText(w('pullRequestNumber', { number: 211 }))
  await expect(line(mia, 'cloud_run')).toHaveAttribute('data-work-state', 'done', LIVE)

  // the platform's own: a question to the agent; how its answer ends depends on what runs agents on this machine, so it is stopped
  const eddie = clientOf(team, team.people[EDITOR])
  const { chat } = await eddie.call('specs.agentChats.create', { params, body: {} }, { idempotencyKey: randomUUID() })
  await eddie.call('specs.agentChats.send', { params: { orgId: team.orgId, chatId: chat.id }, body: { text: 'How long is a xylophone kept?' } }, { idempotencyKey: randomUUID() })
  await expect(line(page, 'chat_answer')).toContainText(w('answering'), LIVE)
  await eddie.call('specs.agentChats.cancel', { params: { orgId: team.orgId, chatId: chat.id } })
  await expect(line(page, 'chat_answer'), 'an answer of less than a minute leaves the list with its end').toHaveCount(0, LIVE)
  // one that goes on, and two more kinds that need a runner
  await agentsDo(o, [['anAnswer', {}], ['aRecoveryRun', { areas: ['done', 'running', 'waiting'] }], ['aJob', {}]])
  // where Specs is in full depth it counts the features that have their page (WHL-4), as this one has none
  await expect(line(page, 'recovery_run')).toContainText(new RegExp(`${w('areas_other', { done: 1, total: 3 })}|(?<!\\d)${w('written_other', { total: 0 })}`), LIVE)
  await expect(line(page, 'document_job')).toBeVisible(LIVE)
  await expect(read(page, 5)).toBeVisible()

  // the other person has all of it but the answer, and no number tells that there is one
  await expect(line(mia, 'document_job')).toBeVisible(LIVE)
  await expect(read(mia, 4)).toBeVisible()
  await expect(line(mia, 'chat_answer')).toHaveCount(0)
  const answers = await Promise.all(['home', 'agents-at-work'].map(async (path) => (await mia.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/${path}`)).text()))
  for (const text of answers) expect(text).not.toMatch(/chat_answer|xylophone/)
  for (const p of [page, mia]) expect(await isSamePage(p), 'the page was not loaded again').toBe(true)
  expect(await box(page).innerText()).not.toMatch(/xylophone|specs\./)
})

test('each of the five ends on the open page with what came of it; after an hour of sleep the times are right at once', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { params, o, url, page } = await shopOf(team, 'ENDS')
  const [cloud, automation, recovery, job] = await agentsDo(o, [
    ['aCloudRun', { title: 'Merge the older basket', at: 18, steps: ['tests:running'] }],
    ['anAutomationRun', { name: 'Read what people say', at: 4 }],
    ['aRecoveryRun', { areas: ['done', 'running'], at: 5 }],
    ['aJob', { at: 6 }],
    // an answer of less than a minute leaves the list with its end; this one took two
    ['anAnswer', { at: 2 }],
  ])
  const eddie = clientOf(team, team.people[EDITOR])
  const { items: [chat] } = await eddie.call('specs.agentChats.list', { params })
  await page.clock.install()
  await openShown(page, team, url, read(page, 5))
  await mark(page)

  // the lid is closed for an hour, and nothing answers yet when it is opened: the time is of the page's own
  const time = line(page, 'cloud_run').locator('[data-work-side]')
  await expect(time).toHaveText(/, 1[89] min$/)
  team.people[EDITOR]!.consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|Failed to load resource/)
  await page.context().setOffline(true)
  await page.clock.fastForward('01:00:00')
  await expect(time).toHaveText(/, 1 hr, 1[89] min$/)
  await page.context().setOffline(false)
  await reloadShown(page, team, read(page, 5))
  await mark(page)

  const ends = async (kind: AgentWorkKind, state: string, side: RegExp) => {
    await expect(line(page, kind), kind).toHaveAttribute('data-work-state', state, LIVE)
    await expect(line(page, kind).locator('[data-work-side]'), kind).toHaveText(side)
  }
  await eddie.call('specs.agentChats.cancel', { params: { orgId: team.orgId, chatId: chat!.id } })
  await ends('chat_answer', 'stopped', /^stopped /)
  await systemSql([`update automation_runs set status = 'succeeded', finished_at = now() where id = ${literal(automation!)}`])
  await ends('automation_run', 'done', /^(just )?now|second/)
  await systemSql([`update recovery_areas set state = 'done' where run_id = ${literal(recovery!)}`, `update recovery_runs set state = 'done', ended_at = now(), updated_at = now() where id = ${literal(recovery!)}`])
  await ends('recovery_run', 'done', /^(just )?now|second/)
  await expect(line(page, 'recovery_run')).toContainText(w('recovery.recovered'))
  await systemSql([`update agent_jobs set status = 'succeeded', instruction = null, suggestion_count = 3, finished_at = now() where id = ${literal(job!)}`])
  await ends('document_job', 'done', new RegExp(`^${w('suggestions_other', { n: 3 })}, `))
  await endRun(cloud!, { errorCode: 'internal' })
  await ends('cloud_run', 'failed', /^failed /)
  expect(new Set(await states(page))).toEqual(new Set(['done', 'failed', 'stopped']))
  expect(await isSamePage(page)).toBe(true)
  // one press opens what ended
  await line(page, 'recovery_run').locator('[data-work-open]').click()
  await expect(page).toHaveURL(new RegExp(`/recovery\\?run=${recovery}$`))
})

test('one press opens each of the five; the pull request is a link of its own; what waits for a decision goes on when somebody decides', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { o, url, page } = await shopOf(team, 'OPEN')
  const [cloud, automation, , recovery] = await agentsDo(o, [
    ['aCloudRun', { status: 'finished', at: 60, endedAt: 25, prUrl: 'https://github.com/shop/shop/pull/211', recorded: 48, steps: ['plan:done', 'build:done', 'try:done', 'pull_request:done'] }],
    ['anAutomationRun', { status: 'waiting', at: 9, calls: ['triage_feedback', 'triage_feedback'] }],
    ['anAnswer', { at: 3, steps: [{ kind: 'code' }] }],
    ['aRecoveryRun', { areas: ['running'] }],
    ['aJob', {}],
  ])
  await openShown(page, team, url, read(page, 5))
  expect(await states(page)).toEqual(['needs_you', 'running', 'running', 'running', 'done'])
  await expect(line(page, 'automation_run').locator('[data-work-side]')).toContainText(w('waits.yourDecision'))
  await expect(line(page, 'automation_run').locator('[data-work-below]')).toContainText('and 1 more decision')
  await expect(line(page, 'cloud_run').locator('[data-work-side]')).toHaveText(new RegExp(`^${w('video', { time: '0:48' })}, 2[56] minutes ago$`))
  // as it is shown: no space is lost between the two links
  expect(await line(page, 'cloud_run').locator('[data-work-words]').innerText()).toMatch(/^Built OPEN-\d+, pull request 211/)
  const pullRequest = line(page, 'cloud_run').locator('[data-work-pull-request]')
  await expect(pullRequest).toHaveAttribute('href', 'https://github.com/shop/shop/pull/211')
  await expect(pullRequest).toHaveAttribute('target', '_blank')
  // the link lies above the one of the line: a press on it is one on it
  // (what is below the numbers of the project is there once they are)
  await expect.poll(() => pullRequest.evaluate((a) => {
    const at = a.getBoundingClientRect()
    return document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2)?.closest('a') === a
  })).toBe(true)

  const opens: Record<AgentWorkKind, RegExp> = {
    cloud_run: new RegExp(`/items/OPEN-\\d+/runs/${cloud}$`),
    automation_run: new RegExp(`/automations/runs/${automation}$`),
    chat_answer: /\/ask\?chat=[0-9a-f-]{36}$/,
    recovery_run: new RegExp(`/recovery\\?run=${recovery}$`),
    document_job: /\/s\/[a-z0-9-]+(\/[a-z]+)?$/,
  }
  for (const [kind, address] of Object.entries(opens) as [AgentWorkKind, RegExp][]) {
    // a press at the far end of the line, away from the words, opens it as well
    const at = (await line(page, kind).boundingBox())!
    await line(page, kind).click({ position: { x: at.width - 6, y: 8 } })
    await expect(page, kind).toHaveURL(address)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.getByRole('heading', { name: en('web.shell.notFound.title') })).toHaveCount(0)
    await openShown(page, team, url, read(page, 5))
  }

  await mark(page)
  await systemSql([
    `update automation_pending_calls set status = 'rejected', decided_at = now() where run_id = ${literal(automation!)}`,
    `update automation_runs set status = 'succeeded', finished_at = now() where id = ${literal(automation!)}`,
  ])
  await expect(line(page, 'automation_run')).toHaveAttribute('data-work-state', 'done', LIVE)
  expect((await states(page))[0]).toBe('running')
  expect(await isSamePage(page)).toBe(true)
})

test('twelve runs: five lines and "7 more", which opens all of them in place, also while one ends and one starts; by keyboard; Show fewer', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { o, url, page } = await shopOf(team, 'MANY')
  const made = await agentsDo(o, Array.from({ length: 12 }, (_, n) => ['aCloudRun', { title: `Work ${n + 1}`, at: n + 2, steps: ['build:running'] }] as const))
  await openShown(page, team, url, read(page, 12))
  await expect(lines(page)).toHaveCount(5)
  // the newest first
  expect(await lines(page).evaluateAll((all) => all.map((li) => /Work \d+/.exec(li.textContent ?? '')?.[0]))).toEqual([1, 2, 3, 4, 5].map((n) => `Work ${n}`))
  const more = page.locator('[data-agents-more]')
  await expect(more).toHaveText(w('more_other', { n: 7 }))
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  // in a window that has room for all of it
  const size = page.viewportSize()!
  await page.setViewportSize({ width: size.width, height: 2_000 })
  await lines(page).nth(4).locator('[data-work-open]').focus()
  await page.keyboard.press('Tab')
  await expect(more).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(lines(page)).toHaveCount(12)
  await expect(more).toHaveText(w('fewer'))
  await expect(more, 'the focus stays on the button').toBeFocused()
  await page.keyboard.press('Enter')
  await expect(lines(page)).toHaveCount(5)
  // where the new lines push the button out of sight, the focus is on the first of them: Tab goes to its link, and a second Enter opens nothing
  await page.setViewportSize({ width: size.width, height: 600 })
  await more.press('Enter')
  await expect(lines(page)).toHaveCount(12)
  await expect(more).not.toBeInViewport()
  await expect(lines(page).nth(5), 'the first new line').toBeFocused()
  await expect(lines(page).nth(5)).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`${url}$`))
  await page.keyboard.press('Tab')
  await expect(lines(page).nth(5).locator('[data-work-open]')).toBeFocused()
  await page.setViewportSize(size)
  await more.focus()

  await mark(page)
  await endRun(made[11]!, { errorCode: 'internal' })
  await expect(page.locator(`[data-work="cloud_run:${made[11]}"]`)).toHaveAttribute('data-work-state', 'failed', LIVE)
  await agentsDo(o, [['aCloudRun', { title: 'Work 13', at: 0, steps: ['plan:running'] }]])
  await expect(lines(page)).toHaveCount(13, LIVE)
  await expect(lines(page).first()).toContainText('Work 13')
  await page.keyboard.press('Enter')
  await expect(lines(page)).toHaveCount(5)
  await expect(more).toHaveText(w('more_other', { n: 8 }))
  await expect(lines(page).first(), 'the short list is as new as the long one was').toContainText('Work 13')
  expect(await isSamePage(page)).toBe(true)

  // sixty: the open list has fifty and says how many are not in it
  await agentsDo(o, Array.from({ length: 48 }, (_, n) => ['aCloudRun', { title: `Late ${n}`, at: 100 + n }] as const))
  await expect(read(page, 61)).toBeVisible(LIVE)
  await more.click()
  await expect(lines(page)).toHaveCount(50)
  await expect(box(page)).toContainText(w('notShown_other', { n: 11 }))
})

test('a run that failed says why in one sentence and offers to try again to who may; a held run waits for a place; Run now that fails at once', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const { project, o, url, page } = await shopOf(team, 'FAIL')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  await agentsDo(o, [
    ['aCloudRun', { title: 'Pay by card', status: 'failed', at: 40, endedAt: 12, errorCode: 'internal' }],
    ['aCloudRun', { title: 'Send the receipt', status: 'queued', heldBy: 'active_runs', at: 130 }],
    ['anAutomationRun', { name: 'Nightly check', status: 'failed', at: 20, endedAt: 19, errorCode: 'a_code_of_next_year' }],
  ])
  await openShown(page, team, url, read(page, 3))
  expect(await states(page)).toEqual(['waits', 'failed', 'failed'])
  await expect(lines(page).first().locator('[data-work-side]')).toHaveText(new RegExp(`^${w('waits.place')}, 2 hr, 1\\d min$`))
  const failed = page.locator('[data-work-kind="cloud_run"][data-work-state="failed"]')
  await expect(failed.locator('[data-work-side]')).toHaveText(/^failed 1[23] minutes ago$/)
  const why = (await failed.locator('[data-work-below]').innerText()).trim()
  expect(why).toMatch(/^[A-Z][^\n]{10,160}Try again$/)
  expect(await box(page).innerText()).not.toMatch(/xylophone|internal|next_year|\bat \w+ \(/)
  await failed.locator('[data-work-again]').click()
  // the item's page with its dialog open; the page takes the question for it out of its address at once, so the address is not looked at for it
  await expect(page).toHaveURL(/\/items\/FAIL-\d+(\?|$)/)
  const key = /FAIL-\d+/.exec(page.url())![0]
  await expect(page.getByRole('dialog', { name: en('specs.cloudRun.dialog.title', { key }) })).toBeVisible()

  // the same for who may only read: the sentence, and nothing to press again
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, url, read(viewer, 3))
  await mark(viewer)
  expect(await states(viewer)).toEqual(['waits', 'failed', 'failed'])
  await expect(viewer.locator('[data-work-below]').first()).toBeVisible()
  await expect(viewer.locator('[data-work-again]')).toHaveCount(0)

  // the platform's own: an automation that goes to an address that nobody entered yet
  const { automation } = await nightShift(team, project.id, { secretRef: 'NIGHT_ADDRESS' })
  await clientOf(team).call('specs.automations.runNow', { params: { orgId: team.orgId, automationId: automation.id } })
  const own = lines(viewer).filter({ hasText: 'Tell the night shift' })
  await expect(own).toHaveAttribute('data-work-state', 'failed', LIVE)
  await expect(own.locator('[data-work-below]')).toHaveText(en('specs.automations.runErrors.webhookSecretMissing'))
  expect(await isSamePage(viewer)).toBe(true)
})

test('nothing runs: no box at all, one line once an automation is on, and the box goes when the last thing of the day is a day old', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, o, url, page } = await shopOf(team, 'IDLE')
  await agentsDo(o, [['aCloudRun', { status: 'finished', at: 2000, endedAt: 1441 }]])
  await openShown(page, team, url, ready(page))
  await expect(box(page)).toHaveCount(0)
  await expect(goOn(page)).toBeVisible()

  const { automation } = await nightShift(team, project.id)
  await reloadShown(page, team, box(page))
  await expect(page.locator('[data-agents-idle]')).toHaveText(/^Nothing runs\. The next one is (today|tomorrow|on [A-Z][a-z]+) at \d\d:\d\d( [AP]M)?\.$/)
  await expect(lines(page)).toHaveCount(0)
  const { automation: now } = await clientOf(team).call('specs.automations.get', { params: { orgId: team.orgId, automationId: automation.id } })
  const next = new Date(now.nextRunAt!)
  const time = await page.evaluate((at) => new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(new Date(at)), next.toISOString())
  await expect(page.locator('[data-agents-idle]')).toContainText(time)

  await clientOf(team).call('specs.automations.disable', { params: { orgId: team.orgId, automationId: automation.id } })
  await reloadShown(page, team, ready(page))
  await expect(box(page)).toHaveCount(0)
})

test('a Viewer sees the runs of the project; somebody with a part, a guest and another organisation are told nothing', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: MIA, orgRole: 'editor' }])
  const { project, params, o, url, page } = await shopOf(team, 'WHO')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const feature = await clientOf(team).call('specs.projectDocs.create', { params, body: { kind: 'feature', title: 'Shipping', name: 'shipping' } })
  await clientOf(team).call('specs.areas.put', { params: { ...params, userId: userIdOf(team, MIA) }, body: { role: 'editor', documentIds: [feature.id] } })
  await agentsDo(o, [['aCloudRun', { title: 'Secret basket', at: 5, steps: ['build:running'] }], ['anAnswer', {}]])

  await openShown(page, team, url, read(page, 2))
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, url, read(viewer, 1))
  await expect(line(viewer, 'cloud_run')).toContainText('Secret basket')

  const mia = team.people[MIA]!.page
  await openShown(mia, team, url, ready(mia))
  await expect(box(mia)).toHaveCount(0)
  await expect(goOn(mia)).toBeVisible()
  const askedBy = async (who: Pick<Page, 'request'>) => {
    const answer = await who.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/agents-at-work`)
    return { status: answer.status(), text: await answer.text() }
  }
  expect((await askedBy(mia)).status).toBe(404)

  const guest = await letIn(browser, team.owner.page, { id: team.orgId, slug: team.orgSlug }, project.id, spec.documents[0]!.id, { role: 'viewer' })
  const outside = await signedInRequestContext('member@globex.test')
  for (const who of [guest.page, outside]) {
    const answer = await askedBy(who)
    expect(answer.status).toBe(404)
    expect(answer.text).not.toMatch(/basket|cloud_run/)
  }
  await outside.request.dispose()
})

test('three seconds for each answer; a list that cannot be read keeps its lines and is asked for again; a computer that slept; the same page twice', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { o, url, page } = await shopOf(team, 'SLOW')
  const made = await agentsDo(o, Array.from({ length: 7 }, (_, n) => ['aCloudRun', { title: `Work ${n + 1}`, at: n + 2, steps: ['build:running'] }] as const))

  const slow = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    const response = await route.fetch()
    await new Promise((done) => setTimeout(done, 3_000))
    await route.fulfill({ response }).catch(() => {})
  }
  const home = /\/spec-projects\/[^/]+\/home(\?|$)/
  const list = /\/agents-at-work\?/
  await page.route(home, slow)
  await page.goto(url)
  await expect(box(page), 'the place of the box is there while it is read').toHaveAttribute('aria-busy', 'true')
  await expect(read(page, 7)).toBeVisible()
  await page.unroute(home)

  // slow, and pressed twice: the last press counts
  await page.route(list, slow)
  const more = page.locator('[data-agents-more]')
  await more.click()
  await expect(more).toHaveAttribute('aria-busy', 'true')
  await expect(lines(page), 'the first five stay while the rest is on its way').toHaveCount(5)
  await more.click()
  await expect(more).toHaveText(w('more_other', { n: 2 }))
  await holds(() => lines(page).count(), 5, 4_000, 'the lines of the short list')
  await page.unroute(list)

  team.people[EDITOR]!.consoleGuard.allow(/status of 503/)
  await page.route(list, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"x"}}' }))
  await more.click()
  await expect(box(page).locator('[data-specs-problem]')).toBeVisible()
  await expect(lines(page)).toHaveCount(5)
  await page.unroute(list)
  await box(page).locator('[data-specs-problem]').getByRole('button').click()
  await expect(lines(page)).toHaveCount(7)
  await expect(box(page).locator('[data-specs-problem]')).toHaveCount(0)
  await more.click()

  // the computer sleeps, and a run ends meanwhile
  await mark(page)
  const second = await page.context().newPage()
  await second.goto(url)
  await expect(read(second, 7)).toBeVisible()
  team.people[EDITOR]!.consoleGuard.allow(/ERR_INTERNET_DISCONNECTED|Failed to load resource/)
  await page.context().setOffline(true)
  await endRun(made[0]!, { prUrl: 'https://github.com/shop/shop/pull/5' })
  await page.context().setOffline(false)
  for (const p of [page, second]) await expect(p.locator(`[data-work="cloud_run:${made[0]}"]`).or(p.locator('[data-agents-more]')).first()).toBeVisible()
  for (const p of [page, second]) {
    if (await p.locator('[data-agents-more]').getAttribute('aria-expanded') === 'false') await p.locator('[data-agents-more]').click()
    await expect(p.locator(`[data-work="cloud_run:${made[0]}"]`)).toHaveAttribute('data-work-state', 'done', { timeout: 30_000 })
  }
  expect(await isSamePage(page)).toBe(true)
})

test('what starts while the home is still being read is there with its first list, without another change', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { o, url, page } = await shopOf(team, 'EARLY')
  await agentsDo(o, [['aCloudRun', { title: 'There before', at: 5, steps: ['build:running'] }]])

  // the home's answer is written before the second run starts, and arrives after it
  const written = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  let isFirst = true
  await page.route(/\/spec-projects\/[^/]+\/home(\?|$)/, async (route) => {
    if (!isFirst) return route.continue()
    isFirst = false
    const response = await route.fetch()
    written.resolve()
    await gate.promise
    await route.fulfill({ response })
  })
  await page.goto(url)
  await written.promise
  await agentsDo(o, [['aCloudRun', { title: 'Started meanwhile', at: 0, steps: ['build:running'] }]])
  gate.resolve()
  await expect(read(page, 2)).toBeVisible({ timeout: 10_000 })
  await expect(lines(page)).toHaveCount(2)
})

test('go on where you were: the last four things with what they are and why they matter now; one that is gone makes room; one press opens it', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { project, params, o, url, page } = await shopOf(team, 'GOON')
  const client = clientOf(team)
  await openShown(page, team, url, goOn(page))
  await expect(page.locator('[data-home-continue-empty]')).toBeVisible()

  const merge = await createSpec(team, project.id, { name: 'Basket merge', type: 'feature' })
  const checkout = await createSpec(team, project.id, { name: 'Checkout service', type: 'feature' })
  const item = async (title: string) => (await client.call('specs.workItems.create', { params, body: { title } })) as { id: string; key: string }
  const [blocked, gone, plain] = [await item('Pay by card'), await item('A thing that goes'), await item('Send the receipt')]
  const { file: kickoff } = await client.call('specs.knowledge.project.createNote', { params, body: { name: 'Kick-off with customer service', markdown: 'They call when a card fails.' } }, { idempotencyKey: randomUUID() })
  await systemSql([`update work_items set status = 'blocked', blocked_reason = 'by the card provider' where id = ${literal(blocked.id)}`])

  const visit = async (path: string, shows: Locator) => {
    await openShown(page, team, path.startsWith('/') ? path : `${url}/${path}`, shows.first())
    await expect.poll(() => page.evaluate((words) => Object.keys(localStorage).some((k) => k.startsWith('nexgile.specs.recent.') && localStorage.getItem(k)!.includes(words)), path.split('/').at(-1)!)).toBe(true)
  }
  const main = page.locator('main')
  await visit(`items/${plain.key}`, main.getByText('Send the receipt'))
  await visit(`${specsPaths.home(team.orgSlug)}/knowledge/${kickoff.documentId}`, main.getByText('They call when a card fails.'))
  await visit(`items/${blocked.key}`, main.getByText('Pay by card'))
  await visit(`items/${gone.key}`, main.getByText('A thing that goes'))
  await visit(`s/${checkout.slug}/design`, main)
  await visit(`s/${merge.slug}/requirements`, main)

  await openShown(page, team, url, recents(page).nth(3))
  await expect(recents(page)).toHaveCount(4)
  const names = () => recents(page).locator('[data-home-recent-link]').allInnerTexts()
  await expect.poll(names).toEqual(['Basket merge', 'Checkout service', `${gone.key} A thing that goes`, `${blocked.key} Pay by card`])
  const detail = (n: number) => recents(page).nth(n).locator('[data-home-recent-detail]')
  await expect(detail(0)).toHaveText(new RegExp(`^${en('specs.project.goOn.kind.requirements')}, `))
  await expect(detail(1)).toHaveText(new RegExp(`^${en('specs.project.goOn.kind.design')}, `))
  await expect(detail(3)).toHaveText('Blocked: by the card provider')

  // one is deleted, and somebody asks the person for something in another
  await client.call('specs.workItems.delete', { params: { orgId: team.orgId, key: gone.key } })
  const requirements = merge.documents.find((d) => d.kind === 'requirements')!.id
  await makeWaits({ ...o, other: team.owner.userId }, [['aComment', requirements, { body: 'Is this right?' }]])
  await reloadShown(page, team, recents(page).nth(3))
  await expect.poll(names).toEqual(['Basket merge', 'Checkout service', `${blocked.key} Pay by card`, 'Kick-off with customer service'])
  await expect(detail(0)).toHaveText(en('specs.project.goOn.comments_one', { n: 1 }))
  await expect(detail(3)).toHaveText(new RegExp(`^${en('specs.project.goOn.kind.knowledge')}, `))

  // the platform cannot say what they are: they are there as the browser remembers them
  const opened = /\/opened\?/
  team.people[EDITOR]!.consoleGuard.allow(/status of 503/)
  await page.route(opened, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"x"}}' }))
  await openShown(page, team, url, recents(page).nth(3))
  await expect(recents(page)).toHaveCount(4)
  await page.unroute(opened)

  await openShown(page, team, url, recents(page).nth(3))
  await recents(page).filter({ hasText: 'Pay by card' }).click()
  await expect(page).toHaveURL(new RegExp(`/items/${blocked.key}$`))
})

test('go on where you were in Knowledge: a file, a page that only the person sees and a page of the organisation, each by its name of now', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { params, url, page } = await shopOf(team, 'GOKNOW')
  const { orgId } = team
  const eddie = clientOf(team, page)
  const name = (words: string) => ({ idempotencyKey: randomUUID(), body: { name: words, markdown: `${words}, in more words.` } })
  const kickoff = await uploadFile({ team, params }, 'Kick-off.txt', Buffer.from('They call when a card fails.'), 'text/plain')
  const { area } = await eddie.call('specs.knowledge.private.open', { params })
  const make = async (who: ReturnType<typeof clientOf>, projectId: string, { body, idempotencyKey }: ReturnType<typeof name>) =>
    (await who.call('specs.knowledge.project.createNote', { params: { orgId, projectId }, body }, { idempotencyKey })).file
  const mine = await make(eddie, area.id, name('What I think'))
  const { body, idempotencyKey } = name('House style')
  const { file: ours } = await clientOf(team).call('specs.knowledge.org.createNote', { params: { orgId }, body }, { idempotencyKey })

  const main = page.locator('main')
  for (const [id, words] of [[kickoff, 'They call when a card fails.'], [mine.id, 'What I think, in more words.'], [ours.id, 'House style, in more words.']] as const) {
    await openShown(page, team, `${url}/knowledge/${id}`, main.getByText(words).first())
  }
  await openShown(page, team, url, recents(page).nth(2))
  const names = () => recents(page).locator('[data-home-recent-link]').allInnerTexts()
  const detail = (n: number) => recents(page).nth(n).locator('[data-home-recent-detail]')
  await expect.poll(names).toEqual(['House style', 'What I think', 'Kick-off.txt'])
  await expect(detail(0)).toHaveText(new RegExp(`^${en('specs.project.goOn.kind.knowledge')}, `))
  await expect(detail(1)).toHaveText(new RegExp(`^${en('specs.project.goOn.kind.knowledge')}, `))
  await expect(detail(2)).toHaveText(new RegExp(`^${en('specs.project.goOn.kind.file')}, `))

  // the file has another name since, and one press opens it
  await clientOf(team).call('specs.knowledge.update', { params: { orgId, fileId: kickoff }, body: { name: 'First talk.txt' } })
  await reloadShown(page, team, recents(page).nth(2))
  await expect.poll(names).toEqual(['House style', 'What I think', 'First talk.txt'])
  await recents(page).filter({ hasText: 'First talk.txt' }).click()
  await expect(page).toHaveURL(new RegExp(`/knowledge/${kickoff}$`))
  await expect(main.getByText('They call when a card fails.').first()).toBeVisible()

  // deleted: it leaves the list, and is the newest no more
  await clientOf(team).call('specs.knowledge.delete', { params: { orgId, fileId: kickoff } })
  await openShown(page, team, url, recents(page).nth(1))
  await expect.poll(names).toEqual(['House style', 'What I think'])
})

/** What is cut or stands outside the box, and what is too small for a thumb. */
const wrongIn = (root: Locator, isPhone: boolean) =>
  root.evaluate((element, thumb) => {
    const wrong: string[] = []
    if (document.documentElement.scrollWidth > window.innerWidth) wrong.push('the page scrolls sideways')
    const outer = element.getBoundingClientRect()
    for (const part of element.querySelectorAll<HTMLElement>('a, button, span, h2, p, strong')) {
      const p = part.getBoundingClientRect()
      if (p.width === 0 || getComputedStyle(part).position === 'absolute') continue
      const words = (part.textContent ?? '').slice(0, 40)
      if (p.left < outer.left - 1 || p.right > outer.right + 1) wrong.push(`"${words}" stands outside`)
      if (thumb && part.matches('button, [data-work-again]') && p.height < 44) wrong.push(`"${words}" is ${Math.round(p.height)} high`)
    }
    if (thumb) for (const li of element.querySelectorAll('li')) if (li.getBoundingClientRect().height < 44) wrong.push('a line is lower than a thumb')
    return wrong
  }, isPhone)

test('from 320 to 1440 pixels and with zoom, light and dark, with very long names; by keyboard; with less motion nothing turns', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { o, url, page } = await shopOf(team, 'SIZE')
  const long = 'Rechnungszustellungsbestätigungsschreiben'
  await agentsDo(o, [
    ['anAutomationRun', { name: `${long} أهلا بالعالم ${long}`, status: 'waiting', at: 2000, calls: ['triage_feedback'] }],
    ['aCloudRun', { title: `${long}${long}${long}`, at: 18, steps: ['tests:running'] }],
    ['aCloudRun', { title: 'Keep the basket', status: 'finished', at: 60, endedAt: 25, prUrl: 'https://github.com/shop/shop/pull/123456', recorded: 754 }],
    ['aCloudRun', { title: 'Pay by card', status: 'failed', at: 60, endedAt: 30, errorCode: 'internal' }],
    ['anAnswer', { steps: [{ kind: 'search' }] }],
    ['aRecoveryRun', { areas: ['done', 'running'] }],
  ])
  for (const [width, height] of [[1440, 900], [1280, 800], [720, 450], [640, 400], [390, 844], [320, 700]] as const) {
    await page.setViewportSize({ width, height })
    await openShown(page, team, url, read(page, 6))
    // the same address once more is a reload, and the list stays as long as it was
    if (await page.locator('[data-agents-more]').getAttribute('aria-expanded') === 'false') await page.locator('[data-agents-more]').click()
    await expect(lines(page)).toHaveCount(6)
    for (const part of [box(page), goOn(page)]) expect(await wrongIn(part, width < 640), `at ${width} pixels`).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page, { include: 'section[data-agents-at-work]' })
      await expectNoSeriousViolations(page, { include: '[data-home-continue]' })
    }
    await page.emulateMedia({ colorScheme: 'light' })
  }

  const turning = () => page.locator('[data-work-state="running"] svg').first().evaluate((svg) => getComputedStyle(svg).animationName)
  expect(await turning()).not.toBe('none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await turning()).toBe('none')

  // by keyboard: each line once, and the links in it after it
  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, url, read(page, 6))
  // in Firefox the same address once more is a visit of its own, and the list begins short
  if (await page.locator('[data-agents-more]').getAttribute('aria-expanded') === 'true') await page.locator('[data-agents-more]').click()
  await expect(lines(page)).toHaveCount(5)
  await lines(page).first().locator('[data-work-open]').focus()
  const order: string[] = []
  for (let n = 0; n < 12 && !(await page.locator('[data-agents-more]').evaluate((b) => b === document.activeElement)); n++) {
    order.push(await page.evaluate(() => Object.keys((document.activeElement as HTMLElement).dataset).join()))
    await page.keyboard.press('Tab')
  }
  expect(order).toEqual(['workOpen', 'workOpen', 'workOpen', 'workOpen', 'workOpen', 'workPullRequest'])
  await lines(page).nth(1).locator('[data-work-open]').focus()
  await page.keyboard.press('Enter')
  await expect(page).not.toHaveURL(new RegExp(`${url}$`))
})
