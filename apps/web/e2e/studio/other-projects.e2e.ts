/** A step that starts a flow of another project of the company (FLW-5, #2066), made by hand on the canvas. */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { ADMIN, as, changed, EDITOR, filesOf, FLOW, HEAD, makeKey, numbered, save, signRelease } from './support/releases.ts'
import { expectNoSidewaysScroll, openStudio, setGaps, studioPaths } from './support/studio.ts'

const VIEWER = 'viewer@acme.test'
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page }) => {
  await page.goto('about:blank').catch(() => {})
})

const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const form = (page: Page) => page.locator('[data-step-form]')
const other = (page: Page) => page.locator('[data-other-flow]')
const field = (within: Page | Locator, path: string) => within.locator(`[data-field="${path}"]`)
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const flowOf = async (page: Page, org: TestOrg, project: { id: string }): Promise<string> => (await filesOf(page.request, org, project)).files.find(({ path }) => path === FLOW)!.content
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

/** The project that wants to use others: "new-offer", as the credit check names it. */
const OFFER = changed(example('refund'), HEAD, /^name: refund$/m, 'name: new-offer')
/** The same with a step that calls the credit check. `more`: other lines of this step. */
const calling = (range = '^3.2', more = 'with: { customerId: "${input.invoiceId}" }'): TextFile[] => changed(OFFER, FLOW, /^ {2}- id: decide$/m, `  - id: check-customer
    title: Check the customer
    kind: workflow
    package: credit-check
    release: ${range}
    workflow: check-customer
    expects:
      input:
        type: object
        properties:
          customerId: { type: string, title: Number of the customer, minLength: 1, maxLength: 40 }
          amount: { type: string, title: What the customer wants to buy, format: decimal, currency: EUR, minimum: "0.01" }
        required: [customerId, amount]
      output: { type: object, properties: { onAccount: { type: boolean } }, required: [onAccount] }
      changes: true
    ${more}
$&`)

/** The credit check of the editor with signed releases, by three people. */
async function credit(page: Page, org: TestOrg, addMember: (org: TestOrg, email: string, role: 'admin' | 'editor' | 'viewer') => Promise<unknown>, versions: readonly string[]): Promise<{ id: string }> {
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  return as(EDITOR, async (editor) => {
    const files = example('credit-check')
    const project = await makeProject(editor, org, 'Credit check', numbered(files, versions[0]!))
    for (const [index, version] of versions.entries()) {
      if (index > 0) await save(editor, org, project, (now) => numbered(now, version))
      await as(ADMIN, (admin) => signRelease(org, project, { owner: editor, people: [admin, page.request] }))
    }
    return project
  })
}

