/**
 * WEB-05 step 8's nightly variants: the golden journey with a real model (`realModel`: `NEXGILE_E2E_MODEL_PROVIDER`,
 * `NEXGILE_E2E_MODEL_API_KEY`; skipped without the key), and a pull request merged while the workspace is stopped.
 *
 * On the fake GitHub in App mode (the local stack's default, `cloud:dev --github=fake`), each test on a repository of
 * its own (`golden-<hex>/hello-world`, made by the fake's install page for that test and deleted with its
 * organisation), so the merge of the second test lands on a throwaway repository, never a shared one:
 *
 * 1. A new person and organisation, the App installed on `golden-<hex>`, a workspace made from hello-world and its
 *    repository trusted, the real model as its AI connection (`support/golden.ts`).
 * 2. The task in words in the project chat. Up to 20 minutes for a branch on the fake; the thread's card shows
 *    Finished, Review changes lists `src/greet.ts`, and the pull request card shows Open (the thread opens it, or the
 *    card's Create PR does).
 * 3. The GitHub API, as GitHub is asked: `GET /repos/<repo>/pulls?head=<owner>:<thread branch>&state=open` answers one
 *    pull request, and `GET /repos/<repo>/pulls/<n>/files` lists the edited file.
 * 4. Review PR (`[data-pr-action="review_pr"]`) opens a tab on `/<repo>/pull/<n>` whose `window.opener` is null.
 * 5. Resolve: the thread is Resolved, also after a reload.
 *
 * The second test is the criterion "a thread whose pull request is merged while the workspace is stopped shows the
 * merged state after the wake without opening the project first" (RUN-08 steps 4 and 7): steps 1 to 3, then the page
 * closes, the workspace stops, the pull request is merged on the fake while it is stopped, and a new page on the
 * projects list (never the project) wakes it. The runner reads every watched pull request once at start, so the
 * thread's pull request reads merged and the thread is resolved before anything sends `threads:openProject`; then the
 * project's page shows the merged card.
 *
 * The same journeys against github.com with the test App (WEB-11's nightly job) wait for the repository owner (#580):
 * they stay skipped and say so.
 *
 * Both need runner containers (`NEXGILE_DEV_RUNNERS=provider`) and skip without them.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test, type FakeGithubHelpers, type RealModel } from './support/fixtures.ts'
import { cleanUp, connectModel, createWorkspace, GREET_BROKEN, GREET_PATH, type Golden, projectSlug, pushedBranch, reviewPrOpensTab, signUp } from './support/golden.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { routeRunnerSockets } from './support/runner-sockets.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon, asOwner } from './support/workspace.ts'

const TASK = 'The unit test in this repository fails. Start one thread that fixes the code in src/greet.ts so that `bun test` passes, commits the fix on its own branch and pushes that branch.'

/** Up to 20 minutes for the thread, as the nightly run allows. */
const THREAD_MINUTES = 20

interface ThreadSeen { id: string; resolvedAt?: string; resolvedBy?: string; pr?: { state?: string; number?: number } }

const threadCard = (page: Page) => page.locator('[data-chat-kind="thread-card"]').first()
const cardState = (page: Page) => threadCard(page).locator('[data-thread-state]').first()
const prCard = (page: Page) => page.locator('[data-chat-kind="pr-card"]').first()
const projectPage = (golden: Golden) => `${golden.workspaceUrl}?route=${encodeURIComponent(golden.projectRoute)}`

