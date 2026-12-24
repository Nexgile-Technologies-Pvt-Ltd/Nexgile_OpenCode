/**
 * DSI-6 on the web: the words of a finding, the decision a person's choices make (what is hidden, whose columns are left
 * out, what needs a reason, and what the policy leaves no choice about), the dialog, a file's line and its versions, the
 * hint above a comment, the sentences of the error codes, and that the kinds are the finder's own.
 */
import { describe, expect, test } from 'bun:test'
import { ERROR_CODES, KnowledgePersonalDataDecision, KNOWLEDGE_PERSONAL_DATA_STATES, PERSONAL_DATA_KINDS, PERSONAL_DATA_RULES, PlatformApiError, type KnowledgeFile, type KnowledgePersonalData, type PersonalDataPolicy, type PersonalDataRule } from '@nexgile/platform-client'
import { columnLetters as finderLetters, PERSONAL_DATA_KINDS as FINDER_KINDS } from '@nexgile/shared/personal-data'
import { en, render, textOf } from '../../__tests__/fixtures'
import { chatProblem } from '../../agent/chat/model'
import { fileStatusKey } from '../../agent/chat/references'
import { commentErrorKey } from '../../comments/model'
import { FileRow, type FileRowProps } from '../../knowledge/KnowledgePanel'
import { knowledgeProblem, reasonWords } from '../../knowledge/model'
import { ReadingNoteList } from '../../knowledge/ReadingNotes'
import type { SettingsDialogProps } from '../../../settings/components/SettingsDialog'
import { workItemProblem } from '../../items/errors'
import { testsProblem } from '../../tests/errors'
import { findPersonalData, hidePersonalData } from '../finder'
import { choiceOf, columnLetters, columnWords, decisionOf, firstChoices, foundOf, foundWords, hintOf, KIND_KEYS, onlyDelete, personalDataErrorKey } from '../model'
import { PersonalDataDialogView, type PersonalDataDialogViewProps } from '../PersonalDataDialog'
import { PersonalDataHintView } from '../PersonalDataHint'
import { PersonalDataLine } from '../PersonalDataLine'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const none = () => undefined
const policy = (rules: Partial<PersonalDataPolicy> = {}, rest: PersonalDataRule = 'ask') => ({ ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, rest])), ...rules }) as PersonalDataPolicy

const EMAILS = { kind: 'email' as const, count: 3000, columns: [{ table: 0, sheet: 'Kunden', column: 2, heading: 'E-Mail', matching: 2998, filled: 3000 }], lines: [] }
const NAMES = { kind: 'person_name' as const, count: 2, columns: [], lines: [4, 9] }
const data = (over: Partial<KnowledgePersonalData> = {}): KnowledgePersonalData => ({
  version: 1,
  state: 'held',
  findings: [EMAILS, NAMES],
  policy: policy(),
  canHide: true,
  hideFailure: null,
  earlierVersions: 0,
  deleteAt: '2026-12-29T10:00:00.000Z',
  ...over,
})
/** The dialog's parts without the dialog, which needs a page. */
const Frame = ({ title, description, children, actions }: SettingsDialogProps) => <form><h2>{title}</h2>{description}{children}{actions}</form>
const dialog = (over: Partial<PersonalDataDialogViewProps> = {}) =>
  render(<PersonalDataDialogView file={{ name: 'customers.xlsx', documentId: null }} data={data()} examples={{ email: ['a•••@m•••.test'] }} locale="en" busy={false} problem={null} onDecide={none} onClose={none} Frame={Frame} {...over} />)

