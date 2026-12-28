/**
 * "Calculate with code" in the page of an agent (SBX-3), on the local stack: switched on with nothing filled in, its limits, undo, a second person,
 * the viewer, the organisation without it; and the programs that an agent wrote in a try. What an agent does with it is tested in
 * packages/agent-runtime/src/calculations and apps/agent-runtime/src/__tests__/calculate.integration.ts.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { colleagueSaves, filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { INVOICE, LETTER, READ_LETTER, stepOf, triesPath, tryArea, TryRuntime } from './support/tries.ts'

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

const READER = 'agents/letter-reader.yaml'
const refund = example('refund')
const calculating = (limits: string): TextFile[] => refund.map((file) => (file.path === READER ? { ...file, content: file.content.replace(/^timeout: /m, `calculate: ${limits}\ntimeout: `) } : file))
const row = (page: Page) => page.locator('[data-calculate]')
const onOff = (page: Page) => row(page).getByRole('switch', { name: 'Calculate with code' })
const seconds = (page: Page) => row(page).getByRole('textbox', { name: 'Longest time, in seconds' })
const memory = (page: Page) => row(page).getByRole('textbox', { name: 'Most memory, in MB' })
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
async function open(page: Page, org: StudioOrg, files: TextFile[] = refund) {
  const project = await makeProject(page.request, org, 'Refunds', files)
  await page.goto(projectPath(org, project, { workflow: 'refund', thing: 'agents/letter-reader' }))
  await expect(page.locator('[data-thing="agents/letter-reader"]')).toBeVisible()
  return project
}
async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await row(page).scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('somebody lets an agent calculate: the time is missing until they say it, each change is one step back, and the file has what they chose', async ({ page, org }) => {
  const project = await open(page, org)
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await expect(row(page)).toContainText('Python in a sealed box, may draw charts')
  await expect(seconds(page)).toHaveCount(0)
  await onOff(page).focus()
  await page.keyboard.press('Space')
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(onOff(page)).toBeFocused()
  await expect(row(page)).toContainText('Missing')
  await expect(seconds(page)).toHaveValue('')
  await looksRight(page)

  await page.keyboard.press('Tab')
  for (let n = 0; n < 3 && !(await seconds(page).evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
  await page.keyboard.type('601')
  await page.keyboard.press('Tab')
  await expect(row(page)).toContainText(/600/)
  await seconds(page).fill('60')
  await page.keyboard.press('Tab')
  await expect(row(page)).not.toContainText('Missing')
  // the next field is still there for whoever goes on with the keyboard
  await expect.poll(() => row(page).evaluate((one) => one.contains(document.activeElement))).toBe(true)
  const limits = row(page).getByRole('button', { name: '60 s: what a program may take' })
  await expect(limits).toHaveText('60 s')
  await looksRight(page)
  await memory(page).fill('256')
  await memory(page).blur()
  await isSaved(page)
  await expect.poll(async () => (await filesOf(page, org, project)).files.get(READER)).toMatch(/^calculate: \{ seconds: 60, memory_mb: 256 \}$/m)

  // off takes the limits along, and one step back brings all of it
  await onOff(page).click()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await page.locator('[data-undo]').click()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(limits).toHaveText('60 s')
})

test('what a colleague has changed is there after a reload, two presses at once are one, and a viewer reads how long a program may take', async ({ page, org, addMember, browser, signInAs }) => {
  const project = await open(page, org, calculating('{ seconds: 60 }'))
  await expect(row(page).getByRole('button', { name: '60 s: what a program may take' })).toHaveAttribute('aria-expanded', 'false')
  await row(page).getByRole('button').click()
  await expect(seconds(page)).toHaveValue('60')
  await colleagueSaves(page, org, project, 1, calculating('{ seconds: 120 }').filter(({ path }) => path === READER))
  await page.reload()
  await expect(row(page).getByRole('button')).toHaveText('120 s')
  await onOff(page).dblclick()
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'false')
  await page.locator('[data-undo]').click()
  await expect(row(page).getByRole('button')).toHaveText('120 s')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'refund', step: 'read-letter' }))
    await expect(theirs.locator('[data-step-details="read-letter"]')).toContainText('Calculates with code')
    await expect(theirs.locator('[data-step-details="read-letter"]')).toContainText('at most 120 seconds for each program')
    await expect(row(theirs)).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('without the switch of the organisation nobody is offered it, and what the package has stays', async ({ page, org }) => {
  await setGaps(page.request, org, 'sbx', false)
  await open(page, org)
  await expect(page.locator('[data-field="tools"]')).toBeVisible()
  await expect(row(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Calculate with code' })).toHaveCount(0)
  await open(page, org, calculating('{ seconds: 45 }'))
  await expect(onOff(page)).toHaveAttribute('aria-checked', 'true')
  await expect(row(page).getByRole('button')).toHaveText('45 s')
})

test('a try shows each program that the agent wrote, what it printed, its errors and its files', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', calculating('{ seconds: 60 }'))
  const runtime = await TryRuntime.connect(page.request, org, 'Berlin', { areas: [tryArea({ code: 'on' })], link: 4 })
  const { tries: [started] } = await platformClient(page.request).call('studio.tries.start', { params: { orgId: org.id, projectId: project.id }, body: { runtimeId: runtime.id, area: 'try-out', version: 1, start: { kind: 'workflow', id: 'refund' }, input: { invoiceId: 'INV-7', letter: LETTER }, models: [null] } })
  await page.goto(triesPath(org, project, { open: started!.id }))
  const [order] = await runtime.take()
  const said = (text: string) => ({ text, bytes: new TextEncoder().encode(text).length })
  const ran = { language: 'python', limit: null, refusal: null, limits: { seconds: 60, memoryBytes: 512 * 1024 * 1024 }, times: { waitedMs: 0, startMs: 180, tookMs: 640 }, line: null }
  await runtime.tell(order!.id, {
    steps: [{
      ...READ_LETTER,
      code: [
        { ...ran, key: 'a', state: 'failed', program: said('print(rows[<b>0</b>])'), output: said(''), errors: said("NameError: name 'rows' is not defined"), line: 1, files: [] },
        { ...ran, key: 'b', state: 'done', program: said('import csv\nprint("8570.00")'), output: said('8570.00\n'), errors: said(''), files: [{ name: 'Ausgaben März.csv', bytes: 1_200 }, { name: 'chart.png', bytes: 20_480 }] },
      ],
    }, INVOICE],
  })
  const step = stepOf(page, READ_LETTER.key)
  await step.getByRole('button').first().click()
  await expect(step.locator('[data-code-run="failed"] [data-code-printed="program"]')).toContainText('print(rows[<b>0</b>])')
  await expect(step.locator('[data-code-run="failed"] [data-code-printed="errors"]')).toContainText("name 'rows' is not defined")
  const good = step.locator('[data-code-run="done"]')
  await expect(good.getByRole('group', { name: 'The program that the agent wrote' })).toContainText('import csv')
  await expect(good.locator('[data-code-printed="output"]')).toContainText('8570.00')
  await expect(good.getByRole('list', { name: 'It made these files' }).getByRole('listitem')).toHaveText([/Ausgaben März\.csv/, /chart\.png/])
  // no script of the package stands beside it, so nothing leads to a line
  await expect(step.locator('[data-to-line]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await expectNoSidewaysScroll(page, 'a try with programs')
})
