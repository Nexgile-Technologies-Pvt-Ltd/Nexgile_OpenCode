/**
 * What fits here in the code editor (STU-6) on the local stack, with the real worker:
 *
 * - A step is written with the list alone, and the check has nothing to say about it.
 * - The list never keeps anybody from writing: Enter behind a whole word makes a new line, Escape closes the list before it leaves the text,
 *   and without the worker there is no list and no error.
 * - A word is explained to the pointer and to the keyboard, to a viewer too.
 * - axe with the open list in both themes, 320 px, and 5,000 lines.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, keystrokeToPaintP95, runtimeBudgets } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { codePath, cursorBehind, filesOf, longWorkflow, REFUND, saved, text } from './support/code.ts'
import { example, makeProject } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const list = (page: Page) => page.getByRole('listbox', { name: en('studio.code.hints.list') })
const about = (page: Page) => page.locator('.cm-tooltip:has(.cm-about-title)')
const chosen = (page: Page) => list(page).locator('[aria-selected=true] .cm-completionLabel')
const line = (page: Page) => page.locator('.cm-activeLine')
/** What the editor says to a screen reader from now on. CodeMirror takes each sentence away after a fifth of a second. */
async function hearing(page: Page): Promise<() => Promise<string[]>> {
  const heard = await page.locator('.cm-announced').evaluateHandle((place) => {
    const heard: string[] = []
    new MutationObserver(() => {
      const words = place.textContent!.trim()
      if (words) heard.push(words)
    }).observe(place, { childList: true, characterData: true, subtree: true })
    return heard
  })
  return () => heard.jsonValue()
}
const press = async (page: Page, ...keys: string[]) => {
  for (const key of keys) await page.keyboard.press(key)
}
/** Takes the hint that stands first. In the first 75 ms of a list Enter is still the one of the text, because nobody has seen the list yet. */
const take = async (page: Page, label: string) => {
  await expect(chosen(page)).toHaveText(label)
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)))
  await page.keyboard.press('Enter')
}

const STEP = `  - id: again
    title: Look again
    kind: rule
    rule: refund-allowed
    with:
      amount: \${steps.read-letter.output.amount}
      status: \${steps.invoice.output.status}`

test('a step is written with the list alone, and the check has nothing to say about it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND, 39))
  await cursorBehind(page, REFUND, 'status: ${steps.invoice')
  await press(page, 'Enter', 'Shift+Tab', 'Shift+Tab')
  await page.keyboard.type('- ')
  // What each step needs stands first, and says so
  await expect(list(page).getByRole('option').nth(2)).toHaveAccessibleName(/^kind ?needed · text$/)
  await take(page, 'id')
  await page.keyboard.type('again')
  await press(page, 'Enter')
  await page.keyboard.type('t')
  await take(page, 'title')
  await page.keyboard.type('Look again')
  await press(page, 'Enter')
  await page.keyboard.type('k')
  await take(page, 'kind')
  await page.keyboard.type('ru')
  await take(page, 'rule')
  await press(page, 'Enter')
  await page.keyboard.type('r')
  await take(page, 'rule')
  await take(page, 'refund-allowed')
  await press(page, 'Enter')
  await page.keyboard.type('w')
  await take(page, 'with')
  await take(page, 'amount')
  await take(page, 'steps.read-letter.output.amount')
  await press(page, 'Enter')
  await page.keyboard.type('s')
  await take(page, 'status')
  await take(page, 'steps.invoice.output.status')
  await expect(page.locator('[data-code-findings]')).toHaveAttribute('data-code-findings', '0 0')
  await press(page, 'Control+s')
  await saved(page, 2)
  expect((await filesOf(page, org, project)).files.get(REFUND)).toContain(`\n${STEP}\n`)
})

