/**
 * Three workspaces of one organisation whose project file names the same test environment, a made-up shop that asks for a sign-in (`infra/dev/fake-test-shop.ts`),
 * for the tests of the browser sign-ins of an organisation (SHW-9). One worker makes them once.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastUserText, offeredToolName, type FakeResponder } from '../../../electron/e2e/support/fake-llm-server.ts'
import { TEST_SHOP_PASSWORD, TEST_SHOP_USER } from '../../../../infra/dev/fake-test-shop.ts'
import type { Workspace } from '@nexgile/platform-client'
import { platformScript, setFlag } from './admin.ts'
import { deleteOrg, expect, fakeGithubHelpers, startScriptedModel, test as base, type TestOrg } from './fixtures.ts'
import { GUIDE_REFUSAL, inPage, laidOut, newChat, openPanel, screenPointOf, sessionBrowserId, takeOver, toolResults, type Target } from './live-view.ts'
import { recordOrg, signInAs } from './people.ts'
import { platformClient } from './platform.ts'
import { askedBy, hasTools } from './scripted.ts'
import { en } from './session-checks.ts'
import { stack } from './stack.ts'
import { asOwner, createAndOpen, createReadyWorkspace, deleteWorkspaces, runnerCall } from './workspace.ts'

export const SIGN_INS_FLAG = 'cloud.org_sign_ins'

export interface ShopWorkspace extends Target { workspace: Workspace; route: string }
export interface Shops {
  org: TestOrg
  /** The address that the project files name, without a slash at its end. */
  shop: string
  all: readonly [ShopWorkspace, ShopWorkspace, ShopWorkspace]
  /** What the agents answer from now on. */
  script(next: FakeResponder): void
}

/** What happened at the shop; `change` changes it (`FakeTestShops`). */
export async function atShop(run: string, change?: object): Promise<{ sessions: number; tries: boolean[]; notes: string[] }> {
  const res = await fetch(`http://127.0.0.1:4130/test-shop/_dev/${run}`, change ? { method: 'POST', body: JSON.stringify(change) } : {})
  if (!res.ok) throw new Error(`the made-up shop answered ${res.status}`)
  return await res.json() as { sessions: number; tries: boolean[]; notes: string[] }
}
/** The shared sign-ins of the organisation as if they had been made two hours ago: one that a site refuses a moment after it was made is taken for one that holds only where it was made. */
export async function twoHoursLater(shops: Shops): Promise<void> {
  await platformScript(['-e', `
    const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })
    await sql\`update browser_sign_ins set saved_at = saved_at - interval '2 hours', renewed_at = renewed_at - interval '2 hours' where org_id = \${${JSON.stringify(shops.org.id)}} and ended_at is null\`
    await sql.end()
  `])
}
export const runOf = (shops: Shops) => shops.shop.split('/').at(-1)!

export const test = base.extend<object, { shops: Shops }>({
  shops: [async ({ browser }, use, workerInfo) => {
    let respond: FakeResponder = () => undefined
    const model = await startScriptedModel((body) => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      return respond(body) ?? (who === 'coordinator' ? { content: 'NO_REPLY' } : undefined)
    }, { reply: 'OK.' })
    const fake = fakeGithubHelpers()
    const context = await browser.newContext({ baseURL: stack.web })
    const page = await context.newPage()
    const owner = await signInAs(page, 'owner@acme.test')
    const hex = randomBytes(4).toString('hex')
    const made = (await platformClient(page.request).call('orgs.create', { body: { name: `E2E ${workerInfo.workerIndex} shops ${hex}`, slug: `e2e-${workerInfo.workerIndex}-shops-${hex}` } })).org
    const org: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: owner.email, userId: owner.id } }
    recordOrg(org)
    const shop = `http://host.docker.internal:4130/test-shop/${hex}`
    const file = JSON.stringify({ environments: {
      staging: { kind: 'staging', url: shop, accounts: { buyer: { username: TEST_SHOP_USER, password: 'secret:SHOP_PASSWORD' } } },
      live: { kind: 'production', url: 'https://shop.example.com' },
    } })
    try {
      await setFlag(SIGN_INS_FLAG, '--enabled', 'true', '--allow-org', org.slug)
      await asOwner(org, (client) => client.call('orgs.egress.set', { params: { orgId: org.id }, body: { allowedHosts: ['host.docker.internal'] } }))
      const first = await createReadyWorkspace(page, org, { fakeGithub: fake.helpers, model }, { name: 'Shop', files: { '.nexgile/browser.json': file } })
      const all: ShopWorkspace[] = []
      const ready = async (one: { workspace: Workspace; route: string }) => {
        const target = { orgId: org.id, workspaceId: one.workspace.id }
        await approve(page, target)
        all.push({ ...one, ...target })
      }
      await ready(first)
      // Only the first workspace knows the password of the test account
      await rpc(page, all[0]!, 'browser-settings:set-secret', ['SHOP_PASSWORD', TEST_SHOP_PASSWORD])
      for (const name of ['Warehouse', 'Checkout']) await ready(await createAndOpen(page, org, { model }, { name, repositoryIds: first.installed.repositories.map((r) => r.id) }))
      await context.close()
      await use({ org, shop, all: all as unknown as Shops['all'], script: (next) => { respond = next } })
    } finally {
      await context.close().catch(() => {})
      await setFlag(SIGN_INS_FLAG, '--remove-allow-org', org.slug).catch(() => '')
      await deleteWorkspaces(org).catch(() => {})
      await deleteOrg(org).catch((error: unknown) => console.warn(`[browser-sign-ins] organisation ${org.slug} not deleted:`, error))
      await fake.dispose()
      await model.close()
    }
  }, { scope: 'worker', timeout: 900_000 }],
})

