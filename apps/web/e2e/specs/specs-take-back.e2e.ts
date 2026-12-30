/**
 * Somebody takes back what they just did (#1865): Ctrl+Z in a document on the new screens, in the browser on the local stack.
 *
 * - Typed words and decisions on suggestions go back in the order in which the person did them, whether the focus is in the text or in the
 *   review bar, also when the bar was closed, when Ctrl+Z comes before the server answered the decision, and with Undo of the browser's menu. What was decided before a
 *   reload is for the button only, and a word that is typed after a decision goes first.
 * - Who types on elsewhere while the answer is on its way, writes where their cursor is, not over the words of the change that is shown then.
 * - What a colleague did meanwhile stays: beside it, in the same paragraph, and where they deleted the paragraph.
 * - After another document was open, nothing goes back that the person did before they left. A comment keeps its place when its paragraph is
 *   cut out and brought back.
 * - Everything that "/" makes goes back with Ctrl+Z, and comes again.
 */
import type { Page } from '@playwright/test'
import { holds, steady } from '../support/waits.ts'
import { clientOf, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorMarkdown, editorSpec, openDocument, seedDocument, selectText, untilStored, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const TEXT = '# Requirements\n\nThe pager waits 10 minutes.\n\nIt calls Ana.\n\nThe mail goes to Ben.\n\nThe last paragraph.\n'
const Z = 'ControlOrMeta+z'

const dock = (page: Page) => page.locator('[data-review-dock]')
const accept = (page: Page) => page.locator('[data-change-card] [data-change-decision="accept"]')
const markdown = (page: Page) => editorMarkdown(page, 'requirements')
const focusIsIn = (page: Page, selector: string) => expect.poll(() => page.evaluate((s) => Boolean(document.activeElement?.closest(s)), selector)).toBe(true)

/**
 * Ctrl+Z until the text is `before` again. Words typed with a pause of half a second go back in pieces, and a busy machine types with pauses.
 * What must not go with them is in `before`, so a decision that went first is found.
 */
async function takeBackTo(page: Page, before: string): Promise<void> {
  for (let now = await markdown(page); now !== before; now = await markdown(page)) {
    await page.keyboard.press(Z)
    await expect.poll(() => markdown(page), 'Ctrl+Z takes something back').not.toBe(now)
    expect((await markdown(page)).length, 'and nothing else than what was typed').toBeGreaterThanOrEqual(before.length)
  }
}

async function begin(team: SpecsTeam, roles: Record<string, 'editor'> = {}): Promise<{ target: EditorSpec; documentId: string; suggest(exact: string, text: string): Promise<unknown> }> {
  const target = await editorSpec(team, roles)
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, TEXT)
  return {
    target,
    documentId,
    suggest: (exact, text) => clientOf(team).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact } }, text } }),
  }
}

test('typed words and decided changes go back in the order in which they were done, from the text and from the bar', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { target, documentId, suggest } = await begin(team)
  const page = team.owner.page
  await openDocument(page, team, target, 'requirements')
  const start = await markdown(page)

  await caretAtEndOf(page, 'It calls Ana.')
  await page.keyboard.type(' And Tom.')
  await suggest('10 minutes', '5 minutes')
  await accept(page).click()
  await untilStored(team, documentId, (m) => m.includes('waits 5 minutes'), 'the change is accepted')
  await focusIsIn(page, '[data-review-dock]')
  // in the bar: the decision, not the words of before
  await page.keyboard.press(Z)
  await expect(accept(page)).toBeVisible()
  await expect.poll(() => markdown(page)).toContain('It calls Ana. And Tom.')
  await focusIsIn(page, '[data-change-card]')

  // in the text, with words typed before and after the decision, and the bar closed
  await accept(page).click()
  await untilStored(team, documentId, (m) => m.includes('waits 5 minutes'), 'the change is accepted again')
  await dock(page).locator('[data-dock-close]').click()
  await expect(dock(page)).toHaveCount(0)
  const decided = await markdown(page)
  await caretAtEndOf(page, 'The last paragraph.')
  await page.keyboard.type(' More.')
  await takeBackTo(page, decided)
  await expect(accept(page)).toHaveCount(0)
  await page.keyboard.press(Z)
  await expect(accept(page)).toBeVisible()
  await expect.poll(() => markdown(page)).toContain('And Tom.')
  await focusIsIn(page, '[data-spec-editor-content]')
  await takeBackTo(page, start)

  // Undo of the browser's own menu, which a phone and the menu of the document ask for too, keeps the same order
  await accept(page).click()
  await untilStored(team, documentId, (m) => m.includes('waits 5 minutes'), 'accepted a third time')
  await caretAtEndOf(page, 'The last paragraph.')
  if (browserName === 'chromium') {
    const tools = await page.context().newCDPSession(page)
    await tools.send('Input.dispatchKeyEvent', { type: 'keyDown', commands: ['undo'] } as Parameters<typeof tools.send<'Input.dispatchKeyEvent'>>[1])
  } else {
    // a test reaches the menu of Chromium only: what the page gets of it, elsewhere
    await page.locator('[data-spec-editor-content]').evaluate((text) => text.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyUndo', bubbles: true, cancelable: true })))
  }
  await expect(accept(page)).toBeVisible()
  await expect.poll(() => markdown(page)).toBe(start)

  // pressed before the server answered: it waits for the answer, and what was typed stays
  await caretAtEndOf(page, 'It calls Ana.')
  await page.keyboard.type(' And Eva.')
  let answered!: () => void
  const answer = new Promise<void>((resolve) => (answered = resolve))
  await page.route('**/suggestions/*/accept', async (route) => {
    await answer
    await route.continue()
  })
  await accept(page).click()
  await page.keyboard.press(Z)
  await holds(async () => (await markdown(page)).includes('And Eva.'), true, 1_500)
  answered()
  await untilStored(team, documentId, (m) => m.includes('10 minutes') && m.includes('And Eva.') && !m.includes('waits 5'), 'the decision is taken back')
  await expect(accept(page)).toBeVisible()

  // a decision of before a reload is for the button: nobody presses Ctrl+Z for it
  await accept(page).click()
  await untilStored(team, documentId, (m) => m.includes('waits 5 minutes'), 'accepted before the reload')
  await openDocument(page, team, target, 'requirements')
  await caretAtEndOf(page, 'It calls Ana. And Eva.')
  await page.keyboard.press(Z)
  await holds(async () => (await markdown(page)).includes('waits 5 minutes'), true, 1_500)
  await expect.poll(() => markdown(page)).toContain('And Eva.')
})

