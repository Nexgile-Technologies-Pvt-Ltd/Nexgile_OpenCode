/**
 * Somebody who writes on a phone with Android, on the local stack; no runner and no model needed. Its keyboard makes the window lower
 * (`WITH_KEYS`), gives letters without keys, and puts a word together at the cursor.
 *
 * - The bars at the bottom of the page make room while the keyboard is open, upright and sideways, and come back.
 * - "@" and "/" in a document: what is typed on searches, Enter takes the first, the list of "/" fits above the keyboard, the text goes on.
 * - Undo and Redo, which have no keys there, are in the menu of a document: for whoever writes in it and for whoever may only comment.
 * - The long form of an automation has its Save, and what came of it, in sight from the first field on.
 * Enter, Backspace and changed words are in `phone-keys.browser.test.ts` and `phone-keyboard.browser.test.ts`.
 */
import { devices, type Browser, type Locator, type Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { inDocumentMenu } from './support/document-actions.ts'
import { editorContent, openDocument, seedDocument } from './support/spec-editor.ts'

const EDITOR = 'eddie@specs.test'
const { defaultBrowserType: _, ...PHONE } = devices['Pixel 7']!
const FULL = { width: 412, height: 839 }
const WITH_KEYS = { width: 412, height: 509 }

async function onPhone(browser: Browser, team: SpecsTeam, work: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ ...PHONE, storageState: await team.people[EDITOR]!.page.context().storageState() })
  try {
    await work(await context.newPage())
  } finally {
    await context.close()
  }
}

/** A word as the keyboard writes it: put together letter by letter, then taken. Only Chromium lets a test do so; elsewhere it comes at once, as a word that the keyboard offers. */
async function word(page: Page, text: string): Promise<void> {
  if (page.context().browser()!.browserType().name() !== 'chromium') return page.keyboard.insertText(text)
  const keyboard = await page.context().newCDPSession(page)
  for (let end = 1; end <= text.length; end++) await keyboard.send('Input.imeSetComposition', { text: text.slice(0, end), selectionStart: end, selectionEnd: end })
  await keyboard.send('Input.insertText', { text })
  await keyboard.detach()
}

/** The part of `box` that is seen: neither under a bar nor behind the keyboard. */
const seenOf = (box: Locator) => box.evaluate((element) => {
  const own = element.getBoundingClientRect()
  const isSeen = (y: number) => element.contains(document.elementFromPoint(own.left + own.width / 2, y))
  return { top: isSeen(own.top + 6), bottom: isSeen(own.bottom - 6) }
})
const WHOLE = { top: true, bottom: true }

test('SHL-6: on a phone with its keyboard open the bars make room, and "@" and "/" work in a document', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Phone', key: 'PHO', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Store the card token' } })
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  await seedDocument(team, spec.documents.find((document) => document.kind === 'design')!.id, '# Design\n\nOne line here.\n\nThe last line.\n')

  await onPhone(browser, team, async (page) => {
    await openDocument(page, team, { project, spec }, 'design')
    const text = editorContent(page)
    const products = page.locator('.product-nav')
    const documents = page.locator('.frame-phases')
    await expect(products).toBeVisible()
    await expect(documents).toBeVisible()

    await text.locator('p', { hasText: 'The last line.' }).tap()
    await page.setViewportSize(WITH_KEYS)
    await expect(products).toBeHidden()
    await expect(documents).toBeHidden()
    await page.keyboard.press('End')

    await test.step('"@" searches with what is typed on, and Enter takes the first', async () => {
      await word(page, ' See')
      await page.keyboard.insertText(' ')
      await page.keyboard.insertText('@')
      const query = page.locator('[data-mention-query]')
      await expect(query).toBeFocused()
      await expect(query).toHaveAttribute('enterkeyhint', 'search')
      await word(page, 'Store')
      await expect(page.locator('[data-mention-choice]').first()).toContainText('Store the card token')
      expect(await seenOf(page.locator('[data-mention-choice]').first())).toEqual(WHOLE)
      await page.keyboard.press('Enter')
      await expect(text.locator('[data-mention-chip]')).toHaveCount(1)
      await expect(text).toBeFocused()
      await word(page, ' then')
      await expect(text.locator('p').last()).toHaveText(/^The last line\. See PHO-1.* then$/)
    })

    await test.step('"/" in the next line opens its list, whole above the keyboard, and Enter takes what the typed letters leave', async () => {
      await page.keyboard.press('Enter')
      await page.keyboard.insertText('/')
      const list = page.locator('[data-slash-menu]')
      await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
      expect(await seenOf(list)).toEqual(WHOLE)
      expect(await sideways(page)).toEqual([])
      await word(page, 'tab')
      await expect(list.getByRole('option')).toHaveCount(1)
      expect(await seenOf(list)).toEqual(WHOLE)
      await page.keyboard.press('Enter')
      await expect(list).toHaveCount(0)
      await expect(text.locator('table')).toHaveCount(1)
      await expect(text).not.toContainText('/')
    })

    await page.setViewportSize(FULL)
    await expect(products).toBeVisible()
    await expect(documents).toBeVisible()
  })
})