type Packages = Array<{ name: string; title: string; projectId?: string; unit?: string | null; version?: string; offers?: unknown[] }>
const OFFERED = { kind: 'workflow', id: 'check-customer', title: 'Check the customer', expects: { input: { type: 'object', properties: { customerId: { type: 'string' } }, required: ['customerId'] }, output: { type: 'object', properties: { onAccount: { type: 'boolean' } } } } }
/** Projects that nobody has to make and sign: the answers of the service are made up. */
async function madeUp(page: Page, packages: Packages): Promise<void> {
  const all = packages.map((one) => ({ projectId: '01890000-0000-7000-8000-000000000001', unit: null, version: '1.0.0', offers: [OFFERED], ...one }))
  await page.route(/\/studio\/packages\?/, (route) => route.fulfill({ json: { packages: all, more: false } }))
  await page.route(/\/studio\/packages\/[^/?]+\?/, (route) => {
    const found = all.find(({ name }) => new URL(route.request().url()).pathname.endsWith(`/${name}`))
    return found
      ? route.fulfill({ json: { name: found.name, title: found.title, projectId: found.projectId, releases: [{ version: found.version, publishedAt: '2026-12-28T09:00:00.000Z', offers: found.offers }] } })
      : route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'No release of this package is here.', requestId: 'made-up' } } })
  })
}
async function newStep(page: Page, title: string): Promise<void> {
  await page.locator('[data-insert="after:invoice"]').click()
  const fresh = page.locator('[data-new-step]')
  await expect(fresh).toContainText(en('studio.canvas.about.anyWorkflow'))
  await fresh.getByText(en('studio.canvas.kind.workflow'), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill(title)
  await fresh.locator('[data-add-step]').click()
  await expect(other(page)).toHaveAttribute('data-other-flow', 'own')
}
const chooser = (page: Page) => other(page).locator('[data-other-project]')

test('a person chooses the project, the release and what it gets, and opens the other flow', async ({ page, org, addMember }) => {
  test.slow()
  const finance = await credit(page, org, addMember, ['3.1.0', '3.2.0'])
  const project = await makeProject(page.request, org, 'Offer for a large order', OFFER)
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await newStep(page, 'Check the customer')

  await chooser(page).selectOption({ label: 'Credit check' })
  await expect(other(page)).toHaveAttribute('data-other-flow', 'credit-check')
  await expect(form(page)).toContainText(en('studio.canvas.kind.otherWorkflow'))
  await expect(form(page)).toContainText(en('studio.canvas.about.otherWorkflow'))
  const release = other(page).locator('[data-other-release]')
  await expect(release.locator('option:checked')).toHaveText('3.2.0, newest of 2')
  await expect(release).toHaveValue('^3.2.0')
  await expect(other(page).locator('[data-fit]')).toHaveAttribute('data-fit', 'fits')
  await expect(other(page)).toContainText(en('studio.others.allowed'))
  await expect(other(page).locator('[data-other-changes]')).toBeVisible()
  await expect(other(page).locator('[data-wants]')).toHaveCount(2)
  await expect(other(page).locator('[data-wants="customerId"]')).toContainText(en('studio.others.gets.missing'))

  // what it gets is filled in below, and stands in the table in words
  await field(form(page), 'with.customerId').getByRole('textbox').fill('${input.invoiceId}')
  await field(form(page), 'with.amount').getByRole('textbox').fill('1200.00')
  await page.keyboard.press('Tab')
  await expect(other(page).locator('[data-wants="customerId"]')).not.toContainText(en('studio.others.gets.missing'))
  await expect(step(page, 'check-the-customer')).toContainText(en('studio.canvas.kind.otherWorkflow'))
  await expect(step(page, 'check-the-customer')).toContainText('Credit check 3.2.0')
  await expectAccessible(page)
  await isSaved(page)
  const flow = await flowOf(page, org, project)
  for (const part of [/package: credit-check/, /release: ["']?\^3\.2\.0/, /workflow: check-customer/, /changes: true/, /required:/, /onAccount/]) expect(flow).toMatch(part)
  await page.screenshot({ path: test.info().outputPath('other-flow.png') })

  // one release alone, and back to the newest
  await release.selectOption('3.1.0')
  await expect(step(page, 'check-the-customer')).toContainText('Credit check 3.1.0')
  await expect(other(page)).toContainText(en('studio.others.release.only', { version: '3.1.0' }))
  await isSaved(page)
  await page.reload()
  await expect(other(page).locator('[data-other-release]')).toHaveValue('3.1.0', { timeout: 30_000 })
  await expect(other(page).locator('[data-wants="amount"]')).toContainText('1,200.00')

  await other(page).locator('[data-open-other]').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${finance.id}\\?workflow=check-customer`))
  await expect(step(page, 'assess')).toBeVisible()
  await page.goBack()
  await expect(other(page)).toHaveAttribute('data-other-flow', 'credit-check')

  // this project again: nothing of the other one is left. Whoever chooses is in the field, which `selectOption` alone is not
  await chooser(page).focus()
  await chooser(page).selectOption({ label: en('studio.others.own') })
  await expect(other(page)).toHaveAttribute('data-other-flow', 'own')
  await isSaved(page)
  const back = await flowOf(page, org, project)
  for (const part of ['package:', 'release:', 'expects:']) expect(back).not.toContain(part)
  await page.keyboard.press('Control+z')
  await expect(other(page)).toHaveAttribute('data-other-flow', 'credit-check')
})

test('a viewer sees which release is called and changes nothing, and a project that is shut to them is not named', async ({ page, org, addMember, browser }) => {
  test.slow()
  await setGaps(page.request, org, 'org', true)
  const finance = await credit(page, org, addMember, ['3.2.0'])
  await addMember(org, VIEWER, 'viewer')
  const project = await makeProject(page.request, org, 'Offer for a large order', calling())
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, VIEWER, projectPath(org, project, { workflow: 'refund', step: 'check-customer' }))
    await expect(step(theirs, 'check-customer')).toContainText('Credit check 3.2.0', { timeout: 30_000 })
    await expect(theirs.locator('[data-other-project]')).toHaveCount(0)
    await expect(theirs.locator('[data-step-details="check-customer"]')).toContainText(en('studio.canvas.about.otherWorkflow'))
    await expectAccessible(theirs)

    // the owner of the credit check shuts it
    const params = { orgId: org.id, projectId: finance.id }
    await as(EDITOR, async (editor: APIRequestContext) => platformClient(editor).call('studio.access.open', { params, body: { access: 'people', was: 'everyone' } }))
    await theirs.reload()
    await expect(step(theirs, 'check-customer')).toContainText('credit-check/check-customer', { timeout: 30_000 })
    await expect(theirs.getByText('Credit check 3.2.0')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('what is wrong is said, and what the other project says now can be taken over', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  const project = await makeProject(page.request, org, 'Offer', calling())
  await madeUp(page, [])
  const fit = other(page).locator('[data-fit]')
  const open = () => page.goto(projectPath(org, project, { workflow: 'refund', step: 'check-customer' }))
  await open()
  await expect(fit).toHaveAttribute('data-fit', 'no_project', { timeout: 30_000 })
  await expect(other(page)).toContainText(en('studio.others.noProject', { name: 'credit-check' }))

  await madeUp(page, [{ name: 'credit-check', title: 'Credit check', version: '3.2.0', offers: [] }])
  await open()
  await expect(fit).toHaveAttribute('data-fit', 'not_open')
  await expect(other(page)).toContainText(en('studio.others.notOpen', { name: 'new-offer' }))
  await expectAccessible(page)

  await madeUp(page, [{ name: 'credit-check', title: 'Credit check', version: '4.0.0' }])
  await open()
  await expect(fit).toHaveAttribute('data-fit', 'no_release')

  // this one wants no amount, so the step would be refused with it
  await madeUp(page, [{ name: 'credit-check', title: 'Credit check', version: '3.4.0', unit: 'Finance' }])
  await open()
  await expect(fit).toHaveAttribute('data-fit', 'misfit')
  await expect(step(page, 'check-customer')).toContainText('Credit check 3.4.0 · Finance')
  await other(page).locator('[data-take-over]').click()
  await expect(fit).toHaveAttribute('data-fit', 'fits')
  await expect(other(page).locator('[data-wants]')).toHaveCount(1)
  await isSaved(page)
  expect(await flowOf(page, org, project)).toMatch(/release: \^3\.2\n/)
})

test('nobody offers anything yet: the page says who can do what', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Offer', OFFER)
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await newStep(page, 'Check the customer')
  await expect(other(page).locator('[data-no-others]')).toHaveText(en('studio.others.none', { name: 'new-offer' }))
  await expect(chooser(page).locator('option')).toHaveCount(1)
  await expectAccessible(page)
})

test('1,000 projects are there within a second, can be searched, and any name is shown as it was typed', async ({ page, org }) => {
  const LONG = `<b>x</b> 🧾 ${'Bonitätsprüfung '.repeat(12)}`.slice(0, 200)
  const packages = Array.from({ length: 1_000 }, (_, at) => ({ name: `credit-${at}`, title: at === 700 ? LONG : at === 701 ? 'فحص الائتمان' : at % 2 === 0 ? `Credit ${at}` : 'Twice the same', unit: at === 700 ? 'Finance' : null }))
  await madeUp(page, packages)
  const project = await makeProject(page.request, org, 'Offer', OFFER)
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await newStep(page, 'Check the customer')
  const options = chooser(page).locator('option')
  await expect(options).toHaveCount(1_001)
  // two of the same title are told apart by their names
  await expect(options.filter({ hasText: /^Twice the same \(credit-3\)$/ })).toHaveCount(1)
  await isSaved(page)
  // a page that is left before this has the step as a change that was not saved, and asks
  await isSaved(page)

  // from the press on the step to the whole list. The start of the application before it is the same for every page
  const times: number[] = []
  for (let round = 0; round < 10; round += 1) {
    await page.goto(projectPath(org, project, { workflow: 'refund' }))
    await expect(step(page, 'check-the-customer')).toBeVisible()
    times.push(await page.evaluate(async () => {
      const from = performance.now()
      ;(document.querySelector('[data-step="check-the-customer"]') as HTMLElement).click()
      while (document.querySelectorAll('[data-other-project] option').length < 1_001) await new Promise((resolve) => setTimeout(resolve, 5))
      return performance.now() - from
    }))
  }
  test.info().annotations.push({ type: 'from the press on the step to 1,000 projects, in ms', description: times.map(Math.round).join(' ') })
  expect(Math.max(...times)).toBeLessThan(1_000)

  await other(page).locator('[data-other-search]').fill('bonität')
  await expect(options).toHaveCount(2)
  await expect(other(page).locator('[data-other-found]')).toHaveText('1 project found')
  await chooser(page).selectOption({ index: 1 })
  await expect(other(page)).toHaveAttribute('data-other-flow', 'credit-700')
  await expect(other(page)).toContainText('<b>x</b>')
  await isSaved(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(other(page)).toBeVisible()
    await expectNoSidewaysScroll(page, `the other flow at ${width} px`)
  }
  await expectAccessible(page)
  await page.screenshot({ path: test.info().outputPath('phone.png') })
})

test('the answer is slow or fails: the page says so, and what was chosen stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const project = await makeProject(page.request, org, 'Offer', calling())
  await madeUp(page, [{ name: 'credit-check', title: 'Credit check', version: '3.2.0' }])
  const list = /\/studio\/packages\?/
  await page.route(list, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'made up', requestId: 'made-up' } } }))
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'check-customer' }))
  const again = other(page).getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible({ timeout: 30_000 })
  await expect(chooser(page)).toHaveValue('credit-check')
  await expect(other(page).locator('[data-wants]')).toHaveCount(2)
  await page.unroute(list)
  await page.route(list, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.fulfill({ json: { packages: [], more: false } })
  })
  await again.click()
  await expect(other(page).getByText(en('studio.others.reading'))).toBeVisible()
  await expect(other(page).locator('[data-fit]')).toHaveAttribute('data-fit', 'misfit', { timeout: 15_000 })
})

test('with the keyboard alone, and an agent asks one of another project', async ({ page, org }) => {
  const clerk = { kind: 'agent', id: 'credit-expert', title: 'Credit expert', expects: { input: { type: 'object', properties: { question: { type: 'string', maxLength: 400 } }, required: ['question'] }, output: { type: 'object', properties: { why: { type: 'string', maxLength: 400 } }, required: ['why'] } } }
  await madeUp(page, [{ name: 'credit-check', title: 'Credit check', version: '3.2.0', offers: [OFFERED, clerk] }])
  const project = await makeProject(page.request, org, 'Offer', calling())
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'check-customer' }))
  await chooser(page).focus()
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key)
  }
  await press('Space', 'Home', 'Enter')
  await expect(other(page)).toHaveAttribute('data-other-flow', 'own')
  await expect(chooser(page)).toBeFocused()
  await press('Space', 'End', 'Enter')
  await expect(other(page)).toHaveAttribute('data-other-flow', 'credit-check')
  await expect(chooser(page)).toBeFocused()
  await isSaved(page)

  await page.goto(projectPath(org, project, { workflow: 'refund', thing: 'agents/letter-reader' }))
  const agent = page.locator('[data-thing="agents/letter-reader"]')
  await agent.locator('[data-more-field="team"]').click()
  await field(agent, 'team.helpers').locator('[data-add]').first().click()
  const helper = field(agent, 'team.helpers')
  await helper.locator('[data-more-field="package"]').click()
  await helper.locator('[data-field="team.helpers.0.package"]').getByRole('combobox').selectOption('credit-check')
  await expect(helper.locator('[data-field="team.helpers.0.agent"]').getByRole('combobox')).toHaveValue('credit-expert')
  await isSaved(page)
  const { files } = await filesOf(page.request, org, project)
  const text = files.find(({ path }) => path === 'agents/letter-reader.yaml')!.content
  for (const part of [/package: credit-check/, /agent: credit-expert/, /release: ["']?\^3\.2\.0/, /question/]) expect(text).toMatch(part)
})

test('with the switch off, a flow of before is as it was, nothing asks for other projects, and one that calls them stays whole', async ({ page, org }) => {
  await setGaps(page.request, org, 'flw', false)
  const asked: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/studio/packages')) asked.push(request.url())
  })
  const project = await makeProject(page.request, org, 'Offer', calling())
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await page.locator('[data-insert="after:invoice"]').click()
  const fresh = page.locator('[data-new-step]')
  await expect(fresh).toContainText(en('studio.canvas.about.workflow'))
  await expect(fresh).not.toContainText(en('studio.canvas.about.anyWorkflow'))

  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'check-customer' }))
  await expect(step(page, 'check-customer')).toContainText('credit-check/check-customer', { timeout: 30_000 })
  const before = await flowOf(page, org, project)
  await field(form(page), 'title').getByRole('textbox').fill('Ask Finance')
  await page.keyboard.press('Tab')
  await expect(step(page, 'check-customer')).toContainText('Ask Finance')
  await isSaved(page)
  await expect.poll(() => flowOf(page, org, project)).toBe(before.replace('title: Check the customer', 'title: Ask Finance'))
  expect(asked).toEqual([])
})

test('a second tab, a session that ends, twice the size and a small phone take nothing away', async ({ page: ofTheRun, org, browser }) => {
  test.slow()
  const project = await makeProject(ofTheRun.request, org, 'Offer', calling())
  const here = projectPath(org, project, { workflow: 'refund', step: 'check-customer' })
  const newest = [{ name: 'credit-check', title: 'Credit check', version: '3.2.0' }]
  // a browser of its own: this test ends a session, and other tests act as the same person with the one that is kept for all of them
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    const second = await context.newPage()
    for (const tab of [page, second]) await madeUp(tab, newest)
    await signInAs(page, org.owner.email, here, { fresh: true })
    await second.goto(here)
    await expect(other(second).locator('[data-wants="amount"]')).toContainText(en('studio.others.gets.missing'), { timeout: 30_000 })
    await field(form(page), 'with.amount').getByRole('textbox').fill('1200.00')
    await page.keyboard.press('Tab')
    await isSaved(page)
    await expect(other(second).locator('[data-wants="amount"]')).toContainText('1,200.00', { timeout: 30_000 })
    // Back and Forward: the same step, and nothing happens twice
    await page.goto(projectPath(org, project))
    await page.goBack()
    await expect(other(page)).toHaveAttribute('data-other-flow', 'credit-check', { timeout: 30_000 })

    await context.clearCookies()
    await page.reload()
    await page.waitForURL(/sign-in/)
    await signInAs(page, org.owner.email, here, { fresh: true })
    await expect(other(page).locator('[data-wants="amount"]')).toContainText('1,200.00', { timeout: 30_000 })
    expect((await flowOf(page, org, project)).match(/package: credit-check/g)).toHaveLength(1)

    for (const [width, height] of [[1280, 800], [640, 450], [390, 844], [320, 640]] as const) {
      await page.setViewportSize({ width, height })
      await chooser(page).scrollIntoViewIfNeeded()
      await expect(chooser(page)).toBeInViewport()
      await expectNoSidewaysScroll(page, `${width} px`)
      const [box, inside] = await Promise.all([chooser(page).boundingBox(), form(page).boundingBox()])
      expect(box!.x + box!.width).toBeLessThanOrEqual(inside!.x + inside!.width)
      expect(box!.height).toBeGreaterThanOrEqual(32)
      await expectAccessible(page)
    }
  } finally {
    await context.close()
  }
})
