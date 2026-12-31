/**
 * PRQ-1: the automatic review of pull requests, the whole way on the local stack with the fake GitHub, real workspace containers and a scripted model.
 *
 * 1. An owner turns on **Review pull requests** for a repository in Settings, Git; the switch says so after a reload, and an editor only reads it.
 * 2. A thread changes a file and pushes; the owner presses Create PR. The review begins by itself in a workspace of its own, and nobody typed a command.
 * 3. The card of the pull request in Cowork says how much was found. Its list shows each finding with its lines, the proposed change and what the owner can do.
 * 4. **Fix this** sends an agent to the worst one: a thread in a workspace starts from the branch of the pull request and offers its repair as a pull request into that
 *    branch, which stays as it is until a person merges.
 * 5. **Not a problem** closes one of them, here and at GitHub. A commit that repairs the other one turns it into "Solved in …", and the check gets green.
 *
 * With the switch `cloud.auto_review` off, Settings has no column and the card no part of it.
 */
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { becomes } from './support/becomes.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { FIX_TITLE, PATH, REPAIRED, reviewModel, TITLE } from './support/review-model.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { cardState, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces, shareModel } from './support/workspace.ts'

const FLAG = 'cloud.auto_review'
/** **Fix this** is a thread from outside, behind the switch of those. */
const OUTSIDE = 'cloud.start_outside'
const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const reviewSwitch = (page: Page, repo: string) => page.getByRole('switch', { name: en('web.settings.git.review.switchOf', { name: repo }) })

