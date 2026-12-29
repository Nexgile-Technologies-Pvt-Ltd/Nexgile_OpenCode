/**
 * One project whose documents are in more than one language (#1955's corner case "documents in two languages") on the local
 * stack, a fresh organisation, the new screens. What each language needs has tests of its own (`specs-criteria-language`,
 * `specs-search-languages`, `specs-code-in-other-languages`); this one walks through a project that writes German, with a
 * French design and an English requirements document in it:
 *
 * - Each document, a comment and a knowledge file say their language to the browser, so that a screen reader reads them out
 *   in it and the browser checks their spelling in it; an English page that turns German while somebody writes says so too.
 * - A name with ä, ß or é has a readable address, and a word of 67 letters fits a phone.
 * - A file whose name a Mac wrote ("ö" as two characters) is a new version of the file that is there, and the message says so.
 * - A new term starts in German and is hinted at in its plural; a word a document defines goes on the list in German.
 * - What somebody writes is found with and without its marks.
 * - The published page and the downloaded file have the names as they are written.
 */
import type { Page } from '@playwright/test'
import { slugifySpecName } from '@nexgile/spec-model/spec-names'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { commentsBeside, openPanel } from './support/side-panel.ts'
import { runDocumentAction } from './support/document-actions.ts'
import { savedWord } from './support/document-files.ts'
import { addFiles, barTitle, DESK, noWiderThanScreen, READ_MS, stripOf } from './support/knowledge-shop.ts'
import { chosenPlace, ownPlace } from './support/own-place.ts'
import { editorContent, openDocument, seedDocuments, untilStored } from './support/spec-editor.ts'
import { clientOf, createProject, createSpec, expect, openShown, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

/** 67 letters: longer than a line of a phone. */
const LONG = 'Straßengüterverkehrsgenehmigungsverfahrensbeschleunigungsverordnung'
const NAME = 'Rückerstattung über die Straßenkasse'
const GERMAN = `# Anforderungen: Rückerstattung

## Einleitung

Wer im Laden bezahlt hat, bekommt das Geld auf demselben Weg zurück. Siehe [Größen und Maße](#anforderung-2-größen-und-maße).

## Begriffe

- **Quittung**: der Beleg, den die Kasse nach dem Bezahlen druckt.

## Anforderungen

### Anforderung 1: Rückerstattung

**User Story:** Als Käuferin möchte ich mein Geld zurück, damit ich nicht draufzahle.

#### Akzeptanzkriterien

1. WENN eine Käuferin binnen 14 Tagen zurücktritt, MUSS DAS SYSTEM alle Rückzahlungen am selben Tag veranlassen.

### Anforderung 2: Größen und Maße

**User Story:** Als Prüfer möchte ich die Größen sehen, damit ich entscheiden kann.

#### Akzeptanzkriterien

1. DAS SYSTEM MUSS Größen in Zentimetern anzeigen.
`
const FRENCH = `# Conception : ${NAME}

## Vue d’ensemble

Le service de paiement rend l’argent à la cliente et garde une trace de chaque remboursement dans la base.
`
const ENGLISH = `# Requirements Document

## Introduction

The money goes back to the customer by bank transfer, and the shop keeps the record of it.
`
const HANDBOOK = '# Handbuch\n\nKunden dürfen Waren binnen 14 Tagen zurückgeben. Die Buchhaltung in der Königstraße entscheidet über höhere Beträge.\n'

/** The language the browser and a screen reader take the text of an element to be in. */
const languageOf = (page: Page, selector: string) => page.locator(selector).first().evaluate((element) => element.closest('[lang]')?.getAttribute('lang') ?? null)
const expectLanguage = (page: Page, selector: string, lang: string) => expect.poll(() => languageOf(page, selector), { timeout: 10_000 }).toBe(lang)
const TEXT = '[data-spec-editor-content]'

const md = (name: string, text: string) => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(text) })