/** Steps 1 to 3: resolves with the thread's branch and its pull request, once the API answers it as GitHub would. */
async function threadOpensPullRequest(page: Page, golden: Golden, fakeGithub: FakeGithubHelpers): Promise<{ branch: string; number: number; pane: Locator }> {
  const branchesBefore = await fakeGithub.branches(golden.repo)
  const input = page.getByTestId('project-chat-input')
  await input.fill(TASK)
  await input.press('Enter')
  await expect(threadCard(page)).toBeVisible({ timeout: 180_000 })

  const branch = await pushedBranch(fakeGithub, golden.repo, branchesBefore, THREAD_MINUTES * 60_000)
  await expect(cardState(page)).toHaveAttribute('data-thread-state', 'finished', { timeout: 600_000 })
  await threadCard(page).getByRole('button').first().click()
  const pane = page.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  await page.getByTestId('thread-pane-review').click()
  await expect(page.getByTestId('thread-review').locator(`[data-review-file="${GREET_PATH}"]`)).toHaveAttribute('data-status', 'modified')

  // The thread may open its pull request itself (the project's landing rules ask it to); else the card offers Create PR
  const createPr = threadCard(page).locator('[data-pr-action="create_pr"]')
  await expect(prCard(page).or(createPr).first()).toBeVisible({ timeout: 120_000 })
  if (await createPr.isVisible()) await createPr.click()
  await expect(prCard(page)).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })

  const open = await fakeGithub.openPullRequestsFrom(golden.repo, branch)
  expect(open, `the open pull requests from ${branch}`).toHaveLength(1)
  expect(open[0]!.head.ref).toBe(branch)
  expect(open[0]!.base.ref).toBe('main')
  const files = await fakeGithub.pullRequestFiles(golden.repo, open[0]!.number)
  expect(files.map(f => f.filename)).toContain(GREET_PATH)
  expect(files.find(f => f.filename === GREET_PATH)!.status).toBe('modified')
  return { branch, number: open[0]!.number, pane }
}

/** Every request the proxy sent to the provider was answered. */
function modelAnswered(realModel: RealModel): void {
  expect(realModel.proxy.responses.length).toBeGreaterThan(0)
  expect(realModel.proxy.responses.map(r => r.status).filter(status => status !== 200)).toEqual([])
}

