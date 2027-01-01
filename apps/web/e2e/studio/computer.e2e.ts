/**
 * A step whose agent works on a computer of its own (SBX-4, docs/agents/computer.md) in Studio, on the local stack, with a made-up Runtime. The real
 * one, with a browser in it, is in apps/agent-console/e2e/computers.e2e.ts and apps/agent-runtime/src/__tests__/computers.integration.ts.
 *
 * - Its card has how many sites, how long and how much. The side page has the page of the running try, with "Watch" and "Stop", and moves with it.
 * - The view of the try has the same, and one line about it in the closed card. What a site writes is text and never markup.
 * - A new one from the "+", with the sites, the time, the money and who says yes, all in the file. A site that is not in the connection is told.
 * - Without the switch none is offered, no try is read, and what the package has stays. Who may only look cannot stop it.
 */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { TryComputer } from '@nexgile/agent-spec/studio-link'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { triesPath, TryRuntime, value, type ToldStep } from './support/tries.ts'

const FLOW = 'workflows/prices.yaml'
const FILES = example('supplier-portal').map((file) => ({ ...file, content: file.content.replaceAll('portal.example.test', 'parts.example.test').replace('sites: [parts.example.test]\n      start', 'sites: [parts.example.test, "*.files.example.test"]\n      start').replace('sites: [parts.example.test]\n    title', 'sites: [parts.example.test, "*.files.example.test"]\n    title') }))
const PAGE = { site: 'parts.example.test', address: 'https://parts.example.test/prices?page=2', title: 'Prices, page 2 of 5', lines: ['P-19 · 12.40 EUR · 3 days', 'P-20 · 320.00 EUR · 14 days'] }
const NEXT = { does: 'press', on: 'Next page', why: 'There are more prices on the next page.', end: 'done' }

const agoMs = (ms: number): string => new Date(Date.now() - ms).toISOString()
const at = (more: Partial<TryComputer> = {}, step: Partial<ToldStep> = {}): ToldStep => ({
  key: 'fetch', kind: 'computer', state: 'running', startedAt: agoMs(134_000), input: value({ order: null }),
  computer: { state: 'works', workedMs: 134_000, since: null, acts: 4, page: PAGE, act: NEXT, files: [{ name: 'prices.csv' }], ...more }, ...step,
})
const over = (state: 'done' | 'failed') => ({ result: { state, output: value({}), problem: null, costUsd: '0.18', startedAt: agoMs(200_000), endedAt: agoMs(1_000) } })

async function startTry(request: APIRequestContext, org: StudioOrg, project: { id: string }, runtime: TryRuntime): Promise<{ order: string; tryId: string }> {
  const { tries: [started] } = await platformClient(request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id },
    body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'prices' }, models: [null], input: { number: 'A-1' } },
  })
  const [order] = await runtime.take()
  return { order: order!.id, tryId: started!.id }
}

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'sbx', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'sbx', false)
  await leaveStudio(page, org)
})

