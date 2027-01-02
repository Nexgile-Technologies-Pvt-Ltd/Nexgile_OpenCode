/**
 * RPO-8 in the web app: what **New code** on the Design page shows for each state and each role, what the agent is asked,
 * which document a folder can be linked to, the words of a refusal, and what the notices' form sends.
 */
import { describe, expect, test } from 'bun:test'
import { DEFAULT_NEW_CODE_SETTINGS, NEW_CODE_LIMITS, type DesignDocumentSummary, type NewCode, type NewCodeFolder } from '@nexgile/platform-client'
import { REVERSE_ENGINEERING_SOURCE } from '@nexgile/spec-model/skills/rubric-checks'
import { en, i18n, render, textOf } from '../../__tests__/fixtures'
import { NewCodeNoticesForm, noticesOf } from '../../drift/NewCodeNotices'
import { linkableDocuments, nameIn, newCodeProblem, WRITE_DOCUMENT_SOURCE, writeDocumentFlagsOn, writeDocumentRequest } from '../new-code'
import { NewCodeView, type NewCodeRights, type NewCodeViewProps } from '../NewCodeSection'

const t = i18n.t.bind(i18n)
const SHA = 'abcdef0123456789abcdef0123456789abcdef01'
const row = (over: Partial<NewCodeFolder> = {}): NewCodeFolder => ({
  id: '01900000-0000-7000-8000-000000000001',
  repositoryId: '01900000-0000-7000-8000-000000000009',
  repository: 'acme/shop',
  provider: 'github',
  folder: 'src/refunds',
  files: 8,
  names: ['src/refunds/api.ts', 'src/refunds/store.ts'],
  firstCommit: SHA,
  commitUrl: `https://github.com/acme/shop/commit/${SHA}`,
  firstSeenAt: '2026-12-20T10:00:00.000Z',
  lastAddedAt: '2026-12-21T10:00:00.000Z',
  leftOut: null,
  ...over,
})
const doc = (id: string, name: string, title: string): DesignDocumentSummary => ({ id, name, title }) as DesignDocumentSummary
const DOCS = [doc('d1', 'billing', 'Billing')]
const ALL: NewCodeRights = { write: true, link: true, leaveOut: true, notices: true }
const NONE: NewCodeRights = { write: false, link: false, leaveOut: false, notices: false }
const nothing = () => undefined
const view = (over: Partial<NewCode> = {}, props: Partial<NewCodeViewProps> = {}) =>
  render(
    <NewCodeView
      view={{ state: 'ready', folders: [row()], more: 0, leftOut: [], settings: DEFAULT_NEW_CODE_SETTINGS, ...over }}
      rights={ALL}
      orgSlug="acme"
      projectKey="NEX"
      documents={DOCS}
      onWrite={nothing}
      onStart={nothing}
      onLink={nothing}
      onLeaveOut={nothing}
      onPutBack={nothing}
      {...props}
    />,
  )
const actions = (html: string) => [...html.matchAll(/data-new-code-(write|link|leave-out|start|put-back)=""/g)].map((m) => m[1])

