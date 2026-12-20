/**
 * WEB-05 step 8: the golden journey on the local stack (the CI variant, with the fake GitHub and a scripted model).
 *
 * 1. A new person signs up on the development provider's page (`golden-<hex>@example.test`) and creates the
 *    organisation "Golden <hex>".
 * 2. New workspace: the App is installed on the fake GitHub's install page for the account `golden-<hex>`, the person
 *    picks `golden-<hex>/hello-world`, creates the workspace and trusts the repository in the start-up view.
 * 3. An "OpenAI compatible" connection to the scripted model, entered in onboarding's provider form as a person does
 *    (WEB-06, `addConnectionThroughForm`): the runner tests it on the model before it saves it.
 * 4. "Fix the failing test" in the project chat: the scripted coordinator starts a thread; the thread edits
 *    `src/greet.ts` (OPS-01's `hello-world` fixture: `greet("")` should greet the world), commits and pushes with its
 *    shell, and reports finished. Threads run in Auto mode, so the shell command goes to the reviewer first, which the
 *    scripted model also plays (it allows it).
 * 5. The page closes while the thread works (its first turn waits for that); the branch reaches the fake GitHub; a
 *    new page shows the thread Finished with its report, and Review changes lists the edited file.
 * 6. Create PR on the thread's card: the PR card shows Open, the fake GitHub lists one open pull request for the
 *    thread's branch, and Review PR opens a tab on it with no opener. The tab's address is the fake as the runner sees
 *    it (`host.docker.internal:4112`), so the test serves a stand-in page there and checks only the address.
 * 7. Resolve: the thread is Resolved, also after a reload, and listed under the resolved threads.
 *
 * The same journey with a real model, and the pull request merged while the workspace is stopped, are in
 * `golden-journey.nightly.e2e.ts`. The steps both files share are in `support/golden.ts`.
 *
 * It needs runner containers (`NEXGILE_DEV_RUNNERS=provider`) and skips without them.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { cleanUp, connectModel, createWorkspace, GREET_BROKEN, GREET_PATH, pushedBranch, reviewPrOpensTab, signUp } from './support/golden.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { landingPush, SHOW_BRANCH } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { allowFakeGithubFavicon } from './support/workspace.ts'

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..')

/** The fix of the fixture's failing line. */
const GREET_FIXED = "return `Hello, ${name.trim() || 'world'}!`"

const THREAD_TITLE = 'Fix the failing test'

/** The coordinator and the thread, played by the test (the desktop's `project-thread-lifecycle.e2e.ts` does the same). */
function goldenModel(pageClosed: Promise<void>) {
  let started = false
  const coordinator = (body: unknown, startThread: string): FakeTurn => {
    if (lastMessageRole(body) !== 'user') return { content: 'NO_REPLY' }
    const text = lastUserText(body)
    const at = text.lastIndexOf('<event source="person"')
    if (!started && at >= 0 && text.slice(at).includes(THREAD_TITLE)) {
      started = true
      return { toolCalls: [{ name: startThread, arguments: { title: THREAD_TITLE, task: 'Fix the failing unit test.' } }] }
    }
    return { content: 'NO_REPLY' }
  }
  const thread = (body: { messages?: Array<{ role?: string }> }, report: string): FakeTurn => {
    const edit = offeredToolName(body, /(^|_)edit$/)
    const bash = offeredToolName(body, /(^|_)bash$/)
    if (!edit || !bash) throw new Error(`the thread was not offered edit and bash: ${JSON.stringify(offeredNames(body))}`)
    const results = (body.messages ?? []).filter(m => m?.role === 'tool').length
    const role = lastMessageRole(body)
    // The first turn waits until the page is closed, so the thread is still working when it goes
    if (role === 'user' && results === 0) return { toolCalls: [{ name: edit, arguments: { path: GREET_PATH, edits: [{ oldText: GREET_BROKEN, newText: GREET_FIXED }] } }], holdUntil: pageClosed }
    // #811: the commit, then the push of its own branch in a call of its own (Auto mode leaves a chained push with the person)
    if (role === 'tool' && results === 1) return { toolCalls: [{ name: bash, arguments: { command: `git add -A && git commit -m "Fix the failing test" && ${SHOW_BRANCH}` } }] }
    if (role === 'tool' && results === 2) return { toolCalls: [{ name: bash, arguments: { command: landingPush(body) } }] }
    if (role === 'tool' && results === 3) {
      return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Fixed greet so an empty or blank name greets the world, and pushed the branch.', did: 'Changed src/greet.ts, one commit, pushed.' } }] }
    }
    return { content: 'Reported.' }
  }
  return (body: unknown): FakeTurn | undefined => {
    // The thread works in Auto mode: its shell command goes to the reviewer first, which allows it
    if (isAutoModeReview(body)) return { content: autoModeVerdict('allow') }
    const startThread = offeredToolName(body, /start_thread$/)
    const report = offeredToolName(body, /report_to_project$/)
    if (startThread && !report) return coordinator(body, startThread)
    if (report) return thread(body as { messages?: Array<{ role?: string }> }, report)
    return undefined
  }
}

