/**
 * SGN-3 in the web app: what may go into the file of each target, the requests the real platform client sends, the
 * sentences of every refusal and failure, how often a file is looked at, and what the dialog, the progress and the
 * template section show. What needs a browser (the polling, the download, the upload) is in specs-word-export.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { DOCUMENT_FILE_FAILURES, DOCUMENT_FILE_FORMATS, DOCUMENT_FILE_LIMITS, WORD_TEMPLATE_LIMITS, WORD_TEMPLATE_REFUSALS, type DocumentFileFormat, type DocumentFilePart, type SpecDocumentFile, type WordTemplate } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../../shell/platform'
import { en, ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { refusedFile, templateProblem, WordTemplateFacts } from '../../templates/WordTemplateSettings'
import { documentFileShown } from '..'
import { FileChoices } from '../DocumentFileDialog'
import { FileProgress } from '../FileProgress'
import { canHoldRules, OldSystemRulesLine, systemToPublish } from '../OldSystemRules'
import { askForFile, failureKey, fileDownloadPath, fileProblem, partsAtFirst, partsFor, refusedAtOnce, variantsOf, type FileTarget } from '../model'
import { SLOWEST_LOOK_MS, waitBefore } from '../useDocumentFile'

const DOCUMENT_ID = '00000000-0000-4000-8000-000000000701'
const SPEC_ID = '00000000-0000-4000-8000-000000000702'
const FILE_ID = '00000000-0000-4000-8000-000000000703'
const KEY = '00000000-0000-4000-8000-000000000704'

const document = (kind: Extract<FileTarget, { of: 'document' }>['kind'], shared = false): FileTarget => ({ of: 'document', documentId: DOCUMENT_ID, projectId: PROJECT_ID, kind, shared })
const SPEC: FileTarget = { of: 'spec', specId: SPEC_ID, projectId: PROJECT_ID }
const CUTOVER = { of: 'cutover', projectId: PROJECT_ID, planId: '00000000-0000-4000-8000-000000000706' } as const satisfies FileTarget
const PARITY: FileTarget = { of: 'parity', projectId: PROJECT_ID, planId: '00000000-0000-4000-8000-000000000705' }
const SPECS_PAGE: FileTarget = { of: 'page', projectId: PROJECT_ID, modules: ['requirements', 'specs'] }

const file = (overrides: Partial<SpecDocumentFile> = {}): SpecDocumentFile => ({
  id: FILE_ID,
  projectId: PROJECT_ID,
  format: 'docx',
  include: [],
  status: 'queued',
  failure: null,
  fileName: null,
  sizeBytes: null,
  documents: null,
  picturesLeftOut: null,
  createdAt: '2026-12-22T10:00:00.000Z',
  finishedAt: null,
  expiresAt: '2026-12-29T10:00:00.000Z',
  ...overrides,
})

/** The real client over a `fetch` that records each request. */
function client(answer: () => Response) {
  const sent: { path: string; body: unknown }[] = []
  const c = createWebPlatformClient({
    onUnauthorized: () => {},
    fetch: async (url, init) => {
      sent.push({ path: new URL(url, 'http://localhost:5180').pathname, body: JSON.parse(String(init?.body)) })
      return answer()
    },
  })
  return { client: c, sent }
}
const json = (value: unknown, status: number) => () => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const refusal = (status: number, code: string, details?: unknown) => json({ error: { code, message: `${code} (test)`, requestId: 'req_test_1', ...(details ? { details } : {}) } }, status)
const errorOf = (answer: () => Response, target: FileTarget = SPEC) => askForFile(client(answer).client, ORG_ID, target, { format: 'docx', include: [] }, KEY).catch((e: unknown) => e)