describe('New code on the Design page', () => {
  test('a folder: its files, since when, the commit it came with, and its actions, each named with the folder', () => {
    const html = view()
    expect(html).toContain('data-new-code="1"')
    expect(html).toContain('id="new-code"')
    expect(textOf(html)).toContain('src/refunds acme/shop 8 new files first seen')
    expect(html).toContain(`href="https://github.com/acme/shop/commit/${SHA}"`)
    expect(textOf(html)).toContain('commit abcdef0')
    expect(actions(html)).toEqual(['write', 'link', 'leave-out'])
    for (const action of ['Write its document', 'Link to a document', 'Leave out', 'Show files']) expect(html).toContain(`aria-label="${action}: src/refunds"`)
    expect(html).toContain('href="/o/acme/specs/NEX/settings/drift-checks#new-code-notices"')
    // one file; the files at the root; a commit whose page is not known
    expect(textOf(view({ folders: [row({ files: 1 })] }))).toContain('1 new file first seen')
    const root = view({ folders: [row({ folder: '', names: ['a.ts'], files: 1, commitUrl: null })] })
    expect(textOf(root)).toContain('Files at the root acme/shop')
    expect(root).not.toContain('target="_blank"')
  })

  test('each role sees what it may do; without a document there is nothing to link to', () => {
    expect(actions(view({}, { rights: NONE }))).toEqual([])
    expect(view({}, { rights: NONE })).not.toContain('settings/drift-checks')
    expect(actions(view({}, { rights: { ...NONE, link: true } }))).toEqual(['link'])
    expect(actions(view({}, { documents: [] }))).toEqual(['write', 'leave-out'])
  })

  test('nothing for a project without a repository or with the switch off; the hint to start without any code link', () => {
    for (const state of ['off', 'no_repository'] as const) expect(view({ state, folders: [] })).toBe('')
    const start = view({ state: 'no_links', folders: [] })
    expect(start).toContain('data-new-code="no_links"')
    expect(textOf(start)).toContain('No document of this project links code yet')
    expect(actions(start)).toEqual(['start'])
    expect(actions(view({ state: 'no_links', folders: [] }, { rights: NONE }))).toEqual([])
  })

  test('nothing new; more than the list shows; the folders left out are counted and can be opened', () => {
    expect(textOf(view({ folders: [] }))).toContain('No new code waits for a document.')
    expect(textOf(view({ more: 1200 }))).toContain('1,200 more folders wait.')
    expect(view({ more: 1200 })).toContain('data-new-code="1201"')
    const left = row({ id: '01900000-0000-7000-8000-000000000002', leftOut: { at: '2026-12-21T10:00:00.000Z', by: 'Ada', reason: 'A spike' } })
    const html = view({ folders: [], leftOut: [left] })
    expect(html).toContain('aria-expanded="false"')
    expect(textOf(html)).toContain('Show 1 folder left out')
  })

  test('what an action did, with a link to the document; a name of the repository is text, never markup', () => {
    const linked = view({ folders: [] }, { done: { kind: 'linked', folder: 'src/refunds', document: { name: 'billing', title: 'Billing' } } })
    expect(textOf(linked)).toContain('“Billing” links src/refunds now. Open the document')
    expect(linked).toContain('href="/o/acme/specs/NEX/design/billing"')
    expect(textOf(view({}, { done: { kind: 'suggested', folder: 'src/refunds', document: { name: 'billing', title: 'Billing' } } }))).toContain('has a suggestion that links src/refunds')
    expect(textOf(view({ folders: [] }, { done: { kind: 'left_out', folder: 'src/refunds' } }))).toContain('src/refunds is left out.')
    expect(view({ folders: [row({ folder: 'src/<img src=x onerror=alert(1)>' })] })).not.toContain('<img')
  })
})

