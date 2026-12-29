/**
 * What people copy out of other programs and paste into a field (`apps/web/src/specs/markdown-paste.ts`, docs/specs/editing.md): a comment on a
 * document, the parts and the comment of a work item, a test case, a question to the agent.
 *
 * - With the clipboard of the browser: a link keeps its address, a list and a table stay one, in the field and where it is read; one Undo takes
 *   the paste out; without formatting it is the plain text; a person without a mouse does it with the same keys.
 * - Where each line is one of its own (what an item is done when), the points of a list are the lines.
 * - A word processor and a spreadsheet put a picture of the copied text beside it: the text is pasted, and no file is added. A screenshot is.
 */
import type { Locator, Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { CLIPS } from './support/clipboards.ts'
import { connectModel } from './support/connect-model.ts'
import { editorSpec, openDocument, seedDocument, selectText } from './support/spec-editor.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const HTML = '<p>Rules of <b>today</b>, see <a href="https://example.com/contract">the contract</a>:</p><ol><li>One basket</li><li>Kept 21 days</li></ol><table><tr><th>Field</th><th>Rule</th></tr><tr><td>Amount</td><td>more than 0</td></tr></table>'
const PLAIN = 'Rules of today, see the contract:\n1.\tOne basket\n2.\tKept 21 days\nField\tRule\nAmount\tmore than 0'
const MARKDOWN = 'Rules of **today**, see [the contract](https://example.com/contract):\n\n1. One basket\n2. Kept 21 days\n\n| Field | Rule |\n| --- | --- |\n| Amount | more than 0 |'

/** Puts it on the clipboard of the browser, as another site does when somebody copies there. */
async function copy(page: Page, html: string, text: string): Promise<void> {
  const other = await page.context().newPage()
  await other.setContent('<p>Something to copy</p>')
  await other.evaluate(([html, text]) => {
    getSelection()!.selectAllChildren(document.body)
    document.addEventListener('copy', (event) => {
      event.preventDefault()
      event.clipboardData!.setData('text/html', html!)
      event.clipboardData!.setData('text/plain', text!)
      document.body.dataset.copied = ''
    })
  }, [html, text])
  await other.keyboard.press('ControlOrMeta+c')
  await expect(other.locator('body[data-copied]')).toBeAttached()
  await other.close()
}
/** A paste whose clipboard also has a file, which no page may put there itself; whether the page took it over from the browser. */
const pasteWith = (field: Locator, data: Record<string, string>, file: { name: string; type: string }) =>
  field.evaluate((box, [data, file]) => {
    const clipboardData = new DataTransfer()
    for (const [type, text] of Object.entries(data)) clipboardData.setData(type, text)
    clipboardData.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], file.name, { type: file.type }))
    ;(box as HTMLElement).focus()
    // Firefox drops what the event is given: see `pasteHtml`
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData })
    if (event.clipboardData !== clipboardData) Object.defineProperty(event, 'clipboardData', { value: clipboardData })
    return !box.dispatchEvent(event)
  }, [data, file] as const)