describe('what can be put in', () => {
  test('approvals where there are specs and the person is in the project; sources where there are requirements; what the code does today for the people of the project', () => {
    const everything = ['comments', 'suggestions', 'approvals', 'sources', 'code_today'] as const
    expect(partsFor(SPEC)).toEqual(everything)
    expect(partsFor(SPECS_PAGE)).toEqual(everything)
    expect(partsFor(document('requirements'))).toEqual(everything)
    expect(partsFor(document('bugfix'))).toEqual(everything)
    expect(partsFor(document('design'))).toEqual(['comments', 'suggestions', 'approvals', 'code_today'])
    expect(partsFor(document('tasks'))).toEqual(['comments', 'suggestions', 'approvals'])
    expect(partsFor(document('requirements', true))).toEqual(['comments', 'suggestions', 'sources'])
    for (const kind of ['product', 'system_design', 'feature'] as const) expect(partsFor(document(kind))).toEqual(['comments', 'suggestions', 'code_today'])
    expect(partsFor(document('steering'))).toEqual(['comments', 'suggestions'])
    expect(partsFor(document('feature', true))).toEqual(['comments', 'suggestions'])
    for (const module of ['product', 'design'] as const) expect(partsFor({ of: 'page', projectId: PROJECT_ID, modules: [module] })).toEqual(['comments', 'suggestions', 'code_today'])
    // a parity plan is a list, and all of it; so is a plan for a switch-over (RPL-5)
    for (const list of [PARITY, CUTOVER]) expect(partsFor(list)).toEqual([])
    // at first a file has the text, and where the code does something else
    expect([SPEC, SPECS_PAGE, document('feature'), document('requirements', true), document('steering'), PARITY].map((target) => [...partsAtFirst(target)])).toEqual([['code_today'], ['code_today'], ['code_today'], [], [], []])
  })
})

test('the toolbar has the button while the switch is on, and never on a knowledge note', () => {
  const on = () => true
  expect(documentFileShown({ orgId: ORG_ID, kind: 'design' }, on)).toBe(true)
  expect(documentFileShown({ orgId: ORG_ID, kind: 'design' }, () => false)).toBe(false)
  expect(documentFileShown({ orgId: ORG_ID, kind: 'knowledge' }, on)).toBe(false)
  expect(documentFileShown({ orgId: ORG_ID, kind: 'contract' }, on)).toBe(false)
})

