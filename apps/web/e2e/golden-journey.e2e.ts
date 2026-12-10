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
 * `@nightly`, with a real model (`realModel`; skips without `NEXGILE_E2E_MODEL_API_KEY`), on the same local stack: the
 * person asks in words, a thread fixes the failing test and pushes its branch, and Create PR opens its pull request.
 * The variant against github.com with the test App is WEB-05 M4's.
 *
 * Both need runner containers (`NEXGILE_DEV_RUNNERS=provider`) and skip without them.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { deleteOrg, expect, test, type TestOrg } from './support/fixtures.ts'
import { recordOrg } from './support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { addConnectionThroughForm, allowFakeGithubFavicon, deleteWorkspaces } from './support/workspace.ts'

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..')

/** The fake GitHub's HTTPS listener as a runner container reaches it (PLT-07's `DEV_GH_HOST`): `gh` makes PR links on it. */
const DEV_GH_HOST = 'host.docker.internal:4112'

/** The fixture's line that makes `greet("")` fail, and the fix (OPS-01's `infra/dev/fixtures/hello-world`). */
const GREET_PATH = 'src/greet.ts'
const GREET_BROKEN = 'return `Hello, ${name}!`'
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
    if (role === 'tool' && results === 1) return { toolCalls: [{ name: bash, arguments: { command: 'git add -A && git commit -m "Fix the failing test" && git push origin HEAD' } }] }
    if (role === 'tool' && results === 2) {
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

interface Golden {
  org: TestOrg
  repo: string
  workspaceUrl: string
  projectRoute: string
}

/** Step 1: a new person signs up and creates "Golden <hex>"; recorded, so the global teardown checks it is deleted. */
async function signUp(page: Page, signInNew: (page: Page, email: string) => Promise<unknown>): Promise<{ org: TestOrg; hex: string }> {
  const hex = randomBytes(4).toString('hex')
  const email = `golden-${hex}@example.test`
  const slug = `golden-${hex}`
  await signInNew(page, email)
  await expect(page).toHaveURL(`${stack.web}/welcome`)
  await page.getByRole('button', { name: en('web.welcome.createOrg') }).click()
  await page.getByLabel(en('web.orgs.create.name'), { exact: true }).fill(`Golden ${hex}`)
  await expect(page.getByLabel(en('web.orgs.create.slug'), { exact: true })).toHaveValue(slug)
  await page.getByRole('button', { name: en('web.orgs.create.submit') }).click()
  await expect(page).toHaveURL(`${stack.web}/o/${slug}/agents`)
  await expect(page.getByRole('heading', { level: 2, name: en('cloud.agents.empty.title') })).toBeVisible()
  const me = (await (await page.request.get('/api/v1/me')).json()) as { id: string; memberships: Array<{ orgId: string; slug: string }> }
  const org: TestOrg = { id: me.memberships.find(m => m.slug === slug)!.orgId, slug, name: `Golden ${hex}`, owner: { email, userId: me.id } }
  recordOrg(org)
  return { org, hex }
}

/** Step 2: the App installed for `golden-<hex>` on the fake's install page, hello-world picked, created and trusted. */
async function createWorkspace(page: Page, org: TestOrg, hex: string): Promise<Golden> {
  const account = `golden-${hex}`
  const repo = `${account}/hello-world`
  await page.getByRole('button', { name: en('cloud.agents.newWorkspace') }).click()
  await page.getByRole('button', { name: en('cloud.github.install') }).click()
  await expect(page).toHaveURL(url => url.origin === new URL(stack.fakeGithub).origin && url.pathname.endsWith('/installations/new'))
  await page.getByLabel(/account/i).fill(account)
  await page.getByRole('checkbox', { name: /hello-world/ }).check()
  await page.getByRole('button', { name: /install/i }).click()
  // WEB-07's Git page says it once, then takes `?installed=1` out of the address
  await expect(page.locator('[data-git-installed]')).toContainText(en('cloud.github.installed.title'))
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/git`)
  await page.getByRole('button', { name: en('cloud.github.createWorkspace') }).click()
  await page.getByRole('checkbox', { name: repo }).check({ timeout: 20_000 })
  await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
  await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
  const workspaceUrl = page.url()
  const trust = page.getByRole('button', { name: en('cloud.trust.trust') })
  await expect(trust).toBeVisible({ timeout: 180_000 })
  await trust.click()
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
  const projectRoute = new URL(page.url()).searchParams.get('route')
  expect(projectRoute).toMatch(/^projects\/project\/[a-z0-9-]+$/)
  return { org, repo, workspaceUrl, projectRoute: projectRoute! }
}

/**
 * Step 3: the model as the workspace's AI connection, through onboarding's form (the nightly run's Finish tests the real
 * model), and the project set to start threads without asking.
 */
async function connectModel(page: Page, golden: Golden, model: { baseUrl: string; model: string }): Promise<void> {
  await addConnectionThroughForm(page, model)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'hello-world' })).toBeVisible({ timeout: 60_000 })
  // A new project proposes threads for the person to start (THR's default); this journey has the coordinator
  // start one, as a person who chose "Start without asking" in the project's settings would
  await page.evaluate(async (projectSlug) => {
    const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { updateProjectSettings(workspaceId: string, slug: string, patch: object): Promise<unknown> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace!.id, projectSlug, { startPolicy: 'start' })
  }, golden.projectRoute.split('/').at(-1)!)
}

/** The org's workspaces and the org itself; a failure here never hides the test's own (the global teardown fails the
 * run for an organisation left behind). */
async function cleanUp(org: TestOrg): Promise<void> {
  await deleteWorkspaces(org).catch(() => {})
  await deleteOrg(org).catch((error: unknown) => console.warn(`[golden-journey] organisation ${org.slug} not deleted:`, error))
}

/**
 * Polls the fake GitHub until a branch that was not on `repo` before the thread started is there. The installation's
 * copy of hello-world carries the fixture's branches as they are (another test may have pushed or merged some), so
 * "not main" is not enough.
 */
async function pushedBranch(fakeGithub: { branches(repo: string): Promise<string[]> }, repo: string, before: readonly string[], timeout: number): Promise<string> {
  let branch: string | undefined
  await expect.poll(async () => {
    branch = (await fakeGithub.branches(repo)).find(name => !before.includes(name))
    return branch
  }, { timeout, intervals: [2_000] }).toBeTruthy()
  return branch!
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
      // The address is the fake's as the runner sees it (host.docker.internal:4112), which need not resolve in the
      // browser: the tab gets a stand-in page there, so its address and opener can be read
      const prOrigin = `https://${DEV_GH_HOST}`
      requestGuard.allow(prOrigin)
      await context.route(`${prOrigin}/**`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Pull request</title>' }))
      const [tab] = await Promise.all([context.waitForEvent('page'), prCard.locator('[data-pr-action="review_pr"]').click()])
      await expect.poll(() => tab!.url()).toMatch(new RegExp(`/${repo}/pull/${pulls[0]!.number}$`))
      expect(await tab!.evaluate(() => window.opener)).toBeNull()
      await tab!.close()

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

test.describe('with a real model @nightly', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the person asks in words: a thread fixes the failing test, pushes its branch, and its pull request opens', async ({ page, signInNew, fakeGithub, realModel, consoleGuard }) => {
    test.setTimeout(1_500_000)
    allowFakeGithubFavicon(consoleGuard)
    const { org, hex } = await signUp(page, signInNew)
    try {
      const golden = await createWorkspace(page, org, hex)
      const branchesBefore = await fakeGithub.branches(golden.repo)
      await connectModel(page, golden, realModel)

      const input = page.getByTestId('project-chat-input')
      await input.fill('The unit test in this repository fails. Start one thread that fixes the code in src/greet.ts so that `bun test` passes, commits the fix on its own branch and pushes that branch.')
      await input.press('Enter')
      const card = page.locator('[data-chat-kind="thread-card"]').first()
      await expect(card).toBeVisible({ timeout: 180_000 })

      // Up to 20 minutes for the thread, as the nightly run allows
      const branch = await pushedBranch(fakeGithub, golden.repo, branchesBefore, 1_200_000)
      await expect(card.locator('[data-thread-state]').first()).toHaveAttribute('data-thread-state', 'finished', { timeout: 600_000 })
      await card.getByRole('button').first().click()
      await expect(page.getByTestId('thread-pane')).toBeVisible()
      await page.getByTestId('thread-pane-review').click()
      await expect(page.getByTestId('thread-review').locator(`[data-review-file="${GREET_PATH}"]`)).toHaveAttribute('data-status', 'modified')

      await card.locator('[data-pr-action="create_pr"]').click()
      await expect(page.locator('[data-chat-kind="pr-card"]').first()).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })
      expect((await fakeGithub.pullRequests(golden.repo)).filter(pr => pr.state === 'open' && pr.head.ref === branch)).toHaveLength(1)
      expect(realModel.proxy.responses.length).toBeGreaterThan(0)
      expect(realModel.proxy.responses.every(r => r.status === 200)).toBe(true)
    } finally {
      await cleanUp(org)
    }
  })
})