function offeredNames(body: unknown): string[] {
  const tools = (body as { tools?: Array<{ function?: { name?: string }; name?: string }> })?.tools ?? []
  return tools.map(t => t?.function?.name ?? t?.name ?? '?')
}

/** The thread's card in the project chat, and the report under it. */
const threadCard = (page: Page) => page.locator('[data-chat-kind="thread-card"]').filter({ hasText: THREAD_TITLE })
const cardState = (page: Page) => threadCard(page).locator('[data-thread-state]').first()
const paneState = (page: Page) => page.getByTestId('thread-pane').locator('[data-thread-state]').first()

/** Opens the thread's pane from its card. */
async function openThread(page: Page): Promise<Locator> {
  await threadCard(page).getByText(THREAD_TITLE, { exact: true }).first().click()
  const pane = page.getByTestId('thread-pane')
  await expect(pane).toBeVisible()
  return pane
}

test.describe('the golden journey', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('sign up, connect hello-world, a thread fixes the failing test while the page is closed, its pull request opens and it is resolved', async ({ page, signInNew, fakeGithub, scriptedModel, requestGuard, consoleGuard }) => {
    test.setTimeout(600_000)
    const greet = readFileSync(join(REPO_ROOT, 'infra', 'dev', 'fixtures', 'hello-world', GREET_PATH), 'utf8')
    expect(greet, `OPS-01's fixture changed: ${GREET_PATH} no longer has the failing line`).toContain(GREET_BROKEN)
    allowFakeGithubFavicon(consoleGuard)

    // 1. Sign up and create the organisation
    const { org, hex } = await signUp(page, signInNew)
    try {
      // 2. New workspace: install the App for golden-<hex>, pick hello-world, create, trust
      const golden = await createWorkspace(page, org, hex)
      const { repo, workspaceUrl, projectRoute } = golden
      const branchesBefore = await fakeGithub.branches(repo)

      // 3. The scripted model as the workspace's AI connection
      let closePage!: () => void
      const pageClosed = new Promise<void>(resolve => { closePage = resolve })
      // Any request the journey does not script gets "Ready.": the form's connection test needs some text back
      await connectModel(page, golden, await scriptedModel(goldenModel(pageClosed), { reply: 'Ready.' }))

      // 4. Ask for the fix in the project chat; the thread starts and works
      const input = page.getByTestId('project-chat-input')
      await input.fill(THREAD_TITLE)
      await input.press('Enter')
      await expect(cardState(page)).toHaveAttribute('data-thread-state', 'working', { timeout: 60_000 })

      // 5. Close the page while it works; the branch reaches the fake GitHub; a new page shows it finished
      const context = page.context()
      await page.close()
      closePage()
      const branch = await pushedBranch(fakeGithub, repo, branchesBefore, 120_000)

      const again = await context.newPage()
      await again.goto(`${workspaceUrl}?route=${encodeURIComponent(projectRoute)}`)
      await expect(again.getByRole('heading', { level: 1, name: 'hello-world' })).toBeVisible({ timeout: 60_000 })
      await expect(cardState(again)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
      await expect(threadCard(again).locator('xpath=following-sibling::li[1]')).toHaveAttribute('data-outcome', 'finished')
      const pane = await openThread(again)
      await again.getByTestId('thread-pane-review').click()
      await expect(again.getByTestId('thread-review').locator(`[data-review-file="${GREET_PATH}"]`)).toHaveAttribute('data-status', 'modified')

      // 6. Create PR (on the thread's card): the PR card shows Open, the fake GitHub has it, Review PR opens it in a new tab
      await threadCard(again).locator('[data-pr-action="create_pr"]').click()
      const prCard = again.locator('[data-chat-kind="pr-card"]').first()
      await expect(prCard).toHaveAttribute('data-pr-state', 'open', { timeout: 30_000 })
      const pulls = (await fakeGithub.pullRequests(repo)).filter(pr => pr.state === 'open' && pr.head.ref === branch)
      expect(pulls).toHaveLength(1)
      await reviewPrOpensTab(context, prCard, repo, pulls[0]!.number, requestGuard)

      // 7. Resolve: Resolved, also after a reload, and listed under the resolved threads
      await pane.getByTestId('thread-resolve').click()
      await expect(paneState(again)).toHaveText(en('threads.state.resolved'))
      await again.reload()
      await expect(again.getByRole('heading', { level: 1, name: 'hello-world' })).toBeVisible({ timeout: 60_000 })
      await expect(cardState(again)).toHaveAttribute('data-thread-state', 'resolved', { timeout: 30_000 })
      await again.getByTestId('project-threads-button').click()
      const resolvedGroup = again.getByTestId('threads-panel').locator('[data-overview-group="resolved"]')
      await resolvedGroup.getByRole('button', { expanded: false }).click()
      await expect(resolvedGroup.locator('li[data-thread-id]').filter({ hasText: THREAD_TITLE })).toHaveCount(1)
      await expectNoSeriousViolations(again)
      expect(await fakeGithub.branches(repo)).toContain(branch)
    } finally {
      await cleanUp(org)
    }
  })
})
