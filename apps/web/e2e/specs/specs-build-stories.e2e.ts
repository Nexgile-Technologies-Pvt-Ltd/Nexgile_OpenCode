/**
 * "Who builds these stories?" on the Plan page (docs/specs/work-items.md, "Hand stories to an agent"), on the local stack
 * with a fresh organisation per test:
 *
 * - The choices: the next story stands there; with the keyboard the person chooses others and who builds them. The request
 *   for a coding agent of their own is copied; a colleague gets the tasks; the desktop app is opened on the first one, whose
 *   tasks are the person's then; tasks of somebody else are taken over only after the person said so. A Viewer has none of
 *   it. axe, and 320 px wide.
 * - With an agent in the cloud (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise) and no workspace: two stories, the second
 *   after the first. Start building makes the workspace, whose page asks what its repository brings along, and the runs
 *   start when the person comes back. The first story's pull request names both of its tasks; its merge starts the second
 *   story, which nobody touched again. On the new screens the first one is one box in both of its tasks, with the steps that were
 *   done and those that were not.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { pasteElsewhere } from '../support/clipboard.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { deleteWorkspaces, shareModel } from '../support/workspace.ts'
import { editorSpec, seedDocument, type EditorSpec } from './support/spec-editor.ts'
import { clientOf, expect, HAS_NEW_SCREENS, openShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const [EDITOR, VIEWER] = ['editor@acme.test', 'viewer@acme.test']

const REQUIREMENTS = [
  '# Requirements Document', '', '## Requirements', '',
  '### Requirement 1: The basket survives sign-in', '', '**User Story:** As a customer, I want to keep my basket.', '', '#### Acceptance Criteria', '',
  '1. WHEN a customer signs in THE SYSTEM SHALL keep the basket', '2. WHEN there is an older basket THE SYSTEM SHALL join both', '',
  '### Requirement 2: The basket follows the customer', '', '**User Story:** As a customer, I want my basket on my phone, too.', '', '#### Acceptance Criteria', '',
  '1. THE SYSTEM SHALL show the same basket on each device', '',
  '### Requirement 3: Prices are checked again', '', '**User Story:** As a shop, I want today’s prices.', '', '#### Acceptance Criteria', '', '1. WHEN a price changed THE SYSTEM SHALL say so', '',
].join('\n')
const TASKS = [
  '# Implementation Plan', '',
  '- [ ] 1. Save the basket with the customer', '  - _Requirements: 1.1_',
  '- [ ] 2. Join an older basket', '  - _Requirements: 1.2_',
  '- [ ] 3. Read the basket on each device', '  - _Requirements: 2.1_', '  - _Depends: 2_',
  '- [ ] 4. Look the prices up again', '  - _Requirements: 3.1_', '',
].join('\n')

const planPath = (team: SpecsTeam, target: EditorSpec) => `${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug)}/plan`
const card = (page: Page) => page.locator('[data-build]')
const box = (page: Page, story: string) => page.locator(`[data-build-story="${story}"]`)
const go = (page: Page) => page.locator('[data-build-go]')
const said = (page: Page) => page.locator('[data-plan-done]')
const run = (page: Page, story: string) => page.locator(`[data-plan-story="${story}"] [data-plan-run]`)
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

/** The spec with its work items (SHOP-1 to SHOP-4). */
async function planned(team: SpecsTeam, roles: Record<string, 'editor' | 'viewer'>): Promise<EditorSpec> {
  const target = await editorSpec(team, roles, 'SHOP')
  await seedDocument(team, target.documents.requirements!, REQUIREMENTS)
  await seedDocument(team, target.documents.tasks!, TASKS)
  await clientOf(team).call('specs.workItems.generate', { params: { orgId: team.orgId, specId: target.spec.id } })
  return target
}

const itemOf = (team: SpecsTeam, key: string) => clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })
const assignees = async (team: SpecsTeam) => Promise.all([1, 2, 3, 4].map(async n => (await itemOf(team, `SHOP-${n}`)).assigneeId))

