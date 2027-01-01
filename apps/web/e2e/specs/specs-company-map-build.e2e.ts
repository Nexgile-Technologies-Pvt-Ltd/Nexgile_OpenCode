/**
 * From a requirement to its code with the company map (#2431, docs/specs/terms.md#in-the-brief-of-a-work-item), in a real workspace (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise).
 *
 * A requirement says "active customer" and names a number. The agent that builds it is told what both mean, so its code has the 90 days of the map and not a guess, and nobody is asked. The pull request
 * is merged, the page of what was measured shows the number beside what the requirement wants, and the number is watched from its own page, which names the requirement.
 *
 * Who gets these words, and who does not: apps/platform-api/src/specs/map-words/__tests__/for-builders.integration.ts. Every step of a run: specs-run-in-cloud.e2e.ts.
 */
import type { Page } from '@playwright/test'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName, toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { approveAll, sendDrafts } from '../support/company-map.ts'
import { setCompanyMap } from '../support/company-map-ask.ts'
import { button, deliveries, type Deliveries, limit, lookNow, openNumber, rows } from '../support/company-map-watched.ts'
import { setDatabases } from '../support/databases.ts'
import { shot, WIDE } from '../support/databases-page.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, startThreadsWithoutAsking } from '../support/scripted.ts'
import { createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { firstUserText } from './support/run-thread.ts'
import { seedDocument } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const WORD = { id: 'active-customer', title: 'Active customer', also: ['active buyer'], description: 'A customer with at least one delivery in the last 90 days.', source: { kind: 'person', ref: 'Olivia Owner' } }
const REQUIREMENTS = `# Requirements Document

## Introduction

Support answers first whoever buys from us now.

## Requirements

### Requirement 1

**User Story:** As somebody from Support, I want to see who buys from us now, so that I answer them first.

#### Acceptance Criteria

1. WHEN somebody from Support opens a customer THEN THE SYSTEM SHALL say whether it is an active customer.
2. The number delivered on time SHALL stay above 90 %.
`
/** Runs, the item and the targets follow by themselves, some of them by a job. */
const FOLLOW = { timeout: 90_000 }
const panel = (page: Page) => page.locator('[data-cloud-run]')

let source: Deliveries | undefined
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await page.close()
  await deleteWorkspaces(org)
  await source?.close()
  source = undefined
})

