/**
 * What the check finds in the code editor (STU-6) on the local stack, with the real worker and the real Cedar:
 *
 * - A mistake is marked at its line while it is typed, is said to a screen reader, stands in the list and at the file, and goes away when it
 *   is repaired. In a file of 5,000 lines too, and typing there does not wait for it.
 * - A key or a password asks before it is saved, on each way to save.
 * - From a step in the picture to its lines, and from a line to its step.
 * - Without the check, the page says so, and saving still works.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { keystrokeToPaintP95, onDevelopmentServer, runtimeBudgets } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { bar, codePath, cursorBehind, filesOf, REFUND, saved, text } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email)
  await closeStudio(page.request, org)
})

const panel = (page: Page) => page.locator('[data-code-findings]')
/** "2 1": two things to repair and one to look at, in the files as they stand in the editor now. */
const found = async (page: Page, counts: string) => {
  await expect(panel(page)).toHaveAttribute('data-code-findings', counts)
  await expect(panel(page)).toHaveAttribute('data-check-state', 'ready')
}
/** The numbers of the lines that have a mark beside them. */
const marked = (page: Page) => page.evaluate(() => {
  const numbers = [...document.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')].map((element) => ({ top: element.getBoundingClientRect().top, line: Number(element.textContent) }))
  return [...document.querySelectorAll<HTMLElement>('.cm-gutter-lint .cm-lint-marker')].map((mark) => {
    const { top } = mark.closest('.cm-gutterElement')!.getBoundingClientRect()
    return numbers.find((number) => Math.abs(number.top - top) < 2 && number.line > 0)?.line
  })
})
const secrets = (page: Page) => page.locator('[data-settings-dialog="save-secrets"]')

test('a mistake is marked at its line while it is typed, and is gone when it is repaired', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND, 39))
  await found(page, '0 0')
  await expect(panel(page)).toContainText(en('studio.code.findings.none'))
  await cursorBehind(page, REFUND, 'kind: rule')
  await page.keyboard.press('Backspace')
  await found(page, '1 0')
  expect(await marked(page)).toEqual([39])
  await expect(page.locator('.cm-lintRange-error')).toHaveText('rul')
  await expect(page.locator(`[data-code-file="${REFUND}"]`)).toContainText('1')
  // What a screen reader hears, once it stays the same
  await expect(page.locator('[data-said-of-all]')).toHaveText(en('studio.code.findings.errors_one', { count: 1 }))
  await expect(page.locator('[data-said-of-line]')).toContainText('Line 39: ')
  await expect(page.locator('[data-line-finding]')).toBeVisible()

  // A mistake in another file: the list leads there, and F8 goes from one to the next
  await page.locator('[data-code-file="policies/refund.cedar"]').click()
  await cursorBehind(page, 'policies/refund.cedar', 'principal == Agent::"letter-reader"')
  for (let press = 0; press < 3; press++) await page.keyboard.press('Backspace')
  await page.keyboard.type('x",')
  // Only Cedar knows that this agent does not exist
  await expect(panel(page)).not.toHaveAttribute('data-code-findings', '1 0')
  await page.locator('[data-toggle-findings]').click()
  const list = page.locator('[data-findings-list] [data-finding]')
  await expect(list.first()).toContainText('policies/refund.cedar')
  await list.filter({ hasText: `${REFUND}, line 39` }).click()
  await expect(text(page, REFUND)).toBeFocused()
  await expect(page.locator('[data-code-place]')).toHaveText(en('studio.code.place', { line: 39, column: 1 }))
  await expect(list.filter({ hasText: `${REFUND}, line 39` })).toHaveAttribute('aria-current', 'true')
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('F8')
  await expect(page.locator('[data-code-place]')).toHaveText(en('studio.code.place', { line: 39, column: 11 }))
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.evaluate((isDark) => document.documentElement.classList.toggle('dark', isDark), colorScheme === 'dark')
    await expectNoSeriousViolations(page)
  }

  await page.keyboard.press('End')
  await page.keyboard.type('e')
  await page.locator('[data-code-file="policies/refund.cedar"]').click()
  await page.locator('[data-take-back]').click()
  await found(page, '0 0')
  await expect(page.locator('.cm-lintRange')).toHaveCount(0)
  await expect(page.locator('[data-to-repair]')).toHaveCount(0)
  await expect(page.locator('[data-said-of-all]')).toHaveText(en('studio.code.findings.none'))
})

