/**
 * A person who writes Japanese (`packages/ui/src/lib/input-method.ts`): the title of a work item saves with Enter, and the
 * Enter that only picks the word of the input method used to save the half of it. Chromium composes the word itself,
 * as with an input method of the system.
 */
import type { CDPSession, Page } from '@playwright/test'
import { itemBox } from './support/item-screen.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, selectText, storedMarkdown } from './support/spec-editor.ts'
import { clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

test('the Enter that picks a Japanese word saves nothing; the next one saves the whole title', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can be told to compose a word')
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Input', key: 'IM' })
  const client = clientOf(team)
  const item = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Rooms' } })
  const saves: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'PATCH') saves.push((r.postDataJSON() as { title?: string }).title ?? '')
  })
  await page.goto(specsPaths.item(team.orgSlug, 'IM', item.key))
  const shown = page.locator('[data-item-title], [data-item-field="title"]').first()
  await expect(shown).toBeVisible()
  const title = await itemBox(page, 'title')
  await expect(title).toHaveValue('Rooms')
  await title.fill('')

  const system = await page.context().newCDPSession(page)
  await system.send('Input.imeSetComposition', { text: 'よやく', selectionStart: 3, selectionEnd: 3 })
  await page.keyboard.press('Enter')
  await system.send('Input.insertText', { text: '予約' })
  await expect(title).toHaveValue('予約')
  await page.keyboard.press('Enter')
  await expect.poll(() => saves).toEqual(['予約'])
  await page.reload()
  await expect(shown).toBeVisible()
  await expect(await itemBox(page, 'title')).toHaveValue('予約')
})

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'

/** The word as it stands in the text while it is put together, letter by letter; the proposals of the system belong to it. */
async function compose(system: CDPSession, steps: readonly string[]): Promise<void> {
  for (const text of steps) await system.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
}

for (const [role, email] of [['editor', EDITOR], ['commenter', COMMENTER]] as const) {
  test(`Suggesting as ${role}: a Japanese word is one suggestion, over marked text and beside a colleague, and one that is given up is none`, async ({ browser, browserName, specsTeam }) => {
    test.skip(browserName !== 'chromium', 'only Chromium can be told to compose a word')
    const team = await specsTeam(browser, [{ email, orgRole: 'editor' }])
    const target = await editorSpec(team, { [email]: role })
    const documentId = target.documents.requirements!
    const text = '# Requirements Document\n\nA link is refused after 15 minutes.\n\nA link works once.\n'
    await seedDocument(team, documentId, text)
    const owner = team.owner.page
    const { page } = team.people[email]!
    await openDocument(owner, team, target, 'requirements')
    await openDocument(page, team, target, 'requirements')
    if (role === 'editor') await page.keyboard.press('Control+Alt+KeyS')
    await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
    const system = await page.context().newCDPSession(page)
    const marked = (at: Page, part: 'insert' | 'delete') => async () => (await editorContent(at).locator(`.spec-suggest-part[data-suggest-part="${part}"]`).allTextContents()).join('|')
    const records = async () => {
      const { items } = await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })
      return items.map(({ kind, beforeText, afterText }) => [kind, beforeText, afterText]).filter(([, before, after]) => before || after)
    }

    // over marked text: its first letter stood there twice
    await selectText(page, '15 minutes')
    await compose(system, ['3', '30', '30ふ', '30ふん'])
    await system.send('Input.insertText', { text: '30分' })
    for (const at of [page, owner]) {
      await expect.poll(marked(at, 'insert')).toBe('30分')
      await expect.poll(marked(at, 'delete')).toBe('15 minutes')
    }
    await expect.poll(records, { timeout: 15_000 }).toEqual([['replace', '15 minutes', '30分']])

    // given up with Escape
    await caretAtEndOf(page, 'works once.')
    await compose(system, ['か', 'かん', ''])
    // a colleague writes in the line in which the next word is put together
    await caretAtEndOf(page, 'A link works')
    await compose(system, ['に', 'にほ'])
    await caretAtEndOf(owner, 'works once.')
    await owner.keyboard.type(' Really.')
    await expect.poll(() => editorContent(page).evaluate((content) => (content as HTMLElement & { editor: { getText(): string } }).editor.getText())).toContain('Really.')
    // The word is not in the document of somebody who may only comment: drawn again, their line lost it. So it stands still until the word is done
    await expect(editorContent(page)).toContainText(role === 'editor' ? 'Really.' : 'A link works once.にほ')
    await compose(system, ['にほん'])
    await system.send('Input.insertText', { text: '日本' })
    for (const at of [page, owner]) await expect.poll(marked(at, 'insert')).toBe('30分|日本')
    await expect.poll(records, { timeout: 15_000 }).toEqual([['replace', '15 minutes', '30分'], ['insert', '', '日本']])
    // in Editing the colleague writes a word into the proposed one, which stays a proposal
    await selectText(owner, '日本')
    for (const key of ['ArrowLeft', 'ArrowRight']) await owner.keyboard.press(key)
    const colleague = await owner.context().newCDPSession(owner)
    await compose(colleague, ['と', 'とと'])
    await colleague.send('Input.insertText', { text: '都' })
    // their caret stands in the word on the other page
    await caretAtEndOf(owner, 'Requirements Document')
    for (const at of [page, owner]) await expect.poll(marked(at, 'insert')).toBe('30分|日都本')
    // the text itself has only what the colleague wrote
    await expect.poll(() => storedMarkdown(team, documentId), { timeout: 15_000 }).toBe(text.replace('once.', 'once. Really.'))
  })
}

test('a Japanese word in a cell of a table, and a colleague is mentioned with the wide sign that the input method writes', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can be told to compose a word')
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, '# Requirements Document\n\n| Check | Allowed |\n| --- | --- |\n| Sum of prices | 0.01 |\n')
  const { page } = team.people[EDITOR]!
  await openDocument(page, team, target, 'requirements')
  const system = await page.context().newCDPSession(page)
  await caretAtEndOf(page, 'Sum of prices')
  await compose(system, ['ご', 'ごう', 'ごうけ'])
  await system.send('Input.insertText', { text: '合計' })
  await expect(editorContent(page).locator('td')).toHaveText(['Sum of prices合計', '0.01'])
  await expect.poll(() => storedMarkdown(team, documentId), { timeout: 15_000 }).toContain('| Sum of prices合計 | 0.01 |')

  await selectText(page, '0.01')
  await page.keyboard.press('Control+Alt+KeyM')
  const box = page.locator('[data-new-comment] textarea')
  await box.focus()
  await compose(system, ['か', 'かくに'])
  await system.send('Input.insertText', { text: '確認お願いします' })
  await compose(system, ['＠'])
  const people = page.locator('[data-mention-picker]')
  await expect(people).toBeVisible()
  await compose(system, ['＠o', '＠ol'])
  await expect(people.locator('[data-mention-option]')).toHaveCount(1)
  // the Enter of the input method takes the word, the next one the person
  await system.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 })
  await expect(box).toHaveValue('確認お願いします＠ol')
  await system.send('Input.insertText', { text: '＠ol' })
  await expect(people.locator('[data-mention-option]')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(box).toHaveValue(/^確認お願いします@Ol[^＠]* $/)
  await page.keyboard.press('Control+Enter')
  const threads = async () => (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
  await expect.poll(async () => (await threads()).flatMap((thread) => thread.comments.map((one) => one.mentions))).toEqual([[team.owner.userId]])
})