test('a comment and the parts of a work item keep the links, lists and tables that are pasted, and one Undo takes them out', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'PF')
  await seedDocument(team, target.documents.requirements!, '# Requirements\n\nA basket is kept.\n')
  const { page } = team.people[EDITOR]!

  await openDocument(page, team, target, 'requirements')
  await selectText(page, 'basket')
  await page.keyboard.press('Control+Alt+KeyM')
  const box = page.locator('[data-new-comment] [data-comment-input]')
  await expect(box).toBeFocused()
  await copy(page, HTML, PLAIN)
  await box.pressSequentially('Look at this: ')
  await box.press('ControlOrMeta+v')
  await expect(box).toHaveValue(`Look at this: ${MARKDOWN}`)
  await box.press('ControlOrMeta+z')
  await expect(box).toHaveValue('Look at this: ')
  await box.press('ControlOrMeta+v')
  await box.press('ControlOrMeta+Enter')
  const comment = page.locator('[data-comment-body]').filter({ hasText: 'Look at this' }).first()
  await expect(comment.getByRole('link', { name: 'the contract' })).toHaveAttribute('href', 'https://example.com/contract')
  await expect(comment.getByRole('listitem')).toHaveText(['One basket', 'Kept 21 days'])
  await expect(comment.getByRole('cell')).toHaveText(['Amount', 'more than 0'])

  // a work item: its purpose, what it is done when, and a comment
  const item = await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: target.project.id }, body: { title: 'One basket', description: { purpose: 'First words', acceptance: ['It is kept'] } } })
  await openShown(page, team, `${stack.web}${specsPaths.item(team.orgSlug, target.project.key, item.key)}`, page.locator('[data-item-section="purpose"]'))
  const purpose = page.locator('[data-item-section="purpose"]')
  await purpose.getByRole('button').first().click()
  await copy(page, HTML, PLAIN)
  await purpose.getByRole('textbox').press('ControlOrMeta+a')
  await purpose.getByRole('textbox').press('ControlOrMeta+v')
  await expect(purpose.getByRole('textbox')).toHaveValue(MARKDOWN)
  await purpose.getByRole('button', { name: en('specs.workItems.page.save') }).click()
  await expect(purpose.getByRole('cell')).toHaveText(['Amount', 'more than 0'])

  const lines = page.locator('[data-item-section="acceptance"]')
  await lines.getByRole('button').first().click()
  await copy(page, '<ul><li>No basket is lost</li><li>The <a href="https://example.com/rule">higher number</a> wins</li></ul>', '•\tNo basket is lost\n•\tThe higher number wins\n')
  await lines.getByRole('textbox').press('ControlOrMeta+a')
  await lines.getByRole('textbox').press('ControlOrMeta+v')
  await expect(lines.getByRole('textbox')).toHaveValue('No basket is lost\nThe [higher number](https://example.com/rule) wins')
  await lines.getByRole('button', { name: en('specs.workItems.page.save') }).click()
  await expect.poll(async () => (await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key: item.key } })).description.acceptance).toEqual(['No basket is lost', 'The [higher number](https://example.com/rule) wins'])

  const said = page.locator('[data-item-comment-input]')
  await copy(page, '<p>As in https://example.com/a and <s>there</s> here</p>', 'As in https://example.com/a and there here')
  await said.press('ControlOrMeta+v')
  await expect(said).toHaveValue('As in https://example.com/a and ~~there~~ here')
  await page.locator('form:has([data-item-comment-input]) button[type="submit"]').click()
  await expect(page.getByRole('link', { name: 'https://example.com/a' })).toHaveAttribute('href', 'https://example.com/a')
})

test('text of a word processor beside a picture of itself is text, in a new change and on the start page; a screenshot is a file', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await connectModel(team)
  await createProject(team, { name: 'The shop', key: 'SHOP', visibility: 'organisation' })
  const picture = { name: 'image.png', type: 'image/png' }
  const field = page.locator('[data-change-form] textarea')
  await openShown(page, team, `${stack.web}/o/${team.orgSlug}/specs/SHOP/new`, field)
  expect(await pasteWith(field, CLIPS['google docs'].data, picture)).toBe(true)
  await expect(field).toHaveValue(/^## Checkout\n\nThe basket is kept 21 days after ~~gone~~ code_like marked, see \[the contract\]\(https:\/\/example\.com\/contract\)/)
  // words without a format: the browser pastes them itself
  expect(await pasteWith(field, { 'text/plain': 'Amount\r\n', 'text/html': '<table><tr><td>Amount</td></tr></table>' }, picture)).toBe(true)
  await expect(field).toHaveValue(/Amount$/)
  await expect(page.locator('[data-change-file]')).toHaveCount(0)
  expect(await pasteWith(field, {}, picture)).toBe(true)
  await expect(page.locator('[data-change-file]')).toHaveCount(1)

  // the box of the home page, which starts a chat
  const start = page.locator('.home-box textarea')
  await openShown(page, team, `${stack.web}/o/${team.orgSlug}`, start)
  expect(await pasteWith(start, CLIPS['excel: hidden column and row, two lines in a cell, joined cells'].data, picture)).toBe(true)
  await expect(start).toHaveValue('| Field | Rule |\n| --- | --- |\n| Amount | more than 0, at most 5,000 |\n| Total for both |  |')
  await expect(page.locator('[data-chat-file]')).toHaveCount(0)
})