test('a key or a password asks before it is saved, on each way to save, and only once', async ({ page, org }) => {
  // Made here, so that no scanner takes this file for a leak
  const key = `sk-ant-api03-${'aB3dE5gH7jK9'.repeat(8)}-aB3dE5AA`
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, 'models.yaml'))
  await text(page, 'models.yaml').click()
  await page.keyboard.press('Control+End')
  // Saved in the same moment, before the check can have seen it
  await page.keyboard.insertText(`# ${key}`)
  await page.keyboard.press('Control+s')
  await expect(secrets(page)).toBeVisible()
  await expect(secrets(page)).toContainText('models.yaml, line ')
  await expect(secrets(page)).not.toContainText(key)
  await expectNoSeriousViolations(page)
  await secrets(page).getByRole('button', { name: en('studio.code.secrets.show') }).click()
  await expect(text(page, 'models.yaml')).toBeFocused()
  await expect(page.locator('.cm-activeLine')).toContainText(key)
  await expect(page.locator('[data-said-of-line]')).toContainText(en('studio.code.findings.inLine', { line: '', words: '' }).split(' ')[0]!)
  // Leaving asks too: the first question gives way to the second
  await page.locator('[data-project-view="map"]').click()
  const leave = page.locator('[data-settings-dialog="leave-code"]')
  await leave.getByRole('button', { name: en('studio.code.leave.save') }).click()
  await expect(secrets(page)).toBeVisible()
  await expect(leave).toHaveCount(0)
  await secrets(page).getByRole('button', { name: en('studio.code.secrets.notNow') }).click()
  await expect(secrets(page)).toHaveCount(0)
  expect((await filesOf(page, org, project)).version).toBe(1)
  await expect(page).toHaveURL(/\/code\?/)
  await page.locator('[data-project-view="map"]').click()
  await leave.getByRole('button', { name: en('studio.code.leave.save') }).click()
  await secrets(page).locator('[data-save-secrets]').click()
  await expect(page).toHaveURL(/\/map$/)
  const now = await filesOf(page, org, project)
  expect([now.version, now.files.get('models.yaml')!.includes(key)]).toEqual([2, true])

  // The person knows of this one. Another change of the same file does not ask again, and a new one does.
  await page.goto(codePath(org, project, 'models.yaml'))
  await text(page, 'models.yaml').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.insertText('# first line\n')
  await page.keyboard.press('Control+s')
  await saved(page, 3)
  await page.keyboard.insertText(`# the password is Winter2027x\n`)
  await page.locator('[data-save-code]').click()
  await expect(secrets(page).locator('[data-secret-line]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-save-code]')).toBeFocused()
})

test('from a step in the picture to its lines, and from a line to its step', async ({ page, org }) => {
  const files = example('refund').map((file) => (file.path === 'agents/letter-reader.yaml' ? { ...file, content: `${file.content}wrong_field: 1\n` } : file))
  const project = await makeProject(page.request, org, 'Refunds', files)
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'ask-finance' }))
  await page.locator(`[data-show-in-code="${REFUND}"]`).click()
  await expect(page).toHaveURL(/\/code\?file=workflows%2Frefund\.yaml&line=62$/)
  await expect(page.locator('[data-code-place]')).toHaveText(en('studio.code.place', { line: 62, column: 1 }))
  await expect(page.locator('.cm-activeLine')).toContainText('id: ask-finance')
  // Another line, another step
  await cursorBehind(page, REFUND, 'result: booked')
  await page.locator('[data-show-in-picture]').click()
  await expect(page).toHaveURL(/workflow=refund&step=booked$/)
  await expect(page.locator('[data-step-details="booked"]')).toBeVisible()
  // The file that a step uses, and the place of a finding in it
  await page.goto(projectPath(org, project, { workflow: 'refund', step: 'read-letter' }))
  await page.locator('[data-step-findings] [data-in-code="agents/letter-reader.yaml"]').click()
  await expect(page.locator('.cm-activeLine')).toContainText('wrong_field')
  await expect(page.locator('[data-show-in-picture]')).toHaveCount(0)
  // With a change that is not saved, the way to the picture asks first
  await page.locator(`[data-code-file="${REFUND}"]`).click()
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # x')
  await page.locator('[data-show-in-picture]').click()
  await expect(page.locator('[data-settings-dialog="leave-code"]')).toBeVisible()
})