test('who types on while a decision or its Ctrl+Z waits for the server writes where the cursor is, not over the next change', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { target, documentId, suggest } = await begin(team)
  await suggest('10 minutes', '5 minutes')
  await suggest('goes to Ben', 'goes to Eva')
  const page = team.owner.page
  await openDocument(page, team, target, 'requirements')
  const cards = (word: string) => page.getByRole('group', { name: `becomes “${word}”` })
  await expect(cards('5 minutes')).toBeVisible()

  /** Presses the keys in the text, goes to another line and types there before and after the answer. */
  const typedAcross = async (answerOf: string, keys: string, before: string, after: string, then: () => Promise<void>) => {
    let answered!: () => void
    const answer = new Promise<void>((resolve) => (answered = resolve))
    const asked = page.waitForRequest(answerOf)
    await page.route(answerOf, async (route) => {
      await answer
      await route.continue()
    })
    await page.keyboard.press(keys)
    await asked
    await caretAtEndOf(page, 'The last paragraph.')
    await page.keyboard.press('End')
    await page.keyboard.type(before)
    answered()
    await then()
    await focusIsIn(page, '[data-spec-editor-content]')
    await page.keyboard.type(after)
  }

  await selectText(page, '10 minutes')
  await typedAcross('**/suggestions/*/accept', 'Alt+Enter', ' One', ' two', async () => {
    await untilStored(team, documentId, (m) => m.includes('waits 5 minutes'), 'the change is accepted')
    await expect(cards('goes to Eva')).toBeVisible()
  })
  await untilStored(team, documentId, (m) => m.includes('The last paragraph. One two\n') && m.includes('The mail goes to Ben.'), 'the words stand at the cursor')

  // the same with Ctrl+Z, which brings a change back: its words were chosen, and the next letter took their place
  await openDocument(page, team, target, 'requirements')
  await expect(cards('goes to Eva')).toBeVisible()
  await selectText(page, 'goes to Ben')
  await page.keyboard.press('Alt+Enter')
  await untilStored(team, documentId, (m) => m.includes('goes to Eva'), 'the second change is accepted')
  await expect(page.locator('[data-change-card]')).toHaveCount(0)
  await focusIsIn(page, '[data-spec-editor-content]')
  await typedAcross('**/suggestions/undo', Z, ' three', ' four', () => expect(cards('goes to Eva')).toBeVisible())
  await untilStored(team, documentId, (m) => m.includes(' three four') && m.includes('The mail goes to Ben.'), 'the words stand at the cursor again')
})

test('what a colleague did meanwhile stays, also where they deleted the paragraph', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target } = await begin(team, { [EDITOR]: 'editor' })
  const page = team.owner.page
  const other = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'requirements')
  await openDocument(other, team, target, 'requirements')

  await caretAtEndOf(page, 'It calls Ana.')
  await page.keyboard.type(' Mine.')
  await expect.poll(() => markdown(other)).toContain('It calls Ana. Mine.')
  await caretAtEndOf(other, 'The mail goes to Ben.')
  await other.keyboard.type(' Theirs.')
  await caretAtEndOf(other, 'It calls Ana. Mine.')
  await other.keyboard.type(' Beside it.')
  await expect.poll(() => markdown(page)).toContain('It calls Ana. Mine. Beside it.')
  await takeBackTo(page, (await markdown(page)).replace(' Mine.', ''))
  await expect.poll(() => markdown(page)).toContain('It calls Ana. Beside it.')
  await expect.poll(() => markdown(page)).toContain('The mail goes to Ben. Theirs.')

  // the paragraph is gone with what was typed into it: Ctrl+Z brings nothing of it, and the colleague's own Ctrl+Z all of it
  await caretAtEndOf(page, 'The last paragraph.')
  await page.keyboard.type(' Gone.')
  await expect.poll(() => markdown(other)).toContain('The last paragraph. Gone.')
  await selectText(other, 'The last paragraph. Gone.')
  await other.keyboard.press('Backspace')
  await expect.poll(() => markdown(page)).not.toContain('last paragraph')
  await page.keyboard.press(Z)
  await holds(async () => (await markdown(page)).includes('last paragraph'), false, 1_500)
  await other.keyboard.press(Z)
  await expect.poll(() => markdown(other)).toContain('The last paragraph.')
  await expect.poll(async () => (await markdown(page)) === (await markdown(other))).toBe(true)
})