test('inside a text, a function, a policy and the head of a skill', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND, 52))
  await cursorBehind(page, REFUND, 'when: ${steps.decide')
  await page.keyboard.type(' and con')
  await take(page, 'contains')
  await expect(line(page)).toHaveText(/and contains\(\)$/)
  await page.keyboard.type('$')
  // The editor closes the bracket itself, and the cursor stands behind it afterwards
  await page.keyboard.type('{')
  await page.keyboard.type('input.l')
  await take(page, 'input.letter')
  await page.keyboard.type(', "money"')
  await expect(line(page)).toHaveText(/when: \$\{steps\.decide\.output\.allowed\} and contains\(\$\{input\.letter\}, "money"\)$/)

  await page.locator('[data-code-file="policies/refund.cedar"]').click()
  await cursorBehind(page, 'policies/refund.cedar', 'principal == Agent::"letter-reader"')
  await press(page, 'Enter')
  await page.keyboard.type('action == Action::"')
  await expect(list(page).getByRole('option')).toHaveText([/^get-invoice/, /^get-refund/, /^book-refund/])
  await page.keyboard.type('get-r')
  await take(page, 'get-refund')
  await expect(line(page)).toHaveText(/action == Action::"get-refund"$/)

  await page.locator('[data-code-file="skills/refund-letters/SKILL.md"]').click()
  await cursorBehind(page, 'skills/refund-letters/SKILL.md', 'description: How customers')
  await press(page, 'Shift+Home')
  await page.keyboard.type('d')
  await take(page, 'description')
  await expect(line(page)).toHaveText('description: ')
  await cursorBehind(page, 'skills/refund-letters/SKILL.md', '# Letters about refunds')
  const heard = await hearing(page)
  await press(page, 'Enter', 'Control+Space')
  await expect.poll(heard).toEqual([en('studio.code.hints.none')])
  await expect(list(page)).toHaveCount(0)
})

test('the list is in nobody\'s way, with the keyboard and for a screen reader', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND, 39))
  await cursorBehind(page, REFUND, 'kind: rule')
  await press(page, 'Backspace', 'Control+Space')
  await expect(chosen(page)).toHaveText('rule')
  // The text says which of them is chosen, because the focus stays in it
  const option = await text(page, REFUND).getAttribute('aria-activedescendant')
  await expect(page.locator(`[id="${option}"]`)).toHaveAccessibleName(/^rule/)
  for (const isDark of [false, true]) {
    await page.evaluate((isDark) => document.documentElement.classList.toggle('dark', isDark), isDark)
    await expect(list(page)).toBeVisible()
    await expectNoSeriousViolations(page)
  }
  // Escape closes the list, and only the next one leaves the text
  await press(page, 'Escape')
  await expect(list(page)).toHaveCount(0)
  await expect(text(page, REFUND)).toBeFocused()
  await press(page, 'Escape')
  await expect(page.locator('[data-tab-moves]')).toBeFocused()

  // The word is whole although the list shows it: Enter makes a new line
  await cursorBehind(page, REFUND, 'rule: refund-allowed')
  await press(page, 'Backspace')
  await page.keyboard.type('d')
  await take(page, 'refund-allowed')
  await expect(line(page)).toHaveText(/^ *$/)
  await expect(text(page, REFUND)).toContainText('rule: refund-allowed')

  // What a word means, for the keyboard and for the pointer
  await cursorBehind(page, REFUND, 'id: decide')
  const heard = await hearing(page)
  await press(page, 'Home', 'ArrowRight', 'ArrowRight', 'Control+Shift+Space')
  await expect(about(page)).toContainText('id · ' + en('studio.code.hints.type.text'))
  expect(await heard()).toEqual([expect.stringContaining('The name of this step')])
  await expectNoSeriousViolations(page)
  await press(page, 'Escape')
  await expect(about(page)).toHaveCount(0)
  await expect(text(page, REFUND)).toBeFocused()
  // The line is as wide as the text, and the word stands near its beginning
  await page.locator('.cm-line', { hasText: 'rule: refund-allowed' }).hover({ position: { x: 120, y: 10 } })
  await expect(about(page)).toContainText('When a refund is allowed')
})

test('a viewer is offered nothing to write, and a word is explained at 320 px', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(codePath(org, project, REFUND))
  await expect(page.getByText(en('studio.code.hints.keysToRead'))).toBeVisible()
  await cursorBehind(page, REFUND, 'time_zone: Europe/Berlin')
  await press(page, 'Home', 'Control+Space', 'Control+Shift+Space')
  await expect(about(page)).toContainText('time_zone')
  await expect(list(page)).toHaveCount(0)
  await expectNoSidewaysScroll(page, 'the meaning of a word at 320 px')

  await signInAs(page, org.owner.email, '/unsubscribe')
  await page.goto(codePath(org, project, REFUND))
  await cursorBehind(page, REFUND, 'time_zone: Europe/Berlin')
  await press(page, 'Enter', 'Control+Space')
  await expect(list(page)).toBeVisible()
  const box = (await list(page).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  await expectNoSidewaysScroll(page, 'the list at 320 px')
  // A finger takes a hint too
  await list(page).getByRole('option').first().click()
  await expect(line(page)).toHaveText(/^\w+:/)
})

