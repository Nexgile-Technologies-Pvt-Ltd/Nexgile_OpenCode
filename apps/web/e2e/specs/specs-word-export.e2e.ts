/**
 * SGN-3's **Download as Word or PDF** on the local stack (a fresh organisation per test, SPC-16's `specsTeam`), where
 * platform-api makes the files with its own child process and the bucket serves them.
 *
 * - A document: nothing is ticked at first, and the file holds the accepted text only; with everything ticked it holds the
 *   comment, the suggestion as tracked changes, and the tables of approvals and sources. A person the document is shared
 *   with gets the same file without the choice of approvals, and never another person's file.
 * - The same document as a PDF: its choice of the type, its words and marks, and letters that have no font.
 * - The Specs page with its filter, a spec's Repository line and the Product page; the notification of a page's file and
 *   the page it leads to; keyboard only, a file that failed and a refusal; 320 px.
 * - Comments back from a Word file (SGN-3.3): a reviewer without an account comments, answers and tracks changes in the
 *   file while the document changes; the list before anything is written, what is unsure or gone, what is added and by
 *   whom, the same file again, another document's file, refused files, a viewer, and 320 px.
 * - The Word template: a refused file, an upload whose style and header the next file has, what an Editor sees, and the
 *   built-in look again once it is removed.
 */
import { readFileSync } from 'node:fs'
import type { Download, Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { line, templateFile } from '../../../platform-api/src/doc-files/__tests__/template-fixtures.ts'
import { WordEditor } from '../../../platform-api/src/doc-files/__tests__/word-editor.ts'
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, openShown, specsPaths, test, userIdOf } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, openDocument, seedDocument, SPEC_NAME } from './support/spec-editor.ts'

const EDITOR = 'editor@wd.test'
const COMMENTER = 'commenter@wd.test'
const VIEWER = 'viewer@wd.test'
const OUTSIDER = 'outsider@wd.test'

const REQUIREMENTS = '# Requirements Document\n\n## Introduction\n\nThe shop takes cards. Refunds go back to the card.\n\n## Übersicht 概要\n\n| Card | Fee |\n| --- | ---: |\n| Visa | 1 % |\n'

const dialog = (page: Page) => page.locator('[data-settings-dialog="document-file"]')
const format = (page: Page, name: 'docx' | 'pdf') => page.locator(`[data-document-file-format="${name}"]`)
const start = (page: Page) => page.locator('[data-document-file-start]')
const tick = (page: Page, part: string) => page.locator(`[data-document-file-include="${part}"]`)
const makeRoute = /\/(documents\/[^/]+\/files|document-files)$/

/** What a downloaded Word file says: every part, and the text of the document. */
function wordFile(path: string) {
  const parts = unzipSync(readFileSync(path))
  const xml = (name: string) => (parts[name] ? strFromU8(parts[name]) : '')
  const words = (markup: string) => markup.replace(/<w:(?:instrText|delText)\b[^>]*>[^<]*<\/w:(?:instrText|delText)>/g, '').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
  const names = Object.keys(parts)
  const edges = names.filter(name => /header|footer/.test(name)).map(name => words(xml(name))).join('')
  return { names, xml, text: words(xml('word/document.xml')), comments: words(xml('word/comments.xml')), edges }
}

async function saved(page: Page, act: () => Promise<void>) {
  const download = page.waitForEvent('download', { timeout: 60_000 })
  await act()
  const done: Download = await download
  expect(await done.failure()).toBeNull()
  return { name: done.suggestedFilename(), path: (await done.path())! }
}

async function savedWord(page: Page, act: () => Promise<void>) {
  const { name, path } = await saved(page, act)
  return { name, ...wordFile(path) }
}

async function savedPdf(page: Page, act: () => Promise<void>) {
  const { name, path } = await saved(page, act)
  const { pages, stored, bookmarks } = await pdfFile(readFileSync(path))
  return { name, pages: pages.map(p => p.text.replace(/\s+/g, ' ')), bookmarks, stored }
}