test('a project that writes German, with French and English documents in it', async ({ page, browser, specsTeam }) => {
  test.setTimeout(420_000)
  const team = await specsTeam(browser, [])
  await setNewScreens(team, true)
  await page.setViewportSize(DESK)
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Größenprüfung – Zürich', key: 'GP' })
  const at = { orgId: team.orgId, projectId: project.id }
  const base = specsPaths.project(team.orgSlug, 'GP')
  const standard = await client.call('specs.writingStandard.get', { params: at })
  await client.call('specs.writingStandard.put', { params: at, body: { requirementIds: standard.requirementIds, terminology: standard.terminology, behaviourRules: standard.behaviourRules, language: 'de' } })
  const change = (name: string) => createSpec(team, project.id, { name, type: 'feature', flow: 'requirements-first' })
  const [spec, other, long] = [await change(NAME), await change('Refund by bank transfer'), await change(LONG)]
  await client.call('specs.projectDocs.create', { params: at, body: { kind: 'feature', name: slugifySpecName(LONG), title: LONG } })
  const documentOf = (of: typeof spec, kind: string) => of.documents.find((document) => document.kind === kind)!.id
  const requirements = documentOf(spec, 'requirements')
  await seedDocuments(team, [
    { document: requirements, markdown: GERMAN },
    { document: documentOf(spec, 'design'), markdown: FRENCH },
    { document: documentOf(other, 'requirements'), markdown: ENGLISH },
    { document: documentOf(long, 'requirements'), markdown: `# Anforderungen: ${LONG}\n\n## Einleitung\n\nDie ${LONG} gilt für alle, und sie ist nicht freiwillig.\n\n| ${LONG} | Maß |\n| --- | --- |\n| Größe | 5 |\n` },
  ])
  const target = { project, spec }

  await test.step('the address is readable, and each document says its language', async () => {
    expect(spec.slug).toBe('ruckerstattung-uber-die-strassenkasse')
    await openDocument(page, team, target, 'requirements')
    await expectLanguage(page, TEXT, 'de')
    await openDocument(page, team, target, 'design')
    await expectLanguage(page, TEXT, 'fr')
    await openDocument(page, team, { project, spec: other }, 'requirements')
    await expectLanguage(page, TEXT, 'en')
  })

  await test.step('a comment is in the language it was written in, whatever that of the page is', async () => {
    await client.call('specs.comments.createThread', { params: { orgId: team.orgId, documentId: documentOf(other, 'requirements') }, body: { anchor: { type: 'quote', quote: { exact: 'by bank transfer', prefix: '', suffix: '' } }, body: 'Gilt das auch für die Schweiz, und wer entscheidet das?' } })
    await commentsBeside(page)
    await expectLanguage(page, '[data-comment-snippet]', 'de')
    await page.locator('[data-comment-thread-item] button').click()
    await expectLanguage(page, '[data-comment-body]', 'de')
    await expectLanguage(page, TEXT, 'en')
  })

  await test.step('a text that turns German while somebody writes says so', async () => {
    const design = documentOf(other, 'design')
    await seedDocuments(team, [{ document: design, markdown: '# Architektur\n\nThe shop.\n' }])
    await openDocument(page, team, { project, spec: other }, 'design')
    await editorContent(page).locator('p', { hasText: 'The shop.' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Das Café prüft die Größe auf dem Server, und das Ergebnis wird in der Datenbank gespeichert.')
    await expectLanguage(page, TEXT, 'de')
    await untilStored(team, design, (markdown) => markdown.includes('Das Café prüft'), 'the German sentence')
  })

  await test.step('what was written is found with and without its marks', async () => {
    for (const words of ['cafe', 'Café', 'Groesse', 'GRÖSSE']) {
      await expect(async () => {
        await openShown(page, team, `${specsPaths.home(team.orgSlug)}/search?q=${encodeURIComponent(words)}`, page.locator('main'))
        await expect(page.locator('main')).toContainText('Das Café prüft die Größe', { timeout: 3_000 })
      }, `the search for ${words}`).toPass({ timeout: 60_000, intervals: [2_000] })
    }
  })

  await test.step('a file whose name a Mac wrote is a new version of the one that is there, and the message says so', async () => {
    await openShown(page, team, `${base}/knowledge`, page.locator('[data-knowledge-tree="ready"]'))
    await addFiles(page, [md('Handbuch Größen & Maße.md', HANDBOOK)])
    await expect(stripOf(page)).toContainText(en('specs.knowledge.strip.added_one', { count: 1 }))
    await page.locator('[data-knowledge-file-input]').setInputFiles([md('Handbuch Größen & Maße.md'.normalize('NFD'), `${HANDBOOK}\nNeu: Umtausch nur mit Quittung.\n`), md('Preise.md', '# Preise\n\nDie Preise gelten für das ganze Jahr und werden nicht erhöht.\n')])
    await expect(page.locator('[data-knowledge-added]')).toHaveAttribute('data-knowledge-added', '2', { timeout: READ_MS })
    await expect(page.locator('[data-knowledge-added-updated="1"]')).toHaveText(en('specs.knowledge.strip.updated_one', { count: 1 }))
    await expect(stripOf(page)).toContainText(en('specs.knowledge.strip.added_one', { count: 1 }))
    await expect(page.locator('[data-knowledge-added-reading]')).toHaveCount(0, { timeout: READ_MS })
    await expectNoSeriousViolations(page)
    await page.locator('[data-knowledge-added-file]', { hasText: 'Handbuch' }).click()
    await expect(barTitle(page)).toContainText('Handbuch Größen & Maße.md')
    await expectLanguage(page, '[data-knowledge-text-view]', 'de')
    await expect(page.locator('[data-knowledge-text-view]')).toContainText('Neu: Umtausch nur mit Quittung.')
  })

  await test.step('a new term starts in German; a word that a document defines goes on the list in German', async () => {
    await openShown(page, team, `${base}/settings/terms`, page.locator('[data-terms-count]'))
    const field = (name: string) => page.locator(`[data-term-form] [data-term-field="${name}"]`)
    await page.locator('[data-term-add]').click()
    await expect(field('language')).toHaveValue('de')
    await field('term').fill('Rückerstattung')
    await field('avoid').fill('Rückzahlung')
    await page.locator('[data-term-save="add"]').click()
    const row = (term: string) => page.locator(`[data-term-row="${term}"]`)
    await expect(row('Rückerstattung')).toContainText(en('specs.terms.language.de'))
    await page.locator('[data-term-word="Quittung"] [data-term-use-meaning]').click()
    await expect(row('Quittung')).toContainText(en('specs.terms.language.de'))
    await expectNoSeriousViolations(page)
  })

  await test.step('the plural of a word not to use is found in the text', async () => {
    await openDocument(page, team, target, 'requirements')
    await openPanel(page, 'checks')
    await expect(page.locator('[data-checks-panel] [data-check-code="SPEC_TERM"]')).toContainText(en('specs.terms.checks.avoid', { found: 'Rückzahlungen', term: 'Rückerstattung' }), { timeout: 15_000 })
  })

  await test.step('the downloaded file: a readable name, the text and its title as they are written, German for Word', async () => {
    await runDocumentAction(page, 'doc-files.download')
    const file = await savedWord(page, () => page.locator('[data-document-file-start]').click())
    expect(file.name).toBe('ruckerstattung-uber-die-strassenkasse-requirements.docx')
    expect(file.text).toContain('Als Prüfer möchte ich die Größen sehen')
    expect(file.xml('docProps/core.xml')).toContain(`<dc:title>${NAME}: Requirements</dc:title>`)
    expect(file.xml('word/styles.xml')).toMatch(/<w:lang w:val="de-DE"/)
    await page.locator('[data-document-file-close]').click()
  })

  await test.step('the published page has the name, and its link goes to the heading with its marks', async () => {
    const place = await ownPlace('Freigaben für Zürich')
    await chosenPlace(team, project.id, place)
    const params = { orgId: team.orgId, specId: spec.id }
    const { revision } = (await client.call('specs.approvals.get', { params })).phases.find((phase) => phase.phase === 'requirements')!
    await client.call('specs.phases.approve', { params: { ...params, phase: 'requirements' }, body: { revision: revision! } })
    const published = async () => (await client.call('specs.publication.get', { params })).documents[0]?.url ?? null
    await expect.poll(published, { timeout: 90_000, intervals: [1_000] }).not.toBeNull()
    const there = (await place.page((await published())!))!
    expect(there.title).toBe(`${NAME}: Requirements`)
    expect(there.body).toContain('<ac:link ac:anchor="anforderung-2-größen-und-maße">')
    expect(there.body).toContain('<ac:parameter ac:name="">anforderung-2-größen-und-maße</ac:parameter>')
  })

  await test.step('a word of 67 letters fits a phone', async () => {
    await page.setViewportSize({ width: 320, height: 800 })
    for (const path of [`${base}/s/${long.slug}/requirements`, `${base}/s/${long.slug}/plan`, `${base}/contents`, `${base}/features`, base]) {
      await openShown(page, team, path, page.locator('main').getByText(LONG).filter({ visible: true }).first())
      await noWiderThanScreen(page)
    }
    await expectNoSeriousViolations(page)
  })
})
