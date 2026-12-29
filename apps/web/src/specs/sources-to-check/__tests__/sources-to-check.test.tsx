/**
 * TRC-2: the list of sources to check: what the counts say, who may do what with an entry (the server's `allowed`), the
 * words before and now, a file the reader cannot open, the note of "Still right", and what a finished action says when
 * somebody else was first. TRC-3: a file that was withdrawn, with its question and its actions.
 */
import { describe, expect, test } from 'bun:test'
import { createElement, type FormEvent } from 'react'
import { SourcesToCheck, type SourceToCheck } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import type { SettingsDialogProps } from '../../../settings/components/SettingsDialog'
import { CHANGED, code, DOCUMENT, FILE, frame, FRAME_CHANGED, hidden, ORG, PROJECT, source } from '../../sources/__tests__/fixtures'
import { actionsOf, changesList, confirmedWords, countWords, placeOfItem, without } from '../model'
import { contraryOf } from '../../sources/model'
import { CheckSection, SourceRow, StillRightDialog, type CheckList, type SourceRowProps } from '../SourcesToCheckPage'

const noop = () => undefined
const AT = { orgId: ORG, orgSlug: 'acme-dev', projectId: PROJECT, projectKey: 'NEX' }
const CHANGE = {
  state: 'changed' as const,
  changedAt: '2026-12-20T10:00:00.000Z',
  readBetter: false,
  was: 'A refund is paid within 14 days.',
  now: { fileId: FILE, fileName: 'Refund policy.pdf', version: 4, headingPath: ['Refunds', 'Periods'], passage: 'A refund is paid within 7 days.', quote: 'A refund is paid within 7 days.' },
}
const ofFile = (over: Partial<typeof CHANGE> = {}) => source({ change: { ...CHANGE, ...over } })

function entry(over: Partial<SourceToCheck> = {}, document: Partial<SourceToCheck['document']> = {}): SourceToCheck {
  return {
    source: ofFile(),
    openers: [],
    allowed: ['confirm', 'suggest', 'reopen', 'remove'],
    ...over,
    document: { id: DOCUMENT, kind: 'requirements', name: null, title: 'requirements.md', specId: '00000000-0000-4000-8000-000000000c01', specSlug: 'refunds', specTitle: 'Refunds', approved: true, phase: 'requirements', ownerName: 'Ana Editor', ...document },
  }
}
const listOf = (items: SourceToCheck[], over: Partial<SourcesToCheck> = {}): SourcesToCheck =>
  // the fixtures are what the API answers
  SourcesToCheck.parse({ items, counts: { all: items.length, approved: items.filter((i) => i.document.approved).length, hidden: items.filter((i) => !i.source.readable).length }, nextCursor: null, ...over })
const row = (item: SourceToCheck, agent = true, busy = false) => render(createElement(SourceRow, { item, at: AT, agent, busy, onAction: noop }))
const section = (list: CheckList) => render(createElement(CheckSection, { list, at: AT, agent: true, busy: false, onAction: noop, onMore: noop, onRetry: noop }))
const ready = (list: SourcesToCheck): CheckList => ({ status: 'ready', list, loadingMore: false, moreError: null })
const buttons = (markup: string) => [...markup.matchAll(/data-check-action="(\w+)"/g)].map((m) => m[1])

describe('the counts', () => {
  const said = (counts: SourcesToCheck['counts']) => countWords(counts).map((w) => en(w.key, w.values)).join(' ')
  test('all of them, those in approved documents and those the reader cannot open; nothing is said of none', () => {
    expect(said({ all: 12, approved: 3, hidden: 1 })).toBe('12 sources changed, were withdrawn, or end. 3 are in approved documents. 1 is in a file you cannot open.')
    expect(said({ all: 1, approved: 0, hidden: 0 })).toBe('1 source changed, was withdrawn, or ends.')
  })
  test('an entry that leaves the list leaves the counts it was in', () => {
    const [approved, draft, secret] = [entry(), entry({ source: ofFile() }, { approved: false }), entry({ source: hidden({ change: { ...CHANGE, was: null, now: null } }), allowed: [] })]
    const list = listOf([approved, draft, secret], { counts: { all: 40, approved: 20, hidden: 5 } })
    expect(without(list, draft.source.id).counts).toEqual({ all: 39, approved: 20, hidden: 5 })
    expect(without(list, secret.source.id)).toMatchObject({ counts: { all: 39, approved: 19, hidden: 4 }, items: [approved, draft] })
    expect(without(list, 'another')).toBe(list)
    expect(without({ ...list, counts: { ...list.counts, decided: 2 } }, draft.source.id).counts).toEqual({ all: 39, approved: 20, hidden: 5, decided: 2 })
  })
})