test('on a phone Undo and Redo are in the menu of a document, for whoever writes in it and for whoever may only comment', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Phone', key: 'PHU', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const spec = await createSpec(team, project.id, { name: 'Checkout', type: 'feature' })
  const design = spec.documents.find((document) => document.kind === 'design')!.id
  await seedDocument(team, design, '# Design\n\nOne line here.\n\nThe last line.\n')

  /** Presses the entry until the text is `wanted`, then once more, which says that nothing is left. */
  const until = async (page: Page, step: 'undo' | 'redo', wanted: string) => {
    const text = editorContent(page).locator('p').last()
    await expect(async () => {
      if ((await text.textContent()) !== wanted) await (await inDocumentMenu(page, `[data-history-step="${step}"]`)).tap()
      await expect(text).toHaveText(wanted, { timeout: 3_000 })
    }).toPass()
    await (await inDocumentMenu(page, `[data-history-step="${step}"]`)).tap()
    await expect(page.getByText(en(step === 'undo' ? 'specs.frame.menu.undoNothing' : 'specs.frame.menu.redoNothing')).first()).toBeVisible()
    await expect(text).toHaveText(wanted)
  }
  const write = async (page: Page) => {
    await editorContent(page).locator('p', { hasText: 'The last line.' }).tap()
    await page.keyboard.press('End')
    await word(page, ' And')
    await word(page, ' more.')
  }

  await onPhone(browser, team, async (page) => {
    await openDocument(page, team, { project, spec }, 'design')
    await write(page)
    await inDocumentMenu(page, '[data-history-step]')
    const names = await page.locator('[data-page-bar-entries] [role^="menuitem"]').allInnerTexts()
    expect(names.slice(names.indexOf(en('specs.frame.menu.undo')), names.indexOf(en('specs.frame.menu.redo')) + 2)).toEqual([en('specs.frame.menu.undo'), en('specs.frame.menu.redo'), en('specs.editor.mode.editing')])
    await page.keyboard.press('Escape')
    await until(page, 'undo', 'The last line.')
    await until(page, 'redo', 'The last line. And more.')
    await until(page, 'undo', 'The last line.')
    await expect(page.locator('[data-collab-status]')).toHaveAttribute('data-collab-status', 'synced')
  })

  await addProjectMember(team, project.id, EDITOR, 'commenter')
  await onPhone(browser, team, async (page) => {
    await openDocument(page, team, { project, spec }, 'design')
    await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
    await write(page)
    await expect(page.locator('.spec-suggest-part[data-suggest-part="insert"]')).toHaveText(' And more.')
    await until(page, 'undo', 'The last line.')
    await until(page, 'redo', 'The last line. And more.')
  })
})

test('SHL-6: on a phone the form of an automation has its Save in sight from the name on, and says there what came of it', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Phone', key: 'PHA', visibility: 'organisation' })
  await addProjectMember(team, project.id, EDITOR, 'admin')

  await onPhone(browser, team, async (page) => {
    const name = page.locator('[data-automation-field="name"]')
    await openShown(page, team, `${specsPaths.project(team.orgSlug, 'PHA')}/automations/new`, name)
    const end = page.locator('[data-automation-end]')
    await name.tap()
    await page.setViewportSize(WITH_KEYS)
    expect(await seenOf(name)).toEqual(WHOLE)
    expect(await seenOf(end)).toEqual(WHOLE)
    await word(page, 'Every')
    // nothing says yet what it should do
    await page.locator('[data-automation-save]').tap()
    await expect(page.locator('[data-automation-form] [aria-invalid="true"]').first()).toBeInViewport()
    expect(await seenOf(end)).toEqual(WHOLE)
    expect(await sideways(page)).toEqual([])
  })
})