test('a document as a Word file: the accepted text alone, then with comments, suggestions, approvals and sources; the same for a person it is shared with', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: OUTSIDER, orgRole: 'editor' },
  ])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'WD')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  const params = { orgId: team.orgId, documentId }
  const asEditor = clientOf(team, team.people[EDITOR]!)
  await asEditor.call('specs.comments.createThread', { params, body: { anchor: { type: 'quote', quote: { exact: 'takes cards', prefix: '', suffix: '' } }, body: 'Which cards?' } })
  await asEditor.call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: 'Refunds' } }, text: 'Paybacks' } })
  await clientOf(team).call('specs.shares.put', { params: { ...params, userId: userIdOf(team, OUTSIDER) }, body: { role: 'viewer' } })

  await openDocument(page, team, target, 'requirements')
  const button = page.locator('[data-document-action="doc-files.download"]')
  await expect(button).toHaveText(en('specs.docFiles.action'))
  await button.click()
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).locator('input[type="checkbox"]')).toHaveCount(4)
  await expect(dialog(page).locator('input[type="checkbox"]:checked')).toHaveCount(0)
  await expectNoSeriousViolations(page)

  const plain = await savedWord(page, () => start(page).click())
  expect(plain.name).toBe('dark-mode-toggle-requirements.docx')
  for (const words of ['The shop takes cards. Refunds go back to the card.', 'Übersicht 概要', 'Visa', 'Dark mode toggle']) expect(plain.text).toContain(words)
  expect(plain.names).not.toContain('word/comments.xml')
  expect(plain.xml('word/document.xml')).not.toMatch(/<w:(?:ins|del) /)
  expect(plain.text).not.toMatch(/Paybacks|Approvals|Which cards/)
  // the dialog has the file's name and a link for a second download
  await expect(dialog(page).locator('[data-document-file="ready"]')).toContainText(plain.name)
  expect((await savedWord(page, () => page.locator('[data-document-file-download]').click())).text).toBe(plain.text)
  await expectNoSeriousViolations(page)
  await page.locator('[data-document-file-close]').click()
  await expect(dialog(page)).toHaveCount(0)

  // everything, by keyboard
  await button.focus()
  await page.keyboard.press('Enter')
  for (const part of ['comments', 'suggestions', 'approvals', 'sources']) {
    await tick(page, part).focus()
    await page.keyboard.press('Space')
    await expect(tick(page, part)).toBeChecked()
  }
  await expect(dialog(page).locator('[data-document-file-names]')).toBeVisible()
  const whole = await savedWord(page, () => page.keyboard.press('Enter'))
  expect(whole.comments).toContain('Which cards?')
  const xml = whole.xml('word/document.xml')
  expect(xml).toMatch(/<w:ins [^>]*w:author="[^"]+"[^>]*>(?:(?!<\/w:ins>).)*Paybacks/)
  expect(xml).toMatch(/<w:del [^>]*>(?:(?!<\/w:del>).)*Refunds/)
  expect(whole.text).toContain(en('specs.docFiles.file.approvals.title'))
  expect(whole.text).toContain(en('specs.docFiles.file.sources.none'))
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(button).toBeFocused()

  // the person it is shared with: the same document, no choice of approvals, and no way to the owner's file
  const outsider = team.people[OUTSIDER]!
  await openShown(outsider.page, team, `/o/${team.orgSlug}/specs/shared/${documentId}`, outsider.page.locator('[data-editor-ready="true"]'))
  await outsider.page.locator('[data-document-action="doc-files.download"]').click()
  await expect(tick(outsider.page, 'comments')).toBeVisible()
  await expect(tick(outsider.page, 'approvals')).toHaveCount(0)
  const theirs = await savedWord(outsider.page, () => start(outsider.page).click())
  expect(theirs.text).toContain('The shop takes cards. Refunds go back to the card.')
  const mine = await clientOf(team).call('specs.documentFiles.createForDocument', { params, body: { format: 'docx' } })
  await expect(clientOf(team, outsider).call('specs.documentFiles.get', { params: { orgId: team.orgId, fileId: mine.id } })).rejects.toMatchObject({ status: 404 })
  await expect(clientOf(team, outsider).call('specs.documentFiles.createForDocument', { params, body: { format: 'docx', include: ['approvals'] } })).rejects.toMatchObject({ status: 403 })
})

