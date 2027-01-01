/**
 * The whole way of an incident (AUT-6, docs/cloud/alerts-and-incidents.md) on the local stack: real workspace containers that sleep, the fake GitHub, the made-up Grafana with the logs and numbers
 * of eight stories, the made-up Slack, and a scripted agent (`infra/dev/made-up-investigator.ts`).
 *
 * - Eight alarms at once: two workspaces wake, each story has a thread of its own, and the channel reads the cause within five minutes. Nothing is written at the Grafana.
 * - The cause in the code: the repair as a pull request with a test, a question to the thread, the draft, "resolved", and the same alarm once more.
 * - A storm of 60 alarms is one thread. A Grafana that is away is named in the report, and nothing is guessed.
 */
import type { Page } from '@playwright/test'
import { STORIES, storyOf } from '../../../infra/dev/fake-incidents/stories.ts'
import { systemSql } from './specs/support/chat-turns.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { inWords, lookedAt, openStories, p95, ring, ringAll, sleep, type StoryWorld } from './support/incident-stories.ts'
import { setIncidents } from './support/incidents.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { stack } from './support/stack.ts'
import { allowFakeGithubFavicon, asOwner, deleteWorkspaces, shareModel } from './support/workspace.ts'

const LONG = 240_000

test.beforeEach(async ({ page, org, consoleGuard, requestGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  await setIncidents(page.request, org, true)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setIncidents(page.request, org, false)
  await deleteWorkspaces(org)
})

/** The titles of the threads that the platform keeps for the workspaces. */
const threadsOf = async ({ workspaces }: Pick<StoryWorld, 'workspaces'>): Promise<string[]> => {
  const [rows] = JSON.parse(await systemSql([`select title from cowork_threads where workspace_id in (${workspaces.map(({ id }) => `'${id}'`).join(', ')}) order by created_at`])) as Array<Array<{ title: string }>>
  return rows!.map(({ title }) => title)
}
const incidentOf = (org: TestOrg, incidentId: string) => asOwner(org, (client) => client.call('incidents.get', { params: { orgId: org.id, incidentId } }))
const pathOf = (org: TestOrg, id = '') => `/o/${org.slug}/agents/incidents${id && `/${id}`}`
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/incidents-${name}.png`, fullPage: true })
}

test('@slow eight alarms at once wake two workspaces, and the channel reads what broke', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.setTimeout(1_500_000)
  const model = { baseUrl: stack.fakeLlmForRunner, model: 'fake-model' }
  await shareModel(org, model)
  const world = await openStories(page, org, { fakeGithub, model, guard: consoleGuard }, STORIES)
  await page.goto('about:blank')
  await sleep(world)
  const outcomes = await ringAll(world)
  console.log(`[incidents] ${outcomes.length} stories\n${inWords(outcomes)}`)
  expect(outcomes.filter(({ isTrue }) => !isTrue).map(({ told }) => told.story.id)).toEqual([])
  const worst = p95(outcomes.map(({ seconds }) => seconds))
  console.log(`[incidents] from the alarm to the first message in the channel, workspace asleep: p95 ${worst} s`)
  expect(worst).toBeLessThan(300)
  for (const { told, incident } of outcomes) {
    expect(await lookedAt(told)).toMatchObject({ writes: 0 })
    expect(incident.report!.found).toBe(told.story.cause !== null)
    // each entry leads to its place, and what stood in a log about a person is not told
    expect(JSON.stringify([incident.report, incident.messages])).not.toContain('@fabrikam.com')
  }
  expect((await threadsOf(world)).length).toBe(STORIES.length)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-incident]')).toHaveCount(STORIES.length)
  await shot(page, 'stories')
})

test('@slow a mistake in the code: its report, a question, the repair as a pull request, the end, and the same alarm again', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.setTimeout(1_200_000)
  const model = { baseUrl: stack.fakeLlmForRunner, model: 'fake-model' }
  await shareModel(org, model)
  const world = await openStories(page, org, { fakeGithub, model, guard: consoleGuard }, [storyOf('code')!], () => ({ mayRepair: true }))
  const [outcome] = await ringAll(world)
  const [told] = world.told
  const { id } = outcome!.incident
  expect(outcome!.isTrue).toBe(true)
  await page.goto(pathOf(org, id))
  await expect(page.locator('[data-report="found"]')).toBeVisible()
  await expect(page.locator('[data-change]').first()).toContainText('#209')
  await expect(page.locator('[data-repair="ready"]')).toBeVisible({ timeout: LONG })
  const { pullRequest } = await incidentOf(org, id)
  expect(pullRequest!.url).toContain(told!.repository.fullName)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `real-${colorScheme}`)
  }

  await page.locator('[data-message]').fill('Did anybody lose an order?')
  await page.locator('[data-message]').press('Enter')
  await expect(page.locator('[data-message-sent="true"]')).toBeVisible()
  await expect(page.locator('[data-message]')).toHaveValue('')
  await page.locator('[data-make-draft]').click()
  await expect(page.locator('[data-draft-text]')).toHaveValue(/#209/)
  await expect.poll(async () => (await incidentOf(org, id)).state, { timeout: LONG }).toBe('reported')

  await ring(told!, 'resolved')
  await expect.poll(async () => (await incidentOf(org, id)).messages.map(({ kind }) => kind), { timeout: 90_000 }).toContain('over')
  await ring(told!)
  await expect.poll(async () => (await incidentOf(org, id)).timeLine.map(({ kind }) => kind), { timeout: 90_000 }).toContain('back')
  // the thread of before looks, and none beside it
  const looking = (await threadsOf(world)).filter((title) => title.startsWith('Look into'))
  expect(looking).toHaveLength(1)
  expect((await platformClient(page.request).call('incidents.list', { params: { orgId: org.id }, query: {} })).items).toHaveLength(1)
})

test('@slow a storm of 60 alarms is one thread, and a Grafana that is away is named', async ({ page, org, fakeGithub, consoleGuard }) => {
  test.setTimeout(1_200_000)
  const model = { baseUrl: stack.fakeLlmForRunner, model: 'fake-model' }
  await shareModel(org, model)
  const world = await openStories(page, org, { fakeGithub, model, guard: consoleGuard }, [storyOf('code')!, storyOf('setting')!])
  const [storm, away] = world.told
  const dev = (command: string, body: object) => fetch(`http://127.0.0.1:${process.env.NEXGILE_DEV_OAUTH_MCP_PORT || '4130'}/incidents/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  expect((await dev('away', { run: away!.run, logs: 'away', numbers: 'away' })).ok).toBe(true)
  const params = { orgId: org.id }
  const client = platformClient(page.request)
  expect((await dev('storm', { run: storm!.run, address: storm!.address, count: 60 })).ok).toBe(true)
  await ring(away!)
  const first = async (project: string) => (await client.call('incidents.list', { params, query: { project } })).items
  await expect.poll(async () => (await first(storm!.project.id)).map(({ isStorm, state, alarms }) => ({ isStorm, state, many: alarms >= 50 })), { timeout: LONG }).toEqual([{ isStorm: true, state: 'reported', many: true }])
  await expect.poll(async () => (await first(away!.project.id)).map(({ state }) => state), { timeout: LONG }).toEqual(['reported'])
  expect((await threadsOf(world)).length).toBe(2)
  const [row] = await first(away!.project.id)
  const { report } = await incidentOf(org, row!.id)
  expect(report!.found).toBe(false)
  expect(report!.notLooked.length).toBeGreaterThan(0)
})
