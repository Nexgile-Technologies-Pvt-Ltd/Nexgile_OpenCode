/**
 * WEB-18's Activity page (`/o/<slug>/settings/activity`) on the local stack, in Chromium, Firefox and WebKit.
 *
 * - A new organisation: every member sees who created it and no thread; the workspace filter on a workspace with no
 *   activity shows that workspace's empty text and asks `activity.list` with its id.
 * - Thread rows as the page shows them (`page.route` on `activity.list`, so it runs in every stack mode): the title as
 *   text, the link to the thread's session in a workspace the person can open, no link for one they cannot.
 * - A thread finished in a running workspace (runner containers, the scripted model; skipped in host mode, as
 *   WEB-05's tasks are): its owner and an editor on its access list see "finished the thread" with its title and a
 *   link that opens the workspace; an organisation member who is not on the list (a viewer) does not see it, because
 *   PLT-10 leaves the row out of their answer.
 * - axe and screenshots as the owner and as an editor at 1280 px and 390 px.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, offeredToolName } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, lastToolCallName, personSaid, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const activityPage = (org: TestOrg) => `/o/${org.slug}/settings/activity`
const rows = (page: Page) => page.locator('[data-settings-table="activity"] tbody tr')
const heading = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.settings.activity.title') })

test('a new organisation: everyone sees its creation and no thread; a workspace with no activity has its own empty text', async ({ page, org, addMember, signInAs, fakeGithub }) => {
  await gotoReady(page, activityPage(org), () => expect(heading(page)).toBeVisible())
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page).locator('[data-activity-verb="org.created"] [data-activity-sentence]')).toHaveText(en('web.settings.activity.verb.orgCreated', { actor: 'Olivia Owner' }))
  await expect(page.locator('[data-activity-verb^="thread."]')).toHaveCount(0)
  await expect(rows(page).locator('time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/)
  await expectNoSeriousViolations(page)
  await shot(page, 'activity-owner-1280')

  // A workspace (it need not run): the filter offers it, and its activity is empty
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const workspace = await createSettledWorkspace(org, { name: `quiet-${randomBytes(2).toString('hex')}`, repositoryIds: [installed.repositories[0]!.id] })
  try {
    const asked: URL[] = []
    page.on('request', r => { if (new URL(r.url()).pathname === `/api/v1/orgs/${org.id}/activity`) asked.push(new URL(r.url())) })
    await gotoReady(page, activityPage(org), () => expect(page.locator('[data-activity-workspace]')).toBeVisible())
    await page.locator('[data-activity-workspace]').selectOption(workspace.id)
    await expect.poll(() => asked.at(-1)?.searchParams.get('workspaceId')).toBe(workspace.id)
    await expect(page.getByText(en('web.settings.activity.emptyWorkspace'))).toBeVisible()
    await page.locator('[data-activity-workspace]').selectOption('')
    await expect(rows(page)).toHaveCount(1)

    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', activityPage(org))
    await expect(rows(page).filter({ has: page.locator('[data-activity-verb="member.joined"]') })).toContainText(en('web.settings.activity.verb.memberJoined', { actor: 'Eddie Editor', role: en('web.orgs.role.editor') }))
    await expect(page.locator('[data-activity-verb="org.created"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'activity-editor-1280')
  } finally {
    // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
    // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
    await page.close()
    await deleteWorkspaces(org)
  }
})

test('thread rows (by page.route, so every stack mode runs it): the title as text, a link to the session only for a workspace the person can open', async ({ page, org, fakeGithub }) => {
  page.on('dialog', dialog => { throw new Error(`a dialog opened: ${dialog.message()}`) })
  const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const workspace = await createSettledWorkspace(org, { name: `notes-${randomBytes(2).toString('hex')}`, repositoryIds: [installed.repositories[0]!.id] })
  try {
    const hidden = '01970000-0000-7000-8000-00000000dead'
    const row = (id: string, verb: string, workspaceId: string, summary: Record<string, unknown>) => ({
      id, occurredAt: new Date(Date.now() - 5 * 60_000).toISOString(), actor: { type: 'runner', id: org.owner.userId, displayName: 'Olivia Owner', isMember: true },
      verb, object: { type: 'workspace', id: workspaceId, displayName: null }, workspaceId, visibility: 'resource', summary,
    })
    await page.route(`**/api/v1/orgs/${org.id}/activity?**`, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      items: [
        row('01970000-0000-7000-8000-0000000000a1', 'thread.finished', workspace.id, { sessionId: '261201-lucid-obsidian', title: '<img src=x onerror=alert(1)> notes', messages: 4 }),
        row('01970000-0000-7000-8000-0000000000a2', 'thread.failed', hidden, { title: 'Elsewhere' }),
      ],
      nextCursor: null,
    }) }))
    const finished = page.locator('[data-activity-verb="thread.finished"]')
    await gotoReady(page, activityPage(org), () => expect(finished).toBeVisible())
    await expect(finished.locator('[data-activity-sentence]')).toHaveText(en('web.settings.activity.verb.threadFinished', { actor: 'Olivia Owner', title: '<img src=x onerror=alert(1)> notes' }))
    expect(await page.locator('img[src="x"]').count()).toBe(0)
    const link = finished.locator('[data-activity-link]')
    await expect(link).toHaveText(en('web.settings.activity.openThread', { workspace: workspace.name }))
    await expect(link).toHaveAttribute('href', `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent('allSessions/session/261201-lucid-obsidian')}`)
    await expect(rows(page).filter({ has: page.locator('[data-activity-verb="thread.failed"]') }).locator('time')).toHaveText('5 minutes ago')
    // A workspace the person cannot open: the sentence, no link
    await expect(page.locator('[data-activity-verb="thread.failed"] [data-activity-sentence]')).toHaveText(en('web.settings.activity.verb.threadFailed', { actor: 'Olivia Owner', title: 'Elsewhere' }))
    await expect(page.locator('[data-activity-verb="thread.failed"] [data-activity-link]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await link.click()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/${workspace.id}\\?route=`))
  } finally {
    // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
    // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
    await page.close()
    await deleteWorkspaces(org)
  }
})