const card = (page: Page, id = 'fetch') => page.locator(`[data-step="${id}"]`)
const box = (at: Page | Locator) => at.locator('[data-computer]')
const pill = (at: Page | Locator) => at.locator('[data-computer-state]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('the card says how far it may go; beside the picture stands the page on which it works now, with the ways to watch it and to stop it', async ({ page, org, browser, addMember, signInAs }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Prices of a supplier', FILES)
  const path = projectPath(org, project, { workflow: 'prices' })
  await page.goto(path)
  await expect(card(page)).toContainText(en('studio.canvas.kind.computer'))
  await expect(card(page)).toContainText(/Sealed · 2 sites · 15 minutes · (USD|\$)\s?1\.00/)

  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { link: 11 })
  const { order, tryId } = await startTry(page.request, org, project, runtime)
  await runtime.tell(order, { steps: [at({ page: null, act: null, acts: 0, files: [], workedMs: 0 })] })
  await page.goto(path)

  await test.step('it moves with the try, and the picture stays where it is', async () => {
    await card(page).focus()
    await page.keyboard.press('Enter')
    await expect(box(page)).toContainText(en('studio.computer.noPage'))
    // the step beside it has the same title
    await expect(box(page)).toHaveAccessibleName(new RegExp(`.+: ${en('studio.computer.screen')}$`))
    await expect(pill(page)).toHaveText('Works, 0:00')
    const before = await card(page).boundingBox()
    await runtime.tell(order, { steps: [at()] })
    await expect(pill(page)).toHaveText('Works, 2:14')
    await expect(box(page)).toContainText('parts.example.test')
    await expect(box(page).locator('[data-computer-line]')).toHaveText(PAGE.lines)
    await expect(box(page).locator('[data-computer-control]')).toHaveText('Next page')
    await expect(box(page).locator('[data-computer-why]')).toHaveText(NEXT.why)
    await expect(box(page).locator('[data-computer-files]')).toHaveText('Files: prices.csv')
    expect(await card(page).boundingBox()).toEqual(before)
    await expect(page.locator('[data-last-computer="running"]')).toContainText(/The try that runs since/)
    await expectAccessible(page)
    await shot(page, 'side')
    // a clock that runs goes on without an answer of the Runtime
    await runtime.tell(order, { steps: [at({ since: new Date().toISOString() })] })
    await expect(pill(page)).toHaveText(/^Works, 2:1[7-9]$/, { timeout: 15_000 })
  })

  await test.step('a person is asked, works on it, and the words of a site are never markup', async () => {
    await runtime.tell(order, { steps: [at({ state: 'asks', act: { does: 'press', on: '<b>Order</b> مرحبا', why: '<img src=x onerror=alert(1)>', end: 'asks' }, page: { ...PAGE, title: '<script>alert(1)</script>' } })] })
    await expect(pill(page)).toHaveText('Asks a person, 2:14')
    await expect(box(page).locator('[data-computer-control]')).toHaveText('<b>Order</b> مرحبا')
    await expect(box(page).locator('b, script, img')).toHaveCount(0)
    await runtime.tell(order, { steps: [at({ state: 'taken' })] })
    await expect(pill(page)).toHaveText('A person works on it, 2:14')
  })

  await test.step('narrow, and twice the size', async () => {
    for (const width of [1280, 720, 390, 320]) {
      await page.setViewportSize({ width, height: width === 720 ? 450 : 800 })
      await expectNoSidewaysScroll(page, `the page of the step at ${width} pixels`)
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(path)
    await card(page).click()
  })

  await test.step('whoever may only look watches it, and stops nothing', async () => {
    await addMember(org, 'viewer@acme.test', 'viewer')
    const context = await browser.newContext()
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', path)
    await card(theirs).click()
    await expect(theirs.locator('[data-watch-computer]')).toBeVisible()
    await expect(theirs.locator('[data-stop-computer]')).toHaveCount(0)
    await context.close()
  })

  await test.step('"Watch" opens the try, which says the same', async () => {
    await page.locator('[data-watch-computer]').click()
    await expect(page).toHaveURL(new RegExp(`/try\\?open=${tryId}$`))
    await runtime.tell(order, { steps: [at({ acts: 9 })] })
    await expect(box(page)).toContainText('P-20 · 320.00 EUR · 14 days')
    await expectAccessible(page)
    await shot(page, 'try')
  })

  await test.step('"Stop" ends the try, and afterwards there is nothing to watch', async () => {
    await page.goto(path)
    await card(page).click()
    await page.locator('[data-stop-computer]').dblclick()
    await expect(page.locator('[data-stop-computer]')).toHaveCount(0)
    await expect(page.locator('[data-last-computer="over"]')).toContainText('P-20 · 320.00 EUR · 14 days')
    await page.goto(triesPath(org, project, { open: tryId }))
    await expect(page.locator('[data-try-state="stopped"]')).toBeVisible()
  })
})