test('a document as a PDF: chosen in the dialog, with its comment and suggestion; letters without a font are said, and Word still works', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'WF')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, REQUIREMENTS)
  await seedDocument(team, target.documents.design!, '# Design Document\n\nร้านค้ารับบัตร\n')
  const params = { orgId: team.orgId, documentId }
  const asEditor = clientOf(team, team.people[EDITOR]!)
  await asEditor.call('specs.comments.createThread', { params, body: { anchor: { type: 'quote', quote: { exact: 'takes cards', prefix: '', suffix: '' } }, body: 'Which cards?' } })
  await asEditor.call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: 'Refunds' } }, text: 'Paybacks' } })

  await openDocument(page, team, target, 'requirements')
  await page.locator('[data-document-action="doc-files.download"]').click()
  await expect(format(page, 'docx')).toBeChecked()
  await expect(dialog(page)).toContainText(en('specs.docFiles.include.suggestionsHint'))
  // by keyboard, as any group of radio buttons
  await format(page, 'docx').focus()
  await page.keyboard.press('ArrowDown')
  await expect(format(page, 'pdf')).toBeChecked()
  await expect(dialog(page)).toContainText(en('specs.docFiles.include.suggestionsHintPdf'))
  await expect(dialog(page)).toContainText(en('specs.docFiles.include.commentsHintPdf'))
  await tick(page, 'comments').check()
  await tick(page, 'suggestions').check()
  await expectNoSeriousViolations(page)
  const file = await savedPdf(page, () => start(page).click())
  expect(file.name).toBe('dark-mode-toggle-requirements.pdf')
  const [cover, text, comments] = file.pages
  expect(cover).toContain('Dark mode toggle')
  expect(cover).toContain(en('specs.docFiles.file.contents'))
  expect(text).toMatch(/The shop takes cards\[1\] ?\. RefundsPaybacks go back to the card\./)
  expect(text).toContain('Übersicht 概要')
  expect(comments).toContain('Which cards?')
  expect(file.bookmarks.map(b => b.title)).toEqual(['Requirements Document', en('specs.docFiles.file.comments')])
  expect(file.stored).toContain('<pdfuaid:part>1</pdfuaid:part>')
  await expect(dialog(page).locator('[data-document-file="ready"]')).toContainText(file.name)
  await page.locator('[data-document-file-close]').click()

  await openDocument(page, team, target, 'design')
  await page.locator('[data-document-action="doc-files.download"]').click()
  await format(page, 'pdf').check()
  await start(page).click()
  await expect(dialog(page).locator('[data-document-file="failed"]')).toHaveText(en('specs.docFiles.failed.noFont'))
  await format(page, 'docx').check()
  await expect(start(page)).toHaveText(en('specs.docFiles.again'))
  expect((await savedWord(page, () => start(page).click())).text).toContain('ร้านค้ารับบัตร')
})

