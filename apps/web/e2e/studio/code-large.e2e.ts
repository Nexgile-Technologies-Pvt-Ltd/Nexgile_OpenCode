/**
 * The largest things that the code editor of Studio takes (STU-6), and what comes out of other programs, on the local stack:
 *
 * - 1 MB pasted from Windows: it is there at once, writing goes on as fast as before, and it is saved. One byte more is not saved, with the
 *   reason, and stays.
 * - Tabs in YAML, which the format does not allow: said at their line, and gone when they are replaced.
 * - 2,000 files: the list, the search and writing.
 *
 * How long it takes is judged in CI's step of `@perf` and `@speed` only (`budgetCounts`).
 */
import type { Page } from '@playwright/test'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, keystrokeToPaintP95, runtimeBudgets } from '../support/perf.ts'
import { bar, codePath, cursorBehind, filesOf, saved, text } from './support/code.ts'
import { example, makeProject } from './support/projects.ts'
import { closeStudio, openStudio } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/unsubscribe')
  await closeStudio(page.request, org)
})

const NOTES = 'skills/notes/SKILL.md'
const MB = 1024 * 1024
/** As Ctrl+V does, without the clipboard of the machine. The answer is the time until the page is painted. */
const paste = (page: Page, file: string, pasted: string) => text(page, file).evaluate(async (editor, pasted) => {
  const data = new DataTransfer()
  data.setData('text/plain', pasted)
  const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
  // Firefox leaves out what a made-up event is given
  if (event.clipboardData !== data) Object.defineProperty(event, 'clipboardData', { value: data })
  const from = performance.now()
  editor.dispatchEvent(event)
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
  return Math.round(performance.now() - from)
}, pasted)

test('1 MB from Windows is pasted, written in and saved, and one byte more is refused with the reason @speed', async ({ page, org }) => {
  const head = '---\nname: notes\ndescription: Notes.\n---\n'
  const project = await makeProject(page.request, org, 'Large', [...example('refund'), { path: NOTES, content: `${head}x\n` }])
  await page.goto(codePath(org, project, NOTES, 5))
  await expect(text(page, NOTES)).toBeVisible()
  await cursorBehind(page, NOTES, 'x')
  // The words behind the letter fill the file up to the last byte, with one byte for each line end
  const part = `${'Letters of customers are read by nobody else, and are kept for ten years.\n'.repeat(9)}\n`
  const behind = 'and here somebody writes on by hand, letter by letter'
  const room = MB - head.length - 2 - behind.length
  const pasted = part.repeat(Math.ceil(room / part.length)).slice(0, room)
  const took = await paste(page, NOTES, pasted.replaceAll('\n', '\r\n'))
  await expect(bar(page)).toHaveAttribute('data-save-bar', '1')
  const p95 = await keystrokeToPaintP95(text(page, NOTES), behind, text(page, NOTES).locator('.cm-line').last())
  console.log(`1 MB: pasted in ${took} ms, then keystroke to paint p95 ${p95} ms`)
  await page.keyboard.press('ControlOrMeta+s')
  await saved(page, 2)
  const kept = (await filesOf(page, org, project)).files.get(NOTES)!
  expect(new TextEncoder().encode(kept).length).toBe(MB)
  expect(kept === `${head}x${pasted}\n${behind}`).toBe(true)

  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('y')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.locator('[data-unreadable="1"]')).toContainText(NOTES)
  await expect(bar(page)).toHaveAttribute('data-save-bar', '1')
  await expect(text(page, NOTES)).toBeFocused()
  await page.keyboard.press('Backspace')
  await expect(bar(page)).toHaveCount(0)
  if (await budgetCounts(page)) expect(p95).toBeLessThanOrEqual(runtimeBudgets().keystrokeToPaintMs)
})

test('tabs in YAML are said at their line, and are gone when they are replaced', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Tabs', example('refund'))
  const agent = 'agents/letter-reader.yaml'
  await page.goto(codePath(org, project, agent))
  await cursorBehind(page, agent, 'id: letter-reader')
  await page.keyboard.press('Enter')
  await paste(page, agent, 'knows:\r\n\t- object:invoice')
  const finding = page.locator('[data-code-findings]')
  await expect(finding).not.toHaveAttribute('data-code-findings', '0 0')
  await page.keyboard.press('ControlOrMeta+s')
  const refused = page.locator('[data-unreadable="1"]')
  await expect(refused).toContainText(`${agent}, line 3`)
  await expect(refused).toContainText('tab')
  await refused.getByRole('button').click()
  await expect(page.locator('[data-code-place]')).toHaveText(/^Line 3,/)
  // The Tab key itself writes spaces
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Tab')
  await page.keyboard.insertText('- object:invoice')
  expect(await text(page, agent).locator('.cm-line').nth(2).textContent()).toBe('  - object:invoice')
})

test('2,000 files: the list, the words in all files and writing @speed', async ({ page, org }) => {
  const files = example('refund')
  const about = (n: number) => `Answer ${n} of the customers' service, with what it says and who may see it. ${n === 1_777 ? 'ZEBRA' : ''}`
  for (let n = 0; files.length < 2_000; n++) {
    files.push(n < 990
      ? { path: `ontology/objects/thing-${n}.yaml`, content: `id: thing-${n}\ntitle: Thing ${n}\ndescription: ${about(n)}\nkey: [id]\nfields:\n  id: { type: string }\nstate: draft\nsource: { kind: person, ref: Me }\nowner: role:finance-head\nvalid: { from: 2026-01-01, until: null }\n` }
      : { path: `tests/case-${n}.yaml`, content: `id: case-${n}\ntitle: Case ${n}\ndescription: ${about(n)}\nworkflow: refund\ninput: { invoiceId: "${n}", letter: Hello }\nexpect: { result: refused }\n` })
  }
  const project = await makeProject(page.request, org, 'Many files', files)
  const open = 'ontology/objects/thing-500.yaml'
  await page.goto(codePath(org, project, open))
  await expect(text(page, open)).toBeVisible()
  await expect(page.locator('[data-code-files] [data-file-group]')).not.toHaveCount(0)
  const box = text(page, open)
  const p95 = await keystrokeToPaintP95(box, 'written among two thousand files', box.locator('.cm-line', { hasText: 'title:' }))
  const find = page.locator('[data-find-in-files]')
  const search = await keystrokeToPaintP95(find, 'zebra')
  await expect(page.locator('[data-found="1"]')).toBeVisible()
  await page.locator('[data-found-file="tests/case-1777.yaml"] a').click()
  await expect(text(page, 'tests/case-1777.yaml')).toBeFocused()
  await expect(page.locator('[data-code-findings]')).toHaveAttribute('data-check-state', 'ready', { timeout: 30_000 })
  await page.keyboard.type('A horse')
  await page.keyboard.press('ControlOrMeta+s')
  await saved(page, 2)
  console.log(`2,000 files: keystroke to paint p95 ${p95} ms in a text, ${search} ms in the search`)
  // One file more is not made
  await page.locator('[data-new-file]').click()
  await page.locator('[data-new-name]').fill('one-more')
  await expect(page.locator('[data-settings-dialog="new-file"]')).toContainText('A package has at most 2,000 files.')
  if (await budgetCounts(page)) expect(Math.max(p95, search)).toBeLessThanOrEqual(runtimeBudgets().keystrokeToPaintMs)
})
