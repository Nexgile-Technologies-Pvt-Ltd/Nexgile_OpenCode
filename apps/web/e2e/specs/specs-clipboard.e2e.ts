/**
 * The clipboard (SHL-6, #1883).
 *
 * Copying where the browser gives no page its clipboard: a page without HTTPS has no `navigator.clipboard`, and a company's
 * settings can refuse it. The older way still copies, from the menu of a document, a comment, the settings of a project and the public
 * form, with the focus and the marked text left alone. Where that is refused too, each of them says so: a button that says nothing
 * leaves somebody to paste what they copied an hour ago.
 *
 * Pasting two cells of a table or two lines into the title of something new: the words stay apart and it is made. Before, the form refused
 * a tab that nobody sees, and a browser joins the lines without a space.
 */
import type { Page } from '@playwright/test'
import { copyElsewhere, pasteElsewhere } from '../support/clipboard.ts'
import { en } from '../support/session-checks.ts'
import { clientOf, expect, openShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { pressTool } from './support/own-bar.ts'
import { openPanel } from './support/side-panel.ts'
import { editorSpec, openDocument, seedDocument, type EditorSpec } from './support/spec-editor.ts'

const WORDS = 'keep the basket for 30 days'

async function setUp(team: SpecsTeam): Promise<{ target: EditorSpec; thread: string }> {
  await setNewScreens(team, true)
  const target = await editorSpec(team, {})
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, `# Requirements\n\nThe shop shall ${WORDS}.`)
  const client = clientOf(team)
  const { id } = await client.call('specs.comments.createThread', {
    params: { orgId: team.orgId, documentId },
    body: { anchor: { type: 'quote', quote: { exact: WORDS, prefix: '', suffix: '' } }, body: 'Why 30?' },
  })
  await client.call('specs.feedback.updateForm', { params: { orgId: team.orgId, projectId: target.project.id }, body: { enabled: true } })
  return { target, thread: id }
}

/** `none`: a page without HTTPS. `refused`: a setting of the browser; then also the older way, with `everything`. */
const refuse = (page: Page, how: 'none' | 'refused' | 'everything') => page.addInitScript((how) => {
  const refused = () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'))
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: how === 'none' ? undefined : { writeText: refused, write: refused } })
  if (how === 'everything') document.execCommand = () => false
}, how)

const said = (page: Page) => page.locator('[data-action-said]')

for (const how of ['none', 'refused'] as const) {
  test(`${how === 'none' ? 'a page without a clipboard' : 'a clipboard that is refused'}: a document, a comment, the settings and the public form are copied all the same`, async ({ browser, specsTeam }) => {
    const team = await specsTeam(browser, [])
    const { target, thread } = await setUp(team)
    const { page } = team.owner
    await refuse(page, how)

    await openDocument(page, team, target, 'requirements')
    await pressTool(page, '[data-copy-link]')
    await expect(said(page)).toContainText(en('specs.pageBar.settings.copied'))
    const address = `${new URL(page.url()).origin}${specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements')}`
    expect(await pasteElsewhere(page)).toBe(address)

    await openPanel(page, 'comments')
    await page.locator(`[data-comment-thread-item="${thread}"] button`).first().click()
    const copy = page.locator('[data-comment-copy-link]')
    await copy.click()
    await expect(copy).toHaveText(en('specs.comments.thread.linkCopied'))
    await expect(copy).toBeFocused()
    expect(await pasteElsewhere(page)).toBe(`${address}?thread=${thread}`)

    await openShown(page, team, specsPaths.settings(team.orgSlug, target.project.key), page.getByRole('heading', { level: 1 }))
    await pressTool(page, '[data-bar-entry="copy"]')
    await expect(page.getByText(en('specs.pageBar.settings.copied'))).toBeVisible()
    expect(await pasteElsewhere(page)).toBe(page.url())

    await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/feedback/connect`, page.locator('[data-connect-way="form"]'))
    await page.locator('[data-connect-way="form"]').getByRole('button').first().click()
    await page.locator('[data-form-copy]').click()
    await expect(page.locator('[data-form-copy]')).toHaveText(en('specs.feedback.formSettings.copied'))
    expect(await pasteElsewhere(page)).toMatch(/^https?:\/\/\S+\/f\/\S+$/)
  })
}

test('a browser that lets nobody copy: each place says it, and leaves something to copy by hand', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { target, thread } = await setUp(team)
  const { page } = team.owner
  await refuse(page, 'everything')

  await openDocument(page, team, target, 'requirements')
  await pressTool(page, '[data-copy-link]')
  await expect(page.getByText(en('specs.pageBar.settings.copyFailed'))).toBeVisible()

  // the address bar has the comment's own address then
  await openPanel(page, 'comments')
  await page.locator(`[data-comment-thread-item="${thread}"] button`).first().click()
  await page.locator('[data-comment-copy-link]').click()
  await expect(page.locator('[data-comment-link-copied="byHand"]')).toHaveText(en('cloud.common.copyFailed'))
  await expect(page.locator('[data-comment-copy-link]')).toHaveText(en('specs.comments.thread.copyLink'))
  await expect(page).toHaveURL(new RegExp(`thread=${thread}`))

  await openShown(page, team, specsPaths.settings(team.orgSlug, target.project.key), page.getByRole('heading', { level: 1 }))
  await pressTool(page, '[data-bar-entry="copy"]')
  await expect(page.getByText(en('specs.pageBar.settings.copyFailed'))).toBeVisible()

  // the address of the form is marked for the keys
  await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/feedback/connect`, page.locator('[data-connect-way="form"]'))
  await page.locator('[data-connect-way="form"]').getByRole('button').first().click()
  await page.locator('[data-form-copy]').click()
  await expect(page.locator('[data-form-copied="byHand"]')).toHaveText(en('specs.feedback.connect.copy.byHand'))
  await expect(page.locator('[data-form-copy]')).toHaveText(en('specs.feedback.formSettings.copy'))
  const marked = await page.evaluate(() => { const field = document.activeElement as HTMLInputElement; return field.value.slice(field.selectionStart!, field.selectionEnd!) })
  expect(marked).toMatch(/^https?:\/\/\S+\/f\/\S+$/)
})

test('two cells of a table and two lines, pasted into a title: the words stay apart, the feature is made, and one step back takes them out', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await setNewScreens(team, true)
  const { project } = await editorSpec(team, {})
  const { page } = team.owner
  await openShown(page, team, `${specsPaths.project(team.orgSlug, project.key)}/features`, page.locator('[data-new-feature]').first())
  await page.locator('[data-new-feature]').first().click()
  const title = page.getByRole('dialog').getByRole('textbox').first()

  await copyElsewhere(page, 'Checkout\tand payment\r\n')
  await title.focus()
  await page.keyboard.press('ControlOrMeta+v')
  await expect(title).toHaveValue('Checkout and payment')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(title).toHaveValue('')

  await copyElsewhere(page, 'Checkout\r\n   and payment\n')
  await title.focus()
  await page.keyboard.press('ControlOrMeta+v')
  await expect(title).toHaveValue('Checkout and payment')
  // the page heard of it as of typed words: the name of its file follows
  await expect(page.getByRole('dialog').getByRole('textbox').nth(1)).toHaveValue('checkout-and-payment')
  await page.locator('[data-create-feature]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 }).or(page.locator('main')).filter({ hasText: 'Checkout and payment' }).first()).toBeVisible()
})
