/**
 * TRC-1.3: what the Sources tab says of each source (a file with its version, headings and words; one the reader may
 * not open; one that is not here; a page, a work item, a comment, a statement), who may add and take away, a version's
 * sources, those that wait with a suggestion; and the form's fields with their faults.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { RequirementSource } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AddSourceFields } from '../AddSourceDialog'
import { ChoiceList, Chosen, type ChoiceListProps } from '../SourceTarget'
import { ADD_KINDS, checkAdd, emptyValues, type AddValues } from '../add-source'
import { coverageOf } from '../coverage'
import { groupSources, placesOfList } from '../model'
import { EvidenceFilesView } from '../EvidenceFiles'
import { openPointHref } from '../SourceList'
import { workItemHref } from '../work-item-href'
import { mayConfirmSources, mayEditSources, mayReadSources } from '../rights'
import { SourcesPanelView, type SourcesPanelViewProps } from '../SourcesPanel'
import { A, B, C, CHANGED, code, DOCUMENT, hidden, ORG, places, source, text } from './fixtures'

const noop = () => undefined
const anchors = places(text([1, A], [2, B], [2, C]))
const PAGE = '/o/acme/specs/SHOP/s/refunds/requirements'

function view(sources: RequirementSource[], extra: Partial<SourcesPanelViewProps> = {}): string {
  return render(
    createElement(SourcesPanelView, {
      status: 'ready',
      problem: null,
      versionName: null,
      groups: groupSources(sources, placesOfList(sources, new Map(), anchors), anchors),
      waiting: [],
      mayEdit: true,
      locked: false,
      notice: null,
      orgId: ORG,
      pathname: PAGE,
      onAdd: noop,
      onPlace: noop,
      onRemove: noop,
      onOpenComment: noop,
      onRetry: noop,
      ...extra,
    }),
  )
}

describe('a source in the list', () => {
  test('a file: its name, the version it was named at and the newer one, the headings, the words, who and when, and its download', () => {
    const markup = view([source({ fileCurrentVersion: 5 })])
    const said = textOf(markup)
    for (const part of ['Sources (1)', 'Criterion 1.1', A, 'Refund policy.pdf', 'Version 3', '5', 'Refunds › Periods', 'A refund is paid within 14 days.', 'Ana Editor']) expect(said).toContain(part)
    expect(markup).toContain('data-source-newer="5"')
    expect(markup).toMatch(/href="[^"]*\/versions\/3\/download"/)
    expect(view([source()])).not.toContain('data-source-newer')
  })
  test('one the reader may not open says so and nothing more, and can still be taken away', () => {
    const markup = view([hidden()])
    expect(textOf(markup.slice(markup.indexOf('data-source='))).replace(/^.*?>/, '')).toContain('A source you cannot open')
    for (const part of ['data-source-kind', 'data-source-quote', 'data-source-download', 'data-source-version', 'Refund policy', 'Named by']) expect(markup).not.toContain(part)
    expect(markup).toContain('aria-label="Remove the source A source you cannot open"')
  })
  test('lines of code: the file with its lines, a link to the host, the repository, the routine, the commit and the lines', () => {
    const markup = view([code()])
    const said = textOf(markup)
    for (const part of ['Code', 'src/billing/refund.ts:41-43', 'the limit', 'octo-org/shop · mayRefund · lines 41 to 43 · commit c0ffee1', 'const LIMIT = 14']) expect(said).toContain(part)
    expect(markup).toMatch(/<a href="https:\/\/github\.com\/octo-org\/shop\/blob\/c0ffee1234567890c0ffee1234567890c0ffee12\/src\/billing\/refund\.ts#L41-L43" target="_blank" rel="noopener noreferrer nofollow"/)
    expect(markup).toContain('aria-label="The code at src/billing/refund.ts:41-43"')
    expect(markup).not.toContain('data-source-code-state')
    expect(markup).not.toContain('data-source-download')
    // code is shown as text, whatever is in it
    expect(view([code({ text: '<img src=x onerror=alert(1)>' })])).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })
  test('an object of a platform\'s export stands with its id and day in place of lines, for the file has others (DBR-9)', () => {
    const object = 'Business rule "Large requests" (sys_script 8a0b, export of 2026-11-03)'
    const exported = { path: 'now/sys_remote_update_set_1.xml', routine: object, text: 'Then: the change is not saved' }
    const markup = view([code(exported)])
    expect(textOf(markup)).toContain('octo-org/shop · Business rule "Large requests" (sys_script 8a0b, export of 2026-11-03) · commit c0ffee1')
    expect(markup).toContain('aria-label="The code at now/sys_remote_update_set_1.xml"')
    expect(textOf(markup)).not.toMatch(/lines? 41/)
    // changed: both sides without lines, and the new file by its name
    const changed = textOf(view([code({ ...CHANGED, ...exported, now: { ...CHANGED.now!, path: 'now/sys_remote_update_set_2.xml', text: 'Then: a message is shown' } })]))
    for (const part of [`As it was named · octo-org/shop · ${object} · commit c0ffee1`, 'As it is now · now/sys_remote_update_set_2.xml · commit beef001']) expect(changed).toContain(part)
    // an .xml file that is no export has lines
    expect(textOf(view([code({ path: 'pom.xml', routine: null })]))).toContain('lines 41 to 43')
  })
  test('lines of code that are not checked yet, wrong, changed or gone say so; without a commit, a link or a text nothing is made up', () => {
    for (const state of ['unchecked', 'wrong', 'changed', 'gone'] as const) expect(textOf(view([code({ state })]))).toContain(en(`specs.sources.code.${state}`, { date: '' }))
    const bare = view([code({ state: 'unchecked', commit: null, url: null, text: null, routine: null, part: null, lineTo: 41 })])
    expect(textOf(bare)).toContain('octo-org/shop · line 41')
    for (const part of ['<a ', 'commit', 'data-source-code-text', 'data-source-part']) expect(bare).not.toContain(part)
  })
  test('lines that were named for words that the rule no longer has say so, also when a push changed them', () => {
    for (const lines of [code({ earlier: true }), code({ ...CHANGED, earlier: true })]) expect(textOf(view([lines]))).toContain('These lines were named for an earlier wording of this rule.')
    expect(view([code()])).not.toContain('data-source-code-earlier')
    // and whoever may say so has one button: of the lines as they are, or of the new ones
    const buttons = (lines: RequirementSource) => view([lines], { onStillRight: noop }).match(/data-source-still-right/g)?.length ?? 0
    expect([code(), code({ earlier: true }), code({ ...CHANGED, earlier: true }), code({ earlier: true, state: 'gone' }), code({ earlier: true, text: null })].map(buttons)).toEqual([0, 1, 1, 0, 0])
    expect(textOf(view([code({ earlier: true })], { onStillRight: noop }))).toContain('Press it when you have read the lines and they do what the text says now.')
    expect(view([code({ earlier: true })])).not.toContain('data-source-still-right')
  })
  test('DBR-7: lines of a test say that they are one, and that it is switched off; other lines say neither', () => {
    const on = view([code({ path: 'src/billing/refund.test.ts', test: 'on' })])
    expect(on).toContain('data-source-test="on"')
    expect(textOf(on)).toContain('A test: it says what the code is expected to do.')
    const off = view([code({ path: 'src/billing/refund.test.ts', test: 'off' })])
    expect(off).toContain('data-source-test="off"')
    expect(textOf(off)).toContain('This test is switched off, so it proves nothing.')
    expect(textOf(off)).not.toContain('A test: it says')
    expect(view([code()])).not.toContain('data-source-test')
  })
  test('QAL-2: lines that are known to say something else: that, the way to the difference, and nobody can say that they are still right', () => {
    const known = (state: 'open' | 'asked' | 'code_wrong') => view([code({ ...CHANGED }, { difference: { number: 3, state } })], { onStillRight: noop, onNoLonger: noop })
    const wrong = known('code_wrong')
    expect(textOf(wrong)).toContain('Somebody decided that this code is wrong. Until it is changed, it is no proof of this text. Open difference 3')
    expect(wrong).toContain('href="/o/acme/specs/SHOP/differences/3"')
    for (const state of ['open', 'asked'] as const) expect(textOf(known(state))).toContain('This code and this text say different things, and nobody has decided yet which side is right.')
    for (const markup of [wrong, known('open'), known('asked')]) for (const part of ['data-source-still-right', 'data-source-no-longer', 'data-source-contrary']) expect(markup).not.toContain(part)
    // for somebody the document is only shared with there is no page of it
    const shared = view([code({ ...CHANGED }, { difference: { number: 3, state: 'open' } })], { pathname: '/shared/x' })
    expect(textOf(shared)).toContain('Difference 3')
    expect(shared).not.toContain('/differences/3')
  })
  test('RUL-1.2: lines that a push changed: old and new, each with its place and link, the lines that differ with a sign; still right for who may say so', () => {
    const markup = view([code({ ...CHANGED })], { onStillRight: noop })
    const said = textOf(markup)
    for (const part of ['These lines were changed (', 'As it was named · octo-org/shop · mayRefund · lines 41 to 43 · commit c0ffee1', 'As it is now · lines 44 to 46 · commit beef001', '− const LIMIT = 14', '+ const LIMIT = 30', 'Open on GitHub src/billing/refund.ts:41-43 (opens in a new tab)', 'Open on GitHub src/billing/refund.ts:44-46', 'Still right']) expect(said).toContain(part)
    // what stands deep in its file begins at the edge, so that the words that differ are seen without moving the lines
    const deep = view([code({ ...CHANGED, text: '            const LIMIT = 14', now: { ...CHANGED.now!, text: '            const LIMIT = 30' } })])
    for (const line of ['− const LIMIT = 14', '+ const LIMIT = 30']) expect(deep).toContain(line)
    // the line both have has no sign
    expect(markup.match(/data-source-code-differs/g)).toHaveLength(2)
    expect(markup).toContain('aria-label="The code as it was named, at src/billing/refund.ts:41-43"')
    expect(markup).toContain('aria-label="The code as it is now, at src/billing/refund.ts:44-46"')
    expect(markup).toContain('aria-label="Still right: src/billing/refund.ts:41-43"')
    expect(view([code({ ...CHANGED })], { onStillRight: noop, confirming: 'another' })).not.toMatch(/<button[^>]*disabled=""[^>]*data-source-still-right/)
    expect(view([code({ ...CHANGED })])).not.toContain('data-source-still-right')
    // the text has the number of the old lines (QAL-2): that is said, and the button that does no harm comes first
    const both = view([code({ ...CHANGED })], { onStillRight: noop, onNoLonger: noop })
    expect(textOf(both)).toContain('This text says 14, as the old lines did. The new lines have 30.')
    expect(both.indexOf('data-source-no-longer')).toBeGreaterThan(0)
    expect(both.indexOf('data-source-no-longer')).toBeLessThan(both.indexOf('data-source-still-right'))
    expect(both).toContain('aria-label="No longer right: src/billing/refund.ts:41-43"')
    // a text without that number: nothing is said, and the usual order
    const silent = view([code({ ...CHANGED }, { anchor: '1.2', anchorText: B })], { onStillRight: noop, onNoLonger: noop })
    expect(silent).not.toContain('data-source-contrary')
    expect(silent.indexOf('data-source-still-right')).toBeLessThan(silent.indexOf('data-source-no-longer'))
    expect(silent.indexOf('data-source-still-right')).toBeGreaterThan(0)
    // lines nobody changed, lines that are gone, another kind of source, and somebody who may not say it
    for (const calm of [code(), code({ state: 'gone' }), source()]) expect(view([calm], { onStillRight: noop, onNoLonger: noop })).not.toContain('data-source-no-longer')
    expect(view([code({ ...CHANGED })], { onStillRight: noop })).not.toContain('data-source-no-longer')
    expect(view([code({ ...CHANGED })], { onNoLonger: noop, codeOn: false })).not.toContain('data-source-no-longer')
    expect(view([code({ earlier: true })], { onNoLonger: noop })).toContain('data-source-no-longer')
    // a refusal stands at the source it is about
    const [mine, other] = [code({ ...CHANGED }), code({ ...CHANGED, path: 'src/other.ts' })]
    const refused = view([mine, other], { onStillRight: noop, confirmProblem: { sourceId: other.id, problem: { key: 'specs.sources.errors.changedAgain' } } })
    expect(refused.match(/data-source-confirm-problem/g)).toHaveLength(1)
    expect(refused.indexOf('data-source-confirm-problem')).toBeGreaterThan(refused.indexOf(`data-source="${other.id}"`))
    expect(textOf(refused)).toContain('This source changed again. Look at it once more.')
    // another file: named beside the new lines
    expect(textOf(view([code({ ...CHANGED, now: { ...CHANGED.now!, path: 'src/money.ts' } })]))).toContain('As it is now · src/money.ts · lines 44 to 46')
    // lines that are gone, or as they were, have no new ones to say yes to
    for (const state of ['checked', 'gone', 'wrong'] as const) expect(view([code({ state })], { onStillRight: noop })).not.toContain('data-source-still-right')
  })
  test('who changed the lines: a way to the host’s page of their authors, at the lines of now; none where the server knows no such page', () => {
    const authorsUrl = 'https://github.com/octo-org/shop/blame/beef001/src/billing/refund.ts#L44-L46'
    const markup = view([code({ ...CHANGED, now: { ...CHANGED.now!, authorsUrl } })])
    expect(markup.match(/data-source-authors/g)).toHaveLength(1)
    expect(markup).toContain(`href="${authorsUrl}"`)
    expect(textOf(markup)).toContain('Who changed them, on GitHub src/billing/refund.ts:44-46 (opens in a new tab)')
    expect(markup.indexOf('data-source-authors')).toBeGreaterThan(markup.indexOf('data-source-code="now"'))
    expect(view([code({ ...CHANGED })])).not.toContain('data-source-authors')
  })
  test('RUL-1.2: a commit that a forced push took away is said to be gone, and has no link', () => {
    const markup = view([code({ ...CHANGED, commitGone: true, url: null })])
    expect(textOf(markup)).toContain('The commit c0ffee1 is no longer in the repository')
    expect(markup.match(/data-source-open=/g)).toHaveLength(1)
    expect(markup).toContain('data-source-open="now"')
    expect(textOf(markup)).toContain('const LIMIT = 14')
  })
  test('RUL-1.2: how many sources are to check, and only those on a press', () => {
    const sources = [code({ ...CHANGED }), source(), code({ state: 'gone', changedAt: '2026-12-04T10:00:00.000Z' }), source({ anchor: '1.2', anchorText: B })]
    const all = view(sources, { onOnlyToCheck: noop })
    expect(textOf(all)).toContain('2 sources to check')
    expect(all).toMatch(/aria-pressed="false"[^>]*data-sources-only-to-check/)
    expect(all.match(/data-source="/g)).toHaveLength(4)
    const only = view(sources, { onOnlyToCheck: noop, onlyToCheck: true })
    expect(only).toMatch(/aria-pressed="true"[^>]*data-sources-only-to-check/)
    expect(only.match(/data-source="/g)).toHaveLength(2)
    // the count of the tab stays the count of all
    expect(textOf(only)).toContain('Sources (4)')
    // nothing to check (any more): no line, and everything is listed
    const none = view([source(), source({ anchor: '1.2', anchorText: B })], { onOnlyToCheck: noop, onlyToCheck: true })
    expect(none).not.toContain('data-sources-to-check')
    expect(none.match(/data-source="/g)).toHaveLength(2)
    expect(view(sources, { onOnlyToCheck: noop, versionName: 'v1' })).not.toContain('data-sources-to-check')
  })
  test('DPH-4: a rule for which no source was named says so in the reader\'s language', () => {
    const markup = view([source({ kind: 'conclusion', name: null, fileId: null, fileVersion: null, fileCurrentVersion: null, quote: 'Der Agent hat keine Quelle dafür genannt.' })])
    expect(markup).toContain('The agent named no source for it.')
    expect(markup).not.toContain('Quelle')
  })

  test('a file that was deleted, or that is not in this project, has no download', () => {
    const deleted = view([source({ fileState: 'deleted' })])
    expect(textOf(deleted)).toContain('The file was deleted.')
    const elsewhere = view([source({ fileState: 'not_in_project', fileId: null, fileCurrentVersion: null, origin: 'imported' })])
    expect(textOf(elsewhere)).toContain(en('specs.sources.fileNotHere'))
    const nameless = view([source({ fileState: 'not_in_project', fileId: null, fileCurrentVersion: null, name: null, quote: null, headingPath: [], origin: 'imported' })])
    expect(nameless.split(en('specs.sources.fileNotHere')).length).toBeGreaterThan(1)
    for (const markup of [deleted, elsewhere, nameless]) expect(markup).not.toContain('data-source-download')
  })
  test('a file whose text alone is kept opens at its source, and offers no download that would be refused', () => {
    const markup = view([source({ atSource: { url: 'https://notes.example.test/p/1', source: { name: 'Handbook', kind: 'notion' }, email: null } })])
    expect(markup).not.toContain('data-source-download')
    expect(markup).toMatch(/<a href="https:\/\/notes\.example\.test\/p\/1" target="_blank" rel="noopener noreferrer nofollow"[^>]*data-knowledge-at-source/)
    expect(textOf(markup)).toContain('Open in Notion')
    const inEmail = view([source({ atSource: { url: null, source: null, email: 'Rates.eml' } })])
    expect(textOf(inEmail)).toContain('The file is in the email Rates.eml, at its source.')
    expect(inEmail).not.toContain('data-source-download')
  })
  test('a page opens in a new tab without telling where from; an item opens in its project; a comment can be shown; a statement is its words', () => {
    const page = view([source({ kind: 'web', name: 'The law', url: 'https://example.com/law?a=1&b=2', fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, headingPath: null })])
    expect(page).toMatch(/<a href="https:\/\/example\.com\/law\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer nofollow"/)
    expect(textOf(page)).toContain('(opens in a new tab)')
    const other = { fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, headingPath: null, quote: null } as const
    expect(view([source({ kind: 'work_item', name: 'SHOP-7 Ask the bank', refId: ORG, ...other })])).toContain('href="/o/acme/specs/SHOP/items/SHOP-7"')
    const shared = view([source({ kind: 'work_item', name: 'SHOP-7 Ask the bank', refId: ORG, ...other })], { pathname: '/o/acme/specs/shared/x' })
    expect(shared).not.toContain('/items/')
    expect(textOf(shared)).toContain('SHOP-7 Ask the bank')
    expect(view([source({ kind: 'comment', name: 'Ben', refId: ORG, ...other, quote: 'Ten days is the law.' })])).toContain('data-source-comment')
    const byAgent = view([source({ kind: 'comment', name: 'Ben', comment: { source: 'agent', sourceRef: { model: 'm' } }, refId: ORG, ...other, quote: 'I assumed ten days.' })])
    expect(textOf(byAgent)).toContain("Comment by Ben's agent")
    const statement = textOf(view([source({ kind: 'statement', name: null, ...other, quote: 'Decided by <b>Ana</b>' })]))
    expect(statement).toContain('Decided by <b>Ana</b>')
  })
  test('WHL-7: words of the description or of a product page say in which text they stand; what somebody said has no name', () => {
    const other = { fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null } as const
    const named = view([source({ kind: 'statement', name: 'Project description', headingPath: ['Payments'], ...other, quote: 'A paid order is final.' })])
    expect(textOf(named)).toMatch(/Project description.*Payments.*A paid order is final\./)
    expect(named).toContain('data-source-name')
    expect(named).not.toContain('/open-points/')
    expect(view([source({ kind: 'statement', name: null, headingPath: null, ...other, quote: 'Only by card.' })])).not.toContain('data-source-name')
  })
  test('how it came to be, when it was not named by hand', () => {
    expect(textOf(view([source({ origin: 'note' })]))).toContain(en('specs.sources.foundInNote'))
    expect(textOf(view([source({ origin: 'imported' })]))).toContain(en('specs.sources.imported'))
    expect(textOf(view([source({ changedAfterNamed: true })]))).toContain(en('specs.sources.changedAfterNamed'))
    expect(textOf(view([source({ source: 'agent', sourceRef: { agentChatId: ORG } })]))).toContain('Named by')
  })
  test('REG-1: an open point, and the decision it became, lead to the point; the point itself is not taken away here', () => {
    const file = { fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, headingPath: null }
    const open = view([source({ ...file, kind: 'open_point', name: 'OP-12 Is it 14 or 30 days?', refId: DOCUMENT, quote: null })])
    expect(open).toContain('href="/o/acme/specs/SHOP/open-points/OP-12"')
    expect(open).not.toContain('data-source-remove')
    const decided = view([source({ ...file, kind: 'statement', name: 'OP-12', refId: DOCUMENT, quote: '30 days hold.' })])
    expect(decided).toContain('href="/o/acme/specs/SHOP/open-points/OP-12"')
    expect(decided).toContain('30 days hold.')
    // what a person wrote is no point, whatever it starts with
    expect(openPointHref({ kind: 'statement', name: 'OP-12', refId: null }, '/o/acme-dev/specs/NEX/s/x')).toBeNull()
    expect(openPointHref({ kind: 'open_point', name: 'OP-x', refId: DOCUMENT }, '/o/acme-dev/specs/NEX/s/x')).toBeNull()
  })

  test('the address of an item only from a page of its own project', () => {
    expect(workItemHref('SHOP-7 Ask', '/o/acme/specs/SHOP/s/x/requirements')).toBe('/o/acme/specs/SHOP/items/SHOP-7')
    for (const [name, path] of [['PAY-7 Ask', PAGE], ['Ask SHOP-7', PAGE], [null, PAGE], ['SHOP-7', '/o/acme/specs/shared/x']] as const) expect(workItemHref(name, path)).toBeNull()
  })
})

describe('the tab', () => {
  test('none yet, loading, a failure with Try again', () => {
    expect(textOf(view([]))).toContain(en('specs.sources.panel.empty'))
    expect(view([], { status: 'loading' })).toContain('aria-busy="true"')
    expect(view([], { status: 'loading' })).not.toContain('data-sources-empty')
    const failed = view([], { status: 'error', problem: { key: 'specs.sources.errors.refused' } })
    expect(textOf(failed)).toContain(en('specs.sources.errors.refused'))
    expect(failed).not.toContain('data-sources-empty')
  })
  test('only who may edit adds and takes away; an approved document says why nobody can', () => {
    const editor = view([source()])
    expect([editor.includes('data-source-add'), editor.includes('data-source-remove')]).toEqual([true, true])
    const viewer = view([source()], { mayEdit: false, onRemove: null })
    expect([viewer.includes('data-source-add'), viewer.includes('data-source-remove'), viewer.includes('data-sources-locked')]).toEqual([false, false, false])
    expect(textOf(view([source()], { mayEdit: false, onRemove: null, locked: true }))).toContain(en('specs.sources.errors.locked'))
    expect([mayEditSources({ allowed: ['document.edit'], locked: false }), mayEditSources({ allowed: ['document.edit'], locked: true }), mayEditSources({ allowed: ['document.suggest'], locked: false })]).toEqual([true, false, false])
  })
  test('RUL-1.2: who may say that changed lines are still right: who may edit, also on an approved document, not somebody it is only shared with', () => {
    expect([mayConfirmSources({ allowed: ['document.edit'] }), mayConfirmSources({ allowed: ['document.edit'], shared: true }), mayConfirmSources({ allowed: ['document.suggest', 'document.comment'] })]).toEqual([true, false, false])
    // a guest, of one document or of the project (`part`), is answered 404: nothing asks
    expect([mayReadSources({}), mayReadSources({ guest: true }), mayReadSources({ part: true })]).toEqual([true, false, false])
  })
  test('TRC-7: how many requirements have a source; on a press those without, with the way to them and Add source for who may edit', () => {
    const requirement = (n: number) => `### Requirement ${n}: Thing ${n}\n\n#### Acceptance Criteria\n\n1. ${A}\n`
    const many = places(`# Requirements: Refunds\n\n${Array.from({ length: 60 }, (_, i) => requirement(i + 1)).join('\n')}`)
    const named = [source({ anchor: '2.1' })]
    const coverage = coverageOf({ status: 'ready', active: named, anchors: many, places: placesOfList(named, new Map(), many) })
    const at = { coverage, onWithoutOpen: noop, onAddTo: noop }
    const closed = view(named, at)
    expect(textOf(closed)).toContain('1 of 60 requirements have a source.')
    expect(closed).toContain('data-source-coverage="1/60"')
    expect(closed).toContain('aria-pressed="false"')
    expect(closed).not.toContain('data-without-source')
    const open = view(named, { ...at, withoutOpen: true })
    expect(open).toContain('data-sources-without="59"')
    expect([...open.matchAll(/data-without-source="(\d+)"/g)].map((m) => m[1]).slice(0, 3)).toEqual(['1', '3', '4'])
    expect(open).toContain('aria-label="Add source: Requirement 3"')
    // the first 50, then more on a press
    expect([...open.matchAll(/data-without-source=/g)]).toHaveLength(50)
    expect(open).toContain('data-without-more')
    // who reads sees them, and adds nothing
    const viewer = view(named, { ...at, withoutOpen: true, mayEdit: false, onRemove: null })
    expect([viewer.includes('data-without-place'), viewer.includes('data-without-add')]).toEqual([true, false])
    // every one has a source; a version, a project that does not ask for one, and a text without requirements say nothing
    expect(textOf(view(named, { ...at, coverage: { requirements: 1, missing: [] } }))).toContain('Every requirement has a source.')
    expect(view(named, { ...at, coverage: { requirements: 1, missing: [] } })).not.toContain('data-sources-without-toggle')
    for (const nothing of [view(named, { ...at, versionName: 'v1' }), view(named), view(named, { ...at, coverage: { requirements: 0, missing: [] } })]) expect(nothing).not.toContain('data-source-coverage')
  })
  test("a version's sources: named so, nothing to add, no place to go to", () => {
    const markup = view([source()], { versionName: 'Before the review', onPlace: null, onRemove: null })
    expect(textOf(markup)).toContain('Before the review')
    expect(['data-source-add', 'data-source-go', 'data-source-remove'].map((part) => markup.includes(part))).toEqual([false, false, false])
    expect(textOf(view([], { versionName: 'v1' }))).toContain(en('specs.sources.panel.emptyVersion'))
  })
  test('those that wait with a suggestion stand apart and are not counted', () => {
    const waiting = groupSources([source({ state: 'proposed', anchor: '2.1' })], null, [])
    const markup = view([source()], { waiting })
    expect(textOf(markup)).toContain('Sources (1)')
    expect(textOf(markup)).toContain('Criterion 2.1')
    expect(markup).toContain('data-sources-waiting="1"')
    expect(view([], { waiting })).not.toContain('data-sources-empty')
  })
  test('each place is a heading that a mark can put the focus on, and leads to its text', () => {
    const markup = view([source(), source({ anchor: '1.2~2', anchorText: C })])
    expect(markup).toMatch(/<h3 tabindex="-1"[^>]*data-source-group="1\.1"/)
    expect(markup).toContain('data-source-go="1.2~2"')
    expect(textOf(markup)).toContain('Criterion 1.2 (no. 2 with this number)')
  })
})

describe('the form', () => {
  const fields = (values: Partial<AddValues>, tried = false, options = anchors) => {
    const all = { ...emptyValues('1.1', 'knowledge'), ...values }
    return render(createElement(AddSourceFields, { values: all, kinds: ADD_KINDS, places: options, faults: tried ? checkAdd(all) : {}, lists: 'the lists', change: noop }))
  }
  test('place labels show readable words and retain the end of a long criterion', () => {
    const words = 'WHEN a manager approves the request THEN THE SYSTEM SHALL deduct **0.25 days** from the remaining balance.'
    const markup = fields({}, false, places(text([1, words])))
    expect(textOf(markup)).toContain('Criterion 1.1: ' + words.replaceAll('**', ''))
  })
  test('every place with its words; each of two with one number can be chosen', () => {
    const markup = fields({})
    const options = [...markup.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g)].map((m) => [m[1], textOf(m[2]!)])
    expect(options.map((o) => o[0])).toEqual(['#requirements-refunds', '#introduction', '1', '#acceptance-criteria', '1.1', '1.2~1', '1.2~2'])
    expect(options[4]![1]).toBe(`Criterion 1.1: ${A}`)
    expect(markup).toMatch(/<option value="1\.1" selected=""/)
    expect(fields({ place: '' })).toContain(en('specs.sources.add.choosePlace'))
  })
  test('a fault is said under its field and read with it', () => {
    const page = fields({ kind: 'web', url: 'javascript:alert(1)', place: '' }, true)
    const described = /aria-invalid="true" aria-describedby="([^"]+)" type="url"/.exec(page) ?? /type="url"[^>]*aria-describedby="([^"]+)"/.exec(page)
    expect(described).not.toBeNull()
    expect(page).toContain(`id="${described![1]!.split(' ')[0]}" role="alert"`)
    expect(textOf(page)).toContain(en('specs.sources.add.urlInvalid'))
    expect(textOf(page)).toContain(en('specs.sources.add.placeMissing'))
    expect(fields({ kind: 'statement' })).not.toContain('role="alert"')
    expect(textOf(fields({ kind: 'statement', statement: 'x'.repeat(1001) }, true))).toContain('at most 1000 characters')
  })
  const list = (extra: Partial<ChoiceListProps>) =>
    render(createElement(ChoiceList, { name: 'file', searchLabel: 'Find the file by its name', listLabel: 'Files', query: '', state: { status: 'ready', items: [], more: false, problem: null }, empty: 'No file.', fault: null, onQuery: noop, onChoose: noop, onRetry: noop, ...extra }))
  const items = [{ id: 'f1', text: 'Refund <policy>.pdf', note: 'Project knowledge, version 3' }]
  test('a list says what it found, nothing found, that there is more, and a failure', () => {
    expect(textOf(list({}))).toContain('No file.')
    expect(textOf(list({ state: { status: 'ready', items, more: false, problem: null } }))).toContain('Refund <policy>.pdf')
    expect(textOf(list({ state: { status: 'ready', items, more: true, problem: null } }))).toContain(en('specs.sources.add.foundMore', { count: 1 }))
    const notYet = textOf(list({ state: { status: 'ready', items: [], more: true, problem: null } }))
    expect(notYet).toContain(en('specs.sources.add.nothingYet'))
    expect(notYet).not.toContain('No file.')
    expect(textOf(list({ state: { status: 'failed', items: [], more: false, problem: { key: 'specs.sources.errors.refused' } } }))).toContain(en('specs.sources.errors.refused'))
  })
  test('files go on to the next step as buttons; sentences are chosen as radio buttons of one group', () => {
    expect(list({ state: { status: 'ready', items, more: false, problem: null } })).toMatch(/<button type="button"[^>]*data-choice="f1"/)
    const radios = list({ state: { status: 'ready', items: [...items, { id: 'f2', text: 'x', note: '' }], more: false, problem: null }, chosen: 'f2', fault: 'Choose one.' })
    expect(radios.match(/type="radio"/g)).toHaveLength(2)
    expect(radios).toMatch(/checked=""[^>]*data-choice="f2"|data-choice="f2"[^>]*checked=""/)
    expect(radios).toContain('aria-invalid="true"')
  })
})

describe('the files that hold evidence (RUL-1)', () => {
  const repo = (over: object = {}) => ({ repositoryId: '00000000-0000-4000-8000-000000000e01', fullName: 'octo-org/shop', files: 3, withEvidence: 1, without: ['src/a.ts', 'src/b.ts'], error: null, ...over })
  const shown = (...repositories: Array<ReturnType<typeof repo>>) => render(createElement(EvidenceFilesView, { files: { repositories } }))
  test('how many of the linked files, which do not, and how many more than are named', () => {
    const said = textOf(shown(repo()))
    for (const part of ['1 of 3 linked files hold code that a rule rests on.', '2 files without', 'src/a.ts', 'src/b.ts']) expect(said).toContain(part)
    expect(said).not.toContain('octo-org/shop')
    expect(textOf(shown(repo({ files: 200, withEvidence: 1 })))).toContain('And 197 more.')
    expect(shown(repo({ withEvidence: 3, without: [] }))).not.toContain('<details')
    // two repositories: each by its name
    expect(textOf(shown(repo(), repo({ repositoryId: '00000000-0000-4000-8000-000000000e02', fullName: 'octo-org/pay', files: 1, withEvidence: 1, without: [] })))).toContain('1 of 1 linked file holds code that a rule rests on. octo-org/pay')
  })
  test('nothing while it is not known, without a linked file, and of a repository that cannot be read', () => {
    expect(render(createElement(EvidenceFilesView, { files: null }))).toBe('')
    for (const none of [shown(), shown(repo({ files: 0, withEvidence: 0, without: [] })), shown(repo({ files: null, withEvidence: null, without: [], error: 'paused' }))]) expect(none).toBe('')
  })
})

describe('a name in Arabic beside words of the page', () => {
  test('the chosen file: its name keeps its own direction, and what stands after it stays after it', () => {
    const html = render(createElement(Chosen, { kind: 'knowledge', choice: { id: 'f', text: 'تعليمات.md', note: 'Project knowledge, version 1' }, other: 'Choose another file', onOther: noop }))
    expect(html).toContain('<bdi>تعليمات.md</bdi> <span')
    // the line itself is the page's: with dir="auto" the name turns it round, and the words come before the name
    expect(html).not.toContain('dir="auto"')
  })
})