describe('the words of a finding', () => {
  test("the kinds are the finder's, each with a name and a number", () => {
    expect([...PERSONAL_DATA_KINDS].sort()).toEqual([...FINDER_KINDS].sort())
    for (const kind of PERSONAL_DATA_KINDS) {
      expect(en(KIND_KEYS[kind].name)).not.toBe(KIND_KEYS[kind].name)
      for (const count of [1, 5]) expect(foundWords(t, [{ kind, count }], 'en')).toStartWith(`${count} `)
    }
    expect(foundWords(t, [{ kind: 'person_name', count: 5 }, { kind: 'email', count: 1 }, { kind: 'iban', count: 2 }], 'en')).toBe('5 names, 1 email address, and 2 IBANs')
  })

  test('a column is named as a spreadsheet names it, with its heading and sheet where there are any', () => {
    for (const n of [0, 2, 25, 26, 701, 702]) expect(columnLetters(n)).toBe(finderLetters(n))
    expect(columnWords(t, EMAILS.columns[0]!)).toBe('Column C (E-Mail), sheet Kunden: 2998 of 3000 cells')
    expect(columnWords(t, { ...EMAILS.columns[0]!, sheet: null, heading: null })).toBe('Column C: 2998 of 3000 cells')
  })

  test('the finder in the browser hides the values of the kinds asked for, and only those', async () => {
    const text = 'Write to anna.schmidt@web-post.net, IBAN DE89 3704 0044 0532 0130 00.'
    expect((await findPersonalData(text)).map((f) => f.kind).sort()).toEqual(['email', 'iban'])
    const hidden = await hidePersonalData(text, ['email'])
    expect(hidden).not.toContain('anna.schmidt')
    expect(hidden).toContain('DE89 3704 0044 0532 0130 00')
  })
})

describe('the decision', () => {
  test('it starts with everything hidden; leaving columns out hides the kind elsewhere too; keeping needs a reason', () => {
    const d = data()
    expect(firstChoices(d)).toEqual({ email: 'hide', person_name: 'hide' })
    expect(decisionOf(d, firstChoices(d), '')).toEqual({ body: { decision: 'store', version: 1, hide: ['email', 'person_name'], leaveOut: [] } })
    expect(decisionOf(d, { email: 'leave_out', person_name: 'keep' }, '  the contacts of the suppliers ')).toEqual({ body: { decision: 'store', version: 1, hide: ['email'], leaveOut: ['0:2'], reason: 'the contacts of the suppliers' } })
    for (const reason of ['', '    ', 'abc ']) expect(decisionOf(d, { email: 'hide', person_name: 'keep' }, reason)).toEqual({ missing: 'reason' })
    for (const choices of [firstChoices(d), { email: 'leave_out', person_name: 'keep' } as const]) {
      const made = decisionOf(d, choices, 'a good reason')
      expect(KnowledgePersonalDataDecision.safeParse('body' in made ? made.body : null).success).toBe(true)
    }
  })

  test('nothing is chosen for a person where values cannot be hidden', () => {
    const pdf = data({ canHide: false })
    expect(firstChoices(pdf)).toEqual({})
    expect(decisionOf(pdf, {}, 'a good reason')).toEqual({ missing: 'choice' })
    expect(decisionOf(pdf, { email: 'keep', person_name: 'keep' }, 'a good reason')).toEqual({ body: { decision: 'store', version: 1, hide: [], leaveOut: [], reason: 'a good reason' } })
  })

  test('the policy: what it always hides is hidden whatever is chosen, what it refuses leaves only the deletion', () => {
    const masks = data({ policy: policy({ email: 'mask' }) })
    expect(choiceOf(masks, { email: 'keep', person_name: 'keep' })).toEqual({ hide: ['email'], leaveOut: [], kept: ['person_name'], open: [] })
    expect(onlyDelete(masks)).toBe(false)
    expect(onlyDelete({ ...masks, canHide: false })).toBe(true)
    expect(onlyDelete(data({ policy: policy({ person_name: 'refuse' }) }))).toBe(true)
    // allowed since it was found: nothing to choose
    expect(choiceOf(data({ policy: policy({ email: 'allow' }) }), { person_name: 'hide' })).toEqual({ hide: ['person_name'], leaveOut: [], kept: [], open: [] })
  })
})