test('5,000 lines: each finding at its line, and typing does not wait for the check', async ({ page, org }, testInfo) => {
  const field = (name: string) => ['id: ', 'label: What about ', 'kind: text\n', 'required: true\n', 'max_length: 100\n'].map((line) => (line.endsWith('\n') ? line : `${line}${name}\n`)).map((line, index) => `${index === 0 ? '      - ' : '        '}${line}`).join('')
  const step = (n: number) => `  - id: ask-${n}\n    title: Question ${n}\n    kind: ask\n    to: role:finance-lead\n    question: What about number ${n}?\n    form:\n${['a', 'b', 'c', 'd'].map(field).join('')}    deadline: 48h\n    stand_in: role:finance-head\n`
  const content = `id: long\ntitle: Long\ntime_zone: Europe/Berlin\ncase: { key: "\${input.a}" }\ntriggers: []\ninput: { type: object, properties: { a: { type: string } }, required: [a] }\nsteps:\n${Array.from({ length: 180 }, (_, n) => step(n)).join('')}deadline: 10d\n`
  const lines = content.split('\n')
  expect(lines.length).toBeGreaterThan(5_000)
  const project = await makeProject(page.request, org, 'Long', [...example('refund'), { path: 'workflows/long.yaml', content }])
  const place = lines.indexOf('    title: Question 178') + 1
  await page.goto(codePath(org, project, 'workflows/long.yaml', place))
  await found(page, '0 0')
  const box = text(page, 'workflows/long.yaml')
  const title = box.locator('.cm-line', { hasText: 'title: Question 178' })
  const p95 = await keystrokeToPaintP95(box, 'typing here waits for nobody at all', title)
  await expect(title).toContainText('typing here waits for nobody at all')
  await found(page, '0 0')

  // From the last key to the mark
  await cursorBehind(page, 'workflows/long.yaml', 'kind: ask')
  const [at] = /\d+/.exec((await page.locator('[data-code-place]').textContent())!)!
  await page.evaluate(() => {
    const times = window as unknown as { pressed: number; answered: number }
    document.addEventListener('keydown', () => { times.pressed = performance.now() }, true)
    new MutationObserver(() => { times.answered ||= performance.now() }).observe(document.querySelector('[data-code-findings]')!, { attributeFilter: ['data-code-findings'] })
  })
  await page.keyboard.type('x')
  await found(page, '1 0')
  expect(await marked(page)).toEqual([Number(at)])
  const answered = await page.evaluate(() => {
    const { pressed, answered } = window as unknown as { pressed: number; answered: number }
    return Math.round(answered - pressed)
  })
  console.log(`5,000 lines: keystroke to paint p95 ${p95} ms, from the last key to the finding ${answered} ms`)
  testInfo.annotations.push({ type: 'measured', description: `keystroke to paint p95 ${p95} ms, last key to finding ${answered} ms` })
  if (await onDevelopmentServer(page)) return
  expect(p95).toBeLessThanOrEqual(runtimeBudgets().keystrokeToPaintMs)
  expect(answered).toBeLessThanOrEqual(300)
})

test('without the check the page says so, and saving still works', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load|check-worker|net::ERR/)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  let isDown = true
  await page.route(/check-worker/, (route) => (isDown ? route.abort() : route.continue()))
  await page.goto(codePath(org, project, REFUND))
  await expect(page.locator('[data-check-stopped]')).toBeVisible()
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.type(' # ok')
  await page.keyboard.press('Control+s')
  await saved(page, 2)
  isDown = false
  await page.locator('[data-check-stopped] button').click()
  await expect(page.locator('[data-check-stopped]')).toHaveCount(0)
  await found(page, '0 0')
})

test('a viewer sees the findings, and on a phone they are below the text', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const files = example('refund').map((file) => (file.path === REFUND ? { ...file, content: file.content.replace('kind: rule', 'kind: ruel') } : file))
  const project = await makeProject(page.request, org, 'Refunds', files)
  await signInAs(page, 'viewer@acme.test')
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(codePath(org, project))
  await expect(panel(page)).toHaveAttribute('data-check-state', 'ready')
  await expect(page.locator('[data-choose-file] option', { hasText: en('studio.code.findings.errors_one', { count: 1 }) })).toHaveCount(1)
  await page.locator('[data-toggle-findings]').click()
  await expectNoSidewaysScroll(page, 'the findings at 320 px')
  await expectNoSeriousViolations(page)
  await page.locator('[data-finding]').first().click()
  await expect(text(page, REFUND)).toBeFocused()
  await expect(page.locator('.cm-activeLine')).toContainText('kind: ruel')
  await page.screenshot({ path: test.info().outputPath('phone.png') })
  await expect(bar(page)).toHaveCount(0)
})
