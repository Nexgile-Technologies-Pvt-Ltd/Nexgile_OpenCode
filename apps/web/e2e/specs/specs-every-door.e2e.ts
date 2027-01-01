/**
 * The epic DOR (#2295, docs/cloud/threads-from-outside.md): the same small task through all seven ways in which work starts from outside, in one real
 * workspace container with the scripted model (`NEXGILE_DEV_RUNNERS=provider`; skipped otherwise). Eddie, an editor, asks for all of it, and never opens the app:
 *
 * 1. Seven threads, alike but for the door. Each way gets the report and the pull request back; nothing is approved or merged, and the audit log has who came
 *    through which way in.
 * 2. Seven more are at work when Eddie may only read in the organisation from now on: all of them stop, each way says so, and none starts another one.
 *
 * What a door refuses, and events that come twice, are tested at every door in `apps/platform-api/test/every-door.integration.ts`.
 */
import type { CoworkThread } from '@nexgile/platform-client'
import type { Page, TestInfo } from '@playwright/test'
import { toolResultTexts } from '../../../electron/e2e/support/fake-llm-server.ts'
import { bash, note, ownersDoor, plays, report } from '../support/door.ts'
import { MADE_UP_SLACK } from '../support/slack.ts'
import { unlinkGithub } from '../support/git-accounts.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { gate, landingPush, startThreadsWithoutAsking, threadBranchIn } from '../support/scripted.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { sevenDoors, turnAllDoors, type AskedOutside, type SevenDoors, type WayIn } from './support/seven-doors.ts'
import { expect, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.describe.configure({ timeout: 900_000 })

const EDDIE = 'editor@acme.test'
const LONG = 240_000
const TASK = 'Write the total of the basket into the notes'
const SAID = 'The total stands in the notes now.'
/** What each way says to somebody who may only read. */
const REFUSES: Readonly<Record<WayIn['name'], string>> = {
  'the API': 'You do not have permission to do this.',
  'another AI tool': "The person's role in",
  Slack: 'lets you read, and start nothing',
  Teams: 'lets you read, and start nothing',
  Jira: 'I cannot take work from you.',
  Linear: 'I cannot take work from you.',
  'a comment': 'Your role in this organisation of Nexgile may not start work',
}
/** For a closing comment: `SHOTS=<folder>`, which also prints what came back. */
const shot = async (page: Page, testInfo: TestInfo, name: string) => testInfo.attach(name, { body: await page.screenshot(process.env.SHOTS ? { path: `${process.env.SHOTS}/${name}.png` } : {}), contentType: 'image/png' })

let used: { team: SpecsTeam; doors?: SevenDoors } | null = null
test.afterEach(async () => {
  if (!used) return
  const { team, doors } = used
  used = null
  await unlinkGithub(team.people[EDDIE]!.page).catch(() => {})
  await (doors ? doors.close() : turnAllDoors(team, false)).catch(() => {})
  await deleteWorkspaces(team.org)
})

test('the same task through the API, another tool, Slack, Teams, Jira, Linear and a comment; then the right is taken away in the middle @slow', async ({ page, browser, specsTeam, fakeGithub, scriptedModel, requestGuard, consoleGuard }, testInfo) => {
  allowFakeGithubFavicon(consoleGuard)
  const held = gate()
  let atWork = 0
  const model = await scriptedModel(plays((body, done, text) => {
    if (text.includes('Count every basket')) {
      if (done > 0) return report(body, 'Went on.')
      atWork++
      return { ...bash(body, note('half')), holdUntil: held.promise }
    }
    // a comment is about the branch of its pull request, and its rules name the command
    const onto = /`(git push origin nexgile\/thread-[0-9a-z]{8}\/[0-9a-z-]+:round-once)`/.exec(text)?.[1]
    if (done === 0) return bash(body, note('The total is 42'))
    if (done === 1) return bash(body, onto ?? landingPush(body))
    if (done === 2 && !onto) return bash(body, `gh pr create --base main --head ${threadBranchIn(toolResultTexts(body))} --title 'The total in the notes' --body 'As it was asked.'`)
    return report(body, SAID)
  }))
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  used = { team }
  const { org } = team
  const eddie = team.people[EDDIE]!
  requestGuard.allow(MADE_UP_SLACK)
  const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { files: { 'notes.txt': 'one\n' } })
  await startThreadsWithoutAsking(page, route, { threadsAtOnce: 7 })
  const repository = installed.repositories[0]!
  await asOwner(org, (client) => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId: eddie.userId }, body: { role: 'editor' } }))
  const doors = (used.doors = await sevenDoors(team, EDDIE, repository, fakeGithub))
  const { ways, pull } = doors
  // nobody has the app open
  for (const one of [page, eddie.page]) await one.goto('about:blank')
  const threads = async (): Promise<CoworkThread[]> => (await ownersDoor(org, { userId: eddie.userId }).list({ limit: 50 })).threads
  const ask = async (task: string): Promise<AskedOutside[]> => {
    const asked: AskedOutside[] = []
    for (const way of ways) asked.push(await way.asks(task))
    return asked
  }

  await test.step('seven threads, alike but for the door, and the report and the pull request back at each', async () => {
    const asked = await ask(TASK)
    await expect(async () => expect((await threads()).map((one) => one.state)).toEqual(ways.map(() => 'finished'))).toPass({ timeout: LONG })
    const all = await threads()
    if (process.env.SHOTS) console.log(JSON.stringify(all, null, 1))
    expect(all.map((one) => one.door).sort()).toEqual(ways.map((way) => way.door).sort())
    for (const one of all) {
      expect(one, one.door).toMatchObject({
        title: expect.stringContaining(TASK), person: { userId: eddie.userId, name: 'Eddie Editor' }, service: false, workspace: { id: workspace.id }, repository: repository.fullName, report: SAID, permissionMode: all[0]!.permissionMode,
        budgetUsd: all[0]!.budgetUsd, error: null, question: null, stoppedBy: null,
        // what a comment asks for stands in the pull request below which it was written, and is no pull request of the thread
        pullRequest: one.door === 'comment' ? null : { number: expect.any(Number), state: 'open' }, baseBranch: one.door === 'comment' ? 'round-once' : null,
        from: expect.stringContaining(one.door === 'comment' ? `#${pull}` : ''),
      })
    }
    for (const [i, way] of ways.entries()) {
      await expect.poll(() => asked[i]!.says(), { timeout: 60_000, message: `${way.name} has the report` }).toContain(SAID)
      await expect.poll(() => asked[i]!.says(), { timeout: 60_000, message: `${way.name} leads to the thread` }).toContain(`/o/${org.slug}/`)
      if (process.env.SHOTS) console.log(`=== ${way.name}\n${await asked[i]!.says()}`)
      // whoever wrote the comment stands in its pull request already
      if (way.name !== 'a comment') await expect.poll(() => asked[i]!.says(), { timeout: 60_000, message: `${way.name} leads to the pull request` }).toMatch(/\/pull\/\d+/)
    }
    // one pull request each, but for the comment, whose commit stands on the branch of its own; nobody approved or merged
    const pulls = await fakeGithub.pullRequests(repository.fullName)
    expect(pulls.map((one) => [one.state, one.title]).sort()).toEqual([['open', 'Round once'], ...Array.from({ length: 6 }, () => ['open', 'The total in the notes'])])
    expect(await fakeGithub.readFile(repository.fullName, 'notes.txt', 'round-once')).toContain('The total is 42')
    for (const one of pulls) expect(await fakeGithub.pullRequestReviews(repository.fullName, one.number)).toEqual([])
  })

  await test.step('the seven cards in the app', async () => {
    await page.goto(`/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`)
    const cards = page.locator('[data-chat-kind="thread-card"]')
    await expect(cards).toHaveCount(7, { timeout: 60_000 })
    await expect(cards.locator('[data-door]')).toHaveCount(7)
    for (const way of ways) await expect(cards.locator(`[data-door="${way.door}"]`).first()).toBeVisible()
    await expect(page.locator('[data-chat-kind="thread-card"] [data-thread-state="finished"]').first()).toBeVisible()
    await shot(page, testInfo, 'cards')
  })

  await test.step('the audit log tells an owner who came through which way in', async () => {
    await page.goto(`/o/${org.slug}/settings/audit`)
    await page.locator('[data-audit-family]').selectOption('cowork_thread')
    await page.locator('[data-audit-apply]').click()
    const started = page.locator('[data-settings-table="audit"] tbody tr').filter({ has: page.locator('[data-audit-action]', { hasText: /^cowork_thread\.requested$/ }) })
    await expect(started.filter({ hasText: 'Eddie Editor' })).toHaveCount(7)
    for (const way of ways) {
      const rows = started.filter({ hasText: `"door":"${way.door}"` })
      // a ticket is one way in, whichever tracker it is in
      await expect(rows, `${way.name} in the audit log`).toHaveCount(ways.filter((one) => one.door === way.door).length)
    }
    await shot(page, testInfo, 'audit')
    await page.goto('about:blank')
  })

  await test.step('at work when the right is taken away: all seven stop, and no way starts another one', async () => {
    const asked = await ask('Count every basket')
    await expect.poll(() => atWork, { timeout: LONG }).toBe(7)
    await asOwner(org, (client) => client.call('orgs.members.update', { params: { orgId: org.id, userId: eddie.userId }, body: { role: 'viewer' } }))
    await expect(async () => expect((await threads()).map((one) => one.state).sort()).toEqual([...ways.map(() => 'finished'), ...ways.map(() => 'stopped')])).toPass({ timeout: 60_000 })
    held.open()
    const before = (await threads()).map((one) => one.id).sort()
    for (const [i, way] of ways.entries()) await expect.poll(() => asked[i]!.says(), { timeout: 60_000, message: `${way.name} says why it stopped` }).toContain('may no longer work in th')
    for (const way of ways) {
      const again = await way.asks('And once more').catch((error: Error): AskedOutside => ({ says: async () => error.message }))
      await expect.poll(() => again.says(), { timeout: 60_000, message: `${way.name} refuses` }).toContain(REFUSES[way.name])
      if (process.env.SHOTS) console.log(`=== asked again, ${way.name}\n${await again.says()}`)
    }
    expect((await threads()).map((one) => one.id).sort()).toEqual(before)
    for (const [i, one] of asked.entries()) {
      const said = await one.says()
      expect(said).not.toContain('Went on.')
      if (process.env.SHOTS) console.log(`=== taken away, ${ways[i]!.name}\n${said}`)
    }
  })
})
