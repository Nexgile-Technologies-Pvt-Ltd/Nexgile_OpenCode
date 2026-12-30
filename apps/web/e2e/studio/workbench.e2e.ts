/**
 * A step whose agent works on a workbench with a shell (TOL-4, docs/agents/workbench.md) in Studio, on the local stack, with a made-up Runtime. The real
 * one, with commands that run, is in apps/agent-console/e2e/workbenches.e2e.ts and apps/agent-runtime/src/__tests__/workbench.integration.ts.
 *
 * - Its card has the image, what it reaches, how long and how much. The side page has the shell of the running try, with "Watch" and "Stop", and moves with it.
 * - The view of the try has the same, one line about it in the closed card, and the question about a package. What a command prints is text and never markup.
 * - A new one from the "+", and the switch of an agent, all in the file. Without the switch of Studio none is offered, and what the package has stays.
 */
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { TryWorkbench } from '@nexgile/agent-spec/studio-link'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { triesPath, TryRuntime, value, type ToldStep } from './support/tries.ts'

const FLOW = 'workflows/check-delivery.yaml'
const FILES = example('data-delivery')
const RUN = { does: 'run', on: 'python3 repair.py delivery table.csv', end: 'done', code: 0, lines: ['3 of 300 files repaired'] }

const agoMs = (ms: number): string => new Date(Date.now() - ms).toISOString()
const at = (more: Partial<TryWorkbench> = {}, step: Partial<ToldStep> = {}): ToldStep => ({
  key: 'repair', kind: 'workbench', state: 'running', startedAt: agoMs(134_000), input: value({ archive: null }),
  workbench: { state: 'works', workedMs: 134_000, since: null, commands: 38, most: 200, acts: [{ does: 'write', on: 'repair.py', end: 'done', code: null, lines: [] }, RUN], files: [{ name: 'table.csv' }], ...more }, ...step,
})

