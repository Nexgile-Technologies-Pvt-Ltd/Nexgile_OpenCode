/**
 * WEB-05 step 8's golden journey, the steps every variant shares (`golden-journey.e2e.ts` with the scripted model,
 * `golden-journey.nightly.e2e.ts` with a real model): a new person and organisation, a workspace made from the fake
 * GitHub's App install, the model as its AI connection, and the pull request's Review PR tab.
 */
import { randomBytes } from 'node:crypto'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { autoModeVerdict, isAutoModeReview, lastMessageRole, lastUserText, offeredToolName, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { deleteOrg, expect, type TestOrg } from './fixtures.ts'
import { recordOrg } from './people.ts'
import { landingPush, SHOW_BRANCH } from './scripted.ts'
import { en } from './session-checks.ts'
import { stack } from './stack.ts'
import { addConnectionThroughForm, deleteWorkspaces, trustRepositories } from './workspace.ts'

/** The fake GitHub's HTTPS listener as a runner container reaches it (PLT-07's `DEV_GH_HOST`): `gh` makes PR links on it. */
export const DEV_GH_HOST = 'host.docker.internal:4112'

/** The fixture's file whose line makes `greet("")` fail (OPS-01's `infra/dev/fixtures/hello-world`). */
export const GREET_PATH = 'src/greet.ts'
export const GREET_BROKEN = 'return `Hello, ${name}!`'

/** The fix of the fixture's failing line. */
const GREET_FIXED = "return `Hello, ${name.trim() || 'world'}!`"

/** What the person asks for, and the name of the thread. */
export const THREAD_TITLE = 'Fix the failing test'

/** The coordinator and the thread, played by the test (the desktop's `project-thread-lifecycle.e2e.ts` does the same). */
export function goldenModel(pageClosed: Promise<void>) {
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

export interface Golden {
  org: TestOrg
  /** `golden-<hex>/hello-world` on the fake GitHub. */
  repo: string
  workspaceUrl: string
  workspaceId: string
  projectRoute: string
}

/** Step 1: a new person signs up and creates "Golden <hex>"; recorded, so the global teardown checks it is deleted. */
export async function signUp(page: Page, signInNew: (page: Page, email: string, returnTo?: string) => Promise<unknown>): Promise<{ org: TestOrg; hex: string }> {
  const hex = randomBytes(4).toString('hex')
  const email = `golden-${hex}@example.test`
  const slug = `golden-${hex}`
  await signInNew(page, email, '/orgs/new')
  await page.getByLabel(en('web.orgs.create.name'), { exact: true }).fill(`Golden ${hex}`)
  await expect(page.getByLabel(en('web.orgs.create.slug'), { exact: true })).toHaveValue(slug)
  await page.getByRole('button', { name: en('web.orgs.create.submit') }).click()
  await expect(page).toHaveURL(`${stack.web}/o/${slug}/home`)
  await expect(page.locator('[data-home]')).toBeVisible()
  const me = (await (await page.request.get('/api/v1/me')).json()) as { id: string; memberships: Array<{ orgId: string; slug: string }> }
  const org: TestOrg = { id: me.memberships.find(m => m.slug === slug)!.orgId, slug, name: `Golden ${hex}`, owner: { email, userId: me.id } }
  recordOrg(org)
  return { org, hex }
}

/** Step 2: the App installed for `golden-<hex>` on the fake's install page, hello-world picked, created and trusted. */
export async function createWorkspace(page: Page, org: TestOrg, hex: string): Promise<Golden> {
  const account = `golden-${hex}`
  const repo = `${account}/hello-world`
  await page.goto(`/o/${org.slug}/agents/open`)
  // the box asks "Where is the code?" in place; without a repository its list leads to the Git page
  await page.locator('[data-direct-chat]').getByRole('button', { name: new RegExp(`^${en('cloud.cowork.repository')}`) }).click()
  await page.locator('[data-code-picker]').getByRole('link', { name: en('cloud.start.code.connect') }).click()
  await page.getByRole('button', { name: en('cloud.github.connect') }).click()
  await expect(page).toHaveURL(url => url.origin === new URL(stack.fakeGithub).origin && url.pathname.endsWith('/installations/new'))
  // the field by its exact name: a repository's description on the page may say "accounts" (shop-demo's does)
  await page.getByRole('textbox', { name: 'Account', exact: true }).fill(account)
  await page.getByRole('checkbox', { name: /hello-world/ }).check()
  await page.getByRole('button', { name: /install/i }).click()
  // WEB-07's Git page says it once, then takes `?installed=1` out of the address
  await expect(page.locator('[data-git-installed]')).toContainText(en('cloud.github.installed.title'))
  await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/git`)
  // A chat was begun, so the page leads back to it, and its box knows the repository now
  await page.locator('[data-git-installed]').getByRole('button', { name: en('specs.start.wayBack') }).click()
  await expect(page).toHaveURL(url => url.pathname === `/o/${org.slug}/agents/open`)
  await page.locator('[data-direct-chat]').getByRole('button', { name: new RegExp(`^${en('cloud.cowork.repository')}`) }).click()
  await expect(page.locator(`[data-code-choice="${repo}"]`)).toBeVisible({ timeout: 20_000 })
  // This journey is about a workspace of its own
  await page.goto(`/o/${org.slug}/agents/new`)
  await page.getByRole('checkbox', { name: repo }).check({ timeout: 20_000 })
  await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
  await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
  const workspaceUrl = page.url()
  await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 180_000 })
  await trustRepositories(page)
  const projectRoute = new URL(page.url()).searchParams.get('route')
  expect(projectRoute).toMatch(/^projects\/project\/[a-z0-9-]+$/)
  return { org, repo, workspaceUrl, workspaceId: workspaceUrl.split('/').at(-1)!, projectRoute: projectRoute! }
}

/**
 * Step 3: the model as the workspace's AI connection, through onboarding's form (a real model's Finish tests it on the
 * model), and the project set to start threads without asking.
 */
export async function connectModel(page: Page, golden: Golden, model: { baseUrl: string; model: string }): Promise<void> {
  await addConnectionThroughForm(page, model)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'hello-world' })).toBeVisible({ timeout: 60_000 })
  // A new project proposes threads for the person to start (THR's default); this journey has the coordinator
  // start one, as a person who chose "Start without asking" in the project's settings would
  await page.evaluate(async (projectSlug) => {
    const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { updateProjectSettings(workspaceId: string, slug: string, patch: object): Promise<unknown> } } }).electronAPI
    const [workspace] = await api.getWorkspaces()
    await api.threads.updateProjectSettings(workspace!.id, projectSlug, { startPolicy: 'start' })
  }, projectSlug(golden))
}

export const projectSlug = (golden: Golden): string => golden.projectRoute.split('/').at(-1)!

/** The org's workspaces and the org itself; a failure here never hides the test's own (the global teardown fails the
 * run for an organisation left behind). */
export async function cleanUp(org: TestOrg): Promise<void> {
  await deleteWorkspaces(org).catch(() => {})
  await deleteOrg(org).catch((error: unknown) => console.warn(`[golden-journey] organisation ${org.slug} not deleted:`, error))
}

/**
 * Polls the fake GitHub until a branch that was not on `repo` before the thread started is there. The installation's
 * copy of hello-world carries the fixture's branches as they are (another test may have pushed or merged some), so
 * "not main" is not enough.
 */
export async function pushedBranch(fakeGithub: { branches(repo: string): Promise<string[]> }, repo: string, before: readonly string[], timeout: number): Promise<string> {
  let branch: string | undefined
  await expect.poll(async () => {
    branch = (await fakeGithub.branches(repo)).find(name => !before.includes(name))
    return branch
  }, { timeout, intervals: [2_000] }).toBeTruthy()
  return branch!
}

/**
 * Review PR on the pull request's card opens a tab on `/<repo>/pull/<number>` with no opener. The address is the fake's as
 * the runner sees it (`host.docker.internal:4112`), which need not resolve in the browser: the tab gets a stand-in page
 * there, so its address and opener can be read.
 */
export async function reviewPrOpensTab(context: BrowserContext, prCard: Locator, repo: string, number: number, requestGuard: { allow(origin: string): void }): Promise<string> {
  const prOrigin = `https://${DEV_GH_HOST}`
  requestGuard.allow(prOrigin)
  await context.route(`${prOrigin}/**`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Pull request</title>' }))
  const [tab] = await Promise.all([context.waitForEvent('page'), prCard.locator('[data-pr-action="review_pr"]').click()])
  await expect.poll(() => tab!.url()).toMatch(new RegExp(`/${repo}/pull/${number}$`))
  expect(await tab!.evaluate(() => window.opener)).toBeNull()
  const url = tab!.url()
  await tab!.close()
  return url
}