/** The project's threads as the page's own API reads them (`threads:getProject` reads and claims; it opens nothing). */
async function projectThreads(page: Page, slug: string): Promise<ThreadSeen[]> {
  return page.evaluate(async (projectSlug) => {
    const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { getProject(workspaceId: string, slug: string): Promise<{ threads: ThreadSeen[] }> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return (await api.threads.getProject(workspace!.id, projectSlug)).threads.map(t => ({ id: t.id, resolvedAt: t.resolvedAt, resolvedBy: t.resolvedBy, pr: t.pr && { state: t.pr.state, number: t.pr.number } }))
  }, slug)
}

async function waitForWorkspaceState(golden: Golden, state: string): Promise<void> {
  await expect.poll(
    () => asOwner(golden.org, async client => (await client.call('workspaces.get', { params: { orgId: golden.org.id, workspaceId: golden.workspaceId } })).workspace.state),
    { timeout: 180_000, intervals: [1_000] },
  ).toBe(state)
}

test.describe('the golden journey on the fake GitHub in App mode with a real model @nightly', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the task in words: its pull request opens with the edited file, Review PR opens it, and the thread is resolved @nightly', async ({ page, signInNew, fakeGithub, realModel, requestGuard, consoleGuard }) => {
    test.setTimeout((THREAD_MINUTES + 15) * 60_000)
    allowFakeGithubFavicon(consoleGuard)
    const { org, hex } = await signUp(page, signInNew)
    try {
      const golden = await createWorkspace(page, org, hex)
      await connectModel(page, golden, realModel)
      const { branch, number, pane } = await threadOpensPullRequest(page, golden, fakeGithub)

      await reviewPrOpensTab(page.context(), prCard(page), golden.repo, number, requestGuard)

      await pane.getByTestId('thread-resolve').click()
      await expect(pane.locator('[data-thread-state]').first()).toHaveText(en('threads.state.resolved'))
      await page.reload()
      await expect(page.getByRole('heading', { level: 1, name: 'hello-world' })).toBeVisible({ timeout: 60_000 })
      await expect(cardState(page)).toHaveAttribute('data-thread-state', 'resolved', { timeout: 30_000 })
      // Resolving never merges or closes the pull request
      expect(await fakeGithub.openPullRequestsFrom(golden.repo, branch)).toHaveLength(1)
      modelAnswered(realModel)
    } finally {
      await cleanUp(org)
    }
  })

  test('a pull request merged while the workspace is stopped shows merged after the wake, without opening the project @nightly', async ({ page, signInNew, fakeGithub, realModel, consoleGuard }) => {
    test.setTimeout((THREAD_MINUTES + 20) * 60_000)
    allowFakeGithubFavicon(consoleGuard)
    const { org, hex } = await signUp(page, signInNew)
    try {
      const golden = await createWorkspace(page, org, hex)
      await connectModel(page, golden, realModel)
      const { number } = await threadOpensPullRequest(page, golden, fakeGithub)
      const before = (await projectThreads(page, projectSlug(golden))).find(t => t.pr?.number === number)
      expect(before?.pr?.state, 'the thread’s pull request before the stop').toBe('open')
      expect(before?.resolvedAt).toBeUndefined()

      // The page goes (an open page would wake the workspace at once), the workspace stops, and the pull request is
      // merged while it is stopped
      const context = page.context()
      await page.close()
      await asOwner(org, client => client.call('workspaces.stop', { params: { orgId: org.id, workspaceId: golden.workspaceId } }))
      await waitForWorkspaceState(golden, 'stopped')
      await fakeGithub.mergePullRequest(golden.repo, number)
      expect((await fakeGithub.pullRequests(golden.repo)).find(pr => pr.number === number)?.state).toBe('closed')
      expect(await fakeGithub.readFile(golden.repo, GREET_PATH, 'main')).not.toContain(GREET_BROKEN)

      // A new page on the projects list wakes it; what the page sends is recorded
      const again = await context.newPage()
      const sent: string[] = []
      await routeRunnerSockets(again, undefined, (message) => {
        try {
          const envelope = JSON.parse(message) as { type?: string; channel?: string }
          if (envelope.type === 'request' && envelope.channel) sent.push(envelope.channel)
        } catch { /* not an RPC envelope */ }
      })
      await again.goto(`${golden.workspaceUrl}?route=projects`)
      await expect(again.locator('[data-workspace-app]')).toBeVisible({ timeout: 300_000 })
      await waitForWorkspaceState(golden, 'running')
      let seen: ThreadSeen | undefined
      await expect.poll(async () => {
        seen = (await projectThreads(again, projectSlug(golden))).find(t => t.pr?.number === number)
        return seen?.pr?.state
      }, { timeout: 180_000, intervals: [2_000] }).toBe('merged')
      // The recorder hears the page's requests (its own reads are among them), and none opened a project
      expect(sent).toContain('threads:getProject')
      expect(sent, 'the page opened no project before the merged state was there').not.toContain('threads:openProject')
      expect(new URL(again.url()).searchParams.get('route')).toBe('projects')
      // THR-16: a merged pull request resolves its thread
      await expect.poll(async () => (await projectThreads(again, projectSlug(golden))).find(t => t.id === seen!.id)?.resolvedAt, { timeout: 60_000 }).toBeTruthy()

      // Now the project: its pull request card shows merged and the thread is resolved
      await again.goto(projectPage(golden))
      await expect(again.getByRole('heading', { level: 1, name: 'hello-world' })).toBeVisible({ timeout: 60_000 })
      await expect(prCard(again)).toHaveAttribute('data-pr-state', 'merged', { timeout: 30_000 })
      await expect(cardState(again)).toHaveAttribute('data-thread-state', 'resolved', { timeout: 30_000 })
      expect(sent, 'opening the project is heard').toContain('threads:openProject')
      modelAnswered(realModel)
    } finally {
      await cleanUp(org)
    }
  })
})

const WAITS_FOR = 'needs the nightly job’s secrets (WEB-11) and a GitHub account signed in on github.com to authorize the test App’s install for the test organisation, both the repository owner’s (#580); the same journeys run on the fake GitHub above'

test.describe('the golden journey on github.com', () => {
  test('the task in words: its pull request opens on github.com with the edited file, Review PR opens it, and the thread is resolved @nightly', async () => {
    test.skip(true, WAITS_FOR)
  })

  test('a pull request merged while the workspace is stopped shows merged after the wake, without opening the project @nightly', async () => {
    test.skip(true, WAITS_FOR)
  })
})
