/**
 * CTL-5 (#2385): an agent at work where each person sees and pushes only what they may at the Git host (docs/cloud/repository-rights.md, "Pushes"),
 * on the local stack with the fake GitHub, a real workspace container and a scripted model:
 *
 * - With the switch off our bot pushes whoever asked, as before.
 * - With the rule on, a push of our bot waits until the person has linked their account, goes through while they may push at GitHub themselves, and is
 *   refused, with the name of who may not, when GitHub lets them only read.
 * - GitHub takes the right to read away while a thread of that person works: the workspace closes in every tab, and nothing of the work reaches GitHub.
 *   When the right is back, the chat is there as it was, and the work goes on.
 *
 * Every test unlinks what it linked: the seeded people are shared.
 */
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { GITHUB_ACCOUNTS, signedInAtGithub, unlinkGithub } from './support/git-accounts.ts'
import { STAGING_DIR } from './support/people.ts'
import { runnerHears } from './support/runner-hears.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, landingPush, lastToolCallName, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { allowFakeGithubFavicon, asOwner, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const FLAG = 'cloud.repository_rights'
const ACCOUNTS = '/account/git-accounts'
const TITLE = 'Voucher makes the total 0.00'
const CUE = 'Repair the voucher'
const LINES = ['As before', 'With the right to push', 'With the right to read', 'After the right came back']
const AS = 'acme-owner'
const WORKS = 'sleep 5'

const account = (page: Page, org: TestOrg) => page.locator(`[data-commit-accounts="${org.slug}"] [data-commit-account]`)
const closedPage = (page: Page) => page.locator('[data-closed-for-you]')
const rule = (org: TestOrg, by: 'list' | 'person') => asOwner(org, client => client.call('git.settings.update', { params: { orgId: org.id }, body: { repositories: { by } } }))

test.use({ hasForItself: GITHUB_ACCOUNTS })

test.beforeEach(() => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setFlag(FLAG, '--remove-allow-org', org.slug)
  await deleteWorkspaces(org)
})