test.describe('the automatic review', () => {
  test('the switch of a repository is there with the switch of the product, and only for who may turn it', async ({ page, org, fakeGithub, addMember, signInAs, consoleGuard }) => {
    allowFakeGithubFavicon(consoleGuard)
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const repo = installed.repositories[0]!.fullName
    await page.goto(gitPage(org))
    await expect(page.locator(`[data-repository="${repo}"]`)).toBeVisible()
    await expect(page.getByText(en('web.settings.git.review.column'))).toHaveCount(0)

    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    try {
      await page.reload()
      const isOn = reviewSwitch(page, repo)
      await expect(isOn).not.toBeChecked()
      await isOn.focus()
      await page.keyboard.press('Space')
      await expect(isOn).toBeChecked()
      const forks = page.getByRole('switch', { name: en('web.settings.git.review.forksOf', { name: repo }) }).or(page.getByRole('checkbox', { name: en('web.settings.git.review.forksOf', { name: repo }) }))
      await expect(forks).toBeVisible()
      await expect(forks).not.toBeChecked()
      await page.reload()
      await expect(isOn).toBeChecked()
      await expectNoSeriousViolations(page)
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(isOn).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
      await expectNoSeriousViolations(page)

      await addMember(org, 'viewer@acme.test', 'viewer')
      await signInAs(page, 'viewer@acme.test', gitPage(org))
      await expect(page.getByRole('row').filter({ has: page.locator(`[data-repository="${repo}"]`) })).toContainText(en('web.settings.git.review.on'))
      await expect(page.getByRole('switch')).toHaveCount(0)
    } finally {
      await setFlag(FLAG, '--remove-allow-org', org.slug)
    }
  })

  test('@slow a pull request of a thread is reviewed by itself, and its card shows what was found, what is no problem and what a commit solved', async ({ page, org, fakeGithub, scriptedModel, consoleGuard, requestGuard }) => {
    test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
    test.setTimeout(900_000)
    allowFakeGithubFavicon(consoleGuard)
    requestGuard.allow('https://host.docker.internal:4112')
    const agents = reviewModel()
    const scripted = await scriptedModel(agents.respond, { reply: 'Ready.' })
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    try {
      await shareModel(org, scripted)
      const { installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted, guard: consoleGuard })
      const repo = installed.repositories[0]!.fullName
      const workspacePage = page.url()
      await page.goto(gitPage(org))
      await reviewSwitch(page, repo).click()
      await expect(reviewSwitch(page, repo)).toBeChecked()

      await page.goto(workspacePage)
      const input = page.getByTestId('project-chat-input')
      await expect(input).toBeVisible({ timeout: 60_000 })
      await startThreadsWithoutAsking(page, route)
      await input.fill(TITLE)
      await input.press('Enter')
      await expect(cardState(page, TITLE)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
      await threadCard(page, TITLE).locator('[data-pr-action="create_pr"]').click()

      const card = page.locator('[data-chat-kind="pr-card"]').first()
      await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 30_000 })
      const part = card.locator('[data-review]')
      await expect(part).toHaveAttribute('data-review', 'completed', { timeout: 240_000 })
      expect(agents.asked).toEqual(['look', 'check'])
      await expect(part.locator('[data-review-count="must"]')).toHaveText(en('cloud.review.count.must_one', { count: 1 }))
      await expect(part.locator('[data-review-count="note"]')).toHaveText(en('cloud.review.count.note_one', { count: 1 }))
      await expect(part).toContainText('Takes the spaces around a name away before it greets.')
      const number = Number(await card.getAttribute('data-pr-number'))
      const comments = await fakeGithub.reviewComments(repo, number)
      expect(comments.map((c) => [c.path, c.line])).toEqual([[PATH, 3], [PATH, 3]])

      // the list opens with the keyboard, and shows the worst first
      await part.locator('[data-review-show]').focus()
      await page.keyboard.press('Enter')
      const found = part.locator('[data-review-finding]')
      await expect(found).toHaveCount(2)
      const [worst, note] = [found.filter({ hasText: 'A greeting without a name crashes' }), found.filter({ hasText: 'The comment above does not say it' })]
      await expect(found.first()).toContainText('A greeting without a name crashes')
      await expect(worst.locator('[data-finding-lines]')).toContainText(REPAIRED)
      await expect(worst.locator('[data-finding-take]')).toHaveAttribute('href', new RegExp(`/${repo}/pull/${number}#discussion_r${comments[0]!.id}$`))
      // no agent can be sent while threads from outside are switched off
      await expect(part.locator('[data-finding-give]')).toHaveCount(0)
      await expectNoSeriousViolations(page)

      // with them, an agent repairs the worst one in a workspace, and offers the repair to the people of the pull request
      const branch = (await fakeGithub.pullRequests(repo)).find((p) => p.number === number)!.head
      await setFlag(OUTSIDE, '--enabled', 'true', '--allow-org', org.slug)
      await page.reload()
      await part.locator('[data-review-show]').click()
      await worst.locator('[data-finding-give]').click()
      const fix = worst.locator('[data-finding-fix]')
      await becomes(fix, 'data-finding-fix', 'finished', 240_000)
      expect(agents.asked.filter((a) => a === 'repair')).toHaveLength(1)
      const offered = (await fakeGithub.pullRequests(repo)).filter((p) => p.title === FIX_TITLE)
      expect(offered.map((p) => [p.base.ref, p.state])).toEqual([[branch.ref, 'open']])
      await expect(fix.getByRole('link').first()).toHaveAttribute('href', new RegExp(`/${repo}/pull/${offered[0]!.number}$`))
      // nobody but a person merges: the branch of the pull request is as it was, and its finding stays open
      expect((await fakeGithub.pullRequests(repo)).find((p) => p.number === number)!.head.sha).toBe(branch.sha)
      await expect(worst).toHaveAttribute('data-finding-status', 'open')

      await note.locator('[data-finding-close]').click()
      await expect(note).toHaveAttribute('data-finding-status', 'closed')
      await expect(note).toBeFocused()
      await expect(part.locator('[data-review-count="note"]')).toHaveCount(0)

      await fakeGithub.pushToPullRequest(repo, number, { [PATH]: `/** A greeting for \`name\`; an empty or blank name greets the world. */\nexport function greet(name?: string): string {\n  ${REPAIRED}\n}\n` }, 'No name greets the world')
      await becomes(worst, 'data-finding-status', 'solved', 180_000)
      await expect(worst).toContainText(/Solved in [0-9a-f]{7}/)
      await expect(part).toContainText(en('cloud.review.nothing'))
      await expect(note).toHaveAttribute('data-finding-status', 'closed')
      await expect.poll(async () => (await fakeGithub.checkRuns(repo, branch.ref)).filter((c) => c.name === 'Nexgile review').map((c) => c.conclusion)).toEqual(['success'])

      // the switch of the product goes off: the card is as it was before
      await setFlag(FLAG, '--remove-allow-org', org.slug)
      await page.reload()
      await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })
      await expect(part).toHaveCount(0)
    } finally {
      await setFlag(FLAG, '--remove-allow-org', org.slug)
      await setFlag(OUTSIDE, '--remove-allow-org', org.slug)
      await deleteWorkspaces(org)
    }
  })
})
