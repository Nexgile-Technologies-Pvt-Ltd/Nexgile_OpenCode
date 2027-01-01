/**
 * The whole way of "Are we affected?" (SCN-4, docs/cloud/are-we-affected.md) on the local stack, with real workspace containers, the fake GitHub and a scripted
 * model: a package is asked for, three of four repositories have it, one press gives all three to agents, and after a person merged their pull requests the same
 * question is answered with "none". Nothing is pressed again in between: each merge is a push, and each push is read.
 *
 * - Two of them have a workspace whose owner trusted them before. The third has none: it gets one, and waits there until its owner trusted the repository.
 * - In the third the agent cannot raise the package, and says so: the page never says that it is repaired.
 */
import { randomUUID } from 'node:crypto'
import { autoModeVerdict, isAutoModeReview, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setFindings } from './support/code-findings.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { npmLock } from './support/packages.ts'
import { STAGING_DIR } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, SHOW_BRANCH, threadBranchIn } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createAndOpen, deleteWorkspaces, shareModel, trustRepositories } from './support/workspace.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag('cloud.start_outside', '--allow-org', org.slug)
  await setFindings(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setFindings(page.request, org, false)
  await setFlag('cloud.start_outside', '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

const words = (key: string, values?: Record<string, string | number>) => en(`web.security.packages.${key}`, values)

test('@slow three repositories have the package, agents raise it, and after the merges the answer is "none"', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(900_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  const own = randomUUID().slice(0, 6)
  const [stream, tools] = [`left-stream-${own}`, `csv-tools-${own}`]
  const tasks: string[] = []
  const scripted = await scriptedModel((body): FakeTurn | undefined => {
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const report = offeredToolName(body, /report_to_project$/)
    if (!report) return offeredToolName(body, /start_thread$/) ? { content: 'NO_REPLY' } : undefined
    const results = toolResultTexts(body)
    const bash = offeredToolName(body, /(^|_)bash$/)!
    const run = (command: string): FakeTurn => ({ toolCalls: [{ name: bash, arguments: { command } }] })
    if (results.length === 0) tasks.push(lastUserText(body))
    // the made-up policy project pins the old version: here nobody can raise it
    const isPinned = results.some((text) => text.includes('pinned by policy'))
    switch (results.length) {
      case 0: return run('cat PINNED 2>/dev/null; cat package-lock.json')
      case 1: return isPinned
        ? { toolCalls: [{ name: report, arguments: { outcome: 'failed', summary: 'The version is pinned by policy. I did not change it.', did: 'Read the lock file.' } }] }
        : run(`sed -i 's/2\\.4\\.0/2.4.1/g' package-lock.json && git add -A && git commit -qm "Raise ${stream} to 2.4.1" && ${SHOW_BRANCH}`)
      case 2: return isPinned ? { content: 'Reported.' } : run(landingPush(body))
      case 3: return run(`printf 'Raises ${stream} to 2.4.1.\\n' | gh pr create --base main --head ${threadBranchIn(results)} --title 'Raise ${stream}' --body-file -`)
      case 4: return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `${stream} is raised.`, did: 'Changed package-lock.json.' } }] }
      default: return { content: 'Reported.' }
    }
  }, { reply: 'Ready.' })
  await shareModel(org, scripted)
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo', 'billing-demo', 'policy-demo', 'hello-world'] })
  const [shop, billing, policy, hello] = repositories.map(({ fullName }) => fullName) as [string, string, string, string]
  const affected = npmLock(`${tools}@5.1.0!>${stream}@2.4.0`, `${stream}@2.4.0`)
  await fakeGithub.pushCommit(shop, { 'package-lock.json': affected, '.github/CODEOWNERS': '* @shop-team\n' }, 'Lock file', { replace: true })
  await fakeGithub.pushCommit(billing, { 'package-lock.json': npmLock(`${stream}@2.4.0!`) }, 'Lock file', { replace: true })
  await fakeGithub.pushCommit(policy, { 'package-lock.json': affected, PINNED: 'pinned by policy\n' }, 'Lock file', { replace: true })
  await fakeGithub.pushCommit(hello, { 'package-lock.json': npmLock(`${stream}@2.4.1!`) }, 'Lock file', { replace: true })
  const client = platformClient(page.request)
  await createAndOpen(page, org, { model: scripted, guard: consoleGuard }, { name: 'shop', repositoryIds: repositories.slice(0, 2).map(({ id }) => id) })
  await page.goto('about:blank')
  const settings = await client.call('security.settings.get', { params: { orgId: org.id } })
  await client.call('security.settings.set', { params: { orgId: org.id }, body: { acceptNeedsAdmin: settings.acceptNeedsAdmin, tellFrom: settings.tellFrom, version: settings.version, repairsAtOnce: 3 } })

  const hit = (name: string) => page.locator('[data-hit]').filter({ hasText: name })
  const heading = page.locator('[data-answer]').getByRole('heading')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/o/${org.slug}/agents/security`)
  await page.locator('[data-open-packages]').click()
  await expect.poll(async () => { const { waiting, entries } = await client.call('security.packages.get', { params: { orgId: org.id } }); return [waiting, entries] }, { timeout: 90_000, intervals: [500] }).toEqual([0, 6])
  await page.locator('[data-question]').fill(`${stream} before 2.4.1`)
  await page.locator('[data-look]').click()
  await expect(heading).toHaveText(words('answer.affected_other', { affected: 3, number: 4 }))
  await expect(hit('shop-demo').locator('[data-through]')).toHaveText(`${tools} 5.1.0`)
  await expect(hit('billing-demo').locator('[data-through]')).toHaveText(words('through.itself'))
  await expect(hit('hello-world')).toHaveCount(0)

  // one press for all three
  await page.locator('[data-repair-all]').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('3')
  await dialog.locator('[data-save]').click()
  await expect(dialog).toHaveCount(0)
  for (const name of ['shop-demo', 'billing-demo', 'policy-demo']) await expect(hit(name).locator('[data-given]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-repair-all]')).toHaveCount(0)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/repair-given.png` })

  // the one without a workspace got one. Nothing of the repository runs there before its owner looked at it
  await page.getByRole('link', { name: words('repair.watch') }).click()
  const waits = page.locator('[data-piece-state="asks"]')
  await expect(waits).toHaveCount(1, { timeout: 120_000 })
  await expect(waits).toContainText('policy-demo')
  await expect(waits.locator('[data-piece-said]')).toContainText('Its owner opens the workspace, looks at what the repository would run there, and trusts it.')
  if (process.env.SHOTS) await page.locator('[data-repair-groups]').screenshot({ path: `${process.env.SHOTS}/repair-waits.png` })
  const made = (await client.call('workspaces.list', { params: { orgId: org.id }, query: { kind: 'interactive', limit: 100 } })).items.find(({ name }) => name === 'policy-demo')!
  await page.goto(`/o/${org.slug}/agents/w/${made.id}`)
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  await trustRepositories(page)
  await page.goto('about:blank')

  // three threads, three pull requests at most, each with the task in the words of the platform
  const pulls = async (name: string) => (await fakeGithub.pullRequests(name)).filter(({ title }) => title === `Raise ${stream}`)
  for (const name of [shop, billing]) await expect.poll(async () => (await pulls(name)).length, { timeout: 300_000, intervals: [1_000] }).toBe(1)
  await expect.poll(() => tasks.length, { timeout: 120_000 }).toBe(3)
  for (const task of tasks) {
    expect(task).toContain(stream)
    expect(task).toContain('2.4.1')
  }
  expect(await pulls(policy)).toEqual([])
  expect(await pulls(hello)).toEqual([])
  await page.goto(`/o/${org.slug}/agents/security`)
  await expect(page.locator('[data-piece-state="ready"]')).toHaveCount(2, { timeout: 120_000 })
  await expect(page.locator('[data-piece-state="no_change"] [data-piece-said]')).toHaveText('The version is pinned by policy. I did not change it.', { timeout: 60_000 })
  await expectNoSeriousViolations(page)
  if (process.env.SHOTS) await page.locator('[data-repair-groups]').screenshot({ path: `${process.env.SHOTS}/repair-pieces.png` })

  // a person merges one: the same question, asked again, has one less, and nobody told the page
  await page.goto(`/o/${org.slug}/agents/security/packages?${new URLSearchParams({ q: `${stream} before 2.4.1` })}`)
  const look = async (number: number) => expect(async () => {
    await page.locator('[data-look]').click()
    await expect(page.locator('[data-hit]')).toHaveCount(number, { timeout: 1_500 })
  }).toPass({ timeout: 90_000 })
  const merge = async (name: string) => {
    await fakeGithub.mergePullRequest(name, (await pulls(name))[0]!.number)
    // GitHub sends this beside the word of the merge; the made-up one leaves it to the test
    await fakeGithub.sendWebhook('push', undefined, { repo: name })
  }
  await merge(shop)
  await look(2)
  await expect(hit('shop-demo')).toHaveCount(0)
  await merge(billing)
  await look(1)
  await expect(heading).toHaveText(words('answer.affected_other', { affected: 1, number: 4 }))
  // the one that the agent could not raise is not called repaired, and can be given again
  await expect(hit('policy-demo')).toBeVisible()
  await expect(hit('policy-demo').locator('[data-given]')).toHaveCount(0)
  await expect(hit('policy-demo').locator('[data-repair-one]')).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/repair-left.png` })

  // somebody raises it by hand
  await fakeGithub.pushCommit(policy, { 'package-lock.json': npmLock(`${tools}@5.2.0!>${stream}@2.4.1`, `${stream}@2.4.1`) }, 'Raised by hand')
  await fakeGithub.sendWebhook('push', undefined, { repo: policy })
  await look(0)
  await expect(page.locator('[data-answer]')).toHaveAttribute('data-answer', '0')
  await expectNoSeriousViolations(page)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/repair-none.png` })
})