test('@slow our bot pushes for who may push at GitHub, and a right that is taken away while a thread works closes the workspace until it is back', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  requestGuard.allow('https://host.docker.internal:4112')
  // what the closed workspace refuses while its page is still open
  consoleGuard.allow(/403 \(Forbidden\)/)
  let started = false
  let isHeld = false
  /** What each push said, by the line it was for. What had waited for the account pushes by itself, at a time of its own. */
  const results: Array<{ line: string; said: string }> = []
  let worksOn = ''
  const commands: string[] = []
  const shell = (body: unknown, command: string): FakeTurn => {
    commands.push(command)
    return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] }
  }
  const commit = (body: unknown, line: string) => {
    worksOn = line
    return shell(body, `echo '${line}' >> voucher.txt; git add voucher.txt && git commit -m '${line}' && ${SHOW_BRANCH}`)
  }
  const model = await scriptedModel((body): FakeTurn | undefined => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') {
      if (started || !personSaid(body).includes(CUE)) return { content: 'NO_REPLY' }
      started = true
      return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title: TITLE, task: 'Take the voucher off once, commit it and push the branch.' } }] }
    }
    if (who !== 'thread') return undefined
    if (lastMessageRole(body) !== 'tool') {
      const said = lastUserText(body)
      const line = LINES.slice(1).find(one => said.includes(one))
      if (line) return commit(body, line)
      // the account was linked: what waited goes up
      if (/linked their GitHub account/.test(said)) {
        worksOn = 'what waited'
        return shell(body, landingPush(body))
      }
      return commands.length === 0 ? commit(body, LINES[0]!) : { content: 'Seen.' }
    }
    if (!/(^|_)bash$/.test(lastToolCallName(body) ?? '')) return { content: 'Reported.' }
    const result = toolResultTexts(body).at(-1)!
    const last = commands.at(-1)!
    if (last.includes('git push')) {
      results.push({ line: worksOn, said: result })
      return { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: 'The voucher is taken off once.', did: 'Changed voucher.txt.' } }] }
    }
    // one push begins while the workspace is closed: until then the agent works
    return shell(body, isHeld ? WORKS : landingPush(body))
  }, { reply: 'Ready.' })

  const { installed, route, workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const repo = installed.repositories[0]!.fullName
  await startThreadsWithoutAsking(page, route)
  await unlinkGithub(page)
  await signedInAtGithub(page, AS)
  const pushesOf = (line: string) => results.filter(one => one.line === line)
  const pushed = async (line: string) => {
    await expect.poll(() => pushesOf(line).length, { timeout: 120_000, message: `the push of "${line}"` }).toBe(1)
    return pushesOf(line)[0]!.said
  }
  const say = async (line: string) => {
    await page.getByTestId('thread-pane').locator('[contenteditable="true"]').first().click()
    await page.keyboard.type(line)
    await page.keyboard.press('Enter')
  }

  // 1. switched off: our bot pushes, whatever GitHub lets the person do
  await fakeGithub.setCollaboratorRole(repo, AS, 'none')
  const branches = await fakeGithub.branches(repo)
  const input = page.getByTestId('project-chat-input')
  await input.fill(CUE)
  await input.press('Enter')
  await expect(threadCard(page, TITLE)).toBeVisible({ timeout: 60_000 })
  await pushed(LINES[0]!)
  const branch = (await fakeGithub.branches(repo)).find(name => !branches.includes(name))!
  const messages = async () => (await fakeGithub.commits(repo, branch)).slice(0, LINES.length).map(one => one.commit.message.split('\n')[0])
  expect((await messages())[0]).toBe(LINES[0]!)
  await expect(cardState(page, TITLE)).toHaveAttribute('data-thread-state', /^(finished|resolved)$/, { timeout: 120_000 })
  await threadCard(page, TITLE).getByText(TITLE, { exact: true }).first().click()

  // 2. the rule, chosen while the workspace runs, holds from the next push on: it asks for the account, and goes through once that is linked
  await fakeGithub.setCollaboratorRole(repo, AS, 'write')
  const accounts = await page.context().newPage()
  await setFlag(FLAG, '--allow-org', org.slug)
  await runnerHears(workspace.id)
  await expect(async () => {
    await accounts.goto(`/o/${org.slug}/settings/git`)
    await expect(accounts.locator('[data-repository-rule]')).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 60_000 })
  await rule(org, 'person')
  await expect(closedPage(page), 'nobody has linked an account, so it is closed for its owner too').toBeVisible({ timeout: 60_000 })
  await accounts.goto(ACCOUNTS)
  await account(accounts, org).locator('[data-commit-link]').click()
  await expect(account(accounts, org)).toHaveAttribute('data-state', 'works')
  await expect(async () => {
    await page.reload()
    await expect(page.getByText(TITLE).first()).toBeVisible({ timeout: 15_000 })
  }).toPass({ timeout: 90_000 })
  if (!(await page.getByTestId('thread-pane').isVisible())) await threadCard(page, TITLE).getByText(TITLE, { exact: true }).first().click()
  await say(LINES[1]!)
  await pushed(LINES[1]!)
  expect((await messages())[0]).toBe(LINES[1]!)
  const { commit: { author } } = (await fakeGithub.commits(repo, branch))[0]!
  expect(author.name, 'our bot still writes it').not.toContain('Olivia')

  // 3. only to read: the push is refused with the name of who may not
  await fakeGithub.setCollaboratorRole(repo, AS, 'read')
  await say(LINES[2]!)
  expect(await pushed(LINES[2]!)).toContain(`may not push to ${repo}`)
  expect((await messages())[0]).toBe(LINES[1]!)
  await expectNoSeriousViolations(page)

  // 4. not even to read, while the thread works: closed in this tab too, and what the agent still does stays in the workspace
  isHeld = true
  await say(LINES[3]!)
  await expect.poll(() => commands.at(-1), { timeout: 60_000 }).toBe(WORKS)
  await fakeGithub.setCollaboratorRole(repo, AS, 'none')
  const other = await page.context().newPage()
  await expect(async () => {
    await other.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
    await expect(closedPage(other)).toBeVisible({ timeout: 5_000 })
  }, 'asked again at an opening, when the last answer is a minute old').toPass({ timeout: 100_000 })
  await expect(closedPage(page)).toBeVisible({ timeout: 30_000 })
  await expect(closedPage(page)).not.toContainText(repo)
  await other.close()
  isHeld = false
  expect(await pushed(LINES[3]!)).toContain('may do no work in this workspace')
  expect((await messages())[0]).toBe(LINES[1]!)

  // 5. the right is back: everything is there as it was, and the work goes on with what had waited
  await fakeGithub.setCollaboratorRole(repo, AS, 'write')
  await closedPage(page).locator('[data-rights-look]').click()
  await expect(closedPage(page)).toHaveCount(0)
  await expect(page.getByText(TITLE).first()).toBeVisible({ timeout: 90_000 })
  if (!(await page.getByTestId('thread-pane').isVisible())) await threadCard(page, TITLE).getByText(TITLE, { exact: true }).first().click()
  await say(`${LINES[3]!}, once more`)
  await expect.poll(() => pushesOf(LINES[3]!).length, { timeout: 120_000 }).toBeGreaterThan(1)
  await expect.poll(async () => (await messages()).filter(one => one === LINES[3]!).length, { timeout: 60_000 }).toBeGreaterThan(0)
  expect(await messages()).toContain(LINES[2]!)

  // nothing needs the account with the rule back, so it is not kept
  await rule(org, 'list')
  await accounts.reload()
  await expect(account(accounts, org)).toHaveCount(0)
  await unlinkGithub(accounts)
})