test.describe('a finished thread', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('shows to the workspace\'s owner and an editor on its list with a link, and not to a member who is not on it', async ({ page, org, addMember, signInAs, fakeGithub, scriptedModel }) => {
    test.setTimeout(420_000)
    const hex = randomBytes(3).toString('hex')
    const title = `Release notes ${hex}`
    const cue = `Write the release notes ${hex}`
    let started = false
    const model = await scriptedModel((body) => {
      if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
      if (askedBy(body) === 'coordinator') {
        if (!started && personSaid(body).includes(cue)) {
          started = true
          return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: 'Write the release notes.' } }] }
        }
        return { content: 'NO_REPLY' }
      }
      if (askedBy(body) === 'thread') {
        if (lastMessageRole(body) === 'tool' && lastToolCallName(body)?.endsWith('report_to_project')) return { content: 'Reported.' }
        return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'The release notes are written.', did: 'Wrote the release notes.' } }] }
      }
      return undefined
    }, { reply: 'OK.' })

    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    await addMember(org, 'viewer@acme.test', 'viewer')
    try {
      await signInAs(page, org.owner.email, '/unsubscribe')
      // The runner reaches the scripted model at host.docker.internal:4120 only through RUN-09's egress gateway, which
      // lets that development host through when the organisation's allow-list names it (as source-callback.e2e.ts does)
      await asOwner(org, client => client.call('orgs.egress.set', { params: { orgId: org.id }, body: { allowedHosts: ['host.docker.internal'] } }))
      const { workspace, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
      await startThreadsWithoutAsking(page, route)
      await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
      await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
      await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 60_000 })

      // The project chat starts the thread, which reports it finished
      const input = page.getByTestId('project-chat-input')
      await input.fill(cue)
      await input.press('Enter')
      await expect(threadCard(page, title)).toBeVisible({ timeout: 60_000 })
      await expect(cardState(page, title)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
      await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: editorId }, body: { role: 'editor' } }))

      // The owner: the row, with a link to the workspace's session
      await page.goto(activityPage(org))
      const finished = page.locator('[data-activity-verb="thread.finished"]')
      await expect.poll(async () => {
        await page.reload()
        await expect(page.getByRole('heading', { level: 1, name: en('web.settings.activity.title') })).toBeVisible()
        // The rows come after the heading: on a machine under load an answer counted at once was always 0
        await finished.first().waitFor({ timeout: 5_000 }).catch(() => {})
        return finished.count()
      }, { timeout: 60_000, intervals: [2_000] }).toBe(1)
      // RUN-08's thread events name no person, so the actor reads as the runner; once an event names the person who
      // started the thread, their name
      const sentences = [en('web.settings.activity.actor.runner'), 'Olivia Owner']
        .map(actor => en('web.settings.activity.verb.threadFinished', { actor, title }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      const finishedSentence = new RegExp(`^(${sentences.join('|')})$`)
      await expect(finished.locator('[data-activity-sentence]')).toHaveText(finishedSentence)
      const link = finished.locator('[data-activity-link]')
      await expect(link).toHaveText(en('web.settings.activity.openThread', { workspace: workspace.name }))
      const href = (await link.getAttribute('href'))!
      expect(new URL(href, 'http://x').pathname).toBe(`/o/${org.slug}/agents/w/${workspace.id}`)
      await expectNoSeriousViolations(page)
      await shot(page, 'activity-thread-finished')
      // The workspace filter keeps it
      await page.locator('[data-activity-workspace]').selectOption(workspace.id)
      await expect(finished).toHaveCount(1)
      await link.click()
      await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/${workspace.id}`))

      // An editor on the workspace's list sees it, with the link
      await signInAs(page, 'editor@acme.test', activityPage(org))
      await expect(page.locator('[data-activity-verb="thread.finished"] [data-activity-sentence]')).toHaveText(finishedSentence)
      await expect(page.locator('[data-activity-verb="thread.finished"] [data-activity-link]')).toBeVisible()

      // A viewer of the organisation who is not on the list: not in the page, not in the answer
      await signInAs(page, 'viewer@acme.test', activityPage(org))
      await expect(page.locator('[data-activity-verb="member.joined"]').first()).toBeVisible()
      await expect(page.locator('[data-activity-verb="thread.finished"]')).toHaveCount(0)
      const answer = (await (await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/activity?limit=100`)).json()) as { items: Array<{ verb: string }> }
      expect(answer.items.map(i => i.verb)).not.toContain('thread.finished')
      expect(JSON.stringify(answer)).not.toContain(title)
    } finally {
      // Close the page first: its requests after the deletion would answer 404, and leaving it for another page would
      // cancel the code it may still be loading (Firefox reports both as errors, and consoleGuard fails the test)
      await page.close()
      await deleteWorkspaces(org)
    }
  })
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('as the owner and as an editor: axe passes and nothing is wider than the screen', async ({ page, org, addMember, signInAs }) => {
    await page.goto(activityPage(org))
    await expect(rows(page)).toHaveCount(1)
    await expectNoSeriousViolations(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await shot(page, 'activity-owner-390')
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', activityPage(org))
    await expect(page.locator('[data-activity-verb="member.joined"]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'activity-editor-390')
  })
})