test("the pages: the specs a filter shows, a spec's own file, the Product page's, and the notification that leads to it", async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  // the refusals below are answers the page shows
  consoleGuard.allow(makeRoute)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const project = await createProject(team, { name: 'Shop', key: 'WP', visibility: 'organisation' })
  const feature = await createSpec(team, project.id, { name: 'Sign in', type: 'feature' })
  await seedDocument(team, feature.documents.find(d => d.kind === 'requirements')!.id, '# Requirements Document\n\nMembers sign in with a link.\n')
  const bug = await createSpec(team, project.id, { name: 'Crash on save', type: 'bugfix' })
  await seedDocument(team, bug.documents.find(d => d.kind === 'bugfix')!.id, '# Bugfix Requirements Document\n\nSaving a draft crashes.\n')
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { kind: 'product', name: 'vision', title: 'Vision' } })
  await seedDocument(team, doc.id, '# Vision\n\nPay anyone.\n')

  const button = page.locator('[data-document-file-button="page"]')
  await openShown(page, team, specsPaths.project(team.orgSlug, 'WP'), page.locator('[data-spec-list][data-ready]'))
  await page.locator('[data-filter="type"]').selectOption('bugfix')
  await expect(page.locator('[data-spec-row]')).toHaveCount(1)
  await button.click()
  await page.locator('[data-document-file-module="specs"]').check()
  const shown = await savedWord(page, () => start(page).click())
  expect(shown.name).toBe('wp-specs.docx')
  expect(shown.text).toContain('Saving a draft crashes.')
  expect(shown.text).not.toContain('Members sign in')
  // its three documents
  for (const title of ['Crash on save', 'Bugfix Requirements Document', 'Fix Design', 'Implementation Plan']) expect(shown.text).toContain(title)
  await page.locator('[data-document-file-close]').click()
  await page.locator('[data-filter="type"]').selectOption('feature')
  await page.locator('[data-filter="phase"]').selectOption('bugfix')
  await expect(page.locator('[data-spec-row]')).toHaveCount(0)
  await expect(button).toBeDisabled()

  // a spec's own file, from its Repository line
  await openShown(page, team, specsPaths.spec(team.orgSlug, 'WP', feature.slug), page.locator('[data-document-file-button="spec"]'))
  await page.locator('[data-document-file-button="spec"]').click()
  const own = await savedWord(page, () => start(page).click())
  expect(own.name).toBe(`${feature.slug}.docx`)
  expect(own.text).toContain('Members sign in with a link.')
  await page.locator('[data-document-file-close]').click()

  // the Product page: a refusal is a sentence, then the file; its notification leads to the file's page
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'WP')}/product`, page.locator('[data-product-doc]'))
  await button.click()
  await page.route(makeRoute, route => route.fulfill({ status: 422, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: { code: 'limit_reached', message: 'x', requestId: 'req_e2e', details: { limit: 'document_files_unfinished', max: 5 } } }) }), { times: 1 })
  await start(page).click()
  await expect(dialog(page).getByRole('alert')).toHaveText(en('specs.docFiles.errors.unfinished', { max: 5 }))
  const product = await savedWord(page, () => start(page).click())
  expect(product.name).toBe('wp-product.docx')
  expect(product.text).toContain('Pay anyone.')
  await page.locator('[data-document-file-close]').click()

  const notified = async () => (await clientOf(team).call('me.notifications.list', { query: { limit: 50 } })).items.filter(n => n.type === 'specs.document_file.ready' && (n.payload as Record<string, unknown>).projectId === project.id)
  await expect.poll(async () => (await notified()).length).toBe(2)
  const [latest] = await notified()
  const fileId = String((latest!.payload as Record<string, unknown>).fileId)
  const filePage = `${specsPaths.project(team.orgSlug, 'WP')}/files/${fileId}`
  await page.locator('[data-notification-bell]').first().click()
  await page.locator(`[data-notification-item="${latest!.id}"]`).click()
  await expect(page).toHaveURL(new RegExp(`/specs/WP/files/${fileId}$`))
  await expect(page.locator('[data-document-file="ready"]')).toContainText('wp-product.docx')
  await expectNoSeriousViolations(page)
  expect((await savedWord(page, () => page.locator('[data-document-file-download]').click())).text).toBe(product.text)

  // nobody else has the page, and 320 px holds it
  const editor = team.people[EDITOR]!
  editor.consoleGuard.allow(/document-files\//)
  await openShown(editor.page, team, filePage, editor.page.locator('[data-document-file="gone"]'))
  await expect(editor.page.locator('[data-document-file-download]')).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 800 })
  await expect(page.locator('[data-document-file-download]')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)

  // a file that could not be made says why, and can be asked for again
  await page.setViewportSize({ width: 1280, height: 800 })
  await openShown(page, team, `${specsPaths.project(team.orgSlug, 'WP')}/product`, page.locator('[data-product-doc]'))
  await button.click()
  await page.route(/\/document-files\/[^/]+$/, async route => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), status: 'failed', failure: 'timeout', fileName: null, sizeBytes: null, finishedAt: new Date().toISOString() } })
  })
  await start(page).click()
  await expect(dialog(page).locator('[data-document-file="failed"]')).toHaveText(en('specs.docFiles.failed.timeout'))
  await expect(start(page)).toHaveText(en('specs.docFiles.again'))
  await page.unroute(/\/document-files\/[^/]+$/)
  await page.setViewportSize({ width: 320, height: 800 })
  const again = await savedWord(page, () => start(page).click())
  expect(again.name).toBe('wp-product.docx')
  const box = (await dialog(page).boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(320)
})

test('comments and tracked changes back from a Word file: shown first, then added where their words are', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: COMMENTER, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'editor' },
  ])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter', [VIEWER]: 'viewer' }, 'WR')
  const documentId = target.documents.requirements!
  const params = { orgId: team.orgId, documentId }
  await seedDocument(
    team,
    documentId,
    '# Requirements Document\n\n## Payment\n\nThe shop takes cards from every country.\n\nA session ends after 15 minutes without a click.\n\n## Refunds\n\nRefunds go back to the card within 5 days.\n\nPaper receipts are sent by post.\n',
  )
  const asEditor = clientOf(team, team.people[EDITOR]!)
  const quote = (exact: string) => ({ type: 'quote' as const, quote: { exact, prefix: '', suffix: '' } })
  const ours = await asEditor.call('specs.comments.createThread', { params, body: { anchor: quote('every country'), body: 'Really every one?' } })

  // the file goes out with our comment in it, and a reviewer works on it
  await openDocument(page, team, target, 'requirements')
  await page.locator('[data-document-action="doc-files.download"]').click()
  await tick(page, 'comments').check()
  const sent = readFileSync((await saved(page, () => start(page).click())).path)
  await page.locator('[data-document-file-close]').click()
  const buffer = Buffer.from(
    new WordEditor(sent, { author: 'Ben <Miller>', at: '2026-12-21T09:15:00Z' })
      .answer('Really every one?', 'Not from embargoed ones.')
      .comment('takes cards', 'Which cards? @[Olivia](user:1)', { answers: [{ text: 'Visa and Mastercard.', author: 'Cleo' }] })
      .comment('15 minutes', 'Our bank asks for 10.')
      .comment('Paper receipts', 'Does anyone still want these?')
      .replace('5 days', '3 days')
      .addParagraphs('Refunds go back', ['A refund is never paid in cash.'])
      .save(),
  )
  const file = { name: 'requirements (2).docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer }

  // meanwhile the document changes: one paragraph says something else, another is gone
  for (const [exact, text] of [
    ['ends after 15 minutes without', 'ends after 20 minutes or 15 minutes without'],
    ['Paper receipts are sent by post.', 'The app keeps every bill.'],
  ] as const) {
    const suggestion = await asEditor.call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact } }, text } })
    await asEditor.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  }

  const commenter = team.people[COMMENTER]!
  const at = commenter.page
  // the refused files below are answers the dialog shows
  commenter.consoleGuard.allow(/\/returned-file$/)
  const returned = at.locator('[data-settings-dialog="returned-file"]')
  const item = (words: string) => returned.locator('[data-returned-item]').filter({ hasText: words })
  const fromWord = at.locator('[data-comments-from-word]')
  const add = returned.locator('[data-returned-add]')
  await openDocument(at, team, target, 'requirements')
  await at.locator('[data-side-panel-tab="comments"]').click()
  await expect(fromWord).toHaveText(en('specs.docFiles.returned.button'))
  // by keyboard: the panel's button, then the file
  await fromWord.focus()
  await at.keyboard.press('Enter')
  await expect(returned).toContainText(en('specs.docFiles.returned.description'))
  await expectNoSeriousViolations(at)
  const input = returned.locator('[data-returned-file]')
  await input.setInputFiles({ ...file, name: 'requirements.pdf' })
  await expect(returned.getByRole('alert')).toHaveText(en('specs.docFiles.returned.refused.notWord'))
  await input.setInputFiles({ ...file, buffer: Buffer.from(new WordEditor(sent).part('word/vbaProject.bin', 'x').save()) })
  await expect(returned.getByRole('alert')).toHaveText(en('specs.docFiles.returned.refused.macros'))
  const chooser = at.waitForEvent('filechooser')
  await returned.locator('[data-returned-pick]').focus()
  await at.keyboard.press('Enter')
  await (await chooser).setFiles(file)

  // what is in it, and nothing is written yet
  await expect(returned.locator('[data-returned-item]')).toHaveCount(6)
  await expect(returned.getByRole('alert')).toHaveCount(0)
  await expect(returned.locator('[data-returned-notice="older"]')).toContainText('2 of ')
  await expect(item('Not from embargoed ones.')).toContainText(en('specs.docFiles.returned.place.answer'))
  await expect(item('Which cards?')).toHaveAttribute('data-returned-place', 'found')
  await expect(item('Which cards?')).toContainText('Ben <Miller> · ')
  await expect(item('Which cards?')).toContainText('Visa and Mastercard.')
  await expect(item('3 days')).toHaveAttribute('data-returned-as', 'suggestion')
  await expect(item('never paid in cash')).toHaveAttribute('data-returned-as', 'suggestion')
  await expect(item('anyone still want')).toHaveAttribute('data-returned-place', 'gone')
  const unsure = item('Our bank asks for 10.')
  await expect(unsure).toHaveAttribute('data-returned-place', 'unsure')
  await expect(unsure.getByRole('checkbox')).not.toBeChecked()
  await expect(returned.getByRole('checkbox', { checked: true })).toHaveCount(5)
  await expect(add).toHaveText(en('specs.docFiles.returned.add_other', { count: 5 }))
  await expectNoSeriousViolations(at)
  await at.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => returned.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= 320)).toBe(true)
  await at.setViewportSize({ width: 1280, height: 800 })
  const threads = async () => (await asEditor.call('specs.comments.listThreads', { params })).items
  const suggestions = async () => (await asEditor.call('specs.suggestions.list', { params, query: { status: 'pending' } })).items
  expect((await threads()).map(thread => thread.comments.length)).toEqual([1])
  expect(await suggestions()).toEqual([])

  // all but the unsure one
  await add.focus()
  await at.keyboard.press('Enter')
  const outcome = returned.locator('[data-returned-outcome]')
  await expect(outcome).toContainText(en('specs.docFiles.returned.done.comments_other', { count: 3 }))
  await expect(outcome).toContainText(en('specs.docFiles.returned.done.suggestions_other', { count: 2 }))
  await expectNoSeriousViolations(at)
  await returned.locator('[data-returned-close]').click()
  await expect(returned).toHaveCount(0)
  await expect(fromWord).toBeFocused()

  const written = await threads()
  expect(written.find(thread => thread.id === ours.id)!.comments.map(c => c.body)).toEqual(['Really every one?', 'Not from embargoed ones.'])
  const cards = written.find(thread => thread.comments[0]!.body.startsWith('Which cards?'))!
  expect(cards.anchor).toMatchObject({ type: 'range', quote: { exact: 'takes cards' } })
  expect(cards.comments.map(c => c.mentions)).toEqual([[], []])
  const name = cards.comments[0]!.authorName!
  const by = en('specs.comments.source.word', { name, author: 'Ben <Miller>' })
  expect(written.find(thread => thread.comments[0]!.body.includes('anyone still want'))!.anchor.type).toBe('document')
  await expect(at.locator('[data-comment-thread-author]').filter({ hasText: by })).toHaveCount(2)
  await at.locator(`[data-comment-thread-item="${cards.id}"]`).getByRole('button').click()
  await expect(at.locator('[data-comment-author]')).toHaveText([by, en('specs.comments.source.word', { name, author: 'Cleo' })])
  await expect(at.locator('[data-comment-word-at]').first()).toContainText('Dec 21, 2026')
  // the editor accepts the suggestions as any other
  await openDocument(page, team, target, 'requirements')
  await page.locator('[data-side-panel-tab="suggestions"]').click()
  await expect(page.locator('[data-suggestion-author]')).toHaveText([by, by])
  for (const suggestion of await suggestions()) await asEditor.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: suggestion.id } })
  await expect(editorContent(page)).toContainText('Refunds go back to the card within 3 days.')
  await expect(editorContent(page)).toContainText('A refund is never paid in cash.')

  // the same file again has the one that was left out; now it is added too, and then there is nothing
  await fromWord.click()
  await input.setInputFiles(file)
  await expect(returned.locator('[data-returned-item]')).toHaveCount(1)
  await expect(returned.locator('[data-returned-notice="already"]')).toBeVisible()
  await expect(add).toBeDisabled()
  await unsure.getByRole('checkbox').check()
  await add.click()
  await expect(outcome).toContainText(en('specs.docFiles.returned.done.comments_one', { count: 1 }))
  await returned.locator('[data-returned-close]').click()
  await fromWord.click()
  await input.setInputFiles(file)
  await expect(returned.locator('[data-returned-nothing]')).toBeVisible()
  await at.keyboard.press('Escape')
  await expect(returned).toHaveCount(0)
  expect(await threads()).toHaveLength(4)

  // on another document of the spec it says where the file is from
  await openDocument(at, team, target, 'design')
  await at.locator('[data-side-panel-tab="comments"]').click()
  await fromWord.click()
  await input.setInputFiles({ ...file, buffer: Buffer.from(new WordEditor(sent).comment('Refunds go back', 'How?').save()) })
  await expect(returned.locator('[data-returned-notice="other"]')).toContainText(`${SPEC_NAME}: `)
  await expect(returned.locator(`[data-returned-document="${documentId}"]`)).toContainText('How?')
  await at.keyboard.press('Escape')

  // who may not comment brings nothing back
  const viewer = team.people[VIEWER]!
  await openDocument(viewer.page, team, target, 'requirements')
  await viewer.page.locator('[data-side-panel-tab="comments"]').click()
  await expect(viewer.page.locator('[data-comments-list]')).toBeVisible()
  await expect(viewer.page.locator('[data-comments-from-word]')).toHaveCount(0)
  await expect(clientOf(team, viewer).call('specs.returnedFiles.read', { params }, { rawBody: { contentType: file.mimeType, bytes: buffer } } as never)).rejects.toMatchObject({ status: 403 })
})

test("the organisation's Word template: refused, uploaded, used, read by an Editor, and removed", async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/\/word-template\?/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, {}, 'WT')
  await addProjectMember(team, target.project.id, EDITOR, 'editor')
  await seedDocument(team, target.documents.design!, '# House design\n\nSome text.\n')
  const settings = `${specsPaths.project(team.orgSlug, 'WT')}/settings/templates`
  const section = page.locator('[data-word-template-settings]')
  const input = page.locator('[data-word-template-file]')
  const make = async () => {
    await openDocument(page, team, target, 'design')
    await page.locator('[data-document-action="doc-files.download"]').click()
    return savedWord(page, () => start(page).click())
  }

  await openShown(page, team, settings, page.locator('[data-word-template-settings="ready"]'))
  await expect(section).toContainText(en('specs.docFiles.template.none'))
  await expect(section).toContainText('{{title}}')
  await input.setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') })
  await expect(section.getByRole('alert')).toHaveText(en('specs.docFiles.template.refused.notWord'))
  await input.setInputFiles({ name: 'macros.docx', mimeType: 'application/octet-stream', buffer: Buffer.from(templateFile({ parts: { 'word/vbaProject.bin': new Uint8Array(3) } })) })
  await expect(section.getByRole('alert')).toHaveText(en('specs.docFiles.template.refused.macros'))
  await expect(section).toContainText(en('specs.docFiles.template.none'))

  await input.setInputFiles({ name: 'House style.dotx', mimeType: '', buffer: Buffer.from(templateFile({ header: line('ACME · {{title}}'), body: line('The text of the last plan') })) })
  await expect(section).toContainText(en('specs.docFiles.template.saved'))
  await expect(page.locator('[data-word-template="House style.dotx"]')).toContainText('Quote')
  await expect(page.locator('[data-word-template-header="true"]')).toBeVisible()
  await expectNoSeriousViolations(page)

  const styled = await make()
  expect(styled.xml('word/document.xml')).toContain('<w:pStyle w:val="berschrift1"/>')
  expect(styled.xml('word/styles.xml')).toContain('AA0000')
  expect(styled.edges).toContain('ACME · Dark mode toggle: ')
  expect(styled.text).not.toContain('last plan')

  // an Editor reads which one it is and changes nothing
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, settings, editor.locator('[data-word-template="House style.dotx"]'))
  await expect(editor.locator('[data-word-template-settings]')).toContainText(en('specs.docFiles.template.readOnly'))
  await expect(editor.locator('[data-word-template-upload], [data-word-template-remove]')).toHaveCount(0)
  await expect(clientOf(team, team.people[EDITOR]!).call('specs.wordTemplate.delete', { params: { orgId: team.orgId } })).rejects.toMatchObject({ status: 403 })

  await openShown(page, team, settings, page.locator('[data-word-template="House style.dotx"]'))
  await page.locator('[data-word-template-remove]').click()
  await page.locator('[data-word-template-remove-confirm]').click()
  await expect(section).toContainText(en('specs.docFiles.template.removed'))
  await expect(section).toContainText(en('specs.docFiles.template.none'))
  const plain = await make()
  expect(plain.xml('word/document.xml')).toContain('<w:pStyle w:val="Heading1"/>')
  expect(plain.edges).not.toContain('ACME')
})
