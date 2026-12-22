/**
 * LNG-2 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): both searches in the language a text
 * is written in.
 *
 * - The Knowledge page: a German, a Japanese and an English note become Ready with their language under their names;
 *   `Rechnung` finds "Rechnungen" and 請求書 is found inside a sentence. The English note quotes a German line, which
 *   `Mahnung` does not find until its language is corrected to German; "As found" takes the correction away again. The
 *   form works with the keyboard alone (Escape closes it, the cursor goes back to Change), a save the server refuses
 *   says why and keeps the choice, and a Viewer reads the language with no Change. axe with the form open; 320 px.
 * - Search in Specs: a document with a Japanese and a German section. The box marks exactly 請求書 in the sentence and
 *   "Rechnungen" for `Rechnung`, and Enter opens the section with the Japanese word marked in the editor.
 */
import type { Page } from '@playwright/test'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, createProject, expect, openShown, specsPaths, test, type GuardedTeam } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, seedDocument } from './support/spec-editor.ts'

const VIEWER = 'viewer@acme.test'
/** A note is Ready, or read again in another language, within this on the local stack. */
const READY_MS = 60_000

const GERMAN = `# Buchhaltung

Die Rechnungen werden vor dem Versand von der Buchhaltung geprüft und danach zehn Jahre lang aufbewahrt. Wer eine
Erstattung freigibt, trägt den Grund in das Protokoll ein, damit die Prüfung am Ende des Jahres ihn findet. Ohne diesen
Eintrag wird der Betrag nicht ausgezahlt, und der Kunde bekommt eine Nachricht mit der Bitte um Geduld.
`
const JAPANESE = `# 経理

顧客に送る前に、経理の担当者が請求書を確認します。確認が終わった書類は十年間保存し、監査のときにすぐ出せるようにします。
返金を認めた人は、その理由を記録に残してください。
`
const ENGLISH = `# Letters

These are the letters we send when a customer has not paid. The first one is friendly and goes out after two weeks, the
second one names a date, and the last one is written by the legal team. The German text of the second letter is quoted
below, because the office in Berlin sends it as it is: "Mahnungen".
`

const row = (page: Page, name: string) => page.locator('[data-knowledge-file]').filter({ has: page.locator('[data-knowledge-name]', { hasText: name }) })
const language = (page: Page, name: string) => row(page, name).locator('[data-knowledge-language-shown]')
const hits = (page: Page) => page.locator('[data-knowledge-hit]')

async function writeNote(page: Page, name: string, text: string) {
  await page.locator('[data-knowledge-note-toggle]').click()
  await page.locator('[data-knowledge-note-name]').fill(name)
  await page.locator('[data-knowledge-note-text]').fill(text)
  await page.locator('[data-knowledge-note-save]').click()
  await expect(row(page, name)).toHaveAttribute('data-knowledge-file-status', 'ready', { timeout: READY_MS })
}

async function search(page: Page, words: string) {
  await page.locator('[data-knowledge-search]').fill(words)
  const answered = page.waitForResponse((r) => r.url().includes('/knowledge/search?'))
  await page.locator('[data-knowledge-search-submit]').click()
  expect((await answered).status()).toBe(200)
  await expect(page.locator('[data-knowledge-hits], [data-knowledge-no-hits]')).toBeVisible()
}

/** Searches until the first hit is of `file`, or there is none (null): a correction is read by a job. */
async function searchUntil(page: Page, words: string, file: string | null) {
  await expect(async () => {
    await search(page, words)
    if (file === null) await expect(hits(page)).toHaveCount(0, { timeout: 500 })
    else await expect(hits(page).first()).toContainText(file, { timeout: 500 })
  }).toPass({ timeout: READY_MS, intervals: [2_500] })
}

async function openKnowledge(page: Page, team: GuardedTeam & { orgSlug: string }, key: string) {
  await openShown(page, team, `${specsPaths.project(team.orgSlug, key)}/knowledge`, page.locator('[data-knowledge-panel]'))
}