test('after another document nothing of before goes back; a comment keeps its place when its paragraph is cut out and brought back', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const { target, documentId } = await begin(team)
  const page = team.owner.page
  await openDocument(page, team, target, 'requirements')
  await caretAtEndOf(page, 'The last paragraph.')
  await page.keyboard.type(' More.')
  await untilStored(team, documentId, (m) => m.includes('More.'), 'the words are stored')
  await page.locator('[data-document-tab="design"]').click()
  await expect(page.locator('[data-document-tab="design"]')).toHaveAttribute('aria-current', 'page')
  await expect(editorContent(page)).not.toContainText('The last paragraph.')
  await page.locator('[data-document-tab="requirements"]').click()
  await expect(editorContent(page)).toContainText('The last paragraph. More.', { timeout: 20_000 })
  await caretAtEndOf(page, 'The last paragraph. More.')
  await page.keyboard.press(Z)
  await holds(async () => (await markdown(page)).includes('The last paragraph. More.'), true, 1_500)

  await clientOf(team).call('specs.comments.createThread', { params: { orgId: team.orgId, documentId }, body: { anchor: { type: 'quote', quote: { exact: 'mail goes' } }, body: 'Which mail?' } })
  const marked = editorContent(page).locator('.spec-comment-range')
  await expect(marked.first()).toHaveText('mail goes')
  await caretAtEndOf(page, 'The mail goes to Ben.')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('ControlOrMeta+x')
  await expect.poll(() => markdown(page)).not.toContain('mail goes')
  await expect(marked).toHaveCount(0)
  await page.keyboard.press(Z)
  await expect(marked.first()).toHaveText('mail goes')
})

const LONG = `# Requirements

The basket keeps its items for 30 days.

- First point
- Second point

| Name | Days |
| --- | --- |
| Basket | 30 |

The last paragraph.
`

for (const [kind, atLeast] of [['requirements', 9], ['design', 7]] as const) test(`everything that "/" makes in ${kind} goes back with Ctrl+Z to the text of before, and comes again`, async ({ browser, specsTeam }) => {
  test.setTimeout(280_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  await seedDocument(team, target.documents[kind]!, kind === 'design' ? LONG.replace('Requirements', 'Design') : LONG)
  const page = team.owner.page
  await openDocument(page, team, target, kind)
  const now = () => steady(() => editorMarkdown(page, kind), 300)
  const start = await now()
  const menu = page.locator('[data-slash-menu]')
  const asks = async (at: string) => {
    await caretAtEndOf(page, at)
    await page.keyboard.type(' /')
    await expect(menu).toBeVisible()
  }
  await asks('The last paragraph.')
  // some of them come once the server said that this project may have them
  const read = () => menu.locator('[data-document-action]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.documentAction!))
  await expect.poll(async () => (await read()).length).toBeGreaterThanOrEqual(atLeast)
  const entries = await steady(read, 500)
  await page.keyboard.press('Escape')
  await page.keyboard.press(Z)
  expect(await now()).toBe(start)

  const wrong: string[] = []
  for (const at of ['The last paragraph.', 'Second point', '30'])
    for (const entry of entries) {
      await asks(at)
      await menu.locator(`[data-document-action="${entry}"]`).click()
      const made = await now()
      if ((await page.locator('dialog[open]').count()) > 0) await page.keyboard.press('Escape')
      await expect(page.locator('dialog[open]')).toHaveCount(0)
      await editorContent(page).focus()
      let presses = 0
      while ((await now()) !== start && presses < 6) {
        await page.keyboard.press(Z)
        presses++
      }
      if ((await now()) !== start) {
        wrong.push(`${entry} after "${at}": not taken back`)
        break
      }
      for (let n = 0; n < presses; n++) await page.keyboard.press('ControlOrMeta+Shift+z')
      if (presses > 0 && (await now()) !== made) wrong.push(`${entry} after "${at}": Redo makes something else`)
      for (let n = 0; n < presses; n++) await page.keyboard.press(Z)
      if ((await now()) !== start) wrong.push(`${entry} after "${at}": not taken back a second time`)
    }
  expect(wrong).toEqual([])
})