test('stories go to a colleague, to the person’s own agent and to their computer', async ({ page, browser, browserName, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  // no program on this machine opens the desktop app's addresses, and Chromium says so
  consoleGuard.allow(/nexgilecode:/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const target = await planned(team, { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  await openShown(page, team, planPath(team, target), card(page))

  // The next story stands there; another one with the keyboard, and who builds them with the arrows
  await expect(card(page).getByRole('heading')).toHaveText(en('specs.plan.build.who_one'))
  await expect(box(page, '1')).toBeChecked()
  await expect(card(page).locator('[data-build-no-repository]')).toBeVisible()
  await expect(go(page)).toBeDisabled()
  await expectNoSeriousViolations(page)
  await box(page, '3').press('Space')
  await expect(card(page).getByRole('heading')).toHaveText(en('specs.plan.build.who_other', { count: 2 }))
  await card(page).locator('[data-builder="cloud"]').focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(card(page).locator('[data-builder="agent"]')).toBeChecked()

  // My own coding agent: the request names the tasks that are left, and is on the clipboard
  const request = card(page).locator('[data-build-request]')
  await expect(request).toHaveValue(/SHOP-1, SHOP-2,? and SHOP-4/)
  await expectNoSeriousViolations(page)
  // The other browsers know no such permission, and need none
  if (browserName === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await go(page).press('Enter')
  await expect(said(page)).toContainText(en('specs.plan.build.done.copied'))
  await expect(said(page)).toBeFocused()
  expect(await pasteElsewhere(page)).toContain('SHOP-1, SHOP-2')
  await expect(box(page, '3')).toBeChecked()

  // A colleague: nobody has a task yet, so the person says who
  await box(page, '1').press('Space')
  await card(page).locator('[data-builder="colleague"]').check()
  await go(page).click()
  await expect(card(page).locator('[data-specs-problem]')).toHaveText(en('specs.plan.build.errors.person'))
  await card(page).locator('[data-person-input]').fill('eddie')
  await page.keyboard.press('Enter')
  await expect(go(page)).toHaveText(en('specs.plan.build.go.colleague', { name: 'Eddie Editor' }))
  await expectNoSeriousViolations(page)
  await go(page).press('Enter')
  await expect(said(page)).toContainText(en('specs.plan.build.done.colleague_one', { name: 'Eddie Editor' }))
  const eddie = team.people[EDITOR]!
  expect(await assignees(team)).toEqual([null, null, null, eddie.userId])
  await expect(page.locator('[data-plan-task="4"] .plan-person')).toBeVisible()
  await expect(box(page, '1')).not.toBeChecked()
  await expect(go(page)).toBeDisabled()
  // Eddie is told of it like of any other task
  await expect.poll(async () => (await (await eddie.page.request.get(`/api/v1/me/notifications?limit=20`)).text()).includes('SHOP-4'), { timeout: 30_000 }).toBe(true)

  // My computer: the tasks of Eddie are taken over only after the person said so
  await box(page, '2').check()
  await box(page, '3').check()
  await card(page).locator('[data-builder="computer"]').check()
  await go(page).click()
  await expect(card(page).locator('[data-specs-problem]')).toHaveText(en('specs.plan.build.errors.takeOver'))
  expect(await assignees(team)).toEqual([null, null, null, eddie.userId])
  await card(page).locator('[data-build-take-over]').check()
  await expectNoSeriousViolations(page)
  await go(page).click()
  await expect(said(page).getByRole('link')).toHaveAttribute('href', `nexgilecode://work-items/item/${team.orgSlug}/SHOP-3`)
  expect(await assignees(team)).toEqual([null, null, team.owner.userId, team.owner.userId])

  // The desktop app's link chooses its story here, once: the address does not keep it, and nothing starts
  await page.goto(`${planPath(team, target)}?build=3`)
  await expect(box(page, '3')).toBeChecked()
  await expect(box(page, '1')).not.toBeChecked()
  await expect(page).toHaveURL(new RegExp(`${planPath(team, target)}$`))

  // 320 px wide: under the stories stands the way to the card
  await page.setViewportSize({ width: 320, height: 780 })
  await box(page, '1').check()
  await noOverflow(page)
  await page.locator('[data-plan-next]').click()
  await expect(card(page).getByRole('heading')).toBeFocused()
  await expectNoSeriousViolations(page)

  // A Viewer reads the plan without any of it
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, planPath(team, target), viewer.locator('[data-plan-tree]'))
  await expect(viewer.locator('[data-build], [data-build-story]')).toHaveCount(0)
})

/** How many tool results the thread got since its last user message (the scripted thread's step). */
function stepOf(body: unknown): number {
  const messages = (body as { messages?: Array<{ role?: string }> })?.messages ?? []
  let count = 0
  for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== 'user'; i--) if (messages[i]?.role === 'tool') count++
  return count
}

function firstUserText(body: unknown): string {
  const first = (body as { messages?: Array<{ role: string; content: unknown }> }).messages?.find(m => m.role === 'user')
  if (typeof first?.content === 'string') return first.content
  return Array.isArray(first?.content) ? (first.content as Array<{ text?: string }>).map(p => p.text ?? '').join('\n') : ''
}

test('two stories go to agents in the cloud: the merge of the first one starts the second (HND-02)', async ({ page, browser, specsTeam, fakeGithub, scriptedModel }, testInfo) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(900_000)
  const hex = randomBytes(3).toString('hex')
  const asked: Record<string, string> = {}
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) !== 'thread') return { content: 'NO_REPLY' }
    const task = firstUserText(body)
    const [story, key, closes] = task.includes('# SHOP-3:') ? ['2', 'SHOP-3', 'SHOP-3'] : ['1', 'SHOP-1', 'SHOP-1, SHOP-2']
    asked[story] ??= task
    const bash = offeredToolName(body, /(^|_)bash$/)!
    const branch = /on the branch `([^`]+)`/.exec(task)?.[1]
    const step = stepOf(body)
    if (lastMessageRole(body) === 'user' && step > 0) return { content: 'OK.' }
    if (step === 0) return { toolCalls: [{ name: bash, arguments: { command: `printf 'story ${story} ${hex}\\n' > story-${story}.txt && git add story-${story}.txt && git commit -qm '${key}: story ${story}'` } }] }
    if (step === 1) return { toolCalls: [{ name: bash, arguments: { command: `git push -u origin ${branch}` } }] }
    if (step === 2) return { toolCalls: [{ name: bash, arguments: { command: `printf 'Closes ${closes}\\n' | gh pr create --base main --head ${branch} --title '${key}: Story ${story}' --body-file -` } }] }
    if (step === 3) return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: `Story ${story} is in the pull request.`, did: 'Committed, pushed, opened the PR.' } }] }
    return { content: 'Reported.' }
  }, { reply: 'OK.' })
  const team = await specsTeam(browser, [])
  try {
    await shareModel(team.org, model)
    const { repositories: [repo] } = await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
    const target = await planned(team, {})
    const client = clientOf(team)
    await client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: target.project.id }, body: { gitRepositoryId: repo!.id } })

    // Two stories, 2 US dollars each; nothing here holds the repository yet
    await openShown(page, team, planPath(team, target), card(page))
    await expect(card(page).locator('[data-build-repository]')).toContainText(repo!.fullName)
    await box(page, '2').check()
    // Nobody entered a price for this model, so no limit can stop a run: that is said, no limit is offered and no total promised (QAL-1)
    await expect(card(page).locator('[data-run-no-limit]')).toContainText(en('specs.cloudRun.simple.limitWithoutPrice'))
    await expect(card(page).locator('[data-build-limit]')).toHaveCount(0)
    await expect(card(page).locator('[data-build-total]')).toHaveCount(0)
    const { items: [house] } = await client.call('ai.connections.list', { params: { orgId: team.orgId } })
    await client.call('ai.connections.update', {
      params: { orgId: team.orgId, connectionId: house!.id },
      body: { expectedVersion: house!.version, modelDetails: Object.fromEntries(house!.models.map((name) => [name, { inputPrice: 0.01, outputPrice: 0.01 }])) },
    })
    await page.reload()
    await box(page, '2').check()
    await card(page).locator('[data-build-limit="2"]').check()
    await expect(card(page).locator('[data-build-total]')).toHaveText(en('specs.plan.build.limitAll', { total: 4 }))
    await expect(card(page).locator('[data-run-no-limit]')).toHaveCount(0)
    await expect(card(page).locator('[data-build-new-workspace]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await testInfo.attach('card.png', { body: await page.screenshot(), contentType: 'image/png' })
    await go(page).click()

    // The workspace's own page: it gets ready, and its owner sees what the repository brings along
    await expect(page).toHaveURL(/\/agents\/w\//, { timeout: 30_000 })
    const trust = page.locator('[data-trust]').getByRole('button', { name: en('cloud.trust.trust') })
    await expect(trust).toBeVisible({ timeout: 180_000 })
    await testInfo.attach('trust.png', { body: await page.screenshot(), contentType: 'image/png' })
    await trust.click()

    // Back on the plan by itself, and the runs are there; the address starts nothing a second time
    await expect(page).toHaveURL(url => url.pathname === planPath(team, target) && url.search === '', { timeout: 60_000 })
    await expect(said(page)).toContainText(en('specs.plan.build.done.cloud_other', { count: 2 }), { timeout: 30_000 })
    await expect(run(page, '2')).toHaveAttribute('data-plan-run', 'waits')
    await expect(run(page, '2')).toContainText('SHOP-2')
    await expect(box(page, '1')).toBeDisabled()
    await testInfo.attach('runs.png', { body: await page.screenshot(), contentType: 'image/png' })
    await expectNoSeriousViolations(page)
    await page.reload()
    await expect(run(page, '2')).toHaveAttribute('data-plan-run', 'waits', { timeout: 30_000 })
    // The page of a task says which story its run does, and what it waits for
    await run(page, '2').getByRole('link').click()
    await expect(page.locator('[data-run-waits-for-work]')).toContainText('SHOP-2', { timeout: 30_000 })
    await expect(page.locator('[data-run-story="2"]')).toContainText('The basket follows the customer')
    if (HAS_NEW_SCREENS) await expect(page.locator('section.run-box')).toHaveAttribute('data-stage', 'waits')
    else await expect(page.locator('[data-run-status-text]')).toHaveText(en('specs.cloudRun.status.waiting'))
    await expectNoSeriousViolations(page)
    await page.goBack()
    await expect(run(page, '2')).toHaveAttribute('data-plan-run', 'waits', { timeout: 30_000 })
    expect((await client.call('specs.cloudRuns.list', { params: { orgId: team.orgId, key: 'SHOP-1' }, query: { limit: 20 } })).runs).toHaveLength(1)

    // One pull request for the whole story: both tasks wait for its review
    await expect.poll(async () => (await fakeGithub.pullRequests(repo!.fullName)).length, { timeout: 300_000, intervals: [3000] }).toBe(1)
    const [first] = await fakeGithub.pullRequests(repo!.fullName)
    await expect(page.locator('[data-plan-story="1"] [data-plan-task][data-status="in_review"]')).toHaveCount(2, { timeout: 90_000 })
    await expect(run(page, '1')).toHaveAttribute('data-plan-run', 'review', { timeout: 60_000 })
    await expect(box(page, '1')).toBeDisabled()
    expect(asked['1']).toContain('The basket survives sign-in')
    expect(asked['1']).toContain('### SHOP-2: Join an older basket')
    await expect(run(page, '2')).toHaveAttribute('data-plan-run', 'waits')
    await testInfo.attach('review.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    // The new screens (CWK-2): one run, in each of its tasks. Its agent reported no plan and ran no test: that is what they say
    await setNewScreens(team, true)
    const built = page.locator('section.run-box')
    await openShown(page, team, specsPaths.item(team.orgSlug, 'SHOP', 'SHOP-2'), built)
    await expect(built).toHaveAttribute('data-stage', 'ready')
    await expect(built.locator('[data-run-story="1"]')).toContainText('The basket survives sign-in')
    await expect(built.locator('[data-run-story="1"] a')).toHaveText(['SHOP-1', 'SHOP-2'])
    // the last step ends a moment after the item is in review
    await expect.poll(() => built.locator('[data-run-bar]').evaluateAll(bars => bars.map(b => `${b.getAttribute('data-run-bar')} ${b.getAttribute('data-state')}`))).toEqual(['plan not_possible', 'build done', 'check not_possible', 'tests not_possible', 'try not_possible', 'pull_request done'])
    await built.locator('[data-run-watch]').click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The basket survives sign-in')
    await expect(page.locator('.run-page')).toContainText('It builds the whole story, 2 items:')
    await expect(page.locator('[data-run-step="tests"] [data-run-step-reason]')).toHaveText('No test ran.')
    await expect(page.locator('[data-run-step="build"] [data-run-step-facts]')).toHaveText('1 file changed, 1 line, on a branch of its own')
    await expect(page.getByRole('link', { name: `Read pull request ${first!.number}` })).toBeVisible()
    await expectNoSeriousViolations(page)
    await setNewScreens(team, HAS_NEW_SCREENS)
    await openShown(page, team, planPath(team, target), run(page, '1'))

    // A person merges it: the story is done, and the next one starts by itself
    await fakeGithub.mergePullRequest(repo!.fullName, first!.number)
    await expect(page.locator('[data-plan-story="1"] [data-plan-progress="done"]')).toBeVisible({ timeout: 90_000 })
    await expect.poll(async () => (await fakeGithub.pullRequests(repo!.fullName)).length, { timeout: 300_000, intervals: [3000] }).toBe(2)
    await expect(page.locator('[data-plan-task="3"]')).toHaveAttribute('data-status', 'in_review', { timeout: 90_000 })
    await expect(run(page, '2')).toHaveAttribute('data-plan-run', 'review', { timeout: 60_000 })
    expect(asked['2']).toContain('The basket follows the customer')
    await testInfo.attach('second.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  } finally {
    await page.close()
    await deleteWorkspaces(team.org)
  }
})