describe('the dialog', () => {
  test('it says how many, where, with covered examples, and until when; everything is hidden unless a person chooses otherwise', () => {
    const html = dialog()
    const text = textOf(html)
    expect(text).toContain('Personal data in customers.xlsx')
    expect(text).toContain('Nobody can open it or find it until you decide.')
    expect(text).toContain('Dec 29, 2026')
    expect(text).toContain('3,000 email addresses'.replace(',', ''))
    expect(text).toContain('For example: a•••@m•••.test')
    expect(text).toContain('Column C (E-Mail), sheet Kunden: 2998 of 3000 cells')
    expect(text).toContain('Lines 4, 9 of the text')
    expect(html.match(/data-personal-data-choice="hide"/g)).toHaveLength(2)
    expect(html.match(/data-personal-data-choice="leave_out"/g)).toHaveLength(1)
    expect(html.match(/checked=""/g)).toHaveLength(2)
    expect(html).not.toContain('data-personal-data-reason')
    expect(text).toContain('Hide and store')
    expect(text).toContain("Don't store it")
  })

  test('a PDF and a note in the editor cannot be hidden: said so, with nothing chosen', () => {
    const pdf = dialog({ data: data({ canHide: false }) })
    expect(textOf(pdf)).toContain("Values can't be hidden in this kind of file.")
    expect(pdf).not.toContain('data-personal-data-choice="hide"')
    expect(pdf).not.toContain('checked=""')
    expect(textOf(pdf)).toContain('Store as it is')
    const note = dialog({ file: { name: 'call.md', documentId: 'd1' }, data: data({ canHide: false, state: 'listed', deleteAt: null }) })
    expect(textOf(note)).toContain('This note is written in the editor.')
    expect(textOf(note)).toContain('Delete the note')
    expect(textOf(note)).toContain('Keep as it is')
    expect(textOf(dialog({ data: data({ hideFailure: 'not_hidden' }) }))).toContain('Some values were still there after hiding, so nothing was stored.')
  })

  test('a refused kind leaves only the deletion; a kind always hidden has no choice', () => {
    const refused = dialog({ data: data({ policy: policy({ email: 'refuse' }) }) })
    expect(textOf(refused)).toContain("Your organisation's rules don't allow these.")
    expect(refused).not.toContain('data-personal-data-store')
    expect(refused).toContain('data-personal-data-discard')
    const masked = dialog({ data: data({ policy: policy({ email: 'mask' }) }) })
    expect(textOf(masked)).toContain("Your organisation's rules always hide these.")
    expect(masked.match(/role="radiogroup"/g)).toHaveLength(1)
  })

  test('a file stored before anyone looked: hiding takes its earlier versions too, and says so', () => {
    const listed = dialog({ data: data({ state: 'listed', deleteAt: null, earlierVersions: 2 }) })
    expect(textOf(listed)).toContain('This file was stored before anyone checked it for personal data.')
    expect(textOf(listed)).toContain('2 earlier versions of this file are deleted too')
    expect(textOf(listed)).toContain('Delete the file')
    expect(textOf(dialog({ problem: { key: 'specs.personalData.errors.decided' } }))).toContain('Someone else decided about this file already.')
  })

  test('names and headings are text, never HTML; while a decision runs nothing can be pressed', () => {
    const script = '<script>alert(1)</script>'
    const html = dialog({ file: { name: script, documentId: null }, examples: { email: [script] }, data: data({ findings: [{ ...EMAILS, columns: [{ ...EMAILS.columns[0]!, heading: script, sheet: script }] }] }) })
    expect(html).not.toContain('<script>')
    const busy = dialog({ busy: true })
    for (const mark of ['store', 'discard', 'cancel']) expect(busy).toMatch(new RegExp(`<button[^>]*(disabled=""[^>]*data-personal-data-${mark}|data-personal-data-${mark}[^>]*disabled="")`))
  })
})