async function startTry(request: APIRequestContext, org: StudioOrg, project: { id: string }, runtime: TryRuntime): Promise<{ order: string; tryId: string }> {
  const { tries: [started] } = await platformClient(request).call('studio.tries.start', {
    params: { orgId: org.id, projectId: project.id },
    body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'check-delivery' }, models: [null], input: { number: 'A-1', archive: null } },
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

const card = (page: Page, id = 'repair') => page.locator(`[data-step="${id}"]`)
const box = (at: Page | Locator) => at.locator('[data-workbench]')
const pill = (at: Page | Locator) => at.locator('[data-computer-state]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('the card says what is on it and what it reaches; beside the picture stands its shell, with the ways to watch it and to stop it', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Deliveries', FILES)
  const path = projectPath(org, project, { workflow: 'check-delivery' })
  await page.goto(path)
  await expect(card(page)).toContainText(en('studio.canvas.kind.workbench'))
  await expect(card(page)).toContainText(/Sealed · Python · packages only · 30 minutes · (USD|\$)\s?2\.00/)
  await shot(page, 'canvas')

  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { link: 11 })
  const { order, tryId } = await startTry(page.request, org, project, runtime)
  await runtime.tell(order, { steps: [at({ acts: [], commands: 0, files: [], workedMs: 0 })] })
  await page.goto(path)

  await test.step('it moves with the try, and the picture stays where it is', async () => {
    await card(page).focus()
    await page.keyboard.press('Enter')
    await expect(box(page)).toContainText(en('studio.workbench.nothing'))
    await expect(pill(page)).toHaveText('Works, 0:00')
    const before = await card(page).boundingBox()
    await runtime.tell(order, { steps: [at()] })
    await expect(pill(page)).toHaveText('Works, 2:14')
    await expect(box(page).locator('[data-shell]')).toContainText('/work $ python3 repair.py delivery table.csv')
    await expect(box(page).locator('[data-workbench-line]')).toHaveText(RUN.lines)
    await expect(box(page).locator('[data-workbench-facts]')).toHaveText('38 of 200 commands · Files: table.csv')
    expect(await card(page).boundingBox()).toEqual(before)
    await expect(page.locator('[data-last-computer="running"]')).toContainText(/The try that runs since/)
    // what the step may, in words
    for (const words of ['Installs charset-normalizer from PyPI', 'Goes out through computers', 'At most 200 commands', 'One command at most 5 minutes', '14 days', 'data-team']) await expect(page.getByRole('complementary').or(page.locator('[data-step-details="repair"]')).first()).toContainText(words)
    await expectAccessible(page)
    await shot(page, 'side')
  })

  await test.step('what a command prints is never markup, in any script, and a long line stays in its box', async () => {
    await runtime.tell(order, { steps: [at({ state: 'taken', acts: [{ ...RUN, on: 'echo "<b>x</b>" مرحبا', end: 'stopped', code: null, lines: ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>', 'x'.repeat(300)] }] })] })
    await expect(pill(page)).toHaveText('A person works on it, 2:14')
    await expect(box(page).locator('[data-shell]')).toContainText('<script>alert(1)</script>')
    await expect(box(page).locator('b, script, img')).toHaveCount(0)
    await expect(box(page).locator('[data-workbench-end]')).toHaveText('It was stopped.')
    for (const width of [1280, 720, 390, 320]) {
      await page.setViewportSize({ width, height: width === 720 ? 450 : 800 })
      await expectNoSidewaysScroll(page, `the page of the step at ${width} pixels`)
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
  })

  await test.step('the view of the try says the same, and asks about a package', async () => {
    await page.goto(triesPath(org, project, { open: tryId }))
    await runtime.tell(order, { steps: [at({ state: 'asks', acts: [RUN, { does: 'ask_for_package', on: 'left-pad (npm)', end: 'asks', code: null, lines: [] }] }, {
      asks: [{
        id: 'a-1', role: 'data-team', title: 'Repair the files: allow the package "left-pad" from npm', until: agoMs(-4 * 3_600_000), state: 'open',
        about: { kind: 'approval', action: 'workbench:repair', input: { value: { from: 'npm', name: 'left-pad', why: 'It fills up <b>numbers</b>.' } }, amount: null, effect: 'final', askedBy: 'workbench:repair', because: null, given: 0, needed: 1 },
      }],
    })] })
    const ask = page.locator('[data-try-ask="a-1"]')
    await expect(ask).toContainText('May it install “left-pad”?')
    await expect(ask.locator('blockquote')).toHaveText('It fills up <b>numbers</b>.')
    await expect(pill(page)).toHaveText('Asks a person, 2:14')
    await expect(box(page).locator('[data-shell]')).toContainText('# asks for the package left-pad (npm)')
    await expectAccessible(page)
    await shot(page, 'try')
    await ask.locator('[data-say-yes]').click()
    await expect(ask).toContainText(en('studio.try.ask.sent'))
  })

  await test.step('"Stop" ends the try, and afterwards there is nothing to watch', async () => {
    await page.goto(path)
    await card(page).click()
    await page.locator('[data-stop-computer]').dblclick()
    await expect(page.locator('[data-stop-computer]')).toHaveCount(0)
    await expect(page.locator('[data-last-computer="over"]')).toContainText('python3 repair.py')
  })
})

test('a new step on a workbench, and the workbench of an agent: what has to be there is asked for, and it stands in the file', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Deliveries', FILES)
  await page.goto(projectPath(org, project, { workflow: 'check-delivery' }))
  await page.locator('[data-insert="after:repair"]').click()
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en('studio.canvas.kind.workbench'), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Draw a chart')
  await fresh.locator('[data-add-step]').click()
  const form = page.locator('[data-step-form][data-step-details="draw-a-chart"]')
  const field = (path: string) => form.locator(`[data-field="${path}"]`)
  for (const name of ['agent', 'goal', 'workbench', 'budget', 'timeout']) await expect(field(name), name).toContainText(en('studio.form.isMissing'))
  const type = async (path: string, words: string) => {
    await field(path).getByRole('textbox').last().fill(words)
    await page.keyboard.press('Enter')
  }
  await field('agent').locator('select').first().selectOption('data-clerk')
  await field('goal').getByRole('textbox').fill('Draw how many files were wrong.')
  await field('workbench.image').locator('select').first().selectOption('python')
  await type('workbench.keep', '7d')
  await type('timeout', '20m')
  await type('budget.money.amount', '0.50')
  await type('budget.money.currency', 'USD')
  await expect(card(page, 'draw-a-chart')).toContainText(/Sealed · Python · no way out · 20 minutes · (USD|\$)\s?0\.50/)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(FLOW)).toMatch(/workbench: \{ image: python, keep: 7d \}/)
  await expectAccessible(page)
  await shot(page, 'form')
  // a site that is not in the connection is told where it is written
  await field('workbench').locator('[data-more-field="network"]').first().click()
  await field('workbench.network.connection').locator('select').first().selectOption('computers')
  await field('workbench.network').locator('[data-more-field="sites"]').first().click()
  await field('workbench.network.sites').locator('[data-add]').click()
  await type('workbench.network.sites', 'other.example.test')
  await expect(field('workbench.network.sites')).toContainText(/other\.example\.test/)
  await shot(page, 'form-network')
})

test('without the switch none is offered and no try is read, and the step of the package stays as it is', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Deliveries', FILES)
  await setGaps(page.request, org, 'sbx', false)
  const asked: string[] = []
  page.on('request', (request) => { if (/\/tries(\?|$)/.test(request.url())) asked.push(request.url()) })
  await page.goto(projectPath(org, project, { workflow: 'check-delivery' }))
  await expect(card(page)).toContainText(/Sealed · Python · packages only · 30 min/)
  await page.locator('[data-insert="after:repair"]').click()
  const fresh = page.locator('[data-new-step]')
  await expect(fresh.getByText(en('studio.canvas.kind.agent'), { exact: true })).toBeVisible()
  await expect(fresh.getByText(en('studio.canvas.kind.workbench'), { exact: true })).toHaveCount(0)
  expect(asked).toEqual([])
  expect((await filesOf(page, org, project)).files.get(FLOW)).toBe(FILES.find(({ path }) => path === FLOW)!.content)
})