test('the agent that builds a requirement knows what its words mean, and the number that the requirement names is watched afterwards', async ({ page, org, browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(60_000)
  await page.setViewportSize(WIDE)
  let task = ''
  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (askedBy(body) === 'coordinator') return { content: 'NO_REPLY' }
    if (allMessagesText(body).startsWith('You check a change to a program')) return { content: 'Looks good to me!' }
    if (askedBy(body) !== 'thread') return undefined
    task ||= firstUserText(body)
    const bash = offeredToolName(body, /(^|_)bash$/)!
    const reported = { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'Customers say whether they are active.', did: 'Committed, pushed, opened the pull request.' } }] }
    const branch = /on the branch `([^`]+)`/.exec(task)?.[1]
    // all that it knows of the word is what it was told
    const days = /Active customer: .*?in the last (\d+) days/.exec(task)?.[1] ?? 'NOT_TOLD'
    switch (toolResultTexts(body).length) {
      case 0: return { toolCalls: [{ name: bash, arguments: { command: `mkdir -p src && printf 'export const ACTIVE_DAYS = ${days}\\n' > src/active.ts && git add src/active.ts && git commit -qm 'SUP-1: say who is an active customer'` } }] }
      // a push needs no approval when it is a command of its own
      case 1: return { toolCalls: [{ name: bash, arguments: { command: `git push -u origin ${branch}` } }] }
      case 2: return { toolCalls: [{ name: bash, arguments: { command: `printf 'Says who is active.\\n\\nWork item: [SUP-1](${/Work item: \[SUP-1\]\(([^)\s]+)\)/.exec(task)?.[1]})\\n' | gh pr create --base main --head ${branch} --title 'SUP-1: Say who is an active customer' --body-file -` } }] }
      case 3: return reported
      // the app asks once how the application starts, and nothing here says it
      case 4: return lastMessageRole(body) === 'user' ? { toolCalls: [{ name: offeredToolName(body, /try_it_out$/)!, arguments: {} }] } : { content: 'Reported.' }
      case 5: return reported
      default: return { content: 'Reported.' }
    }
  }, { reply: 'OK.' })

  source = await deliveries(page, org)
  await sendDrafts(page, org, [{ kind: 'word', content: WORD }])
  await approveAll(page, org, ['word/active-customer'])
  const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
  await startThreadsWithoutAsking(page, route)
  const [repository] = installed.repositories
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Support', key: 'SUP' })
  const at = { orgId: org.id, projectId: project.id }
  const spec = await createSpec(team, project.id, { name: 'Who buys from us now', type: 'feature' })
  await seedDocument(team, spec.documents.find(({ kind }) => kind === 'requirements')!.id, REQUIREMENTS)
  await client.call('specs.repositories.connect', { params: at, body: { gitRepositoryId: repository!.id } })
  const { key } = await client.call('specs.workItems.create', { params: at, body: { title: 'Say who is an active customer', status: 'ready', specId: spec.id, requirementIds: ['1.1', '1.2'], description: { purpose: 'Support sees it beside the name.', acceptance: [] } } })

  await test.step('the agent builds it with the meaning of the map', async () => {
    await page.goto(specsPaths.item(org.slug, 'SUP', key))
    await page.locator('[data-run-in-cloud]').click()
    const dialog = page.locator('dialog[data-settings-dialog="run-in-cloud"]')
    await expect(dialog.locator('[data-run-field="workspace"]')).toHaveValue(workspace.id)
    await dialog.locator('[data-run-start]').click()
    await expect.poll(async () => (await fakeGithub.pullRequests(repository!.fullName)).length, { timeout: 180_000, intervals: [2_000] }).toBe(1)
    const [pull] = await fakeGithub.pullRequests(repository!.fullName)
    expect(await fakeGithub.readFile(repository!.fullName, 'src/active.ts', pull!.head.ref)).toBe('export const ACTIVE_DAYS = 90\n')
    const brief = task.slice(task.indexOf('<work_item_brief>'), task.indexOf('</work_item_brief>'))
    expect(brief).toContain('## What its words mean')
    expect(brief).toContain('- [number/on-time] Delivered on time: How many of a hundred deliveries were on time.')
    // nothing of the source, and no value
    expect(brief).not.toMatch(/ERP|sales\.deliveries|95 ?%/)
    await expect(panel(page)).toHaveAttribute('data-run-status', 'finished', { timeout: 120_000 })
    await expect(page.locator('[data-item-field="status"]')).toHaveValue('in_review', FOLLOW)
    await expectNoSeriousViolations(page)
    await shot(page, 'build-item')
    await fakeGithub.mergePullRequest(repository!.fullName, pull!.number)
    await expect(page.locator('[data-item-field="status"]')).toHaveValue('done', FOLLOW)
  })

  await test.step('after the release: what the requirement wants, and what the number is', async () => {
    // a job reads the documents once a minute
    await expect.poll(async () => (await client.call('specs.mapWords.targets', { params: at })).items.length, { timeout: 150_000, intervals: [2_000] }).toBe(1)
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'SUP')}/measurements`, page.locator('[data-map-targets="1"]'))
    const line = page.locator('[data-map-target="on-time"]')
    await line.locator('[data-number-ask]').click()
    await expect(line).toContainText(/95\s?%/)
    await shot(page, 'build-target')
  })

  await test.step('the number is watched from its page, which names the requirement', async () => {
    await openNumber(page, org)
    await expect(page.locator('[data-uses]')).toContainText('Who buys from us now', FOLLOW)
    await limit(page).fill('90')
    await button(page, 'save').click()
    await expect(rows(page)).toHaveAttribute('data-watch-state', 'new')
    await lookNow(rows(page), 'fine')
    await source!.yesterday(400, 200)
    await lookNow(rows(page), 'told')
    await expect(rows(page)).toContainText('50%')
    await shot(page, 'build-watch')
  })
})
