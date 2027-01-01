/**
 * WHL-2 (#2245): the page that shows the tree of a product and asks once, on the local stack (a fresh organisation per test).
 *
 * - **The switch**: without `specs.full_depth` a run with a tree looks as a run did before.
 * - **The normal way** with the keyboard: rename two, leave one out, add one, while another person's page follows; a reader sees who can
 *   approve; another organisation sees nothing; the owner says what it may cost and presses once, in two tabs.
 * - **A part first**, by an Editor, and Back afterwards.
 * - **Names** with everything that can be typed, a feature with 60 parts, a tree of one feature, all of it left out.
 * - **400 features**: how long the page takes to open and a key to be answered.
 * - A line that breaks, a sign-in that ends; axe in light and dark; 390 and 320 px, by finger too.
 *
 * Every step of a change, a press and a refusal is tested with a service in memory (`tree-approval.browser.test.ts`) and on PostgreSQL
 * (`recovery-tree.integration.ts`).
 */
import type { Browser, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { Finger, middleOf } from '../support/finger.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { signInEnds, signInPath } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { putTreeRun, type TreeRun } from './support/product-tree.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const MIA = 'member@acme.test'
const VICTOR = 'viewer@acme.test'
const KEY = 'SHOP'
const TEAM = [{ email: EDDIE, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }] as const
const T = 'specs.recovery.tree'

async function aProduct(browser: Browser, build: (browser: Browser, members: typeof TEAM) => Promise<SpecsTeam>, fakeGithub: FakeGithubHelpers, o: Parameters<typeof putTreeRun>[3] & { isOff?: boolean } = {}) {
  const team = await build(browser, TEAM)
  await setFlag('specs.full_depth', o.isOff ? '--deny-org' : '--allow-org', team.orgSlug)
  const client = clientOf(team)
  const repository = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  const project = await createProject(team, { name: 'Outdoor shop', key: KEY, visibility: 'private' })
  for (const [who, role] of [[EDDIE, 'editor'], [MIA, 'editor'], [VICTOR, 'viewer']] as const) await addProjectMember(team, project.id, who, role)
  const params = { orgId: team.orgId, projectId: project.id }
  const connection = await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  const run: TreeRun = await putTreeRun(team, project, { id: connection.id, fullName: repository.fullName }, o)
  const at = { ...params, runId: run.runId }
  return { team, client, params, at, run, home: `${specsPaths.project(team.orgSlug, KEY)}/recovery`, treeNow: () => client.call('specs.recovery.tree.get', { params: at }), runNow: () => client.call('specs.recovery.get', { params: at }) }
}

const tree = (page: Page) => page.locator('[data-product-tree]')
const row = (page: Page, code: string) => page.locator(`[data-tree-code="${code}"]`)
const named = (page: Page, name: string) => page.locator('[data-tree-feature]').filter({ has: page.locator('[data-tree-name]').getByText(name, { exact: true }) })
const dialog = (page: Page) => page.locator('dialog[open]')
const field = (page: Page, name: string) => dialog(page).locator(`[data-tree-field="${name}"]`)
const approve = (page: Page) => page.locator('[data-tree-approve]')
const isStored = (page: Page) => expect(page.locator('[data-tree-saving]')).toHaveCount(0)
const run = (page: Page, state: string) => page.locator(`[data-recovery-run-state="${state}"]`)
async function save(page: Page): Promise<void> {
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
}
async function choose(page: Page, code: string, action: string): Promise<void> {
  await row(page, code).focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.locator(`[data-row-action="${action}"]`).press('Enter')
  await expect(dialog(page)).toBeVisible()
}
const fits = async (page: Page, width: number, what: string) => {
  await page.setViewportSize({ width, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits ${width} px` }).toBeLessThanOrEqual(width)
}

test('WHL-2: without the switch a run with a tree is the page of before', async ({ browser, specsTeam, fakeGithub }) => {
  const { team, home } = await aProduct(browser, specsTeam, fakeGithub, { isOff: true })
  await openShown(team.owner.page, team, home, run(team.owner.page, 'planned'))
  await expect(team.owner.page.locator('[data-recovery-press="start"]')).toBeVisible()
  await expect(team.owner.page.locator('[data-tree-approval], [data-recovery-tree]')).toHaveCount(0)
})

test('WHL-2: the whole way with the keyboard, two people, a reader, another organisation, one press in two tabs', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(240_000)
  const { team, home, at, treeNow, runNow } = await aProduct(browser, specsTeam, fakeGithub, { budgetUsd: null })
  await shareConnection(team, { ...(await scriptedModel(() => undefined)), prices: { inputPrice: 1, outputPrice: 4 } })
  const [eddie, mia, victor] = [EDDIE, MIA, VICTOR].map((who) => team.people[who]!.page) as [Page, Page, Page]
  const owner = team.owner.page
  await openShown(eddie, team, home, tree(eddie))
  await openShown(mia, team, home, tree(mia))
  await openShown(victor, team, home, tree(victor))
  await expect(eddie.locator('[data-tree-size="9/14"]')).toBeVisible()

  // rename two, leave one out with a reason, add one
  await row(eddie, 'BSK').focus()
  await eddie.keyboard.press('F2')
  await expectNoSeriousViolations(eddie, { include: 'dialog[open]' })
  await field(eddie, 'name').fill('Shopping cart')
  await save(eddie)
  await choose(eddie, 'WEB', 'rename')
  await field(eddie, 'name').fill('Messages to partners')
  await field(eddie, 'code').fill('msg')
  await save(eddie)
  await expect(row(eddie, 'MSG-S')).toBeVisible()
  await row(eddie, 'COM').focus()
  await eddie.keyboard.press('Delete')
  await field(eddie, 'reason').fill('Only the old shop had it')
  await save(eddie)
  await eddie.locator('[data-tree-change]').press('Enter')
  await eddie.locator('[data-tree-add]').press('Enter')
  await field(eddie, 'name').fill('Give something back')
  await field(eddie, 'sentence').fill('Within 30 days, with a label for the parcel')
  await save(eddie)
  await isStored(eddie)
  // the other pages have it without a reload
  for (const page of [mia, victor]) {
    await expect(named(page, 'Give something back')).toBeVisible()
    await expect(row(page, 'BSK')).toContainText('Shopping cart')
    await expect(row(page, 'COM')).toHaveCount(0)
    await expect(page.locator('[data-tree-card="left"]')).toContainText('Only the old shop had it')
  }
  await reloadShown(eddie, team, tree(eddie))
  await expect(named(eddie, 'Give something back')).toBeVisible()

  // nobody said what it may cost: an Editor is told who can
  await expect(approve(eddie)).toHaveAttribute('aria-disabled', 'true')
  await expect(eddie.locator('[data-tree-why-not]')).toBeVisible()

  // a reader has no button, and the route refuses a reader's own sign-in as well
  await expect(victor.locator('[data-tree-readers]')).toBeVisible()
  await expect(victor.locator('[data-tree-approve], [data-tree-change], [data-tree-choose], [data-recovery-press]')).toHaveCount(0)
  await row(victor, 'BSK').focus()
  await victor.keyboard.press('F2')
  await expect(dialog(victor)).toHaveCount(0)
  const approval = `/api/v1/orgs/${at.orgId}/spec-projects/${at.projectId}/recovery-runs/${at.runId}/tree/approval`
  const { csrfToken } = (await (await victor.request.get('/api/v1/me')).json()) as { csrfToken: string }
  const tried = await victor.request.post(approval, { data: { version: (await treeNow()).version }, headers: { origin: new URL(victor.url()).origin, 'x-csrf-token': csrfToken }, failOnStatusCode: false })
  expect(tried.status(), await tried.text()).toBe(403)
  for (const page of [eddie, victor]) await expectNoSeriousViolations(page, { include: 'main' })

  // the owner: too little money, enough of it, and one press, in two tabs at the same moment
  const second = await owner.context().newPage()
  team.owner.consoleGuard.allow(/\/tree\/approval/)
  await openShown(owner, team, home, tree(owner))
  await openShown(second, team, home, tree(second))
  await owner.locator('input[id$="-amount"]').fill('3')
  await expect(owner.locator('[data-tree-too-little]')).toBeVisible()
  await expectNoSeriousViolations(owner, { include: 'main' })
  await owner.locator('[data-tree-raise]').click()
  await expect(owner.locator('[data-tree-too-little]')).toHaveCount(0)
  await second.locator('input[id$="-amount"]').fill('40')
  await Promise.all([approve(owner).dblclick(), approve(second).click()])
  for (const page of [owner, second]) await expect(page.locator('[data-tree-approval="planned"]')).toHaveCount(0)
  for (const page of [eddie, mia, victor]) await expect(page.locator('[data-tree-approval="planned"]')).toHaveCount(0)
  expect((await runNow()).startedAt).not.toBeNull()
  const approved = await treeNow()
  expect(approved.features.filter((f) => f.state === 'in').every((f) => f.approvedAt !== null)).toBe(true)
  expect(approved.features.filter((f) => f.state === 'left_out').map((f) => [f.name, f.approvedAt])).toEqual([['Orders of a company', null]])
  // what was approved can be read from now on, and Back does not bring the question again
  await eddie.locator('[data-work-rest] > summary').click()
  await eddie.locator('[data-recovery-tree] summary').first().click()
  await expect(row(eddie, 'MSG')).toContainText('Messages to partners')
  await expect(eddie.locator('[data-tree-change], [data-tree-approve]')).toHaveCount(0)
  await owner.goto(`${specsPaths.project(team.orgSlug, KEY)}`)
  await owner.goBack()
  await expect(owner.locator('[data-recovery-run]')).toBeVisible()
  await expect(approve(owner)).toHaveCount(0)
})

test('WHL-2: an Editor has a part written first; another organisation finds nothing', async ({ browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(180_000)
  const { team, home, at, treeNow } = await aProduct(browser, specsTeam, fakeGithub)
  await shareConnection(team, await scriptedModel(() => undefined))
  const eddie = team.people[EDDIE]!.page
  await openShown(eddie, team, home, tree(eddie))
  await eddie.locator('[data-tree-choose]').press('Enter')
  await row(eddie, 'CAT').focus()
  await eddie.keyboard.press('Space')
  await row(eddie, 'ORD-C').focus()
  await eddie.keyboard.press('Space')
  await expect(row(eddie, 'ORD')).toHaveAttribute('aria-checked', 'mixed')
  await expectNoSeriousViolations(eddie, { include: 'main' })
  await expect(approve(eddie)).toHaveText(en(`${T}.approvePart_other`, { number: '2' }))
  await approve(eddie).press('Enter')
  await expect(eddie.locator('[data-tree-approval="planned"]')).toHaveCount(0)
  expect((await treeNow()).features.filter((f) => f.approvedAt !== null).map((f) => f.code).sort()).toEqual(['ORD', 'ORD-C'])

  const other = await browser.newContext()
  const stranger = await other.newPage()
  await stranger.goto(signInPath('owner@globex.test', '/'))
  await expect.poll(() => new URL(stranger.url()).pathname).toMatch(/^\/o\//)
  const answers = await stranger.evaluate(async (base) => Promise.all(['', '/tree', `/tree/place?repositoryId=${crypto.randomUUID()}&path=src/`].map(async (path) => (await fetch(`${base}${path}`)).status)), `/api/v1/orgs/${at.orgId}/spec-projects/${at.projectId}/recovery-runs/${at.runId}`)
  expect(answers.every((status) => status === 404)).toBe(true)
  await stranger.goto(home)
  await expect(stranger.locator('main')).toBeVisible()
  await expect(stranger.locator('main')).not.toContainText('Outdoor shop')
  await other.close()
})

test('WHL-2: names with everything that can be typed, 60 parts, all left out; light and dark; 390 and 320 px, by finger', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(240_000)
  const { team, home, client, at, treeNow } = await aProduct(browser, specsTeam, fakeGithub)
  const eddie = team.people[EDDIE]!.page
  const long = `Überweisung 🛒 <b>fett</b> שלום ${'a very long name '.repeat(12)}`.slice(0, 200).trim()
  const basket = (await treeNow()).features.find((f) => f.code === 'BSK')!
  await client.call('specs.recovery.tree.change', { params: at, body: { changes: [{ do: 'rename', id: basket.id, version: basket.version, name: long, sentence: `${'x'.repeat(299)}y` }] } }, { idempotencyKey: crypto.randomUUID() })
  for (let i = 0; i < 2; i++) await client.call('specs.recovery.tree.change', { params: at, body: { changes: Array.from({ length: 30 }, (_, n) => ({ do: 'add' as const, parentId: basket.id, name: `Part ${i * 30 + n + 1}`, sentence: 'One of many' })) } }, { idempotencyKey: crypto.randomUUID() })
  await openShown(eddie, team, home, tree(eddie))
  await expect(row(eddie, 'BSK').locator('[data-tree-name]')).toHaveText(long)
  await expect(row(eddie, 'BSK').locator('[data-tree-parts]')).toHaveAttribute('data-tree-parts', '62')
  for (const colorScheme of ['light', 'dark'] as const) {
    await eddie.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    for (const width of [1440, 390, 320]) {
      await fits(eddie, width, `the tree (${colorScheme})`)
      await expectNoSeriousViolations(eddie, { include: 'main' })
    }
  }

  // by finger, on a phone
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const phone = await context.newPage()
  await phone.goto(signInPath(EDDIE, home))
  await expect(tree(phone)).toBeVisible()
  // far from the edges, where the page scrolls on under the finger
  await row(phone, 'CAT-L').evaluate((element) => element.scrollIntoView({ block: 'center' }))
  const finger = await Finger.on(phone)
  const from = await middleOf(row(phone, 'CAT-L').locator('[data-tree-code-chip]'))
  const over = (await row(phone, 'CAT-B').boundingBox())!
  await finger.carry(from, { x: from.x, y: over.y + 5 })
  await expect.poll(async () => (await treeNow()).features.filter((f) => f.code === 'CAT-L' || f.code === 'CAT-B').sort((a, b) => a.position - b.position).map((f) => [f.code, f.position])).toEqual([['CAT-L', 1], ['CAT-B', 2]])
  for (const button of [approve(phone), phone.locator('[data-tree-change]'), row(phone, 'CAT').locator('button').last(), row(phone, 'CAT-S').locator('button').last()]) {
    const box = (await button.boundingBox())!
    expect(Math.round(Math.min(box.width, box.height)), 'a thumb hits it').toBeGreaterThanOrEqual(44)
  }
  await context.close()

  // nothing is left to write
  const tops = (await treeNow()).features.filter((f) => f.parentId === null && f.state === 'in')
  await client.call('specs.recovery.tree.change', { params: at, body: { changes: tops.map((f) => ({ do: 'leave_out' as const, id: f.id, version: f.version })) } }, { idempotencyKey: crypto.randomUUID() })
  await expect(eddie.locator('[data-tree-empty]')).toBeVisible()
  await expect(eddie.locator('[data-tree-why-not]')).toHaveText(en(`${T}.not.allLeftOut`))
  await expect(approve(eddie)).toHaveAttribute('aria-disabled', 'true')
})

test('WHL-2: a line that breaks and a sign-in that ends lose nothing', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const { home, treeNow } = await aProduct(browser, specsTeam, fakeGithub)
  // a tab of its own person, so that ending the sign-in touches no other test
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  await page.goto(signInPath(EDDIE, home))
  await expect(tree(page)).toBeVisible()
  await context.route(/\/tree\/changes$/, (route) => route.abort())
  await row(page, 'BSK').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.locator('[data-tree-stuck="unsent"]')).toBeVisible()
  await expect(approve(page)).toHaveAttribute('aria-disabled', 'true')
  // who goes away is asked first
  await page.getByRole('link', { name: en('specs.wholeProduct.back') }).click()
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await context.unroute(/\/tree\/changes$/)
  await page.locator('[data-tree-again]').click()
  await expect(page.locator('[data-tree-stuck]')).toHaveCount(0)
  await isStored(page)
  await expect.poll(async () => (await treeNow()).features.find((f) => f.code === 'BSK')!.position).toBe(1)

  const words = 'Put the returns under the orders, and leave the partner webhooks out of it.'
  await page.locator('[data-tree-change]').click()
  await page.locator('[data-tree-ask]').fill(words)
  // the line is folded for a look at the tree: the words are there again
  await page.locator('[data-tree-change]').click()
  await expect(page.locator('[data-tree-ask]')).toHaveCount(0)
  await page.locator('[data-tree-change]').click()
  await expect(page.locator('[data-tree-ask]')).toHaveValue(words)
  await page.locator('[data-tree-ask]').press('End')
  await page.keyboard.type(' Thank you.')
  await signInEnds(page, page.locator('[data-tree-ask-send]'))
  await page.goto(signInPath(EDDIE, home))
  await expect(page.locator('[data-kept-typing]')).toContainText(words)
  await context.close()
})

test('WHL-2: 400 features open in a second, and a key is answered at once', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const { team, home } = await aProduct(browser, specsTeam, fakeGithub, { features: 400 })
  const page = team.people[EDDIE]!.page
  await openShown(page, team, home, tree(page))
  await expect(tree(page)).toHaveAttribute('data-product-tree', '400')
  // from another page of the project, as somebody comes to it
  const opened: number[] = []
  for (let i = 0; i < 6; i++) {
    await page.getByRole('link', { name: en('specs.wholeProduct.back') }).click()
    await expect(tree(page)).toHaveCount(0)
    await expect(page.locator('main h1')).toBeVisible()
    opened.push(await page.evaluate(async () => {
      const from = performance.now()
      history.back()
      while (!document.querySelector('[data-product-tree] [data-tree-code]')) await new Promise((done) => setTimeout(done, 5))
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
      return performance.now() - from
    }))
  }
  await tree(page).locator('[tabindex="0"]').first().focus()
  // from the key to the next picture of the screen
  await page.evaluate(() => {
    const took: number[] = []
    Object.assign(window, { keysTook: took })
    addEventListener('keydown', () => {
      const from = performance.now()
      requestAnimationFrame(() => { const drawn = new MessageChannel(); drawn.port1.onmessage = () => took.push(performance.now() - from); drawn.port2.postMessage(null) })
    }, true)
  })
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => (window as unknown as { keysTook: number[] }).keysTook.length >= 40)
  const keys = await page.evaluate(() => (window as unknown as { keysTook: number[] }).keysTook)
  const at = (all: readonly number[], part: number) => [...all].sort((a, b) => a - b)[Math.floor((all.length - 1) * part)]!
  console.log(`[WHL-2] 400 features: opened in ${opened.map(Math.round).join(', ')} ms; a key was on the screen after ${Math.round(at(keys, 0.5))} ms, 95 of 100 after ${Math.round(at(keys, 0.95))} ms`)
  // other tests share this machine in a full run: the numbers to keep are in the line above, and this only sees that it does not become slow
  expect(at(opened, 0.5)).toBeLessThan(3_000)
  expect(at(keys, 0.5)).toBeLessThan(200)
})