test('the Knowledge search finds German forms and Japanese inside a sentence; a file\'s language can be corrected and taken back', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Languages', key: 'LN' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  // where the machine has the model of LNG-1, the search also finds what means the same: this is about the words
  await setFlag('specs.knowledge_meaning', '--deny-org', team.orgSlug)
  await openKnowledge(page, team, project.key)
  await writeNote(page, 'buchhaltung.md', GERMAN)
  await writeNote(page, 'keiri.md', JAPANESE)
  await writeNote(page, 'letters.md', ENGLISH)
  await expect(language(page, 'buchhaltung.md')).toHaveText(en('specs.knowledge.language.found', { language: 'German' }))
  await expect(language(page, 'keiri.md')).toHaveText(en('specs.knowledge.language.found', { language: 'Japanese' }))
  await expect(language(page, 'letters.md')).toHaveText(en('specs.knowledge.language.found', { language: 'English' }))

  // another form of a German word; a Japanese word in the middle of a sentence; English as before
  await search(page, 'Rechnung')
  await expect(hits(page)).toHaveCount(1)
  await expect(hits(page).first()).toContainText('buchhaltung.md')
  await search(page, '請求書')
  await expect(hits(page)).toHaveCount(1)
  await expect(hits(page).first()).toContainText('keiri.md')
  await search(page, 'customers letter')
  await expect(hits(page).first()).toContainText('letters.md')

  // the German word quoted in the English note is found once the note is searched in German
  await search(page, 'Mahnung')
  await expect(hits(page)).toHaveCount(0)
  const letters = row(page, 'letters.md')
  const change = letters.locator('[data-knowledge-language-change]')
  const choice = letters.locator('[data-knowledge-language-choice]')
  await change.focus()
  await page.keyboard.press('Enter')
  await expect(choice).toBeFocused()
  await expect(choice.locator('option').first()).toHaveText(en('specs.knowledge.language.asFound', { language: 'English' }))
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(choice).toHaveCount(0)
  await expect(change).toBeFocused()

  // a save the server refuses: its sentence, and the choice stays
  await change.click()
  await choice.selectOption('de')
  consoleGuard.allow(/status of 503/)
  const update = /\/knowledge\/[0-9a-f-]{36}$/
  await page.route(update, (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Unavailable', requestId: 'req_e2e' } }) }))
  await letters.locator('[data-knowledge-language-save]').click()
  await expect(letters.locator('[data-knowledge-language-error]')).toBeVisible()
  await expect(choice).toHaveValue('de')
  await page.unroute(update)
  await letters.locator('[data-knowledge-language-save]').click()
  await expect(language(page, 'letters.md')).toHaveText(en('specs.knowledge.language.chosen', { language: 'German' }))
  await expect(page.locator('[data-knowledge-announcement]')).toHaveText(en('specs.knowledge.announce.language', { name: 'letters.md', language: 'German' }))
  await expect(change).toBeFocused()
  await searchUntil(page, 'Mahnung', 'letters.md')

  // it is still German after a reload; "As found" is English again
  await openKnowledge(page, team, project.key)
  await expect(language(page, 'letters.md')).toHaveText(en('specs.knowledge.language.chosen', { language: 'German' }))

  // a Viewer reads it, with no Change, at 320 px too
  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize({ width: 320, height: 800 })
  await openKnowledge(viewer, team, project.key)
  await expect(language(viewer, 'letters.md')).toHaveText(en('specs.knowledge.language.chosen', { language: 'German' }))
  await expect(viewer.locator('[data-knowledge-language-change]')).toHaveCount(0)
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)

  await page.setViewportSize({ width: 320, height: 800 })
  await change.click()
  await expect(choice).toHaveValue('de')
  await expectNoSeriousViolations(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await page.screenshot({ path: test.info().outputPath('language-320.png') })
  await choice.selectOption('')
  await letters.locator('[data-knowledge-language-save]').click()
  await expect(language(page, 'letters.md')).toHaveText(en('specs.knowledge.language.found', { language: 'English' }))
  await searchUntil(page, 'Mahnung', null)
})

test('Search in Specs marks the right characters in Japanese and the German form, and opens the section with the word marked', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'SL')
  await seedDocument(team, target.documents.requirements!, `# Requirements\n\n${JAPANESE.replace('# ', '## ')}\n${GERMAN.replace('# ', '## ')}`)
  await platformScript(['scripts/specs-search-reindex.ts', '--project', target.project.id, '--restart'])

  await openShown(page, team, specsPaths.project(team.orgSlug, 'SL'), page.locator('[data-search-input]'))
  const box = page.locator('[data-search-input]')
  const options = page.locator('[data-search-option]')
  await box.fill('Rechnung')
  await expect(options).toHaveCount(1)
  await expect(options.first()).toContainText('Buchhaltung')
  await expect(options.first().locator('mark')).toHaveText(['Rechnungen'])

  await box.fill('請求書')
  await expect(options.first()).toContainText('経理')
  await expect(options).toHaveCount(1)
  await expect(options.first().locator('mark')).toHaveText(['請求書'])
  await expect(options.first()).toContainText('担当者が請求書を確認します')
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('search-japanese.png') })
  await box.press('ArrowDown')
  await box.press('Enter')
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(editorContent(page).locator('mark.spec-search-hit')).toHaveText(['請求書'])

  // the search page, with the same marks
  await openShown(page, team, `${specsPaths.home(team.orgSlug)}/search?q=${encodeURIComponent('請求書')}`, page.locator('[data-search-group="document"]'))
  await expect(page.locator('[data-search-group="document"] mark')).toHaveText(['請求書'])
})