describe('Write its document', () => {
  test('asks the Reverse engineering skill for this folder only, with a link to it', () => {
    expect(WRITE_DOCUMENT_SOURCE).toBe(REVERSE_ENGINEERING_SOURCE)
    expect(writeDocumentRequest(t, row())).toBe('Write the system design document of the folder “src/refunds” in acme/shop from its code. Only this folder: leave the rest out. Link the folder in the document.')
    expect(writeDocumentRequest(t, row({ folder: '', names: ['a.ts', 'b.ts'], files: 2 }))).toContain('at the root of acme/shop from their code: a.ts, b.ts. Only these files')
    const many = Array.from({ length: 50 }, (_, i) => `f${i}.ts`)
    expect(writeDocumentRequest(t, row({ folder: '', names: many, files: 60 }))).toContain('f9.ts, and 50 more.')
  })

  test('needs the chat, its writes and its skills', () => {
    expect(writeDocumentFlagsOn('o', () => true)).toBe(true)
    for (const off of ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills']) expect(writeDocumentFlagsOn('o', (_, k) => k !== off)).toBe(false)
  })
})

describe('Link to a document', () => {
  test('the documents by title; two of one title also say their file name', () => {
    expect(linkableDocuments([doc('1', 'zeta', 'Zeta'), doc('2', 'a-one', 'Alpha'), doc('3', 'a-two', 'Alpha')]).map((d) => d.label)).toEqual(['Alpha (a-one)', 'Alpha (a-two)', 'Zeta'])
    expect([nameIn(row(), 'src/refunds/a/b.ts'), nameIn(row({ folder: '' }), 'b.ts'), nameIn(row(), 'other/b.ts')]).toEqual(['a/b.ts', 'b.ts', 'other/b.ts'])
  })

  test('why it was refused; an outdated list is read again', () => {
    const conflict = (reason: string) => Object.assign(new Error('x'), { code: 'conflict', status: 409, details: { reason } })
    expect(newCodeProblem(conflict('nothing_new'))).toEqual({ key: 'specs.newCode.errors.nothingNew', gone: true })
    expect(newCodeProblem(conflict('not_linkable'))).toEqual({ key: 'specs.newCode.errors.notLinkable' })
    expect(newCodeProblem(Object.assign(new Error('x'), { code: 'not_found', status: 404 }))).toMatchObject({ key: 'specs.newCode.errors.gone', gone: true })
    expect(newCodeProblem(Object.assign(new Error('x'), { code: 'unavailable', status: 503 }))).toMatchObject({ retryable: true })
  })
})

describe('the notices about new code', () => {
  const form = (settings = DEFAULT_NEW_CODE_SETTINGS, mayChange = true) => render(<NewCodeNoticesForm settings={settings} mayChange={mayChange} onSave={() => Promise.resolve(settings)} />)

  test('the form shows what is set; only who may manage the project changes it', () => {
    expect(form()).toMatch(/data-new-code-notice="weekly" checked=""/)
    expect(form()).not.toContain('data-new-code-notice="files"')
    const set = form({ weekly: false, alert: { files: 3, days: 7 } })
    expect(set).toContain('data-new-code-notice="alert" checked=""')
    expect(set).toMatch(/data-new-code-notice="files" value="3"/)
    expect(set).toMatch(/data-new-code-notice="days" value="7"/)
    expect(set).not.toContain('data-new-code-notice="weekly" checked')
    const read = form({ weekly: true, alert: null }, false)
    expect(read).not.toContain('data-new-code-notices-save')
    expect(read).toContain(en('specs.newCode.notices.readOnly'))
    expect(read.match(/<input[^>]*disabled=""/g)?.length).toBe(2)
  })

  test('only whole numbers within the limits are sent; the numbers of a notice that is off do not matter', () => {
    expect(noticesOf({ weekly: false, alerts: false, files: 'x', days: '' })).toEqual({ settings: { weekly: false, alert: null }, faults: [] })
    expect(noticesOf({ weekly: true, alerts: true, files: '10', days: ' 14 ' })).toEqual({ settings: { weekly: true, alert: { files: 10, days: 14 } }, faults: [] })
    expect(noticesOf({ weekly: true, alerts: true, files: '0', days: '1' }).settings).toEqual({ weekly: true, alert: { files: 0, days: 1 } })
    expect(noticesOf({ weekly: true, alerts: true, files: '-1', days: '0' }).faults).toEqual(['files', 'days'])
    expect(noticesOf({ weekly: true, alerts: true, files: String(NEW_CODE_LIMITS.alertFiles + 1), days: '1.5' }).faults).toEqual(['files', 'days'])
    expect(noticesOf({ weekly: true, alerts: true, files: '2,50', days: '' }).faults).toEqual(['files', 'days'])
    expect(noticesOf({ weekly: true, alerts: true, files: '1e2', days: String(NEW_CODE_LIMITS.alertDays) }).faults).toEqual(['files'])
  })
})