test('5,000 lines: the list is there in a moment, and typing does not wait for it @speed', async ({ page, org }, testInfo) => {
  const content = longWorkflow()
  expect(content.split('\n').length).toBeGreaterThan(5_000)
  const project = await makeProject(page.request, org, 'Long', [...example('refund'), { path: 'workflows/long.yaml', content }])
  await page.goto(codePath(org, project, 'workflows/long.yaml', content.split('\n').indexOf('    title: Question 178') + 1))
  await cursorBehind(page, 'workflows/long.yaml', 'title: Question 178')
  await press(page, 'Enter')
  // The first question starts the worker, which reads the file
  await page.keyboard.type('when: ${')
  await expect(list(page)).toBeVisible()
  await press(page, 'Escape')
  await page.evaluate(() => {
    const times = window as unknown as { pressed: number; opened: number }
    document.addEventListener('keydown', () => { times.pressed = performance.now() }, true)
    new MutationObserver(() => { if (document.querySelector('.cm-tooltip-autocomplete li')) times.opened ||= performance.now() }).observe(document.body, { childList: true, subtree: true })
  })
  await page.keyboard.type('s')
  await expect(list(page)).toBeVisible()
  const opened = await page.evaluate(() => {
    const { pressed, opened } = window as unknown as { pressed: number; opened: number }
    return Math.round(opened - pressed)
  })
  const p95 = await keystrokeToPaintP95(text(page, 'workflows/long.yaml'), 'teps.ask-17.output.a', line(page))
  console.log(`5,000 lines: from the last key to the list ${opened} ms, keystroke to paint with the list p95 ${p95} ms`)
  testInfo.annotations.push({ type: 'measured', description: `last key to the list ${opened} ms, keystroke to paint with the list p95 ${p95} ms` })
  if (!(await budgetCounts(page))) return
  expect(opened).toBeLessThanOrEqual(300)
  expect(p95).toBeLessThanOrEqual(runtimeBudgets().keystrokeToPaintMs)
})

test('whoever presses for a word gets its meaning, although the pointer that rests on another asks again', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  let start!: () => void
  const mayStart = new Promise<void>((resolve) => { start = resolve })
  await page.route(/hints-worker/, async (route) => {
    await mayStart
    await route.continue()
  })
  await page.goto(codePath(org, project, REFUND, 39))
  await cursorBehind(page, REFUND, 'title: Is')
  await press(page, 'Home', 'ArrowRight', 'ArrowRight')
  // The pointer rests on another word, and that is the first question, which waits for the worker
  const asked = page.waitForRequest(/hints-worker/, { timeout: 15_000 })
  await text(page, REFUND).locator('.cm-line', { hasText: 'id: decide' }).first().hover({ position: { x: 60, y: 10 } })
  await asked
  await press(page, 'Control+Shift+Space')
  // The pointer asks again after each change in the editor, such as findings that come in, or here the focus that comes back
  await text(page, REFUND).evaluate(async (editor: HTMLElement) => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 100))
    editor.blur()
    await wait()
    editor.focus()
    await wait()
  })
  await expect(page.getByText(en('studio.code.hints.unknown'))).toHaveCount(0)
  start()
  await expect(about(page).filter({ hasText: 'title' })).toBeVisible()
})
test('without the worker nothing is offered, and writing goes on', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load|hints-worker|net::ERR/)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.route(/hints-worker/, (route) => route.abort())
  await page.goto(codePath(org, project, REFUND, 39))
  await cursorBehind(page, REFUND, 'kind: rule')
  await press(page, 'Backspace')
  const heard = await hearing(page)
  const asked = page.waitForRequest(/hints-worker/)
  await press(page, 'Control+Space')
  await asked
  await expect.poll(heard).toEqual([en('studio.code.hints.none')])
  await page.keyboard.type('e')
  await expect(line(page)).toHaveText('kind: rule')
  await expect(list(page)).toHaveCount(0)
})