test('a new step on a computer: what has to be there is asked for, and its limits stand in the file', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Prices', FILES)
  await page.goto(projectPath(org, project, { workflow: 'prices' }))
  await page.locator('[data-insert="after:fetch"]').click()
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en('studio.canvas.kind.computer'), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Look for the delivery days')
  await fresh.locator('[data-add-step]').click()
  const form = page.locator('[data-step-form][data-step-details="look-for-the-delivery-days"]')
  const field = (path: string) => form.locator(`[data-field="${path}"]`)
  for (const name of ['agent', 'goal', 'browser', 'budget', 'timeout']) await expect(field(name), name).toContainText(en('studio.form.isMissing'))
  await field('agent').locator('select').first().selectOption('buyer')
  await field('goal').getByRole('textbox').fill('Find the delivery day of each article.')
  const type = async (path: string, words: string) => {
    await field(path).getByRole('textbox').last().fill(words)
    await page.keyboard.press('Enter')
  }
  const more = (path: string, name: string) => (path === '' ? form : field(path)).locator(`[data-more-field="${name}"]`).first().click()
  await field('browser.connection').locator('select').first().selectOption('portal')
  await field('browser.sites').locator('[data-add]').click()
  await type('browser.sites', 'other.example.test')
  await type('timeout', '20m')
  await type('budget.money.amount', '0.50')
  await type('budget.money.currency', 'USD')
  await expect(card(page, 'look-for-the-delivery-days')).toContainText(/Sealed · 1 site · 20 minutes · (USD|\$)\s?0\.50/)
  // the connection does not lead there, and the step says so where it is written
  await expect(field('browser.sites')).toContainText(/other\.example\.test/)
  await expectAccessible(page)
  await shot(page, 'form')
  await type('browser.sites', 'parts.example.test')
  // a person says yes before anything is sent
  await more('', 'ask')
  for (const name of ['ask.to', 'ask.deadline']) await expect(field(name), name).toContainText(en('studio.form.isMissing'))
  await type('ask.to', 'role:purchasing')
  await type('ask.deadline', '4h')
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(FLOW)).toContain('ask: { to: role:purchasing, deadline: 4h }')
  const written = (await filesOf(page, org, project)).files.get(FLOW)!
  const step = written.slice(written.indexOf('  - id: look-for-the-delivery-days'), written.indexOf('id: ready'))
  for (const line of ['kind: computer', 'agent: buyer', 'goal: Find the delivery day of each article.', 'connection: portal', 'timeout: 20m']) expect(step).toContain(line)
  expect(step).toMatch(/sites:\s*(\[ ?|- )parts\.example\.test/)
  expect(step).toMatch(/money: \{ amount: "0\.50", currency: USD \}/)
  // nothing that the person did not say
  expect(step).not.toMatch(/sign_in|without_asking|commands|files|give_up|stand_in/)
  await expect(page.getByText(/to repair/)).toHaveCount(0)
  await shot(page, 'form-done')
})

test('without the switch none is offered and no try is read, and the step of the package stays as it is', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Prices', FILES)
  await setGaps(page.request, org, 'sbx', false)
  const asked: string[] = []
  page.on('request', (request) => { if (/\/tries(\?|$)/.test(request.url())) asked.push(request.url()) })
  await page.goto(projectPath(org, project, { workflow: 'prices' }))
  await expect(card(page)).toContainText(/Sealed · 2 sites · 15 min/)
  await page.locator('[data-insert="after:fetch"]').click()
  const fresh = page.locator('[data-new-step]')
  await expect(fresh.getByText(en('studio.canvas.kind.agent'), { exact: true })).toBeVisible()
  await expect(fresh.getByText(en('studio.canvas.kind.computer'), { exact: true })).toHaveCount(0)
  expect(asked).toEqual([])
  expect((await filesOf(page, org, project)).files.get(FLOW)).toBe(FILES.find(({ path }) => path === FLOW)!.content)
})