describe('an entry', () => {
  test('DSI-5: a frame in Figma that changed: both pictures, what differs in words, the way to Figma; one that is gone has its last picture and can be taken away', () => {
    const changed = entry({ source: frame(FRAME_CHANGED) })
    const markup = row(changed)
    const said = textOf(markup)
    for (const part of ['A frame in Figma: Checkout / Pay', 'The frame changed (Dec 20, 2026).', 'The text “Pay now” is now “Pay by card”.', 'As it was', 'As it is now']) expect(said).toContain(part)
    for (const version of [1, 2]) expect(markup).toContain(`src="/api/v1/orgs/${ORG}/spec-projects/${PROJECT}/figma/frames/00000000-0000-4000-8000-00000000ff01/versions/${version}/picture"`)
    expect(markup).toContain('href="https://www.figma.com/design/Made0Up?node-id=1-2"')
    // "Still right" is the row's own button, with its note
    expect(markup).not.toContain('data-source-still-right')
    expect(buttons(markup)).toEqual(['confirm', 'suggest', 'reopen'])
    const gone = entry({ source: frame({ state: 'gone', changedAt: '2026-12-21T10:00:00.000Z' }), allowed: ['suggest', 'reopen', 'remove'] })
    expect(textOf(row(gone))).toContain('The frame is no longer in the file (Dec 21, 2026). This is how it looked last.')
    expect(row(gone)).toContain('/versions/1/picture"')
    expect(buttons(row(gone))).toEqual(['suggest', 'reopen', 'remove'])
  })

  test('a passage of a file: the document and the place with a link, its state, both passages with the words that differ, the file, who owns it', () => {
    const markup = row(entry())
    const said = textOf(markup)
    for (const part of ['Refunds: requirements.md, Criterion 1.1', 'Approved', 'Refund policy.pdf', 'The source changed (Dec 20, 2026).', 'As it was · Version 3', 'As it is now · Version 4 · Refunds › Periods', 'Owner: Ana Editor']) expect(said).toContain(part)
    expect(markup).toContain('href="/o/acme-dev/specs/NEX/s/refunds/requirements?place=1.1"')
    expect(markup).toMatch(/<del[^>]*>14<\/del>/)
    expect(markup).toMatch(/<ins[^>]*>7<\/ins>/)
    expect(markup).toContain('data-check-approved="true"')
    expect(textOf(row(entry({}, { approved: false })))).toContain('Draft')
    // text is shown as text, whatever a file says
    expect(row(entry({ source: ofFile({ now: { ...CHANGE.now, passage: '<img src=x onerror=alert(1)>' } }) }))).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })
  test('the actions the server allows, each naming the place; the agent only where the switches let it', () => {
    const markup = row(entry())
    expect(buttons(markup)).toEqual(['confirm', 'suggest', 'reopen'])
    expect(markup).toContain('aria-label="Still right: Refunds: requirements.md, Criterion 1.1"')
    expect(markup).toContain('aria-label="Ask the agent for a change: Refunds: requirements.md, Criterion 1.1"')
    expect(buttons(row(entry(), false))).toEqual(['confirm', 'reopen'])
    expect(buttons(row(entry({ allowed: ['suggest'] })))).toEqual(['suggest'])
    expect(buttons(row(entry({ allowed: [] })))).toEqual([])
    expect(row(entry(), true, true).match(/<button[^>]*disabled=""/g)).toHaveLength(3)
  })
  test('a passage that is gone can be taken away, and says so; there is nothing to say yes to', () => {
    const gone = entry({ source: source({ change: { ...CHANGE, state: 'gone', now: null } }), allowed: ['suggest', 'reopen', 'remove'] })
    expect(actionsOf(gone, true)).toEqual(['suggest', 'reopen', 'remove'])
    const said = textOf(row(gone))
    expect(said).toContain('this passage is no longer in the file')
    expect(said).toContain('A refund is paid within 14 days.')
    expect(said).not.toContain('As it is now')
  })
  test('a file that was only read better says so', () => {
    expect(textOf(row(entry({ source: ofFile({ readBetter: true }) })))).toContain('The file is the same. Only its text is read better now (Dec 20, 2026).')
  })
  test('lines of code that a push changed: the lines, and no second button for "Still right"', () => {
    const markup = row(entry({ source: code({ ...CHANGED }) }))
    expect(textOf(markup)).toContain('src/billing/refund.ts:41-43')
    expect(textOf(markup)).toContain('As it is now')
    expect(markup).not.toContain('data-source-still-right')
    expect(buttons(markup)).toEqual(['confirm', 'suggest', 'reopen'])
  })
  test('QAL-2: lines that no longer do what the text says: that is a button too, first where the numbers say so; with a known difference there is neither', () => {
    const wrong = (item: SourceToCheck, more: Partial<SourceRowProps> = {}) => render(createElement(SourceRow, { item, at: AT, agent: true, busy: false, onAction: noop, onNoLonger: noop, ...more }))
    const changed = entry({ source: code({ ...CHANGED }) })
    const markup = wrong(changed)
    expect(textOf(markup)).toContain('This text says 14, as the old lines did. The new lines have 30.')
    expect(buttons(markup)).toEqual(['wrong', 'confirm', 'suggest', 'reopen'])
    expect(markup).toContain('aria-label="No longer right: Refunds: requirements.md, Criterion 1.1"')
    expect(buttons(wrong(entry({ source: code({ ...CHANGED }, { anchorText: 'Refunds are paid fast.' }) })))).toEqual(['confirm', 'suggest', 'reopen', 'wrong'])
    // who may not say that it still holds may not say this, and a passage of a file has no such button
    expect(buttons(wrong(entry({ source: code({ ...CHANGED }), allowed: ['suggest'] })))).toEqual(['suggest'])
    expect(buttons(wrong(entry()))).toEqual(['confirm', 'suggest', 'reopen'])
    expect(buttons(wrong(entry({ source: code({ state: 'gone' }), allowed: ['confirm', 'remove'] })))).not.toContain('wrong')
    const known = wrong(entry({ source: code({ ...CHANGED }, { difference: { number: 3, state: 'code_wrong' } }) }))
    expect(buttons(known)).toEqual(['suggest', 'reopen'])
    expect(known).toContain('href="/o/acme-dev/specs/NEX/differences/3"')
    // the question says it too
    const Frame = ({ description, children }: SettingsDialogProps) => createElement('div', null, description, children)
    const dialog = render(createElement(StillRightDialog, { title: 'x', contrary: contraryOf(changed.source), busy: false, problem: null, onClose: noop, onConfirm: noop, Frame: Frame as never }))
    expect(textOf(dialog)).toContain('The new lines have 30.')
  })
  test('a file the reader cannot open: that it changed and when, who can open it, and not a word of it', () => {
    const secret = hidden({ change: { ...CHANGE, was: null, now: null } })
    const markup = row(entry({ source: secret, openers: ['Olivia Owner', 'Adam Admin'], allowed: [] }))
    const said = textOf(markup)
    expect(said).toContain('A source changed that you cannot open. These people can open it: Olivia Owner, Adam Admin.')
    expect(said).toContain('Changed on Dec 20, 2026')
    for (const part of ['Refund policy', 'data-source-passage', 'data-check-action', 'within 7 days']) expect(markup).not.toContain(part)
    expect(textOf(row(entry({ source: secret, openers: ['Olivia Owner'], allowed: [] })))).toContain('Olivia Owner can open it.')
    expect(textOf(row(entry({ source: secret, allowed: [] })))).toContain('Ask somebody who looks after the project the file belongs to.')
  })
  test('TRC-3: a file that was withdrawn: the question, when and why, the note and the words; another source can be chosen', () => {
    const withdrawn = { at: '2026-12-20T10:00:00.000Z', reason: 'archived' as const, note: 'See the policy of the group.', toCheck: true }
    const allowed = ['confirm', 'suggest', 'replace', 'reopen', 'remove'] as const
    const item = entry({ source: source({ withdrawn }), allowed: [...allowed] })
    const markup = row(item)
    const said = textOf(markup)
    for (const part of ['The source was withdrawn on Dec 20, 2026. Does this still hold?', 'The original was archived.', 'See the policy of the group.', 'A refund is paid within 14 days.']) expect(said).toContain(part)
    expect(said).not.toContain('As it is now')
    expect(buttons(markup)).toEqual(['confirm', 'replace', 'suggest', 'reopen', 'remove'])
    expect(markup).toContain('aria-label="Choose another source: Refunds: requirements.md, Criterion 1.1"')
    // its words changed before that: both are shown, and the words of now can be taken over
    const both = row(entry({ source: source({ withdrawn, change: CHANGE }), allowed: [...allowed] }))
    expect(textOf(both)).toContain('Does this still hold?')
    expect(textOf(both)).toContain('As it is now')
    expect(both).not.toContain('data-check-quote')
    expect(buttons(both)).toEqual(['confirm', 'replace', 'suggest', 'reopen'])
    // a reader who may not open the file reads that and when, and not why
    const secret = textOf(row(entry({ source: hidden({ withdrawn: { ...withdrawn, reason: null, note: null } }), openers: ['Olivia Owner'], allowed: [] })))
    expect(secret).toContain('A source was withdrawn that you cannot open. Olivia Owner can open it.')
    expect(secret).toContain('Withdrawn on Dec 20, 2026')
    expect(secret).not.toContain('The original')
  })
  test('TRC-4: what ends soon, and what is over: the question with its day, the words, and another source can be chosen', () => {
    const validity = { from: null, to: '2027-01-10', holds: 'now' as const, own: false, asks: { step: 'ending' as const, since: '2026-12-11T10:00:00.000Z' }, found: null }
    const allowed = ['confirm', 'suggest', 'replace', 'reopen', 'remove'] as const
    const markup = row(entry({ source: source({ validity }), allowed: [...allowed] }))
    const said = textOf(markup)
    for (const part of ['What the source says ends on Jan 10, 2027. Does this still hold until then?', 'A refund is paid within 14 days.']) expect(said).toContain(part)
    expect(said).not.toContain('As it is now')
    expect(buttons(markup)).toEqual(['confirm', 'replace', 'suggest', 'reopen', 'remove'])
    const over = textOf(row(entry({ source: source({ validity: { ...validity, holds: 'ended', asks: { ...validity.asks, step: 'ended' } } }), allowed: [...allowed] })))
    expect(over).toContain('What the source says ended on Jan 10, 2027. Does this still hold?')
    // a reader who may not open the file reads that it ends, and not when
    const secret = textOf(row(entry({ source: hidden({ validity: { ...validity, to: null, asks: validity.asks } }), openers: ['Olivia Owner'], allowed: [] })))
    expect(secret).toContain('What a source says that you cannot open ends soon, or is over. Olivia Owner can open it.')
    expect(secret).not.toContain('2027')
    // of a withdrawn file that is the question, not its days
    const withdrawn = { at: '2026-12-20T10:00:00.000Z', reason: 'archived' as const, note: null, toCheck: true }
    expect(textOf(row(entry({ source: source({ withdrawn, validity }), allowed: [...allowed] })))).toContain('The source was withdrawn on Dec 20, 2026. Does this still hold?')
  })
  test('a document that is not a spec\'s is named by its title, with its own page', () => {
    const where = placeOfItem(entry({}, { kind: 'steering', name: 'tech', title: 'tech.md', specId: null, specSlug: null, specTitle: null, phase: null }), AT, en)
    expect(where).toMatchObject({ document: 'tech.md', place: 'Criterion 1.1' })
    expect(where.href).toMatch(/^\/o\/acme-dev\/specs\/NEX\/.*place=1\.1$/)
  })
})