export async function rpc<T>(page: Page, target: Target, channel: string, args: unknown[] = []): Promise<T> {
  const answer = await runnerCall(page, target, channel, args)
  if (answer.kind !== 'result') throw new Error(`${channel}: ${JSON.stringify(answer)}`)
  return answer.result as T
}

/** Approves the project file of the workspace that is open on `page`, as Settings > Browser does. */
async function approve(page: Page, target: Target): Promise<void> {
  const id = await page.evaluate(async () => (await (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>> } }).electronAPI.getWorkspaces())[0]!.id)
  const file = await rpc<{ digest: string; errors: string[]; state: string }>(page, target, 'browser-settings:get-project-file', [id])
  expect(file.errors).toEqual([])
  const { state } = await rpc<{ state: string }>(page, target, 'browser-settings:approve-project-file', [id, file.digest])
  expect(state).toBe('trusted')
}

export const addressOf = (shops: Shops, one: ShopWorkspace, route = one.route) => `/o/${shops.org.slug}/agents/w/${one.workspaceId}?route=${encodeURIComponent(route)}`

/** A new chat of the workspace with its Browser panel open, which the person of `page` has; resolves with the id of the browser. */
export async function browserOf(page: Page, shops: Shops, one: ShopWorkspace, email = shops.org.owner.email): Promise<string> {
  await signInAs(page, email, addressOf(shops, one))
  await expect(page.locator('[data-testid="project-name-menu"]')).toBeVisible({ timeout: 90_000 })
  const chat = await newChat(page)
  await openPanel(page)
  const id = await sessionBrowserId(page, one, chat)
  await takeOver(page, one, id)
  return id
}

/** Types an address into the panel; the page that shows then may be another one (a sign-in). */
export async function goTo(page: Page, one: ShopWorkspace, id: string, address: string, title: string): Promise<void> {
  const field = page.getByRole('textbox', { name: en('browser.urlPlaceholder'), exact: true })
  await field.fill(address)
  await field.press('Enter')
  await expect.poll(() => inPage<string>(page, one, id, 'document.title'), { timeout: 30_000, message: `${address} shows` }).toBe(title)
}

/** Signs in to the shop with one's own hands. */
export async function signInAtShop(page: Page, one: ShopWorkspace, id: string): Promise<void> {
  // The bar above the page comes and goes, and the page with it
  await laidOut(page, one, id)
  for (const [selector, text] of [['input[name="email"]', TEST_SHOP_USER], ['input[name="password"]', TEST_SHOP_PASSWORD]] as const) {
    const at = await screenPointOf(page, one, id, selector)
    await page.mouse.click(at.x, at.y)
    await page.keyboard.type(text)
  }
  await page.keyboard.press('Enter')
}

export const signInBar = (page: Page) => page.locator('[data-browser-sign-in]')
export const shareDialog = (page: Page) => page.getByRole('dialog', { name: en('cloud.browser.forAll.title', { environment: 'staging' }) })

/** The agent of a chat runs these commands of the browser one after the other, each after what comes `before` it, then says it is done; `results` is what they answered so far. */
export function browserSteps(cue: string, steps: ReadonlyArray<{ command: string[]; before?: () => Promise<unknown> }>): { respond: FakeResponder; results: string[] } {
  const results: string[] = []
  return {
    results,
    respond: (body) => {
      if (askedBy(body) !== 'chat' || !hasTools(body) || !lastUserText(body).includes(cue)) return undefined
      const [browserTool, readTool] = [offeredToolName(body, /(^|_)browser_tool$/)!, offeredToolName(body, /^read$/i)]
      const all = toolResults(body, [browserTool])
      const guide = all.at(-1)?.startsWith(GUIDE_REFUSAL) ? /Read (\S+) first/.exec(all.at(-1)!)?.[1] : undefined
      if (guide && readTool && toolResults(body, [readTool]).length === 0) return { toolCalls: [{ name: readTool, arguments: { path: guide } }] }
      const done = all.filter((text) => !text.startsWith(GUIDE_REFUSAL))
      results.splice(0, results.length, ...done)
      const next = steps[done.length]
      if (!next) return { content: 'Done with the browser.' }
      return { toolCalls: [{ name: browserTool, arguments: { command: next.command } }], ...(next.before ? { holdUntil: next.before() } : {}) }
    },
  }
}