describe('the request', () => {
  test('names the document, the spec, the parity plan, the switch-over and its run, or the page with its filter, and only what was ticked', async () => {
    const { client: c, sent } = client(json(file(), 202))
    expect(await askForFile(c, ORG_ID, document('design'), { format: 'docx', include: [] }, KEY)).toEqual(file())
    await askForFile(c, ORG_ID, SPEC, { format: 'pdf', include: ['comments', 'approvals'] }, KEY)
    await askForFile(c, ORG_ID, SPECS_PAGE, { format: 'docx', include: [], module: 'specs' }, KEY)
    await askForFile(c, ORG_ID, { ...SPECS_PAGE, specIds: [SPEC_ID] }, { format: 'docx', include: [] }, KEY)
    await askForFile(c, ORG_ID, PARITY, { format: 'pdf', include: [] }, KEY)
    await askForFile(c, ORG_ID, CUTOVER, { format: 'docx', include: [] }, KEY)
    await askForFile(c, ORG_ID, { ...CUTOVER, runId: SPEC_ID }, { format: 'pdf', include: [] }, KEY)
    const timeZone = expect.any(String)
    expect(sent).toEqual([
      { path: `/api/v1/orgs/${ORG_ID}/documents/${DOCUMENT_ID}/files`, body: { format: 'docx', include: [], timeZone } },
      { path: `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/document-files`, body: { format: 'pdf', include: ['comments', 'approvals'], timeZone, of: { specId: SPEC_ID } } },
      { path: `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/document-files`, body: { format: 'docx', include: [], timeZone, of: { module: 'specs' } } },
      { path: `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/document-files`, body: { format: 'docx', include: [], timeZone, of: { module: 'requirements', specIds: [SPEC_ID] } } },
      { path: `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/document-files`, body: { format: 'pdf', include: [], timeZone, of: { parityPlanId: '00000000-0000-4000-8000-000000000705' } } },
      { path: `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/document-files`, body: { format: 'docx', include: [], timeZone, of: { cutoverPlanId: CUTOVER.planId } } },
      { path: `/api/v1/orgs/${ORG_ID}/spec-projects/${PROJECT_ID}/document-files`, body: { format: 'pdf', include: [], timeZone, of: { cutoverPlanId: CUTOVER.planId, runId: SPEC_ID } } },
    ])
  })

  test('DOC-7: a folder of the specification: only what is in it, and the dialog says which one', async () => {
    const { client: c, sent } = client(json(file(), 202))
    const folder: FileTarget = { of: 'page', projectId: PROJECT_ID, modules: ['complete', 'specs'], folder: { id: SPEC_ID, title: '2.1 Checkout' } }
    await askForFile(c, ORG_ID, folder, { format: 'pdf', include: [] }, KEY)
    expect(sent.map((s) => s.body)).toEqual([{ format: 'pdf', include: [], timeZone: expect.any(String), of: { module: 'complete', folderId: SPEC_ID } }])
    // the specs of a folder have approvals and sources
    expect(partsFor(folder)).toEqual(['comments', 'suggestions', 'approvals', 'sources', 'code_today'])
    const html = render(createElement(FileChoices, { target: folder, format: 'docx', include: new Set<DocumentFilePart>(), module: 'complete', disabled: false, onFormat: () => {}, onInclude: () => {}, onModule: () => {} }))
    expect(html).toContain('The file holds the folder 2.1 Checkout with everything in it.')
    expect(html).toContain('Everything in the folder')
  })

  test('QAL-2: beside the pages stands the way to the file of the rules alone, where the project has one', () => {
    expect([SPECS_PAGE, document('feature'), document('feature', true), document('design'), SPEC, PARITY, CUTOVER, { of: 'page', projectId: PROJECT_ID, modules: ['design'] } as FileTarget].map(canHoldRules)).toEqual([true, true, false, false, false, false, false, false])
    const system = (rules: number | null, reason: string | null = null) => systemToPublish({ system: { id: SPEC_ID, name: 'Policies', steps: [{ step: 'write', numbers: rules === null ? null : { rules } }, { step: 'publish', reason }] } } as unknown as Parameters<typeof systemToPublish>[0])
    expect(system(89)).toEqual({ id: SPEC_ID, name: 'Policies' })
    // nothing to publish: no system, no rule yet or its number not known, or the step is switched off
    expect([systemToPublish({ system: null }), system(0), system(null), system(89, 'switched_off')]).toEqual([null, null, null, null])
    const html = render(createElement(OldSystemRulesLine, { name: 'Policies', href: '/o/acme/specs/PA/old-system?step=publish' }))
    expect(textOf(html)).toBe('This file has whole pages. A file with only the rules of “Policies”, each with how sure it is and where it stands in the code, is made elsewhere: Publish the rules')
    expect(html).toContain('href="/o/acme/specs/PA/old-system?step=publish"')
  })

  test('SCP-10: the file of one variant is without comments and suggestions, which are about the common text', async () => {
    const { client: c, sent } = client(json(file(), 202))
    await askForFile(c, ORG_ID, SPEC, { format: 'docx', include: ['comments', 'suggestions', 'sources'], variant: ['DE', 'PRO'] }, KEY)
    await askForFile(c, ORG_ID, SPEC, { format: 'docx', include: ['comments'], variant: [] }, KEY)
    expect(sent.map((s) => s.body)).toEqual([
      { format: 'docx', include: ['sources'], timeZone: expect.any(String), variant: ['DE', 'PRO'], of: { specId: SPEC_ID } },
      { format: 'docx', include: ['comments'], timeZone: expect.any(String), of: { specId: SPEC_ID } },
    ])
    // which project's variants the dialog offers; none for a list, and none for a document whose reader may not know them
    expect([SPEC, SPECS_PAGE, { ...document('design'), variants: true } as FileTarget, document('design'), PARITY, CUTOVER].map(variantsOf)).toEqual([PROJECT_ID, PROJECT_ID, PROJECT_ID, null, null, null])
  })

  test('more specs than a file holds are refused without a request', () => {
    const ids = (count: number) => Array.from({ length: count }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
    expect(refusedAtOnce(SPECS_PAGE)).toBeNull()
    expect(refusedAtOnce({ ...SPECS_PAGE, specIds: ids(200) })).toBeNull()
    expect(refusedAtOnce({ ...SPECS_PAGE, specIds: ids(201) })).toEqual({ key: 'specs.repo.combined.tooManySpecs', values: { max: 200 } })
  })

  test('each limit has its sentence, read by code and never from the message', async () => {
    const cases: Array<[() => Response, string]> = [
      [refusal(422, 'limit_reached', { limit: 'document_files_unfinished', max: 5 }), 'specs.docFiles.errors.unfinished'],
      [refusal(422, 'limit_reached', { limit: 'document_file_bytes', max: 1 }), 'specs.docFiles.errors.tooMuchText'],
      [refusal(422, 'limit_reached', { limit: 'documents_per_download', max: 2000 }), 'specs.repo.combined.tooManyDocuments'],
      [refusal(403, 'feature_disabled', { flag: 'specs.document_files' }), 'web.flags.disabled'],
      [refusal(404, 'not_found'), 'specs.project.errors.notFound'],
      [refusal(429, 'rate_limited'), 'specs.project.errors.rateLimited'],
    ]
    for (const [answer, key] of cases) expect(fileProblem(await errorOf(answer)).key).toBe(key)
    expect(en('specs.docFiles.errors.unfinished', { max: DOCUMENT_FILE_LIMITS.unfinishedPerPerson })).toBe('5 of your files are still being made. Wait for one of them first.')
  })

  test('a file is looked at soon at first and never more seldom than every five seconds', () => {
    const waits = Array.from({ length: 12 }, (_, i) => waitBefore(i))
    expect(waits[0]).toBe(700)
    expect(waits).toEqual([...waits].sort((a, b) => a - b))
    expect(waits.at(-1)).toBe(SLOWEST_LOOK_MS)
  })
})

describe('the dialog', () => {
  const dialog = (target: FileTarget, include: readonly DocumentFilePart[] = [], format: DocumentFileFormat = 'docx') =>
    render(createElement(FileChoices, { target, format, include: new Set(include), module: target.of === 'page' ? target.modules[0] : undefined, disabled: false, onFormat: () => {}, onInclude: () => {}, onModule: () => {} }))

  test('says that names go along once something with names is ticked', () => {
    const markup = dialog(SPEC)
    expect(markup.match(/type="checkbox"/g)).toHaveLength(5)
    expect(markup).not.toMatch(/type="checkbox"[^>]*checked/)
    expect(markup).not.toContain('data-document-file-names')
    for (const part of ['sources', 'code_today'] as const) expect(dialog(SPEC, [part])).not.toContain('data-document-file-names')
    for (const part of ['comments', 'suggestions', 'approvals'] as const) expect(dialog(SPEC, [part])).toContain('data-document-file-names')
  })

  test('the file is a Word file until a PDF is chosen, and each says what it does with comments and suggestions', () => {
    const word = dialog(SPEC)
    expect(word).toContain('data-document-file-format="docx" checked=""')
    expect(textOf(word)).toContain('File type Word, to work on it further PDF, to read, print or keep')
    expect(textOf(word)).toContain('As tracked changes that Word can accept or reject.')
    const pdf = dialog(SPEC, [], 'pdf')
    expect(pdf).toContain('data-document-file-format="pdf" checked=""')
    expect(textOf(pdf)).toContain('Added text is underlined, deleted text is struck through.')
    expect(textOf(pdf)).toContain('Numbered at their words and listed at the end')
    expect(textOf(pdf)).not.toContain('tracked changes')
  })

  test('a parity plan and a switch-over have the two file types and nothing to tick', () => {
    for (const target of [PARITY, CUTOVER]) {
      const markup = dialog(target)
      expect(markup.match(/type="radio"/g)).toHaveLength(2)
      expect(markup).not.toContain('type="checkbox"')
      expect(markup.match(/<fieldset/g)).toHaveLength(1)
    }
  })

  test('the Specs page picks which documents; the others have one choice, so none is shown', () => {
    expect(textOf(dialog(SPECS_PAGE))).toContain('Which documents Requirements All spec documents')
    for (const target of [SPEC, document('design'), { of: 'page', projectId: PROJECT_ID, modules: ['product'] } as FileTarget]) expect(dialog(target)).not.toContain('data-document-file-module')
  })
})

describe('how far a file is', () => {
  const progress = (f: SpecDocumentFile, mayClose = false) => render(createElement(FileProgress, { file: f, mayClose }))

  test('being made, with the word about closing only where a notification comes', () => {
    expect(textOf(progress(file({ status: 'working' })))).not.toContain('notification')
    expect(textOf(progress(file({ status: 'working' }), true))).toContain('a notification tells you when it is ready')
  })

  test('ready: its name, size and last day, and the pictures that are only named', () => {
    const ready = file({ status: 'ready', fileName: 'checkout-design.docx', sizeBytes: 123_456, documents: 1, picturesLeftOut: 0, finishedAt: '2026-12-22T10:00:03.000Z' })
    const words = textOf(progress(ready))
    expect(words).toContain('checkout-design.docx')
    expect(words).toMatch(/12[01](\.\d)? kB|12[03](\.\d)? KB/i)
    expect(words).toContain('You can download it until')
    expect(words).not.toContain('picture')
    expect(textOf(progress({ ...ready, picturesLeftOut: 1 }))).toContain('1 picture did not fit in')
    expect(words).not.toContain('zip')
    expect(textOf(progress({ ...ready, format: 'pdf', fileName: 'shop-requirements.pdf' }))).not.toContain('zip with several')
    expect(textOf(progress({ ...ready, format: 'pdf', fileName: 'shop-requirements.zip' }))).toContain('too much for one PDF: the file is a zip with several')
    expect(textOf(progress({ ...ready, picturesLeftOut: 3 }))).toContain('3 pictures did not fit in')
    expect(fileDownloadPath(ORG_ID, FILE_ID)).toBe(`/api/v1/orgs/${ORG_ID}/document-files/${FILE_ID}/download`)
  })

  test('every failure has its own sentence', () => {
    const sentences = DOCUMENT_FILE_FAILURES.map((failure) => textOf(progress(file({ status: 'failed', failure }))).trim())
    expect(new Set(sentences).size).toBe(DOCUMENT_FILE_FAILURES.length)
    for (const failure of DOCUMENT_FILE_FAILURES) for (const format of DOCUMENT_FILE_FORMATS) expect(en(failureKey({ failure, format }))).not.toBe(failureKey({ failure, format }))
    // a PDF that is not possible may still be a Word file
    for (const failure of ['no_font', 'too_large'] as const) expect(textOf(progress(file({ format: 'pdf', status: 'failed', failure })))).toContain('ake a Word file')
  })
})

describe('the Word template', () => {
  test('a file that cannot be one is refused before it is sent', () => {
    expect(refusedFile({ name: 'House.dotx', size: 10 })).toBeNull()
    expect(refusedFile({ name: 'House.DOCX', size: WORD_TEMPLATE_LIMITS.bytes })).toBeNull()
    for (const name of ['house.doc', 'house.docm', 'house.pdf', 'docx']) expect(refusedFile({ name, size: 10 })).toEqual({ key: 'specs.docFiles.template.refused.notWord' })
    expect(refusedFile({ name: 'house.docx', size: WORD_TEMPLATE_LIMITS.bytes + 1 })).toEqual({ key: 'specs.docFiles.template.refused.tooLarge' })
  })

  test('every refusal of the server has its own sentence', async () => {
    const keys = await Promise.all(WORD_TEMPLATE_REFUSALS.map(async (reason) => templateProblem(await errorOf(refusal(422, 'word_template_refused', { reason }))).key))
    expect(new Set(keys).size).toBe(WORD_TEMPLATE_REFUSALS.length)
    for (const key of keys) expect(en(key)).not.toBe(key)
    expect(templateProblem(await errorOf(refusal(413, 'payload_too_large'))).key).toBe('specs.docFiles.template.refused.tooLarge')
    expect(templateProblem(await errorOf(refusal(422, 'word_template_refused', { reason: 'constructor' }))).key).toBe('specs.docFiles.template.refused.unreadable')
  })

  test('what was found in it, and what the built-in look stands in for', () => {
    const template: WordTemplate = { name: 'House <style>.dotx', found: { styles: 9, missingStyles: ['Quote', 'toc 1'], header: true, footer: false, pictures: 1 }, updatedAt: '2026-12-22T10:00:00.000Z', updatedBy: null, updatedByName: null }
    const words = textOf(render(createElement(WordTemplateFacts, { template })))
    expect(words).toContain('House <style>.dotx')
    expect(words).toContain('Its header is used.')
    expect(words).toContain('It has no footer; the built-in one with page numbers is used.')
    expect(words).toContain('Quote and toc 1')
    expect(words).toContain('Uploaded on')
    const whole = textOf(render(createElement(WordTemplateFacts, { template: { ...template, updatedByName: 'Olivia', found: { ...template.found, missingStyles: [], header: false, footer: true } } })))
    expect(whole).toContain('It has every style a file needs.')
    expect(whole).toContain('Uploaded by Olivia on')
  })

  test('the words that are filled in are shown as they are typed', () => {
    expect(en('specs.docFiles.template.placeholders', { placeholders: '{{title}}, {{project}}' })).toContain('{{title}}, {{project}}')
  })
})