describe('the list', () => {
  test('is read again when a source changed anywhere, and when somebody writes or accepts a suggestion in a document it names', () => {
    const items = [entry()]
    const other = '00000000-0000-4000-8000-00000000d0c2'
    for (const type of ['requirement_source.changed', 'approval.changed', 'spec.changed', 'drift_difference.changed'] as const) expect(changesList({ type, documentId: other }, items)).toBe(true)
    for (const type of ['suggestion.changed', 'document.changed', 'document.restored'] as const) expect([changesList({ type, documentId: DOCUMENT }, items), changesList({ type, documentId: other }, items), changesList({ type, documentId: DOCUMENT }, [])]).toEqual([true, false, false])
    expect(changesList({ type: 'comment.changed', documentId: DOCUMENT }, items)).toBe(false)
  })

  test('the entries in the order of the answer, the counts above, more on request; none, loading and a fault in words', () => {
    const two = listOf([entry(), entry({}, { approved: false })], { nextCursor: 'more' })
    const markup = section(ready(two))
    expect([...markup.matchAll(/data-check-source="([^"]+)"/g)].map((m) => m[1])).toEqual(two.items.map((i) => i.source.id))
    expect(markup).toContain('data-check-counts="2/1/0"')
    expect(markup).toContain('data-check-more')
    expect(section(ready(listOf([entry()])))).not.toContain('data-check-more')
    expect(textOf(section(ready(listOf([]))))).toContain('Nothing to check.')
    expect(section({ status: 'loading' })).toContain(en('specs.sourcesToCheck.loading'))
    expect(section({ status: 'error', error: { status: 403, code: 'feature_disabled' } })).toContain('role="alert"')
  })
})

describe('those of which somebody said which side is wrong (QAL-2)', () => {
  const line = (items: SourceToCheck[], decided?: number) => {
    const markup = section(ready(listOf(items, { counts: { all: items.length, approved: 0, hidden: 0, ...(decided ? { decided } : {}) } })))
    const [, html] = /(<p[^>]*data-check-decided[\s\S]*?<\/p>)/.exec(markup) ?? []
    return html ? [textOf(html).trim().replace(/\s+/g, ' '), /href="([^"]+)"/.exec(html)![1]!.replace(/^.*\/specs\/[^/]+/, '')] : null
  }
  test('the list says how many more there are, with the way to the answers; also when nothing else waits', () => {
    expect(line([entry()], 1)).toEqual(['1 more waits for nobody: it is decided which side is wrong, and the change is still to come. See what was decided', '/differences?show=decided'])
    expect(line([entry()], 3)?.[0]).toStartWith('3 more wait for nobody: it is decided which side is wrong, and the changes are still to come.')
    expect(line([], 1)?.[0]).toBe('Nothing to check. Of 1 source that changed it is decided which side is wrong, and the change is still to come. See what was decided')
    expect(line([], 2)?.[0]).toStartWith('Nothing to check. Of 2 sources that changed it is decided which side is wrong, and the changes are still to come.')
    expect(textOf(section(ready(listOf([], { counts: { all: 0, approved: 0, hidden: 0, decided: 2 } }))))).not.toContain('No source has changed')
  })
  test('says nothing of none, as an older server does', () => {
    expect([line([entry()]), line([])]).toEqual([null, null])
  })
})