const found = [{ kind: 'email' as const, count: 5 }]
const file = (personalData: KnowledgeFile['personalData'], over: Partial<KnowledgeFile> = {}): KnowledgeFile => ({ id: 'f1', projectId: null, name: 'customers.xlsx', kind: 'file', status: 'ready', currentVersion: 2, contentType: 'text/csv', sizeBytes: 100, description: null, refused: null, failedReason: null, createdBy: null, createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-22T10:00:00.000Z', documentId: null, folderId: null, source: null, readingReport: [], pictures: 0, languages: [], language: null, documentState: { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }, withdrawn: null, personalData, replacedBy: null, reading: null, attachedTo: null, attachedFiles: 0, ...over })
const row = (over: Partial<FileRowProps>) =>
  render(<FileRow file={file(null)} orgId="o1" canManage locale="en" addedBy="Ann Editor" expanded={false} versions={null} confirmingDelete={false} busy={false} onToggleVersions={none} onRetry={none} onAskDelete={none} onDelete={none} onCancelDelete={none} onDecide={none} onDiscardVersion={none} {...over} />)

describe("a file's row", () => {
  test('each state in words; who may change files gets the numbers and Decide, a reader of a waiting file neither', () => {
    for (const state of KNOWLEDGE_PERSONAL_DATA_STATES) {
      const line = (canManage: boolean) => render(<PersonalDataLine file={file({ state, found, deleteAt: state === 'held' ? '2026-12-29T10:00:00.000Z' : null })} canManage={canManage} locale="en" busy={false} onDecide={none} />)
      expect(line(true)).toContain(`data-personal-data-state="${state}"`)
      expect(textOf(line(true))).toContain('5 email addresses')
      expect(line(true).includes('data-personal-data-decide')).toBe(state === 'held' || state === 'listed')
      expect(line(false)).not.toContain('data-personal-data-decide')
      expect(textOf(line(false)).includes('5 email addresses')).toBe(state !== 'held')
    }
    expect(textOf(row({ file: file({ state: 'held', found, deleteAt: '2026-12-29T10:00:00.000Z' }, { status: 'held' }) }))).toContain('Decide by Dec 29, 2026, or the file is deleted.')
    expect(row({})).not.toContain('data-personal-data-state')
    // the refusal is said once, by this line, not as a secret on a line
    expect(reasonWords(file({ state: 'refused', found, deleteAt: null }, { status: 'refused', refused: { rule: 'personal_data', line: 0 } as never }))).toBeNull()
  })

  test('an earlier version nobody decided about can be deleted, the current one is decided in the dialog', () => {
    const version = (n: number, state: 'held' | 'listed' | 'kept' | null) => ({ version: n, contentType: 'text/csv' as const, sizeBytes: 10, sha256: 'a'.repeat(64), uploadedBy: null, uploadedAt: '2026-12-22T10:00:00.000Z', downloadable: state !== 'held', comparable: false, personalData: state ? { state, found, deleteAt: null } : null })
    const versions = [version(2, 'listed'), version(1, 'listed')]
    const html = row({ expanded: true, versions })
    expect(html.match(/data-knowledge-version-delete="\d+"/g)).toEqual(['data-knowledge-version-delete="1"'])
    expect(html).toContain('aria-label="Delete this version: 1 of customers.xlsx"')
    expect(textOf(html)).toContain('Holds personal data: 5 email addresses')
    expect(row({ expanded: true, versions, canManage: false })).not.toContain('data-knowledge-version-delete')
    expect(row({ expanded: true, versions: [version(2, null), version(1, 'kept')] })).not.toContain('data-knowledge-version-delete')
    expect(textOf(row({ expanded: true, versions: [version(2, 'held'), version(1, null)] }))).toContain('Not stored yet: personal data')
  })

  test('some kinds hidden and others kept: the row says which of them are still there', () => {
    const [name, email] = [{ kind: 'person_name' as const, count: 4 }, { kind: 'email' as const, count: 4 }]
    const line = (personalData: KnowledgeFile['personalData']) => textOf(render(<PersonalDataLine file={{ name: 'people.csv', personalData }} canManage={false} locale="en" busy={false} />))
    expect(line({ state: 'hidden', found: [email], kept: [name], deleteAt: null })).toContain('Personal data was hidden: 4 email addresses. Kept on purpose: 4 names.')
    expect(line({ state: 'hidden', found: [name, email], deleteAt: null })).toContain('Personal data was hidden: 4 names and 4 email addresses.')
  })
})

describe('the hint and the errors', () => {
  test('the strictest rule speaks first, with its kinds only; a kind that is allowed says nothing', () => {
    const both = [{ kind: 'email' as const, count: 1 }, { kind: 'iban' as const, count: 2 }]
    expect(hintOf(both, policy())).toEqual({ rule: 'ask', found: both })
    expect(hintOf(both, policy({ iban: 'refuse' }))).toEqual({ rule: 'refuse', found: [both[1]!] })
    expect(hintOf(both, policy({ email: 'mask' }, 'allow'))).toEqual({ rule: 'mask', found: [both[0]!] })
    expect(hintOf(both, policy({}, 'allow'))).toBeNull()
    expect(PERSONAL_DATA_RULES).toHaveLength(4)
    const said = render(<PersonalDataHintView hint={{ rule: 'refuse', found: [both[1]!] }} onHide={none} />)
    expect(textOf(said)).toContain("2 IBANs: your organisation's rules don't allow this. Hide it before you send.")
    expect(said).toContain('role="status"')
    expect(said).toContain('data-personal-data-hide')
    const quiet = render(<PersonalDataHintView hint={null} onHide={none} />)
    expect(quiet).toContain('role="status"')
    expect(textOf(quiet).trim()).toBe('')
  })

  test('every error code of DSI-6 has its sentence wherever a text is sent; the kinds of an error are read with care', () => {
    for (const code of ['personal_data_found', 'personal_data_refused', 'personal_data_reason'] as const) {
      const error = new PlatformApiError({ status: 422, code, message: 'x', details: { found } })
      const key = personalDataErrorKey(error)!
      expect<string>(ERROR_CODES[code].i18nKey).toBe(key)
      expect(en(key)).not.toBe(key)
      expect([commentErrorKey(error), workItemProblem(error).key, testsProblem(error).key, chatProblem(error).key, knowledgeProblem(error).key]).toEqual([key, key, key, key, key])
    }
    expect(personalDataErrorKey(new PlatformApiError({ status: 422, code: 'secret_in_comment', message: 'x' }))).toBeNull()
    const inReason = new PlatformApiError({ status: 422, code: 'personal_data_found', message: 'x', details: { field: 'reason', found } })
    expect(en(knowledgeProblem(inReason).key)).toBe('The reason itself holds personal data. Say it without.')
    expect(foundOf(new PlatformApiError({ status: 422, code: 'personal_data_found', message: 'x', details: { found: [...found, { kind: 'shoe_size', count: 2 }, { kind: 'iban', count: 'many' }, null] } }))).toEqual(found)
    expect(foundOf(new Error('offline'))).toEqual([])
    const conflict = (reason: string) => en(knowledgeProblem(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason } })).key)
    expect(conflict('held')).toContain('nobody has decided about it yet')
    expect(conflict('nothing_to_decide')).toContain('Someone else decided')
    expect(conflict('cannot_hide')).toContain("can't be hidden")
  })

  test("a chat's file: refused in words, and its notes name the kinds in words, not as codes", () => {
    expect(en(fileStatusKey({ status: 'refused', reason: 'personal_data_in_attachment' }))).toContain("your organisation's rules don't allow")
    const notes = textOf(render(<ReadingNoteList id="n" name="a.csv" report={[{ code: 'personal_data', count: 2, places: ['person_name', 'email'] }]} />))
    expect(notes).toContain('Holds personal data.')
    expect(notes).toContain('Names, Email addresses')
    expect(notes).not.toContain('person_name')
  })
})