describe('"Still right"', () => {
  const Frame = ({ title, description, children, actions, onSubmit }: SettingsDialogProps) => createElement('form', { onSubmit: onSubmit as unknown as (e: FormEvent) => void }, title, description, children, actions)
  test('names the place, says what happens and has room for a note', () => {
    const markup = render(createElement(StillRightDialog, { title: 'Refunds: requirements.md, Criterion 1.1', busy: false, problem: { key: 'specs.sources.errors.changedAgain' }, onClose: noop, onConfirm: noop, Frame: Frame as never }))
    const said = textOf(markup)
    for (const part of ['Is this still right?', 'Refunds: requirements.md, Criterion 1.1', 'The text stays as it is.', 'Note (optional)', '0 of 500 characters.', 'This source changed again. Look at it once more.']) expect(said).toContain(part)
    expect(markup).toMatch(/<label for="([^"]+)-note"/)
    expect(markup).toContain('data-check-confirm')
  })
  test('TRC-4: of what ends the source stays with its last day', () => {
    const said = textOf(render(createElement(StillRightDialog, { title: 'Criterion 1.1', asked: 'validity', busy: false, problem: null, onClose: noop, onConfirm: noop, Frame: Frame as never })))
    expect(said).toContain('The text stays as it is and keeps this source, with its last day.')
  })
  test('TRC-3: of a withdrawn file the source stays, and the words say so', () => {
    const said = textOf(render(createElement(StillRightDialog, { title: 'Criterion 1.1', asked: 'withdrawn', busy: false, problem: null, onClose: noop, onConfirm: noop, Frame: Frame as never })))
    expect(said).toContain('The text stays as it is and keeps this source. The file stays withdrawn.')
    const me = '00000000-0000-4000-8000-0000000000b1'
    const w = confirmedWords({ confirmed: { at: '2026-12-20T11:00:00.000Z', by: me, byName: 'Ana Editor', note: null } }, me, 'Criterion 1.1', 'withdrawn')
    expect(en(w.key, w.values)).toBe('Criterion 1.1 still holds. Its source stays as it is.')
  })
  test('what it came to: done by this person, or by somebody who was faster', () => {
    const me = '00000000-0000-4000-8000-0000000000b1'
    const words = (confirmed: Parameters<typeof confirmedWords>[0]['confirmed']) => {
      const w = confirmedWords({ confirmed }, me, 'Criterion 1.1')
      return en(w.key, w.values)
    }
    const at = '2026-12-20T11:00:00.000Z'
    expect(words({ at, by: me, byName: 'Ana Editor', note: null })).toBe('Criterion 1.1 is still right, and rests on what the source says now.')
    expect(words({ at, by: '00000000-0000-4000-8000-0000000000b2', byName: 'Ben Admin', note: null })).toBe('Ben Admin was faster and said already that Criterion 1.1 is still right.')
    expect(words({ at, by: null, byName: null, note: null })).toBe('Somebody was faster and said already that Criterion 1.1 is still right.')
  })
})
